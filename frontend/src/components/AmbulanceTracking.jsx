import "./AmbulanceTracking.css";
import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Ambulance,
  CheckCircle,
  Clock,
  Hospital,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  ShieldAlert,
  UserCheck
} from "lucide-react";
import AmbulanceMap from "./AmbulanceMap";
import DispatchChat from "./DispatchChat";
import {
  createAmbulanceSocket,
  getCurrentAmbulanceRequest,
  getAmbulanceTracking
} from "../services/ambulanceService";
import {
  getEmergencyCoordinationStatus,
  requestEmergencyAmbulance
} from "../services/emergencyService";

const CONFIRMED_STATUSES = new Set([
  "ACCEPTED",
  "ASSIGNED",
  "EN_ROUTE",
  "ARRIVED",
  "ARRIVED_AT_INCIDENT",
  "PATIENT_PICKED_UP",
  "EN_ROUTE_TO_HOSPITAL",
  "ARRIVED_AT_HOSPITAL",
  "COMPLETED"
]);

const isCoordinate = (value, min, max) =>
  value != null &&
  Number.isFinite(Number(value)) &&
  Number(value) >= min &&
  Number(value) <= max;

const formatRequestStatus = (status) => {
  switch (status) {
    case "DISPATCH_REQUESTED":
      return "Dispatch Requested (Awaiting Unit)";
    case "REQUESTED":
      return "Requested";
    case "ACCEPTED":
    case "ASSIGNED":
      return "Assigned & Confirmed";
    case "EN_ROUTE":
      return "En Route to Scene";
    case "ARRIVED_AT_INCIDENT":
    case "ARRIVED":
      return "Arrived at Scene";
    case "PATIENT_PICKED_UP":
      return "Patient Picked Up";
    case "EN_ROUTE_TO_HOSPITAL":
      return "En Route to Hospital";
    case "ARRIVED_AT_HOSPITAL":
      return "Arrived at Hospital";
    case "COMPLETED":
      return "Completed";
    case "REJECTED":
      return "Rejected / Unavailable";
    case "FAILED":
      return "Unavailable";
    default:
      return status || "Not Requested";
  }
};

