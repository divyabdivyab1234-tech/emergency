import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Ambulance,
  BedDouble,
  CheckCircle2,
  Circle,
  Clock3,
  HeartPulse,
  Hospital,
  LoaderCircle,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Siren,
  XCircle
} from "lucide-react";
import { getNearbyHospitals, geocodeLocation } from "../services/hospitalService";
import {
  getEmergencyCoordinationStatus,
  getEmergencyNotificationStatus,
  getNearbyPoliceStations
} from "../services/emergencyService";
import { createResponderSocket } from "../utils/responderUtils";
import EmergencyResponseMap from "./EmergencyResponseMap";

const isValidCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

const formatDistance = (distance) =>
  distance != null && Number.isFinite(Number(distance))
    ? `${Number(distance).toFixed(1)} km`
    : "Distance unavailable";

const formatTimestamp = (value) => {
  if (!value) return "Pending";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Pending" : date.toLocaleString();
};

const getStepBadgeLabel = (state) => {
  if (state === "completed") return "Completed";
  if (state === "processing") return "Processing";
  if (state === "failed") return "Failed";
  if (state === "unavailable") return "Unavailable";
  return "Pending";
};

const getStepIcon = (state) => {
  if (state === "completed") return CheckCircle2;
  if (state === "processing") return LoaderCircle;
  if (state === "failed" || state === "unavailable") return XCircle;
  return Circle;
};

const CONFIRMED_AMBULANCE_STATUSES = new Set([
  "ACCEPTED",
  "ASSIGNED",
  "EN_ROUTE",
  "ARRIVED_AT_INCIDENT",
  "PATIENT_PICKED_UP",
  "EN_ROUTE_TO_HOSPITAL",
  "ARRIVED_AT_HOSPITAL",
  "ARRIVED",
  "COMPLETED"
]);

