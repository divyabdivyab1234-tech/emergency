import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Truck,
  Navigation,
  MapPin,
  Hospital,
  AlertTriangle,
  Radio,
  Play,
  Square,
  LocateFixed,
  RefreshCw,
  CheckCircle2,
  Clock,
  Droplets,
  Compass,
  Gauge
} from "lucide-react";
import DispatchChat from "./DispatchChat";
import { acceptAmbulanceRequest, getAmbulanceRequests } from "../services/ambulanceService";
import {
  calculateDistanceKm,
  createResponderSocket,
  estimateEtaMinutes,
  formatCoords,
  normalizeEmergencyAlert,
  responderFetch
} from "../utils/responderUtils";

const TRIP_STEPS = [
  { label: "Available", emergencyStatus: "Available", sub: "Unit ready for dispatch" },
  { label: "En Route", emergencyStatus: "en_route", sub: "Heading to accident scene" },
  { label: "Arrived at Scene", emergencyStatus: "en_route", sub: "Stabilizing patient on site" },
  {
    label: "Patient Delivered",
    emergencyStatus: "hospital_admitted",
    sub: "Handed over to ER team"
  }
];

const DRIVER_QUICK_REPLIES = [
  "En route — 5 mins away from accident scene",
  "Siren active, navigating traffic toward you",
  "Arrived at scene, locating witness & patient",
  "Patient onboard, heading to target hospital ER"
];

const mapBackendStatusToTrip = (backendStatus) => {
  switch (backendStatus) {
    case "EnRoute":
    case "Dispatched":
      return "En Route";
    case "Busy":
      return "Arrived at Scene";
    case "Available":
    default:
      return "Available";
  }
};

const computeHeadingDeg = (lat1, lng1, lat2, lng2) => {
  const y = Math.sin(((lng2 - lng1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lng2 - lng1) * Math.PI) / 180);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return Math.round((brng + 360) % 360);
};

