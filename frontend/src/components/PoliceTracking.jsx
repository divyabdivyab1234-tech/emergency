import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  Clock3,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Siren,
  XCircle
} from "lucide-react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import { getCitizenPoliceTracking } from "../services/policeService";
import { createResponderSocket } from "../utils/responderUtils";

const policeIcon = L.divIcon({
  className: "police-tracking-icon",
  html: '<span class="police-live-marker"></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

const incidentIcon = L.divIcon({
  className: "police-tracking-icon",
  html: '<span class="accident-live-marker"></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

const stationIcon = L.divIcon({
  className: "police-tracking-icon",
  html: '<span class="police-station-marker"></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

const isCoordinate = (value, minimum, maximum) =>
  value != null &&
  Number.isFinite(Number(value)) &&
  Number(value) >= minimum &&
  Number(value) <= maximum;

const formatDate = (value) => {
  if (!value) return "Not yet updated";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not yet updated" : date.toLocaleString();
};

const statusLabels = {
  ALERT_CREATED: "Alert created; pending transmission",
  NOTIFICATION_SENT: "Internal notification sent",
  ACKNOWLEDGED: "Officer acknowledged",
  ACCEPTED: "Police unit assigned",
  RESPONDING: "Police unit responding",
  APPROACHING: "Police unit approaching",
  ARRIVED: "Police unit arrived",
  COMPLETED: "Response completed",
  REJECTED: "Unit unavailable",
  CANCELLED: "Cancelled"
};

function FitPoliceLocations({ emergency, station, unitLocation }) {
  const map = useMap();
  useEffect(() => {
    const points = [emergency, station, unitLocation].filter(
      (point) =>
        point &&
        isCoordinate(point.latitude, -90, 90) &&
        isCoordinate(point.longitude, -180, 180)
    );
    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 14);
    } else if (points.length > 1) {
      map.fitBounds(
        points.map((point) => [point.latitude, point.longitude]),
        { padding: [35, 35], maxZoom: 15 }
      );
    }
  }, [emergency, station, unitLocation, map]);
  return null;
}

export default function PoliceTracking({ selectedEmergency, currentUser, onSignIn }) {
  const [tracking, setTracking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const reportId = selectedEmergency?.reportId;
  const token =
    typeof window !== "undefined" ? localStorage.getItem("smartrescue_token") : null;
  const isAuthenticated = Boolean(currentUser && token);

  const refreshTracking = useCallback(
    async (showLoading = false) => {
      if (!isAuthenticated) {
        setLoading(false);
        setError("Sign in to access police tracking for this emergency.");
        return;
      }
      if (!reportId) {
        setLoading(false);
        setError("Create or open an emergency report to view police tracking.");
        return;
      }
      if (showLoading) setRefreshing(true);
      try {
        const data = await getCitizenPoliceTracking(reportId);
        setTracking(data);
        setError("");
      } catch (requestError) {
        if (
          requestError.message?.includes("Invalid or expired token") ||
          requestError.message?.includes("No token provided")
        ) {
          localStorage.removeItem("smartrescue_token");
          localStorage.removeItem("smartrescue_user");
        }
        setError(requestError.message || "Unable to load police tracking.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAuthenticated, reportId]
  );

  useEffect(() => {
    let active = true;
    const initialRefreshId = window.setTimeout(() => {
      if (active) refreshTracking(true);
    }, 0);

    if (!isAuthenticated) return () => { active = false; };
    const socket = createResponderSocket();
    if (!socket) return () => { active = false; };

    const joinTracking = () => {
      socket.emit("emergency:watch", { reportId });
    };
    const handlePoliceUpdate = () => {
      if (active) refreshTracking(false);
    };
    socket.on("connect", joinTracking);
    socket.on("reconnect", joinTracking);
    socket.on("police:location-update", handlePoliceUpdate);
    socket.on("police:status-update", handlePoliceUpdate);
    socket.on("coordination:updated", handlePoliceUpdate);
    if (socket.connected) joinTracking();

    const intervalId = window.setInterval(handlePoliceUpdate, 5000);
    return () => {
      active = false;
      window.clearTimeout(initialRefreshId);
      window.clearInterval(intervalId);
      socket.off("connect", joinTracking);
      socket.off("reconnect", joinTracking);
      socket.off("police:location-update", handlePoliceUpdate);
      socket.off("police:status-update", handlePoliceUpdate);
      socket.off("coordination:updated", handlePoliceUpdate);
      socket.disconnect();
    };
  }, [isAuthenticated, refreshTracking, reportId]);

  if (!isAuthenticated) {
    return (
      <section className="page-section police-tracking-page">
        <div className="empty-state police-tracking-auth-required" role="alert">
          <ShieldCheck size={30} />
          <h1>Sign in required</h1>
          <p>Sign in to view protected police tracking for your emergency report.</p>
          {reportId && (
            <p>
              Emergency report: <strong className="mono-id">{reportId}</strong>
            </p>
          )}
          {typeof onSignIn === "function" && (
            <button className="primary-button" type="button" onClick={onSignIn}>
              Sign in
            </button>
          )}
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="page-section police-tracking-page">
        <div className="empty-state">
          <RefreshCw className="spin" size={24} />
          <p>Loading police tracking...</p>
        </div>
      </section>
    );
  }

  const emergency = tracking?.emergency;
  const police = tracking?.police;
  const emergencyLocation =
    emergency?.location?.lat != null
      ? {
          latitude: Number(emergency.location.lat),
          longitude: Number(emergency.location.lng),
          address: emergency.location.address
        }
      : null;
  const nearbyStations = Array.isArray(police?.nearbyStations)
    ? police.nearbyStations.filter(Boolean)
    : [];
  const stationForMap =
    police?.station &&
    isCoordinate(police.station.latitude, -90, 90) &&
    isCoordinate(police.station.longitude, -180, 180)
      ? police.station
      : nearbyStations.find(
          (item) =>
            isCoordinate(item.latitude, -90, 90) &&
            isCoordinate(item.longitude, -180, 180)
        );
  const station = stationForMap
    ? {
        latitude: Number(stationForMap.latitude),
        longitude: Number(stationForMap.longitude),
        name: stationForMap.name || "Name unavailable",
        address: stationForMap.address || "Address information unavailable",
        isSimulated: Boolean(
          stationForMap.isDemoData || stationForMap.source === "demo_simulation"
        )
      }
    : null;
  const displayedStations = nearbyStations.length
    ? nearbyStations
    : police?.station
      ? [police.station]
      : [];
  const unitLocation =
    police?.unitLocation?.latitude != null && police?.unitLocation?.longitude != null
      ? {
          latitude: Number(police.unitLocation.latitude),
          longitude: Number(police.unitLocation.longitude),
          isSimulated: Boolean(police.unitLocation.isSimulated),
          updatedAt: police.unitLocation.updatedAt
        }
      : null;

  const notificationStatus = police?.notificationStatus || "ALERT_CREATED";
  const displayStatus = statusLabels[notificationStatus] || notificationStatus;

  const stationsDiscoveredDone =
    police?.stationDiscoveryStatus === "Succeeded" && displayedStations.length > 0;
  const notificationSentDone =
    police?.deliveryStatus === "Sent" ||
    [
      "NOTIFICATION_SENT",
      "ACKNOWLEDGED",
      "ACCEPTED",
      "RESPONDING",
      "APPROACHING",
      "ARRIVED",
      "COMPLETED"
    ].includes(notificationStatus);
  const acknowledgedDone =
    Boolean(police?.acknowledgedAt) ||
    ["ACKNOWLEDGED", "ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(
      notificationStatus
    );
  const unitAssignedDone =
    Boolean(police?.assignedUnit?.unitId) ||
    ["ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(
      notificationStatus
    );
  const gpsReceivedDone = Boolean(unitLocation);

  const stageItems = [
    {
      label: "Police station discovered",
      done: stationsDiscoveredDone,
      failed: police?.stationDiscoveryStatus === "Failed",
      detail: stationsDiscoveredDone
        ? `${displayedStations.length} station${displayedStations.length === 1 ? "" : "s"} identified`
        : police?.stationDiscoveryStatus === "Failed"
          ? "Temporarily unavailable"
          : "Pending discovery"
    },
    {
      label: "Police notification sent",
      done: notificationSentDone,
      failed: police?.deliveryStatus === "Failed",
      detail:
        police?.deliveryStatus === "Sent"
          ? "Dashboard confirmed receipt"
          : notificationSentDone
            ? "Internal alert transmitted"
            : "Pending portal confirmation"
    },
    {
      label: "Police officer acknowledged",
      done: acknowledgedDone,
      failed: false,
      detail: police?.acknowledgedAt
        ? formatDate(police.acknowledgedAt)
        : "Not yet acknowledged"
    },
    {
      label: "Police unit assigned",
      done: unitAssignedDone,
      failed: notificationStatus === "REJECTED",
      detail: police?.assignedUnit?.unitId
        ? `${police.assignedUnit.unitId} (${police.assignedUnit.availability || "Assigned"})`
        : notificationStatus === "REJECTED"
          ? "No unit available"
          : "No unit assigned"
    },
    {
      label: "Authorized police GPS received",
      done: gpsReceivedDone,
      failed: false,
      detail: unitLocation
        ? `${unitLocation.latitude.toFixed(5)}, ${unitLocation.longitude.toFixed(5)}`
        : "No GPS shared"
    }
  ];

  return (
    <section className="page-section police-tracking-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">POLICE RESPONSE COORDINATION</span>
          <h1>Police Tracking</h1>
          <p>
            Verified station discovery, internal dashboard notifications, and authorized unit updates.
          </p>
        </div>
        <button
          className="secondary-button"
          type="button"
          onClick={() => refreshTracking(true)}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} /> Refresh
        </button>
      </div>

      {error && (
        <div className="emergency-inline-error" role="alert">
          {error}
        </div>
      )}

      {!reportId && (
        <div className="empty-state">
          <Siren size={28} />
          <p>Create or open an emergency report to view police tracking.</p>
        </div>
      )}

      {reportId && (
        <>
          {/* Four Responsive Navy & White Summary Cards */}
          <div className="police-tracking-summary">
            <div className="police-info-card">
              <div className="police-info-card-header">
                <span className="police-info-icon">
                  <Siren size={19} />
                </span>
                <h3>Emergency Report</h3>
              </div>
              <strong className="police-info-value police-report-id">{reportId}</strong>
              <span className="police-card-sub">
                {emergency?.incidentType || "Emergency SOS"} ·{" "}
                {emergency?.severity || "Pending"}
              </span>
            </div>

            <div className="police-info-card">
              <div className="police-info-card-header">
                <span className="police-info-icon">
                  <Clock3 size={19} />
                </span>
                <h3>Police Status</h3>
              </div>
              <span
                className={`police-status-badge police-status-${String(
                  notificationStatus
                ).toLowerCase()}`}
              >
                {displayStatus}
              </span>
              <span className="police-card-sub">
                Portal delivery: {police?.deliveryStatus || "Pending"}
              </span>
            </div>

            <div className="police-info-card">
              <div className="police-info-card-header">
                <span className="police-info-icon">
                  <MapPin size={19} />
                </span>
                <h3>Emergency Location</h3>
              </div>
              <strong className="police-info-value police-location-address">
                {emergencyLocation?.address || "Address unavailable"}
              </strong>
              {emergencyLocation && (
                <span className="police-location-coordinates">
                  {emergencyLocation.latitude.toFixed(6)},{" "}
                  {emergencyLocation.longitude.toFixed(6)}
                </span>
              )}
            </div>

            <div className="police-info-card">
              <div className="police-info-card-header">
                <span className="police-info-icon">
                  <ShieldCheck size={19} />
                </span>
                <h3>Assigned Police Unit</h3>
              </div>
              {police?.assignedUnit?.unitId ? (
                <>
                  <strong className="police-info-value">{police.assignedUnit.unitId}</strong>
                  <span className="police-unit-availability">
                    {police.assignedUnit.availability || "Assigned"}
                  </span>
                  {(police.assignedUnit.isSimulated || police.assignedUnit.isDemoData) && (
                    <span className="sim-pill">Simulation Mode Unit</span>
                  )}
                </>
              ) : (
                <>
                  <strong className="police-info-value police-no-unit">No unit assigned</strong>
                  <span className="police-card-sub">
                    Awaiting authorized officer acceptance
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Explicit 5-stage distinction */}
          <div className="police-stages-card">
            <div className="police-stages-header">
              <h2>Response Verification Stages</h2>
              <span className="police-internal-pill">
                Internal Application Alert (Not Official Police Dispatch)
              </span>
            </div>
            <div className="police-stages-grid">
              {stageItems.map((stage) => (
                <div
                  key={stage.label}
                  className={`police-stage-item ${
                    stage.done ? "done" : stage.failed ? "failed" : "pending"
                  }`}
                >
                  {stage.done ? (
                    <CheckCircle2 size={18} />
                  ) : stage.failed ? (
                    <XCircle size={18} />
                  ) : (
                    <Circle size={18} />
                  )}
                  <div>
                    <strong>{stage.label}</strong>
                    <span>{stage.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Map */}
          {emergencyLocation && (
            <div className="police-tracking-map-card">
              <div className="police-map-header">
                <h3>Incident & Police Location Map</h3>
                <span>
                  {unitLocation
                    ? "Authorized unit GPS active"
                    : "Unit marker appears only after authorized GPS is shared"}
                </span>
              </div>
              <MapContainer
                className="police-tracking-map"
                center={[emergencyLocation.latitude, emergencyLocation.longitude]}
                zoom={13}
                scrollWheelZoom
              >
                <TileLayer
                  attribution="&copy; OpenStreetMap contributors"
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <FitPoliceLocations
                  emergency={emergencyLocation}
                  station={station}
                  unitLocation={unitLocation}
                />
                <Marker
                  position={[emergencyLocation.latitude, emergencyLocation.longitude]}
                  icon={incidentIcon}
                >
                  <Popup>
                    <strong>Emergency location</strong>
                    <br />
                    {emergencyLocation.address}
                  </Popup>
                </Marker>
                {station && (
                  <Marker position={[station.latitude, station.longitude]} icon={stationIcon}>
                    <Popup>
                      <strong>{station.name}</strong>
                      <br />
                      {station.address}
                    </Popup>
                  </Marker>
                )}
                {unitLocation && (
                  <Marker
                    position={[unitLocation.latitude, unitLocation.longitude]}
                    icon={policeIcon}
                  >
                    <Popup>
                      <strong>{police?.assignedUnit?.unitId || "Police unit"}</strong>
                      <br />
                      {displayStatus}
                      {unitLocation.isSimulated ? (
                        <>
                          <br />
                          Simulation Mode location
                        </>
                      ) : null}
                      <br />
                      Last update: {formatDate(unitLocation.updatedAt)}
                    </Popup>
                  </Marker>
                )}
              </MapContainer>
              <div className="emergency-map-legend">
                <span>
                  <i className="incident" /> Emergency
                </span>
                {station && (
                  <span>
                    <i className="station" /> Nearest discovered station
                  </span>
                )}
                {unitLocation && (
                  <span>
                    <i className="police" /> Authorized police unit
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Stations, GPS Location, and Status History */}
          <div className="police-tracking-details">
            <div className="police-detail-panel">
              <div className="police-detail-head">
                <h3>Discovered Police Stations</h3>
                <span className="police-card-sub">
                  Status: {police?.stationDiscoveryStatus || "Pending"}
                </span>
              </div>
              {displayedStations.length > 0 ? (
                <ul className="police-stations-ul">
                  {displayedStations.slice(0, 6).map((item, index) => (
                    <li key={item.id || item.sourceId || `${item.name}-${index}`}>
                      <div>
                        <strong>{item.name || "Name unavailable"}</strong>
                        {(item.isDemoData || item.source === "demo_simulation") && (
                          <span className="sim-pill">Simulation Mode</span>
                        )}
                        <p>{item.address || "Address information unavailable"}</p>
                        {item.contact?.phone && (
                          <span className="police-phone">
                            <Phone size={12} /> {item.contact.phone}
                          </span>
                        )}
                      </div>
                      {item.distanceKm != null && (
                        <span className="police-distance-badge">
                          {Number(item.distanceKm).toFixed(1)} km
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sos-unavailable-box">
                  <ShieldAlert size={18} />
                  <div>
                    <strong>Station discovery unavailable</strong>
                    <p>
                      {police?.stationDiscoveryStatus === "Failed"
                        ? "Nearby station discovery is temporarily unavailable from map providers."
                        : "No nearby police stations were identified within search radius."}
                    </p>
                  </div>
                </div>
              )}
              <p className="police-disclaimer">
                A discovered station is informational only and does not represent an assigned unit
                or official dispatch.
              </p>
            </div>

            <div className="police-detail-panel">
              <div className="police-detail-head">
                <h3>Authorized Unit GPS</h3>
              </div>
              {unitLocation ? (
                <div className="police-gps-box">
                  <strong>
                    {unitLocation.latitude.toFixed(6)}, {unitLocation.longitude.toFixed(6)}
                  </strong>
                  <span>Last GPS update: {formatDate(unitLocation.updatedAt)}</span>
                  {unitLocation.isSimulated && (
                    <span className="sim-pill">Simulation Mode Coordinates</span>
                  )}
                </div>
              ) : (
                <div className="police-empty-box">
                  <MapPin size={18} />
                  <p>No authorized police unit has shared a GPS location yet.</p>
                </div>
              )}

              <div className="police-detail-head" style={{ marginTop: 20 }}>
                <h3>Status History</h3>
              </div>
              {police?.statusHistory?.length ? (
                <ul className="police-history-ul">
                  {police.statusHistory
                    .slice()
                    .reverse()
                    .map((item, index) => (
                      <li key={`${item.status}-${index}`}>
                        <strong>{statusLabels[item.status] || item.status}</strong>
                        <span>{formatDate(item.changedAt)}</span>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="police-empty-text">No status transitions recorded yet.</p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