function EmergencyProgress({
  emergency,
  flow,
  submitting,
  currentUser,
  simulationMode = false,
  onSignIn,
  onManualLocation,
  onRetryLocation,
  onRetryRegistration,
  onRequestAmbulance,
  onViewTracking,
  onStartNewEmergency
}) {
  const [locationText, setLocationText] = useState("");
  const [locationError, setLocationError] = useState("");
  const [resolvingLocation, setResolvingLocation] = useState(false);
  const [hospitalDiscovery, setHospitalDiscovery] = useState({
    state: "idle",
    hospitals: [],
    error: ""
  });
  const [policeDiscovery, setPoliceDiscovery] = useState({
    state: "idle",
    stations: [],
    error: ""
  });
  const [notificationStatus, setNotificationStatus] = useState(null);
  const [notificationError, setNotificationError] = useState("");
  const [coordination, setCoordination] = useState(null);
  const [coordinationError, setCoordinationError] = useState("");
  const [ambulanceError, setAmbulanceError] = useState("");
  const [requestingAmbulance, setRequestingAmbulance] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const ticker = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(ticker);
  }, []);

  const rawLatitude = emergency?.latitude ?? flow?.location?.latitude;
  const rawLongitude = emergency?.longitude ?? flow?.location?.longitude;
  const latitude = rawLatitude == null ? Number.NaN : Number(rawLatitude);
  const longitude = rawLongitude == null ? Number.NaN : Number(rawLongitude);
  const hasLocation =
    isValidCoordinate(latitude, -90, 90) &&
    isValidCoordinate(longitude, -180, 180);
  const isPersisted = emergency?.persisted === true;

  useEffect(() => {
    if (!hasLocation) return undefined;
    let active = true;

    getNearbyHospitals({ latitude, longitude, radius: 50 })
      .then((data) => {
        if (active) {
          setHospitalDiscovery({
            state: "done",
            hospitals: data.hospitals || [],
            error: ""
          });
        }
      })
      .catch((error) => {
        if (active) {
          setHospitalDiscovery({
            state: "failed",
            hospitals: [],
            error: error.message || "Hospital discovery is unavailable."
          });
        }
      });

    if (!isPersisted) {
      getNearbyPoliceStations({ latitude, longitude, radius: 10 })
        .then((data) => {
          if (active) {
            setPoliceDiscovery({
              state: data.available === false ? "failed" : "done",
              stations: data.stations || [],
              error: data.available === false ? "Station data is temporarily unavailable." : ""
            });
          }
        })
        .catch((error) => {
          if (active) {
            setPoliceDiscovery({
              state: "failed",
              stations: [],
              error: error.message || "Police station discovery is unavailable."
            });
          }
        });
    }

    return () => {
      active = false;
    };
  }, [hasLocation, isPersisted, latitude, longitude]);

  useEffect(() => {
    if (!isPersisted || !emergency?.reportId) return undefined;
    let active = true;

    const refreshStatus = async () => {
      const [notificationResult, coordinationResult] = await Promise.allSettled([
        getEmergencyNotificationStatus(emergency.reportId),
        getEmergencyCoordinationStatus(emergency.reportId)
      ]);
      if (!active) return;
      if (notificationResult.status === "fulfilled") {
        setNotificationStatus(notificationResult.value.notifications);
        setNotificationError("");
      } else {
        setNotificationError(
          notificationResult.reason.message || "Unable to load notification status."
        );
      }
      if (coordinationResult.status === "fulfilled") {
        setCoordination(coordinationResult.value);
        setCoordinationError("");
      } else {
        setCoordinationError(
          coordinationResult.reason.message || "Unable to load response coordination status."
        );
      }
    };

    refreshStatus();
    const timer = window.setInterval(refreshStatus, 5000);
    const socket = createResponderSocket();
    const joinReportRoom = () => {
      socket.emit("emergency:watch", { reportId: emergency.reportId });
    };
    socket.on("connect", joinReportRoom);
    socket.on("coordination:updated", refreshStatus);
    socket.on("hospital:auto-assigned", refreshStatus);
    socket.on("hospital:accepted", refreshStatus);
    socket.on("hospital:rejected", refreshStatus);
    socket.on("ambulance:dispatch", refreshStatus);
    socket.on("ambulance:assigned", refreshStatus);
    socket.on("ambulance:location", refreshStatus);
    socket.on("police:status-update", refreshStatus);
    if (socket.connected) joinReportRoom();
    return () => {
      active = false;
      window.clearInterval(timer);
      socket.off("connect", joinReportRoom);
      socket.off("coordination:updated", refreshStatus);
      socket.off("hospital:auto-assigned", refreshStatus);
      socket.off("hospital:accepted", refreshStatus);
      socket.off("hospital:rejected", refreshStatus);
      socket.off("ambulance:dispatch", refreshStatus);
      socket.off("ambulance:assigned", refreshStatus);
      socket.off("ambulance:location", refreshStatus);
      socket.off("police:status-update", refreshStatus);
      socket.disconnect();
    };
  }, [emergency?.reportId, isPersisted]);

  const selectedHospital = coordination?.selectedHospital || null;
  const hospitalResponse = coordination?.hospitalResponse || null;
  const ambulanceRequest = coordination?.ambulanceRequest || null;
  const assignment = coordination?.assignment || null;
  const coordinationEmergency = coordination?.emergency || null;
  const activeEmergencyData = coordinationEmergency || emergency;

  const backendHospitalStatus =
    assignment?.hospitalStatus ||
    coordinationEmergency?.coordination?.hospitalStatus ||
    "";
  const hospitalSelected = Boolean(
    selectedHospital?._id ||
      coordinationEmergency?.assignedHospital ||
      (assignment?.hospitalCandidates || []).some((c) =>
        ["Awaiting Acceptance", "Accepted"].includes(c.status)
      )
  );

  const retryableAmbulanceRequest = Boolean(
    ambulanceRequest &&
      ["FAILED", "REJECTED"].includes(String(ambulanceRequest.status).toUpperCase())
  );
  const activeAmbulanceRequest = Boolean(
    ambulanceRequest && !retryableAmbulanceRequest
  );

  const requestAmbulance = async () => {
    if (!isPersisted || !hospitalSelected || requestingAmbulance) return;
    if (!currentUser) {
      setAmbulanceError("Please sign in as a citizen to request an ambulance.");
      return;
    }
    if (activeAmbulanceRequest && ambulanceRequest?.requestId) {
      onViewTracking(ambulanceRequest);
      return;
    }
    setRequestingAmbulance(true);
    setAmbulanceError("");
    try {
      const result = await onRequestAmbulance();
      if (!result?.request?.requestId) {
        setAmbulanceError(
          result?.message || "No registered ambulance is currently available. Please retry."
        );
      }
    } catch (error) {
      setAmbulanceError(error.message || "Ambulance request failed.");
    } finally {
      setRequestingAmbulance(false);
    }
  };

  const submitManualLocation = async (event) => {
    event.preventDefault();
    const value = locationText.trim();
    if (!value) {
      setLocationError("Enter the incident address or GPS coordinates.");
      return;
    }

    setResolvingLocation(true);
    setLocationError("");
    try {
      const coordinateMatch = value.match(
        /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/
      );
      let location;
      if (coordinateMatch) {
        location = {
          latitude: Number(coordinateMatch[1]),
          longitude: Number(coordinateMatch[2])
        };
      } else {
        const result = await geocodeLocation(value);
        location = {
          latitude: Number(result.latitude),
          longitude: Number(result.longitude)
        };
      }

      if (
        !isValidCoordinate(location.latitude, -90, 90) ||
        !isValidCoordinate(location.longitude, -180, 180)
      ) {
        throw new Error("Could not resolve a valid incident location. Try GPS coordinates.");
      }

      await onManualLocation({ location, locationText: value });
    } catch (error) {
      setLocationError(error.message || "Unable to resolve that incident location.");
    } finally {
      setResolvingLocation(false);
    }
  };

  const mergedHospitalCards = useMemo(() => {
    const byId = new Map();
    const candidates = assignment?.hospitalCandidates || [];
    for (const candidate of candidates) {
      const h = candidate.hospital || {};
      const key = String(candidate.hospitalId || h._id || candidate.hospitalName);
      byId.set(key, {
        id: key,
        name: h.name || candidate.hospitalName || "Hospital",
        address: h.address || h.location?.address || "Address unavailable",
        city: h.city || h.location?.city || "",
        distanceKm: candidate.distanceKm ?? h.distanceKm ?? null,
        emergencyScore: candidate.emergencyScore ?? null,
        facilities: h.facilities || {},
        icuAvailable: h.icuBeds?.available ?? h.availability?.icuBeds ?? null,
        generalAvailable: h.generalBeds?.available ?? h.availability?.traumaBeds ?? null,
        availabilityMode: h.availabilityMode || "unverified",
        isSimulated: Boolean(h.isDemoData || h.availabilityMode === "demo"),
        selectionStatus: candidate.status || "Eligible",
        isSelected:
          String(selectedHospital?._id || "") === key ||
          ["Awaiting Acceptance", "Accepted"].includes(candidate.status),
        reason: candidate.reason || "",
        source: "emergency_database"
      });
    }

    for (const h of hospitalDiscovery.hospitals || []) {
      const key = String(h._id || h.id || h.name);
      if (byId.has(key)) continue;
      if (h.source !== "openstreetmap" && !h.automaticAssignmentEligible && simulationMode) {
        // Still show informational hospitals cleanly
      }
      const isSelected = String(selectedHospital?._id || "") === key;
      byId.set(key, {
        id: key,
        name: h.name || "Hospital",
        address: h.address || h.location?.address || "Address unavailable",
        city: h.city || h.location?.city || "",
        distanceKm: h.distanceKm ?? h.distance ?? null,
        emergencyScore: h.emergencyScore ?? null,
        facilities: {
          emergency: h.facilities?.emergency ?? h.emergency ?? h.emergencyDepartment ?? null,
          icu: h.facilities?.icu ?? h.icu ?? null,
          traumaCare: h.facilities?.traumaCare ?? h.traumaCare ?? h.traumaCenter ?? null,
          ambulance: h.facilities?.ambulance ?? h.ambulance ?? h.ambulanceAvailable ?? null
        },
        icuAvailable: h.icuBeds?.available ?? h.availability?.icuBeds ?? null,
        generalAvailable: h.generalBeds?.available ?? h.availability?.traumaBeds ?? null,
        availabilityMode: h.availabilityMode || "unverified",
        isSimulated: Boolean(h.isDemoData || h.availabilityMode === "demo"),
        selectionStatus: isSelected
          ? "Selected Automatically"
          : h.automaticAssignmentEligible
            ? "Eligible"
            : h.source === "openstreetmap"
              ? "Map Discovery"
              : "Not Eligible",
        isSelected,
        reason: h.selectionReason || h.automaticAssignmentReason || "",
        source: h.source || "emergency_database"
      });
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
      const aEligible = a.source !== "openstreetmap" && a.selectionStatus !== "Not Eligible";
      const bEligible = b.source !== "openstreetmap" && b.selectionStatus !== "Not Eligible";
      if (aEligible !== bEligible) return aEligible ? -1 : 1;
      return (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999);
    });
  }, [assignment?.hospitalCandidates, hospitalDiscovery.hospitals, selectedHospital?._id, simulationMode]);

  const eligibleHospitalCount = mergedHospitalCards.filter(
    (h) => h.source !== "openstreetmap" && h.selectionStatus !== "Not Eligible"
  ).length;

  // Compute accurate 13 progress states (never claiming Completed before backend confirmation)
  const reportState = emergency
    ? isPersisted
      ? "completed"
      : "failed"
    : flow?.phase === "registering"
      ? "processing"
      : flow?.phase === "registration-failed"
        ? "failed"
        : "pending";

  const locationState = hasLocation
    ? "completed"
    : flow?.phase === "locating"
      ? "processing"
      : flow?.phase === "location-required"
        ? "failed"
        : "pending";

  const severityAssessment =
    coordinationEmergency?.severityAssessment || emergency?.severityAssessment || null;
  const severityState = severityAssessment
    ? "completed"
    : isPersisted
      ? "completed"
      : flow?.phase === "registering"
        ? "processing"
        : "pending";

  const nearbyHospitalsState =
    eligibleHospitalCount > 0 || (hospitalDiscovery.hospitals || []).length > 0
      ? "completed"
      : hospitalDiscovery.state === "done" && backendHospitalStatus === "Failed"
        ? "unavailable"
        : hospitalDiscovery.state === "failed" && backendHospitalStatus === "Failed"
          ? "failed"
          : hasLocation
            ? "processing"
            : "pending";

  const selectedHospitalState = hospitalSelected
    ? "completed"
    : backendHospitalStatus === "Failed"
      ? "unavailable"
      : isPersisted && hasLocation
        ? "processing"
        : "pending";

  const hospitalDeliveryStatus = notificationStatus?.hospital?.deliveryStatus || "";
  const hospitalConfirmedReceipt = Boolean(notificationStatus?.hospital?.confirmedAt);
  const hospitalNotifState = !isPersisted
    ? "pending"
    : backendHospitalStatus === "Failed" && !hospitalSelected
      ? "unavailable"
      : hospitalConfirmedReceipt || hospitalDeliveryStatus === "Sent" || hospitalResponse?.status === "Bed Confirmed"
        ? "completed"
        : hospitalDeliveryStatus === "Failed"
          ? "failed"
          : hospitalSelected
            ? "processing"
            : "pending";

  const hospitalResponseState = !isPersisted
    ? "pending"
    : hospitalResponse?.confirmed || hospitalResponse?.bedReserved
      ? "completed"
      : hospitalResponse?.status === "Rejected"
        ? "failed"
        : backendHospitalStatus === "Failed"
          ? "unavailable"
          : hospitalSelected
            ? "processing"
            : "pending";

  const backendPoliceDiscovery =
    coordination?.police?.stationDiscoveryStatus ||
    notificationStatus?.police?.stationDiscoveryStatus;
  const displayedPoliceStations = isPersisted
    ? coordination?.police?.nearbyStations || []
    : policeDiscovery.stations;
  const policeDiscoveryState = backendPoliceDiscovery === "Succeeded"
    ? displayedPoliceStations.length > 0
      ? "completed"
      : "unavailable"
    : backendPoliceDiscovery === "Failed"
      ? "unavailable"
      : !isPersisted && hasLocation && policeDiscovery.state === "done"
        ? policeDiscovery.stations.length > 0
          ? "completed"
          : "unavailable"
        : !isPersisted && policeDiscovery.state === "failed"
          ? "unavailable"
          : hasLocation
            ? "processing"
            : "pending";

  const policeDeliveryStatus =
    coordination?.police?.deliveryStatus ||
    notificationStatus?.police?.deliveryStatus ||
    "Pending";
  const policeNotifStatus =
    coordination?.police?.notificationStatus ||
    notificationStatus?.police?.notificationStatus ||
    "ALERT_CREATED";

  const policeNotifState = !isPersisted
    ? "pending"
    : policeDeliveryStatus === "Sent" ||
        ["NOTIFICATION_SENT", "ACKNOWLEDGED", "ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(policeNotifStatus)
      ? "completed"
      : policeDeliveryStatus === "Failed"
        ? "failed"
        : "processing";

  const policeAckState = !isPersisted
    ? "pending"
    : coordination?.police?.acknowledgedAt ||
        ["ACKNOWLEDGED", "ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(policeNotifStatus)
      ? "completed"
      : policeNotifStatus === "REJECTED"
        ? "failed"
        : "pending";

  const policeAssignState = !isPersisted
    ? "pending"
    : coordination?.police?.assignedUnit?.unitId ||
        ["ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(policeNotifStatus)
      ? "completed"
      : policeNotifStatus === "REJECTED"
        ? "unavailable"
        : "pending";

  const ambulanceStatusRaw =
    ambulanceRequest?.status ||
    assignment?.ambulanceStatus ||
    coordinationEmergency?.coordination?.ambulanceStatus ||
    "";

  const ambulanceRequestState = !isPersisted
    ? "pending"
    : ambulanceRequest?.requestId && !retryableAmbulanceRequest
      ? "completed"
      : ambulanceStatusRaw === "Failed" || retryableAmbulanceRequest
        ? "unavailable"
        : requestingAmbulance
          ? "processing"
          : "pending";

  const ambulanceAssignState = !isPersisted
    ? "pending"
    : CONFIRMED_AMBULANCE_STATUSES.has(String(ambulanceRequest?.status || "").toUpperCase())
      ? "completed"
      : ambulanceStatusRaw === "Failed" || retryableAmbulanceRequest
        ? "unavailable"
        : activeAmbulanceRequest
          ? "processing"
          : "pending";

  const progressSteps = [
    {
      title: "Emergency report registered",
      state: reportState,
      detail:
        reportState === "completed"
          ? `Report ${activeEmergencyData?.reportId || ""} stored in database`
          : reportState === "failed"
            ? "Not registered with server yet"
            : "Registering report with backend"
    },
    {
      title: "Incident location obtained",
      state: locationState,
      detail: hasLocation
        ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
        : "Waiting for GPS or manual location"
    },
    {
      title: "Severity assessment",
      state: severityState,
      detail: severityAssessment
        ? `${severityAssessment.severity} (${severityAssessment.score || 45}/100) · Rule-based triage`
        : "Pending registration"
    },
    {
      title: "Nearby hospitals",
      state: nearbyHospitalsState,
      detail:
        eligibleHospitalCount > 0
          ? `${eligibleHospitalCount} eligible registered hospital${eligibleHospitalCount === 1 ? "" : "s"} found`
          : nearbyHospitalsState === "unavailable"
            ? "No eligible registered hospitals found"
            : "Searching registered hospitals & OpenStreetMap"
    },
    {
      title: "Selected hospital",
      state: selectedHospitalState,
      detail: selectedHospital?.name
        ? `${selectedHospital.name} selected automatically`
        : selectedHospitalState === "unavailable"
          ? "No eligible hospital could be selected"
          : "Evaluating highest-ranked eligible hospital"
    },
    {
      title: "Hospital notification",
      state: hospitalNotifState,
      detail:
        hospitalNotifState === "completed"
          ? hospitalConfirmedReceipt
            ? "Hospital portal confirmed receipt"
            : "Alert sent to hospital portal"
          : hospitalNotifState === "unavailable"
            ? "Unavailable without selected hospital"
            : "Pending hospital dashboard confirmation"
    },
    {
      title: "Hospital response",
      state: hospitalResponseState,
      detail:
        hospitalResponse?.confirmed || hospitalResponse?.bedReserved
          ? `Accepted · ${String(hospitalResponse.reservedBedType || "bed").toUpperCase()} bed reserved`
          : hospitalResponse?.status === "Rejected"
            ? "Rejected; evaluating next eligible hospital"
            : hospitalSelected
              ? "Awaiting hospital acceptance"
              : "Unavailable"
    },
    {
      title: "Police station discovery",
      state: policeDiscoveryState,
      detail:
        policeDiscoveryState === "completed"
          ? `${displayedPoliceStations.length} nearby station${displayedPoliceStations.length === 1 ? "" : "s"} identified`
          : policeDiscoveryState === "unavailable"
            ? "Station discovery temporarily unavailable"
            : "Searching nearby police stations"
    },
    {
      title: "Police notification",
      state: policeNotifState,
      detail:
        policeDeliveryStatus === "Sent"
          ? "Internal police dashboard confirmed receipt"
          : policeNotifStatus === "NOTIFICATION_SENT"
            ? "Internal alert sent to police portal"
            : "Pending police portal receipt"
    },
    {
      title: "Police acknowledgement",
      state: policeAckState,
      detail:
        policeAckState === "completed"
          ? "Police officer acknowledged alert"
          : "Awaiting officer acknowledgement"
    },
    {
      title: "Police assignment",
      state: policeAssignState,
      detail: coordination?.police?.assignedUnit?.unitId
        ? `Unit ${coordination.police.assignedUnit.unitId} assigned`
        : "No police unit assigned yet"
    },
    {
      title: "Ambulance request",
      state: ambulanceRequestState,
      detail: ambulanceRequest?.requestId
        ? `Request ${ambulanceRequest.requestId} (${ambulanceRequest.status})`
        : ambulanceError ||
          (ambulanceRequestState === "unavailable"
            ? "No registered ambulance available"
            : hospitalSelected
              ? "Ready to request ambulance"
              : "Available after hospital selection")
    },
    {
      title: "Ambulance assignment",
      state: ambulanceAssignState,
      detail:
        ambulanceAssignState === "completed"
          ? `Confirmed${ambulanceRequest?.vehicleNumber ? ` · ${ambulanceRequest.vehicleNumber}` : ""}`
          : ambulanceAssignState === "unavailable"
            ? "No ambulance unit assigned"
            : activeAmbulanceRequest
              ? "Awaiting ambulance unit acceptance"
              : "Not yet requested"
    }
  ];

  const policeLocation = coordination?.police?.unitLocation;
  const ambulanceUnit = coordination?.emergency?.assignedAmbulance;
  const liveAmbulanceLocation = ambulanceUnit?.currentLocation;
  const trackingAmbulance =
    liveAmbulanceLocation?.lat != null &&
    liveAmbulanceLocation?.lng != null &&
    ambulanceUnit?.lastLocationUpdate &&
    nowMs - new Date(ambulanceUnit.lastLocationUpdate).getTime() < 5 * 60 * 1000
      ? {
          type: "ambulance",
          label: `Ambulance${ambulanceUnit.vehicleNumber ? ` ${ambulanceUnit.vehicleNumber}` : ""}`,
          status: ambulanceUnit.status || ambulanceStatusRaw || "Location received",
          latitude: Number(liveAmbulanceLocation.lat),
          longitude: Number(liveAmbulanceLocation.lng),
          isSimulated: Boolean(ambulanceUnit.isSimulated)
        }
      : null;
  const trackingPolice =
    policeLocation?.latitude != null &&
    policeLocation?.longitude != null &&
    nowMs - new Date(policeLocation.updatedAt).getTime() < 5 * 60 * 1000
      ? {
          type: "police",
          label: "Police response unit",
          status: coordination?.police?.notificationStatus || "Location received",
          latitude: Number(policeLocation.latitude),
          longitude: Number(policeLocation.longitude),
          isSimulated: Boolean(policeLocation.isSimulated)
        }
      : null;

  const selectedHospitalLat = Number(
    selectedHospital?.location?.lat ?? selectedHospital?.location?.latitude
  );
  const selectedHospitalLng = Number(
    selectedHospital?.location?.lng ?? selectedHospital?.location?.longitude
  );
  const mapHospital =
    selectedHospital &&
    isValidCoordinate(selectedHospitalLat, -90, 90) &&
    isValidCoordinate(selectedHospitalLng, -180, 180)
      ? {
          type: "hospital",
          label: selectedHospital.name || "Selected Hospital",
          status: hospitalResponse?.confirmed ? "Accepted" : "Selected Automatically",
          latitude: selectedHospitalLat,
          longitude: selectedHospitalLng
        }
      : null;

  const selectedHospitalAddress =
    selectedHospital?.address ||
    selectedHospital?.location?.address ||
    selectedHospital?.city ||
    "Address unavailable";

  return (
    <section className="page-section emergency-progress-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">EMERGENCY COORDINATION</span>
          <h1>{isPersisted ? "SOS Response Progress" : "Emergency SOS"}</h1>
          <p>
            Automated hospital selection, internal responder notifications, and ambulance dispatch.
          </p>
        </div>
        <a className="emergency-call-button" href="tel:112">
          <Phone size={18} />
          Call official emergency services (112)
        </a>
      </div>

      {simulationMode && (
        <div className="simulation-banner" role="status">
          <ShieldAlert size={18} />
          <span>
            <strong>Simulation Mode Active:</strong> Simulated local hospital and responder records
            are enabled for academic evaluation and do not represent live real-world availability.
          </span>
        </div>
      )}

      {flow?.phase === "location-required" && (
        <div className="emergency-fallback-card" role="alert">
          <div className="emergency-fallback-heading">
            <MapPin size={22} />
            <div>
              <strong>We could not capture GPS location</strong>
              <p>{flow.error || "Enter the incident address or coordinates to continue."}</p>
            </div>
          </div>
          <form onSubmit={submitManualLocation} className="emergency-fallback-form">
            <label htmlFor="manual-emergency-location">Incident address or coordinates</label>
            <input
              id="manual-emergency-location"
              value={locationText}
              onChange={(event) => setLocationText(event.target.value)}
              placeholder="Address or latitude, longitude"
              autoComplete="street-address"
            />
            {locationError && (
              <p className="emergency-inline-error" role="alert">
                {locationError}
              </p>
            )}
            <div className="emergency-progress-actions">
              <button
                className="primary-button"
                type="submit"
                disabled={resolvingLocation || submitting}
              >
                {resolvingLocation || submitting ? "Registering..." : "Use this location"}
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={onRetryLocation}
                disabled={submitting}
              >
                <RefreshCw size={16} /> Retry GPS
              </button>
            </div>
          </form>
        </div>
      )}

      {flow?.phase === "registration-failed" && (
        <div className="emergency-fallback-card" role="alert">
          <strong>Emergency report registration failed</strong>
          <p>{flow.error || "The report has not been confirmed by the server."}</p>
          {hasLocation && (
            <button
              className="primary-button"
              type="button"
              onClick={onRetryRegistration}
              disabled={submitting}
            >
              <RefreshCw size={16} /> Retry registration
            </button>
          )}
        </div>
      )}

      {emergency && !isPersisted && (
        <div className="emergency-offline-warning" role="alert">
          <ShieldAlert size={20} />
          <div>
            <strong>This report was not registered with the server.</strong>
            <p>
              {emergency.persistenceError ||
                "Dashboard notifications and dispatch were not started."}
            </p>
            <button
              className="secondary-button"
              type="button"
              onClick={onRetryRegistration}
              disabled={submitting}
            >
              <RefreshCw size={16} /> Retry registration
            </button>
          </div>
        </div>
      )}

      {/* Emergency Information Card */}
      <div className="sos-info-card">
        <div className="sos-info-header">
          <div className="emergency-progress-icon">
            <Siren size={24} />
          </div>
          <div>
            <span className="eyebrow">INCIDENT SUMMARY</span>
            <h2>
              {isPersisted ? "Emergency Report Registered" : "Emergency Report Initialization"}
            </h2>
          </div>
          <span
            className={`sos-status-pill ${String(
              activeEmergencyData?.status || "pending"
            ).toLowerCase()}`}
          >
            {String(activeEmergencyData?.status || "pending").replace("_", " ").toUpperCase()}
          </span>
        </div>

        <div className="sos-info-grid">
          <div className="sos-info-item">
            <span>Emergency Report ID</span>
            <strong className="mono-id">
              {activeEmergencyData?.reportId || flow?.reportId || "Generating..."}
            </strong>
          </div>
          <div className="sos-info-item">
            <span>Incident Location</span>
            <strong>
              {activeEmergencyData?.location?.address ||
                emergency?.locationText ||
                (hasLocation ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}` : "Pending GPS")}
            </strong>
            {hasLocation && (
              <small>
                {latitude.toFixed(6)}, {longitude.toFixed(6)}
              </small>
            )}
          </div>
          <div className="sos-info-item">
            <span>Date & Time</span>
            <strong>
              {formatTimestamp(activeEmergencyData?.createdAt || emergency?.timestamp)}
            </strong>
          </div>
          <div className="sos-info-item">
            <span>Preliminary Severity</span>
            <strong
              className={`severity-text ${String(
                severityAssessment?.severity || activeEmergencyData?.severity || "moderate"
              ).toLowerCase()}`}
            >
              {severityAssessment?.severity || activeEmergencyData?.severity || "Pending"}
              {severityAssessment?.score ? ` (${severityAssessment.score}/100)` : ""}
            </strong>
            <small>
              {severityAssessment?.disclaimer ||
                "Rule-based preliminary triage support only (not a trained ML model)."}
            </small>
          </div>
        </div>
      </div>

      {/* 13 Coordination Progress Cards */}
      <div className="sos-section-card">
        <div className="sos-section-head">
          <div>
            <span className="eyebrow">LIVE WORKFLOW TRACKER</span>
            <h2>Coordination Progress</h2>
          </div>
          {(coordinationError || notificationError) && (
            <span className="emergency-inline-error">
              {coordinationError || notificationError}
            </span>
          )}
        </div>

        <div className="sos-progress-cards-grid">
          {progressSteps.map((step) => {
            const Icon = getStepIcon(step.state);
            return (
              <div className={`sos-progress-card state-${step.state}`} key={step.title}>
                <div className="sos-progress-card-top">
                  <Icon size={18} className={step.state === "processing" ? "spin" : ""} />
                  <span className={`sos-step-badge state-${step.state}`}>
                    {getStepBadgeLabel(step.state)}
                  </span>
                </div>
                <h3>{step.title}</h3>
                <p>{step.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Automatically Selected Hospital Section */}
      {isPersisted && (
        <div className="sos-section-card">
          <div className="sos-section-head">
            <div>
              <span className="eyebrow">AUTOMATIC HOSPITAL ASSIGNMENT</span>
              <h2>Selected Receiving Hospital</h2>
            </div>
            {selectedHospital && (
              <span
                className={`sos-step-badge state-${
                  hospitalResponse?.confirmed
                    ? "completed"
                    : hospitalResponse?.status === "Rejected"
                      ? "failed"
                      : "processing"
                }`}
              >
                {hospitalResponse?.confirmed
                  ? "Hospital Accepted"
                  : hospitalResponse?.status === "Rejected"
                    ? "Rejected · Failover"
                    : "Awaiting Acceptance"}
              </span>
            )}
          </div>

          {selectedHospital ? (
            <div className="sos-selected-hospital-panel">
              <div className="sos-selected-hospital-top">
                <div className="sos-hospital-avatar">
                  <Hospital size={24} />
                </div>
                <div className="sos-selected-hospital-meta">
                  <div className="sos-selected-title-row">
                    <h3>{selectedHospital.name}</h3>
                    {(selectedHospital.isDemoData ||
                      selectedHospital.availabilityMode === "demo") && (
                      <span className="sim-pill">Simulation Mode Record</span>
                    )}
                  </div>
                  <p className="sos-hospital-address">
                    <MapPin size={14} /> {selectedHospitalAddress}
                  </p>
                  {selectedHospital.distanceKm != null && (
                    <span className="sos-distance-tag">
                      {formatDistance(selectedHospital.distanceKm)} from incident
                    </span>
                  )}
                </div>
              </div>

              <div className="sos-hospital-metrics-row">
                <div>
                  <span>Notification</span>
                  <strong>
                    {hospitalConfirmedReceipt
                      ? "Portal Confirmed Receipt"
                      : "Alert Sent"}
                  </strong>
                </div>
                <div>
                  <span>Hospital Response</span>
                  <strong>{hospitalResponse?.status || "Request Sent"}</strong>
                </div>
                <div>
                  <span>Bed Confirmation</span>
                  <strong>
                    {hospitalResponse?.bedReserved
                      ? `Confirmed (${String(hospitalResponse.reservedBedType || "ICU").toUpperCase()})`
                      : "Pending hospital action"}
                  </strong>
                </div>
                <div>
                  <span>Capacity Data</span>
                  <strong>
                    {selectedHospital.icuBeds?.available != null
                      ? `${selectedHospital.icuBeds.available} ICU · ${selectedHospital.generalBeds?.available ?? 0} Gen`
                      : "Unspecified"}
                  </strong>
                </div>
              </div>

              <p className="sos-selection-reason">
                {coordination?.hospitalSelection?.reason ||
                  "Selected automatically based on eligibility, facility capabilities, and distance."}
              </p>

              {hospitalResponse?.rejectedReason && (
                <p className="emergency-inline-error" role="alert">
                  Hospital response note: {hospitalResponse.rejectedReason}
                </p>
              )}
            </div>
          ) : backendHospitalStatus === "Failed" ? (
            <div className="sos-unavailable-box" role="status">
              <XCircle size={22} />
              <div>
                <strong>No eligible hospital available</strong>
                <p>
                  {coordinationEmergency?.coordination?.escalationReason ||
                    "No registered hospital with required emergency capacity could be automatically assigned within 50 km. Call 112 immediately for direct emergency assistance."}
                </p>
              </div>
            </div>
          ) : (
            <div className="sos-loading-box">
              <LoaderCircle size={20} className="spin" />
              <span>Evaluating nearby registered hospitals automatically...</span>
            </div>
          )}
        </div>
      )}

      {/* Nearby Discovered Hospitals Cards */}
      {hasLocation && (
        <div className="sos-section-card">
          <div className="sos-section-head">
            <div>
              <span className="eyebrow">HOSPITAL DISCOVERY</span>
              <h2>Nearby Hospitals</h2>
            </div>
            <span className="sos-count-badge">
              {mergedHospitalCards.length} discovered
            </span>
          </div>

          {mergedHospitalCards.length > 0 ? (
            <div className="sos-hospital-cards-grid">
              {mergedHospitalCards.slice(0, 8).map((hospital) => (
                <article
                  key={hospital.id}
                  className={`sos-hospital-card ${
                    hospital.isSelected ? "is-selected" : ""
                  }`}
                >
                  <div className="sos-hospital-card-head">
                    <div className="sos-hospital-card-title">
                      <Hospital size={18} />
                      <h3>{hospital.name}</h3>
                    </div>
                    <span
                      className={`sos-selection-badge ${
                        hospital.isSelected
                          ? "selected"
                          : hospital.selectionStatus === "Eligible"
                            ? "eligible"
                            : "muted"
                      }`}
                    >
                      {hospital.isSelected ? "Selected Automatically" : hospital.selectionStatus}
                    </span>
                  </div>

                  <p className="sos-hospital-card-addr">
                    <MapPin size={13} />
                    <span>
                      {hospital.address}
                      {hospital.city ? `, ${hospital.city}` : ""}
                    </span>
                  </p>

                  <div className="sos-hospital-card-stats">
                    <span>
                      <Clock3 size={13} /> {formatDistance(hospital.distanceKm)}
                    </span>
                    {hospital.emergencyScore != null && (
                      <span>
                        <Activity size={13} /> Score {hospital.emergencyScore}
                      </span>
                    )}
                    {hospital.isSimulated && (
                      <span className="sim-pill">Simulation Mode</span>
                    )}
                  </div>

                  <div className="sos-facility-chips">
                    <span className={hospital.facilities?.emergency ? "chip-on" : "chip-off"}>
                      <Siren size={12} /> Emergency:{" "}
                      {hospital.facilities?.emergency == null
                        ? "N/A"
                        : hospital.facilities.emergency
                          ? "Yes"
                          : "No"}
                    </span>
                    <span className={hospital.facilities?.icu ? "chip-on" : "chip-off"}>
                      <HeartPulse size={12} /> ICU:{" "}
                      {hospital.facilities?.icu == null
                        ? "N/A"
                        : hospital.facilities.icu
                          ? "Yes"
                          : "No"}
                    </span>
                    <span className={hospital.facilities?.traumaCare ? "chip-on" : "chip-off"}>
                      <ShieldCheck size={12} /> Trauma:{" "}
                      {hospital.facilities?.traumaCare == null
                        ? "N/A"
                        : hospital.facilities.traumaCare
                          ? "Yes"
                          : "No"}
                    </span>
                    <span className={hospital.facilities?.ambulance ? "chip-on" : "chip-off"}>
                      <Ambulance size={12} /> Ambulance:{" "}
                      {hospital.facilities?.ambulance == null
                        ? "N/A"
                        : hospital.facilities.ambulance
                          ? "Yes"
                          : "No"}
                    </span>
                  </div>

                  {(hospital.icuAvailable != null || hospital.generalAvailable != null) && (
                    <div className="sos-capacity-row">
                      <BedDouble size={14} />
                      <span>
                        Capacity: {hospital.icuAvailable ?? 0} ICU ·{" "}
                        {hospital.generalAvailable ?? 0} General beds
                      </span>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : hospitalDiscovery.state === "done" || hospitalDiscovery.state === "failed" ? (
            <div className="sos-unavailable-box">
              <Hospital size={20} />
              <div>
                <strong>No nearby hospitals found</strong>
                <p>
                  {hospitalDiscovery.error ||
                    "No hospitals were returned within the search radius."}
                </p>
              </div>
            </div>
          ) : (
            <div className="sos-loading-box">
              <LoaderCircle size={18} className="spin" />
              <span>Discovering nearby hospitals...</span>
            </div>
          )}
        </div>
      )}

      {/* Ambulance Request Section */}
      <div className="sos-section-card sos-ambulance-panel">
        <div className="sos-section-head">
          <div>
            <span className="eyebrow">AMBULANCE DISPATCH</span>
            <h2>Request Emergency Ambulance</h2>
          </div>
          {ambulanceRequest?.requestId && (
            <span
              className={`sos-step-badge state-${
                retryableAmbulanceRequest
                  ? "unavailable"
                  : ambulanceAssignState === "completed"
                    ? "completed"
                    : "processing"
              }`}
            >
              {ambulanceRequest.status}
            </span>
          )}
        </div>

        <p className="sos-ambulance-help">
          {ambulanceRequest?.requestId
            ? `Active request ${ambulanceRequest.requestId} linked to ${selectedHospital?.name || "selected hospital"}.`
            : hospitalSelected
              ? `Ready to dispatch an ambulance for ${selectedHospital?.name || "the selected hospital"}.`
              : "Ambulance dispatch becomes available once an eligible hospital is automatically selected."}
        </p>

        {!currentUser && isPersisted && hospitalSelected && (
          <div className="sos-auth-prompt" role="status">
            <span>Sign in to your citizen account to submit and track an ambulance request.</span>
            {typeof onSignIn === "function" && (
              <button type="button" className="secondary-button" onClick={onSignIn}>
                Sign in
              </button>
            )}
          </div>
        )}

        {ambulanceError && (
          <div className="emergency-inline-error" role="alert">
            {ambulanceError}
          </div>
        )}

        <div className="emergency-progress-actions">
          {hasLocation && (
            <button
              className="primary-button sos-request-amb-btn"
              type="button"
              onClick={requestAmbulance}
              disabled={!isPersisted || !hospitalSelected || requestingAmbulance}
            >
              <Ambulance size={18} />
              {requestingAmbulance
                ? "Requesting Ambulance..."
                : activeAmbulanceRequest
                  ? "Open Ambulance Tracking"
                  : retryableAmbulanceRequest
                    ? "Retry Request Ambulance"
                    : hospitalSelected
                      ? "Request Ambulance"
                      : "Waiting for Hospital Selection"}
            </button>
          )}
          {ambulanceRequest?.requestId && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => onViewTracking(ambulanceRequest)}
            >
              <MapPin size={17} /> View Ambulance Tracking
            </button>
          )}
          <button className="secondary-button" type="button" onClick={onStartNewEmergency}>
            Start Another Report
          </button>
        </div>
      </div>

      {/* Combined Response Map */}
      {isPersisted && hasLocation && (
        <div className="sos-section-card">
          <div className="sos-section-head">
            <div>
              <span className="eyebrow">LIVE INCIDENT MAP</span>
              <h2>Incident & Response Map</h2>
            </div>
          </div>
          <p className="sos-map-caption">
            Responder markers appear only when authorized units share valid GPS coordinates.
          </p>
          <EmergencyResponseMap
            accident={{
              type: "incident",
              label: "Emergency location",
              status: "Incident reported",
              latitude,
              longitude
            }}
            hospital={mapHospital}
            ambulance={trackingAmbulance}
            police={trackingPolice}
          />
        </div>
      )}

      {/* Nearby Police Stations */}
      {hasLocation && (
        <div className="sos-section-card">
          <div className="sos-section-head">
            <div>
              <span className="eyebrow">POLICE DISCOVERY</span>
              <h2>Nearest Police Stations</h2>
            </div>
            <span className="sos-count-badge">
              {displayedPoliceStations.length} identified
            </span>
          </div>

          {displayedPoliceStations.length > 0 ? (
            <ul className="sos-station-list">
              {displayedPoliceStations.slice(0, 5).map((station, index) => (
                <li key={station.id || station.sourceId || `${station.name}-${index}`}>
                  <div>
                    <strong>{station.name || "Name unavailable"}</strong>
                    {(station.isDemoData || station.source === "demo_simulation") && (
                      <span className="sim-pill">Simulation Mode</span>
                    )}
                    <small>{station.address || "Address information unavailable"}</small>
                    {station.contact?.phone && <small>{station.contact.phone}</small>}
                  </div>
                  <span className="sos-distance-tag">
                    {formatDistance(station.distanceKm ?? station.distance)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="sos-unavailable-box">
              <ShieldAlert size={20} />
              <div>
                <strong>Police station discovery unavailable</strong>
                <p>{policeDiscoveryDetailMessage(policeDiscoveryState, policeDiscovery.error)}</p>
              </div>
            </div>
          )}

          <p className="emergency-internal-notice">
            Police alerts are internal application notifications only. No external police dispatch
            service has been contacted automatically.
          </p>
        </div>
      )}
    </section>
  );
}

function policeDiscoveryDetailMessage(state, fallbackError) {
  if (state === "processing") return "Searching for nearby police stations...";
  return (
    fallbackError ||
    "Station data is temporarily unavailable from external map providers and no registered stations are within radius."
  );
}

export default EmergencyProgress;