export default function AmbulanceDashboard({ currentUser }) {
  const [ambulances, setAmbulances] = useState([]);
  const [selectedAmbulanceId, setSelectedAmbulanceId] = useState("");
  const [emergencies, setEmergencies] = useState([]);
  const [ambulanceRequests, setAmbulanceRequests] = useState([]);
  const [selectedEmergencyId, setSelectedEmergencyId] = useState("");

  const [tripStatus, setTripStatus] = useState("Available");
  const [gps, setGps] = useState({
    lat: null,
    lng: null,
    speed: null,
    heading: null,
    lastBroadcast: ""
  });

  const [gpsMode, setGpsMode] = useState("idle"); // "idle" | "live" | "sim"
  const [socketConnected, setSocketConnected] = useState(false);
  const [socketInstance, setSocketInstance] = useState(null);
  const [loading, setLoading] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [feedback, setFeedback] = useState({ type: "", text: "" });

  const watchIdRef = useRef(null);
  const simTimerRef = useRef(null);
  const simTickRef = useRef(0);
  const gpsRef = useRef(gps);
  const socketRef = useRef(null);
  const ambulancesRef = useRef([]);
  const driverNameRef = useRef(currentUser?.name || "Ambulance Driver");
  const gpsSyncErrorRef = useRef(false);
  const simContextRef = useRef({
    tripStatus: "Available",
    targetHospital: null,
    activeEmergency: null,
    broadcastLocation: null
  });

  useEffect(() => {
    gpsRef.current = gps;
  }, [gps]);

  const selectedAmbulance = useMemo(
    () => ambulances.find((a) => a._id === selectedAmbulanceId) || null,
    [ambulances, selectedAmbulanceId]
  );

  useEffect(() => {
    ambulancesRef.current = ambulances;
  }, [ambulances]);

  useEffect(() => {
    driverNameRef.current =
      selectedAmbulance?.driverName || currentUser?.name || "Ambulance Driver";
  }, [currentUser?.name, selectedAmbulance?.driverName]);

  const activeEmergency = useMemo(() => {
    const matched = emergencies.find((e) => e.id === selectedEmergencyId);
    if (matched) return matched;
    if (selectedAmbulance?.currentEmergency) {
      return normalizeEmergencyAlert(selectedAmbulance.currentEmergency, gps);
    }
    return null;
  }, [emergencies, gps, selectedAmbulance, selectedEmergencyId]);

  const activeRequest = useMemo(() => {
    return (
      ambulanceRequests.find(
        (r) =>
          r.status !== "COMPLETED" &&
          ((activeEmergency?.id && String(r.emergencyId) === String(activeEmergency.id)) ||
            (selectedAmbulance?.vehicleNumber &&
              (r.ambulanceId === selectedAmbulance.vehicleNumber ||
                r.vehicleNumber === selectedAmbulance.vehicleNumber)))
      ) || null
    );
  }, [activeEmergency?.id, ambulanceRequests, selectedAmbulance?.vehicleNumber]);

  const targetHospital = useMemo(() => {
    if (activeEmergency?.assignedHospital?.name) return activeEmergency.assignedHospital;
    if (activeRequest?.hospitalName) {
      return {
        name: activeRequest.hospitalName,
        location: {
          address: activeRequest.hospitalName,
          lat: activeRequest.hospitalLatitude,
          lng: activeRequest.hospitalLongitude
        }
      };
    }
    if (selectedAmbulance?.hospital?.name) return selectedAmbulance.hospital;
    return null;
  }, [activeEmergency, activeRequest, selectedAmbulance]);

  const showFeedback = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev.text === text ? { type: "", text: "" } : prev));
    }, 4500);
  };

  const loadFleetData = useCallback(async () => {
    setLoading(true);
    try {
      const [ambRes, emgRes, reqRes] = await Promise.all([
        responderFetch("/api/responder/ambulances"),
        responderFetch("/api/responder/emergencies"),
        getAmbulanceRequests()
      ]);

      const fetchedAmbulances = ambRes.ambulances || [];
      setAmbulances(fetchedAmbulances);
      setAmbulanceRequests(reqRes.requests || []);

      let chosen = fetchedAmbulances.find((a) => a._id === selectedAmbulanceId);
      if (!chosen && fetchedAmbulances.length > 0) {
        if (currentUser?.name) {
          chosen = fetchedAmbulances.find((a) =>
            a.driverName.toLowerCase().includes(currentUser.name.toLowerCase())
          );
        }
        if (!chosen) {
          chosen =
            fetchedAmbulances.find((a) => a.status === "EnRoute" || a.status === "Dispatched") ||
            fetchedAmbulances.find(
              (a) => a.status === "Available" && a.availabilitySource === "staff_reported"
            );
        }
        if (chosen) {
          setSelectedAmbulanceId(chosen._id);
        }
      }

      if (chosen) {
        setTripStatus(mapBackendStatusToTrip(chosen.status));
        if (
          Number.isFinite(chosen.currentLocation?.lat) &&
          Number.isFinite(chosen.currentLocation?.lng)
        ) {
          setGps((prev) => ({
            ...prev,
            lat: chosen.currentLocation.lat,
            lng: chosen.currentLocation.lng
          }));
        } else {
          setGps((prev) => ({ ...prev, lat: null, lng: null, speed: null, heading: null }));
        }
      }

      const refLoc = chosen?.currentLocation || null;
      const normalizedEmergencies = (emgRes.emergencies || []).map((emg) =>
        normalizeEmergencyAlert(emg, refLoc)
      );
      setEmergencies(normalizedEmergencies);

      if (!selectedEmergencyId && normalizedEmergencies.length > 0) {
        const linkedId =
          chosen?.currentEmergency?._id ||
          normalizedEmergencies.find((e) => e.assignedAmbulance?._id === chosen?._id)?.id;
        if (linkedId) setSelectedEmergencyId(String(linkedId));
      }
    } catch (err) {
      showFeedback("error", err.message || "Could not fetch fleet data from server.");
    } finally {
      setLoading(false);
    }
  }, [currentUser?.name, selectedAmbulanceId, selectedEmergencyId]);

  useEffect(() => {
    loadFleetData();
  }, []);

  useEffect(() => {
    const socket = createResponderSocket();
    socketRef.current = socket;
    setSocketInstance(socket);

    const joinRooms = () => {
      setSocketConnected(true);
      socket.emit("join_room", {
        room: "ambulance_room",
        role: "ambulance",
        userName: driverNameRef.current
      });
    };

    if (socket.connected) joinRooms();
    socket.on("connect", joinRooms);
    socket.on("disconnect", () => setSocketConnected(false));

    const handleNewAlert = (rawAlert) => {
      const normalized = normalizeEmergencyAlert(rawAlert, gpsRef.current);
      setEmergencies((prev) => {
        if (prev.some((item) => item.id === normalized.id)) return prev;
        return [normalized, ...prev];
      });
      showFeedback("alert", `New SOS dispatched: ${normalized.incidentType}`);
    };

    const handleStatusUpdated = (payload) => {
      if (!payload?.emergencyId) return;
      setEmergencies((prev) =>
        prev.map((item) =>
          item.id === String(payload.emergencyId)
            ? {
                ...item,
                status: payload.status || item.status,
                assignedHospital: payload.hospitalName
                  ? { ...(item.assignedHospital || {}), name: payload.hospitalName }
                  : item.assignedHospital
              }
            : item
        )
      );
    };

    socket.on("new_sos_alert", handleNewAlert);
    socket.on("emergency_status_updated", handleStatusUpdated);
    const handleRequestCreated = (reqDoc) => {
      if (!reqDoc?.requestId) return;
      setAmbulanceRequests((prev) =>
        prev.some((r) => r.requestId === reqDoc.requestId) ? prev : [reqDoc, ...prev]
      );
      const assignedUnit = ambulancesRef.current.find(
        (unit) =>
          unit.vehicleNumber === reqDoc.vehicleNumber ||
          unit.vehicleNumber === reqDoc.ambulanceId ||
          unit._id === reqDoc.ambulanceId
      );
      if (reqDoc.status === "EN_ROUTE" && assignedUnit) {
        setSelectedAmbulanceId(assignedUnit._id);
        if (reqDoc.emergencyId) setSelectedEmergencyId(String(reqDoc.emergencyId));
        setTripStatus("En Route");
        setAmbulances((previous) =>
          previous.map((unit) =>
            unit._id === assignedUnit._id
              ? {
                  ...unit,
                  status: "EnRoute",
                  currentEmergency: reqDoc.emergencyId || unit.currentEmergency
                }
              : unit
          )
        );
        if (
          Number.isFinite(assignedUnit.currentLocation?.lat) &&
          Number.isFinite(assignedUnit.currentLocation?.lng)
        ) {
          setGps((previous) => ({
            ...previous,
            lat: assignedUnit.currentLocation.lat,
            lng: assignedUnit.currentLocation.lng
          }));
        }
        showFeedback(
          "alert",
          `Automatic dispatch assigned ${reqDoc.vehicleNumber || reqDoc.ambulanceId}.`
        );
      } else if (reqDoc.status === "REQUESTED") {
        showFeedback("alert", `New ambulance request ${reqDoc.requestId} (${reqDoc.hospitalName || "ER"}).`);
      }
    };
    const handleRequestUpdated = (reqDoc) => {
      if (!reqDoc?.requestId) return;
      setAmbulanceRequests((prev) => {
        const exists = prev.some((r) => r.requestId === reqDoc.requestId);
        return exists
          ? prev.map((r) => (r.requestId === reqDoc.requestId ? reqDoc : r))
          : [reqDoc, ...prev];
      });
    };
    socket.on("ambulance:request:created", handleRequestCreated);
    socket.on("ambulance:request:updated", handleRequestUpdated);

    return () => {
      socket.off("connect", joinRooms);
      socket.off("disconnect");
      socket.off("new_sos_alert", handleNewAlert);
      socket.off("emergency_status_updated", handleStatusUpdated);
      socket.off("ambulance:request:created", handleRequestCreated);
      socket.off("ambulance:request:updated", handleRequestUpdated);
      socket.disconnect();
    };
  }, []);

  const stopGpsStreams = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setGpsMode("idle");
  }, []);

  useEffect(() => {
    return () => stopGpsStreams();
  }, [stopGpsStreams]);

  const broadcastLocation = useCallback(
    async (nextLat, nextLng, speed = 42, heading = 0, persistToDb = false) => {
      const timestamp = new Date().toLocaleTimeString();
      setGps({ lat: nextLat, lng: nextLng, speed, heading, lastBroadcast: timestamp });

      if (socketRef.current) {
        socketRef.current.emit("update_location", {
          emergencyId: activeEmergency?.id || null,
          requestId: activeRequest?.requestId || null,
          ambulanceId: selectedAmbulance?._id || null,
          vehicleNumber: selectedAmbulance?.vehicleNumber || "",
          lat: nextLat,
          lng: nextLng,
          speed,
          heading,
          status: tripStatus
        });
      }

      if (persistToDb && selectedAmbulance?._id) {
        try {
          await responderFetch(`/api/responder/ambulance/${selectedAmbulance._id}/status`, {
            method: "PATCH",
            body: JSON.stringify({
              lat: nextLat,
              lng: nextLng,
              speed,
              heading,
              emergencyId: activeEmergency?.id
            })
          });
          gpsSyncErrorRef.current = false;
        } catch (error) {
          if (!gpsSyncErrorRef.current) {
            showFeedback("error", `GPS streamed, but server location sync failed: ${error.message}`);
            gpsSyncErrorRef.current = true;
          }
        }
      }
    },
    [
      activeEmergency?.id,
      activeRequest?.requestId,
      selectedAmbulance?._id,
      selectedAmbulance?.vehicleNumber,
      tripStatus
    ]
  );

  useEffect(() => {
    simContextRef.current = {
      tripStatus,
      targetHospital,
      activeEmergency,
      broadcastLocation
    };
  }, [tripStatus, targetHospital, activeEmergency, broadcastLocation]);

  const handleStartLiveGps = () => {
    if (!selectedAmbulance?._id) {
      showFeedback("error", "Select a registered ambulance before starting GPS.");
      return;
    }
    stopGpsStreams();
    if (!navigator.geolocation) {
      showFeedback("error", "Geolocation is not supported in this browser. Use Simulate Movement.");
      return;
    }

    setGpsMode("live");
    showFeedback("success", "Live browser GPS streaming started.");

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        const speedKmh = Number.isFinite(pos.coords.speed)
          ? Math.round(pos.coords.speed * 3.6)
          : null;
        const headingDeg = pos.coords.heading ? Math.round(pos.coords.heading) : 0;
        if (simContextRef.current.broadcastLocation) {
          simContextRef.current.broadcastLocation(nextLat, nextLng, speedKmh, headingDeg, true);
        }
      },
      (err) => {
        stopGpsStreams();
        showFeedback("error", `Live GPS unavailable (${err.message}). Verify device location permissions.`);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  };

  const handleToggleSimulation = () => {
    if (gpsMode === "sim") {
      stopGpsStreams();
      showFeedback("success", "Simulated GPS stream paused.");
      return;
    }

    if (
      !selectedAmbulance?._id ||
      !activeEmergency ||
      !Number.isFinite(gpsRef.current.lat) ||
      !Number.isFinite(gpsRef.current.lng)
    ) {
      showFeedback(
        "error",
        "Simulation needs a registered ambulance, an active emergency, and a known starting GPS position."
      );
      return;
    }

    stopGpsStreams();
    setGpsMode("sim");
    simTickRef.current = 0;
    showFeedback("success", "Simulated GPS movement active — streaming to Admin & Witness.");

    simTimerRef.current = setInterval(() => {
      simTickRef.current += 1;
      const cur = gpsRef.current;
      const {
        tripStatus: latestTripStatus,
        targetHospital: latestHospital,
        activeEmergency: latestEmergency,
        broadcastLocation: latestBroadcast
      } = simContextRef.current;

      const targetCoords =
        latestTripStatus === "Arrived at Scene" && latestHospital?.location
          ? latestHospital.location
          : latestEmergency?.location;
      if (!targetCoords || !Number.isFinite(cur.lat) || !Number.isFinite(cur.lng)) {
        stopGpsStreams();
        showFeedback("error", "Simulation stopped because a valid target or unit GPS position is unavailable.");
        return;
      }

      const dLat = Number(targetCoords.lat) - cur.lat;
      const dLng = Number(targetCoords.lng) - cur.lng;
      const dist = Math.hypot(dLat, dLng);

      let nextLat;
      let nextLng;
      if (dist > 0.0012) {
        const step = 0.0011;
        nextLat = Number((cur.lat + (dLat / dist) * step).toFixed(5));
        nextLng = Number((cur.lng + (dLng / dist) * step).toFixed(5));
      } else {
        // Gentle orbital patrol motion once at target so live movement remains visible
        const angle = (simTickRef.current * 0.45) % (Math.PI * 2);
        nextLat = Number((Number(targetCoords.lat) + Math.sin(angle) * 0.0015).toFixed(5));
        nextLng = Number((Number(targetCoords.lng) + Math.cos(angle) * 0.0015).toFixed(5));
      }

      const heading = computeHeadingDeg(cur.lat, cur.lng, nextLat, nextLng);
      const speed = 38 + (simTickRef.current % 14);
      const persist = simTickRef.current % 2 === 0;
      if (latestBroadcast) {
        latestBroadcast(nextLat, nextLng, speed, heading, persist);
      }
    }, 1500);
  };

  const handleTripStatusChange = async (step) => {
    if (!selectedAmbulance?._id) {
      showFeedback("error", "Select a registered ambulance before updating dispatch status.");
      return;
    }
    if (step.label !== "Available" && !activeEmergency) {
      showFeedback("error", "An active emergency is required before starting a trip.");
      return;
    }

    setTripStatus(step.label);
    setUpdatingStatus(true);

    const distKm = activeEmergency && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)
      ? calculateDistanceKm(
          gps.lat,
          gps.lng,
          activeEmergency.location.lat,
          activeEmergency.location.lng
        )
      : null;
    const etaMins = estimateEtaMinutes(distKm);
    const etaLabel = etaMins !== null ? `${etaMins} mins` : null;

    try {
      if (selectedAmbulance?._id) {
        const res = await responderFetch(
          `/api/responder/ambulance/${selectedAmbulance._id}/status`,
          {
            method: "PATCH",
            body: JSON.stringify({
              status: step.label,
              lat: gps.lat,
              lng: gps.lng,
              speed: gps.speed,
              heading: gps.heading,
              emergencyId: activeEmergency?.id,
              eta: etaLabel
            })
          }
        );

        if (res.ambulance) {
          setAmbulances((prev) =>
            prev.map((a) => (a._id === res.ambulance._id ? res.ambulance : a))
          );
        }
      }

      if (socketRef.current) {
        socketRef.current.emit("status_change", {
          emergencyId: activeEmergency?.id || null,
          ambulanceId: selectedAmbulance._id,
          vehicleNumber: selectedAmbulance.vehicleNumber,
          status: step.emergencyStatus,
          tripStatus: step.label,
          hospitalName: targetHospital?.name || "",
          eta: etaLabel
        });
      }

      showFeedback("success", `Trip status updated to "${step.label}" and saved.`);
    } catch (err) {
      showFeedback("error", err.message || "Failed to update ambulance status.");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleAcceptDispatchRequest = async (reqDoc) => {
    if (!selectedAmbulance?._id) {
      showFeedback("error", "Select a registered ambulance before accepting this request.");
      return;
    }
    try {
      const res = await acceptAmbulanceRequest(reqDoc.requestId, {
        ambulanceId: selectedAmbulance._id,
        status: "EN_ROUTE"
      });
      setTripStatus("En Route");
      if (res.request?.emergencyId) {
        setSelectedEmergencyId(String(res.request.emergencyId));
      }
      await loadFleetData();
      showFeedback("success", `Accepted dispatch ${reqDoc.requestId} — En Route!`);
    } catch (err) {
      showFeedback("error", err.message || "Could not accept dispatch request.");
    }
  };

  const distanceToSceneKm = activeEmergency
    ? calculateDistanceKm(
        gps.lat,
        gps.lng,
        activeEmergency.location.lat,
        activeEmergency.location.lng
      )
    : null;
  const sceneEtaMins = estimateEtaMinutes(distanceToSceneKm);

  const handleSelectAmbulance = (ambId) => {
    setSelectedAmbulanceId(ambId);
    const chosen = ambulances.find((a) => a._id === ambId);
    if (chosen) {
      setTripStatus(mapBackendStatusToTrip(chosen.status));
      if (
        Number.isFinite(chosen.currentLocation?.lat) &&
        Number.isFinite(chosen.currentLocation?.lng)
      ) {
        setGps((prev) => ({
          ...prev,
          lat: chosen.currentLocation.lat,
          lng: chosen.currentLocation.lng
        }));
      } else {
        setGps((prev) => ({ ...prev, lat: null, lng: null, speed: null, heading: null }));
      }
      if (chosen.currentEmergency?._id) {
        setSelectedEmergencyId(String(chosen.currentEmergency._id));
      }
    }
  };

  return (
    <div className="responder-container">
      <div className="responder-header">
        <div>
          <span className="eyebrow">MEMBER 2 · AMBULANCE DRIVER PORTAL</span>
          <h2>Active Dispatch & Live GPS Telemetry</h2>
          <p>
            Stream real-time unit coordinates, manage rescue milestones, and message the scene
          </p>
        </div>

        <div className="responder-header-actions">
          <span className={`socket-pill ${socketConnected ? "online" : "offline"}`}>
            <Radio size={13} />
            {socketConnected ? "GPS Socket Live" : "Connecting..."}
          </span>

          <select
            className="responder-select"
            value={selectedAmbulanceId}
            onChange={(e) => handleSelectAmbulance(e.target.value)}
            disabled={ambulances.length === 0}
          >
            {ambulances.length === 0 ? (
              <option value="">No ambulance units registered</option>
            ) : (
              ambulances.map((amb) => (
                <option key={amb._id} value={amb._id}>
                  {amb.vehicleNumber} · {amb.driverName} ({amb.status})
                  {amb.availabilitySource === "sample" ? " · SAMPLE" : ""}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            className="admin-btn refresh-btn"
            onClick={loadFleetData}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "spin-icon" : ""} /> Sync Fleet
          </button>
        </div>
      </div>

      {feedback.text && (
        <div className={`responder-toast ${feedback.type || "success"}`}>
          {feedback.type === "error" ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Active Dispatch Summary + Live GPS Streaming Controls */}
      {ambulanceRequests.some((r) => r.status === "REQUESTED") && (
        <section className="content-card">
          <div className="card-heading">
            <div>
              <span className="eyebrow">WITNESS AMBULANCE REQUESTS</span>
              <h3>Pending Dispatch Queue</h3>
            </div>
          </div>
          <div className="pending-requests-strip">
            {ambulanceRequests
              .filter((r) => r.status === "REQUESTED")
              .map((reqDoc) => (
                <div key={reqDoc.requestId} className="pending-request-row">
                  <div>
                    <strong>
                      Request {reqDoc.requestId} → {reqDoc.hospitalName || "Selected Hospital"}
                    </strong>
                    <small>
                      Report {reqDoc.reportId} · Pickup ({reqDoc.accidentLatitude.toFixed(4)},{" "}
                      {reqDoc.accidentLongitude.toFixed(4)})
                    </small>
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => handleAcceptDispatchRequest(reqDoc)}
                  >
                    Accept & Go En Route
                  </button>
                </div>
              ))}
          </div>
        </section>
      )}

      <section className="ambulance-top-grid">
        <div className="content-card dispatch-brief-card">
          <div className="card-heading">
            <div>
              <span className="eyebrow">ASSIGNED INCIDENT</span>
              <h3>Active Dispatch Screen</h3>
            </div>
            <select
              className="responder-select compact"
              value={activeEmergency?.id || ""}
              onChange={(e) => setSelectedEmergencyId(e.target.value)}
              disabled={emergencies.length === 0}
            >
              {emergencies.length === 0 ? (
                <option value="">No active incidents</option>
              ) : (
                emergencies.map((emg) => (
                  <option key={emg.id} value={emg.id}>
                    {emg.incidentType} · {emg.location.address.split(",")[0]} ({emg.severity})
                  </option>
                ))
              )}
            </select>
          </div>

          {activeEmergency ? (
            <div className="dispatch-info-grid">
              <div className="dispatch-detail-box">
                <span className="detail-label">ACCIDENT LOCATION & GPS</span>
                <strong>{activeEmergency.location.address}</strong>
                <code>
                  <MapPin size={13} /> {formatCoords(activeEmergency.location)}
                </code>
              </div>

              <div className="dispatch-detail-box">
                <span className="detail-label">CRASH SEVERITY & PATIENT</span>
                <div className="severity-row">
                  <span className={`severity-tag ${activeEmergency.severity.toLowerCase()}`}>
                    {activeEmergency.severity}
                  </span>
                  <span className="blood-badge">
                    <Droplets size={13} /> {activeEmergency.bloodGroup}
                  </span>
                </div>
                <small>{activeEmergency.description}</small>
              </div>

              <div className="dispatch-detail-box">
                <span className="detail-label">TARGET HOSPITAL</span>
                <strong>
                  <Hospital size={14} /> {targetHospital?.name || "Awaiting ER assignment"}
                </strong>
                <small>
                  {targetHospital?.location?.address || "Hospital location unavailable"}
                  {targetHospital?.phone ? ` · ${targetHospital.phone}` : ""}
                </small>
              </div>

              <div className="dispatch-detail-box">
                <span className="detail-label">DISTANCE & LIVE ETA</span>
                <strong>
                  <Clock size={14} />{" "}
                  {sceneEtaMins !== null ? `Est. ${sceneEtaMins} mins` : "ETA unavailable"}
                </strong>
                <small>
                  {distanceToSceneKm !== null
                    ? `${distanceToSceneKm.toFixed(2)} km from current unit GPS`
                    : "Unit GPS is unavailable"}
                </small>
              </div>
            </div>
          ) : (
            <div className="dispatch-empty">
              No active emergency assigned. Waiting for an automatic dispatch.
            </div>
          )}

          {/* Trip Status Controls */}
          <div className="trip-controls-section">
            <div className="trip-controls-head">
              <span className="eyebrow">TRIP STATUS CONTROLS</span>
              <strong>Current Phase: {tripStatus}</strong>
            </div>

            <div className="trip-stepper-grid">
              {TRIP_STEPS.map((step, index) => {
                const isActive = tripStatus === step.label;
                return (
                  <button
                    key={step.label}
                    type="button"
                    disabled={updatingStatus}
                    className={`trip-step-btn ${isActive ? "active" : ""}`}
                    onClick={() => handleTripStatusChange(step)}
                  >
                    <span className="step-num">{index + 1}</span>
                    <div>
                      <strong>{step.label}</strong>
                      <small>{step.sub}</small>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live GPS Streaming Panel */}
        <div className="content-card gps-stream-card">
          <div className="card-heading">
            <div>
              <span className="eyebrow">REAL-TIME TELEMETRY</span>
              <h3>Live GPS Streaming</h3>
            </div>
            <span className={`gps-mode-pill ${gpsMode}`}>
              {gpsMode === "live"
                ? "LIVE GPS ON"
                : gpsMode === "sim"
                ? "SIMULATION ON"
                : "STANDBY"}
            </span>
          </div>

          <div className="gps-radar-box">
            <div className="radar-grid" />
            <div className="radar-node ambulance-node" title="Ambulance Position">
              <Truck size={18} />
              <span>{selectedAmbulance?.vehicleNumber || "No assigned unit"}</span>
            </div>
            {activeEmergency && (
              <div className="radar-node scene-node" title="Accident Scene">
                <MapPin size={16} />
                <span>Scene</span>
              </div>
            )}
            {targetHospital && (
              <div className="radar-node hospital-node" title="Target Hospital">
                <Hospital size={16} />
                <span>ER</span>
              </div>
            )}
          </div>

          <div className="gps-metrics-grid">
            <div className="gps-metric">
              <span>LATITUDE</span>
              <strong>{Number.isFinite(gps.lat) ? gps.lat.toFixed(5) : "No GPS fix"}</strong>
            </div>
            <div className="gps-metric">
              <span>LONGITUDE</span>
              <strong>{Number.isFinite(gps.lng) ? gps.lng.toFixed(5) : "No GPS fix"}</strong>
            </div>
            <div className="gps-metric">
              <span>
                <Gauge size={12} /> SPEED
              </span>
              <strong>{Number.isFinite(gps.speed) ? `${gps.speed} km/h` : "Unavailable"}</strong>
            </div>
            <div className="gps-metric">
              <span>
                <Compass size={12} /> HEADING
              </span>
              <strong>{Number.isFinite(gps.heading) ? `${gps.heading}°` : "Unavailable"}</strong>
            </div>
          </div>

          <div className="gps-actions-row">
            <button
              type="button"
              className={`gps-btn ${gpsMode === "live" ? "active-live" : ""}`}
              onClick={gpsMode === "live" ? stopGpsStreams : handleStartLiveGps}
            >
              {gpsMode === "live" ? <Square size={15} /> : <LocateFixed size={15} />}
              {gpsMode === "live" ? "Stop Live GPS" : "Start Live GPS"}
            </button>

            <button
              type="button"
              className={`gps-btn sim ${gpsMode === "sim" ? "active-sim" : ""}`}
              onClick={handleToggleSimulation}
            >
              {gpsMode === "sim" ? <Square size={15} /> : <Play size={15} />}
              {gpsMode === "sim" ? "Stop Simulation" : "Simulate Movement"}
            </button>
          </div>

          <p className="gps-footnote">
            <Navigation size={13} />
            {gps.lastBroadcast
              ? `Last emitted update_location at ${gps.lastBroadcast}`
              : "Broadcasts update_location via Socket.IO to Admin & Witness screens."}
          </p>
        </div>
      </section>

      {/* Real-Time Dispatch Chat */}
      <section>
        <DispatchChat
          socket={socketInstance}
          connected={socketConnected}
          room={activeEmergency ? `emergency_${activeEmergency.id}` : "ambulance_room"}
          senderName={
            selectedAmbulance
              ? `${selectedAmbulance.vehicleNumber} (${selectedAmbulance.driverName})`
              : currentUser?.name || "Ambulance Driver"
          }
          senderRole="ambulance"
          quickReplies={DRIVER_QUICK_REPLIES}
          title="Driver-to-Witness Live Dispatch Chat"
          subtitle="Send quick arrival & rescue updates directly to the witness at the scene"
          activeIncidentLabel={
            activeEmergency
              ? `${activeEmergency.incidentType} · ${activeEmergency.location.address}`
              : "Ambulance Fleet Channel"
          }
        />
      </section>
    </div>
  );
}