function AmbulanceTracking({
  setNotification,
  currentUser,
  selectedRequest,
  selectedEmergency
}) {
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [socketStatus, setSocketStatus] = useState("Connecting...");
  const [socketInstance, setSocketInstance] = useState(null);
  const [ambulanceLocation, setAmbulanceLocation] = useState(null);
  const [automaticallySelectedHospital, setAutomaticallySelectedHospital] = useState(null);
  const [hospitalStatusError, setHospitalStatusError] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const ticker = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(ticker);
  }, []);

  const syncLocationFromRequest = (reqDoc) => {
    if (
      reqDoc &&
      isCoordinate(reqDoc.currentLatitude, -90, 90) &&
      isCoordinate(reqDoc.currentLongitude, -180, 180)
    ) {
      setAmbulanceLocation({
        latitude: Number(reqDoc.currentLatitude),
        longitude: Number(reqDoc.currentLongitude),
        timestamp: reqDoc.lastUpdated || null,
        status: reqDoc.status,
        isSimulated: Boolean(reqDoc.isSimulatedLocation)
      });
    } else {
      setAmbulanceLocation(null);
    }
  };

  useEffect(() => {
    let mounted = true;

    const loadTracking = async () => {
      try {
        setLoading(true);
        setError("");
        setLoadError("");
        setRequest(null);
        setAmbulanceLocation(null);
        let data = null;

        const selectedRequestMatchesEmergency =
          selectedRequest?.requestId &&
          (!selectedRequest.reportId ||
            !selectedEmergency?.reportId ||
            selectedRequest.reportId === selectedEmergency.reportId);
        if (selectedRequestMatchesEmergency) {
          data = await getAmbulanceTracking(selectedRequest.requestId);
        } else if (selectedEmergency?.reportId) {
          data = await getCurrentAmbulanceRequest(selectedEmergency.reportId);
        }

        if (!mounted) return;
        setRequest(data?.request || null);
        syncLocationFromRequest(data?.request || null);

        const targetReportId = data?.request?.reportId || selectedEmergency?.reportId;
        if (targetReportId) {
          try {
            const coordination = await getEmergencyCoordinationStatus(targetReportId);
            if (mounted) {
              setAutomaticallySelectedHospital(coordination.selectedHospital || null);
              setHospitalStatusError("");
            }
          } catch (statusError) {
            if (mounted) {
              setHospitalStatusError(
                statusError.message || "Unable to verify automatic hospital selection."
              );
            }
          }
        }
      } catch (err) {
        if (mounted) setLoadError(err.message);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadTracking();
    return () => {
      mounted = false;
    };
  }, [
    refreshKey,
    selectedEmergency?.reportId,
    selectedRequest?.reportId,
    selectedRequest?.requestId
  ]);

  useEffect(() => {
    if (!request?.requestId) return;

    const refreshRequest = async () => {
      try {
        const data = await getAmbulanceTracking(request.requestId);
        if (data?.request) {
          setRequest(data.request);
          syncLocationFromRequest(data.request);
          setError("");
        }
      } catch (refreshError) {
        setError(refreshError.message);
      }
    };

    const intervalId = window.setInterval(refreshRequest, 5000);
    return () => window.clearInterval(intervalId);
  }, [request?.requestId]);

  useEffect(() => {
    if (!request?.requestId) return;

    const socket = createAmbulanceSocket();
    setSocketInstance(socket);
    const emergencyRoomId =
      request.emergencyId || selectedEmergency?._id || selectedEmergency?.id;

    const joinRooms = () => {
      setSocketStatus("Connected");
      socket.emit("ambulance:join", { requestId: request.requestId });
      if (emergencyRoomId) {
        socket.emit("join_room", {
          room: `emergency_${emergencyRoomId}`,
          role: currentUser?.role || "witness",
          userName: currentUser?.name || "Citizen"
        });
      }
    };

    if (socket.connected) joinRooms();
    socket.on("connect", joinRooms);
    socket.on("reconnect", joinRooms);
    socket.on("disconnect", () => setSocketStatus("Disconnected"));
    socket.on("connect_error", () => setSocketStatus("Connection unavailable"));

    socket.on("ambulance:request:updated", (updated) => {
      if (updated?.requestId !== request.requestId) return;
      setRequest(updated);
      syncLocationFromRequest(updated);
    });
    socket.on("ambulance:location:update", (update) => {
      if (update.requestId !== request.requestId) return;
      if (
        !isCoordinate(update.latitude, -90, 90) ||
        !isCoordinate(update.longitude, -180, 180)
      ) {
        return;
      }
      setAmbulanceLocation({
        latitude: Number(update.latitude),
        longitude: Number(update.longitude),
        timestamp: update.timestamp || new Date().toISOString(),
        status: update.status,
        isSimulated: Boolean(update.isSimulated ?? request.isSimulatedLocation)
      });
      setRequest((current) =>
        current
          ? {
              ...current,
              status: update.status || current.status,
              currentLatitude: Number(update.latitude),
              currentLongitude: Number(update.longitude),
              lastUpdated: update.timestamp || current.lastUpdated,
              etaMinutes: update.etaMinutes ?? current.etaMinutes,
              distanceKm: update.distanceKm ?? current.distanceKm,
              isEtaApproximate: update.isEtaApproximate ?? current.isEtaApproximate,
              isSimulatedLocation: Boolean(
                update.isSimulated ?? current?.isSimulatedLocation
              )
            }
          : current
      );
    });
    socket.on("ambulance_location_updated", (update) => {
      if (
        !isCoordinate(update?.lat, -90, 90) ||
        !isCoordinate(update?.lng, -180, 180)
      ) {
        return;
      }
      setAmbulanceLocation({
        latitude: Number(update.lat),
        longitude: Number(update.lng),
        timestamp: update.timestamp || new Date().toISOString(),
        status: update.status || "EN_ROUTE",
        isSimulated: Boolean(update.isSimulated ?? request.isSimulatedLocation)
      });
    });

    return () => {
      setSocketInstance(null);
      socket.disconnect();
    };
  }, [
    currentUser?.name,
    currentUser?.role,
    request?.emergencyId,
    request?.isSimulatedLocation,
    request?.requestId,
    selectedEmergency?._id,
    selectedEmergency?.id
  ]);

  const requestStatus = request?.status || "NOT_REQUESTED";
  const ambulanceConfirmed = CONFIRMED_STATUSES.has(requestStatus);
  const ambulanceUnavailable = ["FAILED", "REJECTED"].includes(requestStatus);

  const hospitalName =
    automaticallySelectedHospital?.name ||
    (request?.hospitalName && request.hospitalName !== "Awaiting hospital confirmation"
      ? request.hospitalName
      : "") ||
    selectedEmergency?.assignedHospital?.name ||
    "";
  const hospitalAddress =
    automaticallySelectedHospital?.address ||
    automaticallySelectedHospital?.location?.address ||
    request?.hospitalAddress ||
    selectedEmergency?.assignedHospital?.address ||
    "Address unavailable";
  const hospitalLat =
    request?.hospitalLatitude ??
    automaticallySelectedHospital?.location?.lat ??
    automaticallySelectedHospital?.location?.latitude ??
    null;
  const hospitalLng =
    request?.hospitalLongitude ??
    automaticallySelectedHospital?.location?.lng ??
    automaticallySelectedHospital?.location?.longitude ??
    null;
  const hasHospitalCoords =
    isCoordinate(hospitalLat, -90, 90) && isCoordinate(hospitalLng, -180, 180);

  const hospitalSelected = Boolean(
    automaticallySelectedHospital?._id ||
      selectedEmergency?.assignedHospital ||
      (request?.hospitalId && request.hospitalId !== "pending_hospital")
  );

  const requestAmbulance = async () => {
    if (!selectedEmergency?.reportId) {
      setError("Register an emergency report before requesting an ambulance.");
      return;
    }
    if (!hospitalSelected) {
      setError(
        "An ambulance can only be requested after a hospital has been selected automatically."
      );
      return;
    }

    try {
      setRequesting(true);
      setError("");
      const data = await requestEmergencyAmbulance(selectedEmergency.reportId);
      if (data.request) {
        setRequest(data.request);
        syncLocationFromRequest(data.request);
      }
      setNotification(data.message || "Ambulance request submitted.");
      if (!data.request) {
        setError(data.message || "No registered ambulance is available right now.");
      }
    } catch (requestError) {
      setError(requestError.message);
      setNotification(requestError.message);
    } finally {
      setRequesting(false);
    }
  };

  const hasValidGps =
    ambulanceConfirmed &&
    ambulanceLocation &&
    isCoordinate(ambulanceLocation.latitude, -90, 90) &&
    isCoordinate(ambulanceLocation.longitude, -180, 180);
  const lastUpdateMs = ambulanceLocation?.timestamp
    ? new Date(ambulanceLocation.timestamp).getTime()
    : Number.NaN;
  const isStaleGps =
    hasValidGps && Number.isFinite(lastUpdateMs) && nowMs - lastUpdateMs > 5 * 60 * 1000;
  const lastUpdatedText =
    hasValidGps && Number.isFinite(lastUpdateMs)
      ? new Date(lastUpdateMs).toLocaleString()
      : "Waiting for GPS update";

  const etaSupported =
    hasValidGps && request?.etaMinutes != null && Number.isFinite(Number(request.etaMinutes));
  const distanceSupported =
    hasValidGps && request?.distanceKm != null && Number.isFinite(Number(request.distanceKm));

  const incidentLat = request?.accidentLatitude ?? selectedEmergency?.latitude;
  const incidentLng = request?.accidentLongitude ?? selectedEmergency?.longitude;
  const emergencyLocation =
    selectedEmergency?.locationText ||
    (isCoordinate(incidentLat, -90, 90) && isCoordinate(incidentLng, -180, 180)
      ? `${Number(incidentLat).toFixed(6)}, ${Number(incidentLng).toFixed(6)}`
      : "Unavailable");

  if (loading) {
    return (
      <section className="page-section ambulance-tracking-page">
        <div className="empty-state">
          <Activity size={30} className="spin" />
          <p>Loading ambulance tracking...</p>
        </div>
      </section>
    );
  }

  if (loadError && !request) {
    return (
      <section className="page-section ambulance-tracking-page">
        <div className="empty-state">
          <AlertTriangle size={28} />
          <p>Unable to load ambulance tracking: {loadError}</p>
          <button
            className="primary-button"
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            <RefreshCw size={16} /> Try Again
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section ambulance-tracking-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">AMBULANCE DISPATCH & TELEMETRY</span>
          <h1>Ambulance Tracking</h1>
          <p>Verified dispatch status, hospital destination, and authorized ambulance telemetry.</p>
        </div>
        {request?.requestId && (
          <button
            className="secondary-button"
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            <RefreshCw size={16} /> Refresh
          </button>
        )}
      </div>

      {!request ? (
        <div className="tracking-card">
          <div className="tracking-header">
            <div className="ambulance-icon">
              <Ambulance size={28} />
            </div>
            <div>
              <h2>Ready to Request Ambulance</h2>
              <p>An ambulance can be requested once an eligible hospital is selected.</p>
            </div>
          </div>

          <div className="ambulance-details-grid">
            <div className="amb-detail-card">
              <span>Emergency Report ID</span>
              <strong className="mono-id">
                {selectedEmergency?.reportId || "No active report"}
              </strong>
            </div>
            <div className="amb-detail-card">
              <span>Selected Hospital</span>
              <strong>{hospitalName || "Awaiting automatic selection"}</strong>
              {hospitalName && <small>{hospitalAddress}</small>}
            </div>
            <div className="amb-detail-card">
              <span>Incident Location</span>
              <strong>{emergencyLocation}</strong>
            </div>
            <div className="amb-detail-card">
              <span>Request Status</span>
              <span className="amb-status-badge pending">Not Requested</span>
            </div>
          </div>

          {!hospitalSelected && (
            <p className="location-message" role="status">
              {hospitalStatusError ||
                "Ambulance requests become available after automatic hospital selection."}
            </p>
          )}

          {error && (
            <div className="emergency-inline-error" role="alert">
              {error}
            </div>
          )}

          <div className="amb-actions-row">
            <button
              className="primary-button"
              type="button"
              onClick={requestAmbulance}
              disabled={!selectedEmergency || !hospitalSelected || requesting}
            >
              <Ambulance size={18} />
              {requesting ? "Sending Request..." : "Request Ambulance"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            className={`amb-banner ${
              ambulanceUnavailable
                ? "unavailable"
                : ambulanceConfirmed
                  ? "confirmed"
                  : "pending"
            }`}
          >
            {ambulanceUnavailable ? (
              <ShieldAlert size={22} />
            ) : (
              <CheckCircle size={22} />
            )}
            <div>
              <strong>{formatRequestStatus(requestStatus)}</strong>
              <p>
                Request ID: <span className="mono-id">{request.requestId}</span>
                {ambulanceConfirmed && (request.vehicleNumber || request.ambulanceId)
                  ? ` · Vehicle ${request.vehicleNumber || request.ambulanceId}`
                  : ""}
              </p>
              {["REQUESTED", "DISPATCH_REQUESTED"].includes(requestStatus) && (
                <p>Waiting for an authorized ambulance unit to confirm assignment.</p>
              )}
              {ambulanceUnavailable && (
                <p>
                  {request.rejectedReason ||
                    "No registered ambulance unit could be confirmed. Please retry or call 112."}
                </p>
              )}
            </div>
          </div>

          {request.isSimulatedLocation && (
            <div className="simulation-banner" role="status">
              <ShieldAlert size={18} />
              <span>
                <strong>Simulation Mode:</strong> Vehicle and telemetry data are simulated for
                academic demonstration and do not represent a live ambulance dispatch.
              </span>
            </div>
          )}

          {/* Emergency Details Card */}
          <div className="tracking-card">
            <div className="amb-card-section-title">
              <Hospital size={18} />
              <h2>Emergency & Destination Details</h2>
            </div>
            <div className="ambulance-details-grid">
              <div className="amb-detail-card">
                <span>Emergency Report ID</span>
                <strong className="mono-id">
                  {request.reportId || selectedEmergency?.reportId || "Unavailable"}
                </strong>
              </div>
              <div className="amb-detail-card">
                <span>Incident Location</span>
                <strong>{emergencyLocation}</strong>
              </div>
              <div className="amb-detail-card">
                <span>Selected Hospital</span>
                <strong>{hospitalName || "Hospital assignment pending"}</strong>
                <small>{hospitalAddress}</small>
              </div>
              <div className="amb-detail-card">
                <span>Hospital Destination Coordinates</span>
                <strong>
                  {hasHospitalCoords
                    ? `${Number(hospitalLat).toFixed(5)}, ${Number(hospitalLng).toFixed(5)}`
                    : "Coordinates unavailable"}
                </strong>
              </div>
            </div>
          </div>

          {/* Ambulance Details Card */}
          <div className="tracking-card">
            <div className="amb-card-section-title">
              <Ambulance size={18} />
              <h2>Ambulance Assignment & Telemetry</h2>
            </div>

            {ambulanceUnavailable ? (
              <div className="sos-unavailable-box">
                <ShieldAlert size={20} />
                <div>
                  <strong>Ambulance Unavailable</strong>
                  <p>
                    {request.rejectedReason ||
                      "No ambulance unit is currently available for this request."}
                  </p>
                </div>
              </div>
            ) : (
              <div className="ambulance-details-grid">
                <div className="amb-detail-card">
                  <span>Request Status</span>
                  <span
                    className={`amb-status-badge ${
                      ambulanceConfirmed ? "confirmed" : "pending"
                    }`}
                  >
                    {formatRequestStatus(requestStatus)}
                  </span>
                </div>
                <div className="amb-detail-card">
                  <span>Assignment Status</span>
                  <strong>
                    {ambulanceConfirmed
                      ? "Confirmed by authorized unit"
                      : "Pending unit confirmation"}
                  </strong>
                </div>
                <div className="amb-detail-card">
                  <span>Vehicle Number</span>
                  <strong>
                    {ambulanceConfirmed && (request.vehicleNumber || request.ambulanceId)
                      ? request.vehicleNumber || request.ambulanceId
                      : "Assigned upon confirmation"}
                  </strong>
                </div>
                <div className="amb-detail-card">
                  <span>Ambulance Type</span>
                  <strong>
                    {ambulanceConfirmed && request.ambulanceType
                      ? request.ambulanceType
                      : "Confirmed after assignment"}
                  </strong>
                </div>
                <div className="amb-detail-card">
                  <span>Driver Information</span>
                  <strong>
                    {ambulanceConfirmed && request.driverName ? (
                      <>
                        <UserCheck size={14} /> {request.driverName}
                      </>
                    ) : (
                      "Available after assignment"
                    )}
                  </strong>
                  {ambulanceConfirmed && request.driverPhone && (
                    <small>
                      <Phone size={12} /> {request.driverPhone}
                    </small>
                  )}
                </div>
                <div className="amb-detail-card">
                  <span>Current Ambulance Location</span>
                  <strong>
                    {hasValidGps
                      ? `${ambulanceLocation.latitude.toFixed(5)}, ${ambulanceLocation.longitude.toFixed(5)}`
                      : "Waiting for authorized GPS"}
                  </strong>
                  <small>
                    Last GPS update: {lastUpdatedText}
                    {isStaleGps ? " (Location may be stale)" : ""}
                  </small>
                </div>
                <div className="amb-detail-card">
                  <span>Estimated Arrival</span>
                  <strong>
                    <Clock size={14} />{" "}
                    {etaSupported ? `${request.etaMinutes} minutes` : "Pending live GPS"}
                  </strong>
                  {etaSupported && (
                    <small>
                      {request.isEtaApproximate
                        ? "Approximate route calculation from last GPS fix"
                        : "Calculated from last GPS fix"}
                    </small>
                  )}
                </div>
                <div className="amb-detail-card">
                  <span>Remaining Distance</span>
                  <strong>
                    <Navigation size={14} />{" "}
                    {distanceSupported
                      ? `${Number(request.distanceKm).toFixed(1)} km`
                      : "Pending live GPS"}
                  </strong>
                </div>
              </div>
            )}

            {ambulanceUnavailable && selectedEmergency?.reportId && (
              <div className="amb-actions-row">
                <button
                  className="primary-button"
                  type="button"
                  onClick={requestAmbulance}
                  disabled={requesting}
                >
                  <RefreshCw size={16} />{" "}
                  {requesting ? "Retrying..." : "Retry Ambulance Request"}
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="emergency-inline-error" role="alert">
              {error}
            </div>
          )}

          {/* Tracking Map */}
          <div className="tracking-card">
            <div className="tracking-device-status">
              <span className={`socket-pill ${socketStatus === "Connected" ? "online" : "offline"}`}>
                Socket: {socketStatus}
              </span>
              <span>
                GPS:{" "}
                {hasValidGps
                  ? isStaleGps
                    ? "Last GPS fix is over 5 minutes old"
                    : ambulanceLocation.isSimulated
                      ? "Simulation Mode telemetry"
                      : "Authorized unit GPS active"
                  : "Waiting for authorized unit GPS"}
              </span>
            </div>

            <AmbulanceMap
              request={{
                ...request,
                hospitalName: hospitalName || request.hospitalName,
                hospitalLatitude: hasHospitalCoords ? Number(hospitalLat) : null,
                hospitalLongitude: hasHospitalCoords ? Number(hospitalLng) : null
              }}
              ambulanceLocation={hasValidGps ? ambulanceLocation : null}
            />

            <div className="emergency-map-legend">
              <span><i className="incident" /> Incident</span>
              {hasHospitalCoords && <span><i className="hospital" /> Hospital destination</span>}
              {hasValidGps && <span><i className="ambulance" /> Ambulance</span>}
            </div>
          </div>

          <div className="tracking-card">
            <DispatchChat
              socket={socketInstance}
              connected={socketStatus === "Connected"}
              room={
                request.emergencyId || selectedEmergency?._id || selectedEmergency?.id
                  ? `emergency_${request.emergencyId || selectedEmergency?._id || selectedEmergency?.id}`
                  : request.requestId
              }
              senderName={currentUser?.name || "Citizen at Scene"}
              senderRole={currentUser?.role || "witness"}
              quickReplies={[
                "Patient is conscious, waiting at main road",
                "Sending ambulance access details now",
                "Can you share current ETA?"
              ]}
              title="Live Citizen & Dispatch Chat"
              subtitle="Updates from authorized responders appear here when available."
              activeIncidentLabel={`Request ${request.requestId} · ${hospitalName || "Hospital ER"}`}
            />
          </div>
        </>
      )}
    </section>
  );
}

export default AmbulanceTracking;
