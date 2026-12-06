import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Hospital,
  BedDouble,
  HeartPulse,
  MapPin,
  Clock,
  CheckCircle2,
  Plus,
  Minus,
  RefreshCw,
  Droplets,
  ShieldCheck,
  Radio,
  AlertTriangle,
  Phone
} from "lucide-react";
import DispatchChat from "./DispatchChat";
import { getAmbulanceRequests } from "../services/ambulanceService";
import {
  createResponderSocket,
  formatCoords,
  normalizeEmergencyAlert,
  responderFetch
} from "../utils/responderUtils";

const ER_QUICK_REPLIES = [
  "ICU bed & trauma team ready",
  "Blood bank notified for incoming patient",
  "ER bay cleared — bring straight to trauma desk",
  "Keep patient airway clear, ambulance is en route"
];

export default function HospitalDashboard({ currentUser }) {
  const [hospitals, setHospitals] = useState([]);
  const [selectedHospitalId, setSelectedHospitalId] = useState("");
  const [icuInput, setIcuInput] = useState({ available: 0, total: 0 });
  const [generalInput, setGeneralInput] = useState({ available: 0, total: 0 });
  const [hospitalStatus, setHospitalStatus] = useState("Online");

  const [alerts, setAlerts] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [ambulances, setAmbulances] = useState([]);
  const [selectedAlertId, setSelectedAlertId] = useState("");
  const [bedChoiceByAlert, setBedChoiceByAlert] = useState({});
  const [rejectDraftByAlert, setRejectDraftByAlert] = useState({});
  const [rejectingModalAlertId, setRejectingModalAlertId] = useState("");

  const [socketConnected, setSocketConnected] = useState(false);
  const [socketInstance, setSocketInstance] = useState(null);
  const [loading, setLoading] = useState(false);
  const [savingBeds, setSavingBeds] = useState(false);
  const [acceptingId, setAcceptingId] = useState("");
  const [rejectingId, setRejectingId] = useState("");
  const [feedback, setFeedback] = useState({ type: "", text: "" });

  const selectedHospitalRef = useRef(null);
  const userNameRef = useRef(currentUser?.name || "Hospital ER Staff");
  const loadResponderDataRef = useRef(null);

  const selectedHospital = useMemo(
    () => hospitals.find((h) => h._id === selectedHospitalId) || null,
    [hospitals, selectedHospitalId]
  );

  useEffect(() => {
    selectedHospitalRef.current = selectedHospital;
    userNameRef.current = currentUser?.name || selectedHospital?.name || "Hospital ER Staff";
  }, [currentUser?.name, selectedHospital]);

  const selectedAlert = useMemo(
    () => alerts.find((a) => a.id === selectedAlertId) || alerts[0] || null,
    [alerts, selectedAlertId]
  );

  const showFeedback = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev.text === text ? { type: "", text: "" } : prev));
    }, 4500);
  };

  const syncInputsFromHospital = useCallback((hospital) => {
    if (!hospital) return;
    setIcuInput({
      available: hospital.icuBeds?.available ?? 0,
      total: hospital.icuBeds?.total ?? 0
    });
    setGeneralInput({
      available: hospital.generalBeds?.available ?? 0,
      total: hospital.generalBeds?.total ?? 0
    });
    setHospitalStatus(hospital.status || "Online");
  }, []);

  const loadResponderData = useCallback(async () => {
    setLoading(true);
    try {
      const [hospRes, emgRes, ambRes, reqRes, notificationRes] = await Promise.all([
        responderFetch("/api/responder/hospitals"),
        responderFetch("/api/responder/emergencies"),
        responderFetch("/api/responder/ambulances").catch(() => ({ ambulances: [] })),
        getAmbulanceRequests().catch(() => ({ requests: [] })),
        responderFetch("/api/notifications?recipientType=hospital")
      ]);

      const fetchedHospitals = hospRes.hospitals || [];
      setHospitals(fetchedHospitals);
      setAmbulances(ambRes.ambulances || []);
      setPendingRequests(reqRes.requests || []);
      const pendingNotifications = (notificationRes.notifications || []).filter(
        (notification) => notification.status === "Pending"
      );
      await Promise.all(
        pendingNotifications.map((notification) =>
          responderFetch(`/api/notifications/${notification._id}/acknowledge`, {
            method: "POST"
          }).catch((error) => {
            showFeedback("error", error.message || "Could not acknowledge an emergency alert.");
          })
        )
      );

      let chosen = fetchedHospitals.find((h) => h._id === selectedHospitalId);
      if (!chosen && fetchedHospitals.length > 0) {
        if (currentUser?.hospitalName) {
          chosen = fetchedHospitals.find((h) =>
            h.name.toLowerCase().includes(currentUser.hospitalName.toLowerCase())
          );
        }
        if (!chosen && currentUser?.email) {
          chosen = fetchedHospitals.find(
            (h) => h.email && h.email.toLowerCase() === currentUser.email.toLowerCase()
          );
        }
        if (!chosen) chosen = fetchedHospitals[0];
        setSelectedHospitalId(chosen._id);
      }

      if (chosen) {
        syncInputsFromHospital(chosen);
      }

      const refLoc = chosen?.location || null;
      const normalizedAlerts = (emgRes.emergencies || []).map((emg) =>
        normalizeEmergencyAlert(emg, refLoc)
      );
      setAlerts(normalizedAlerts);
      if (normalizedAlerts.length > 0 && !selectedAlertId) {
        setSelectedAlertId(normalizedAlerts[0].id);
      }
    } catch (err) {
      showFeedback("error", err.message || "Could not load hospital data from server.");
    } finally {
      setLoading(false);
    }
  }, [currentUser, selectedAlertId, selectedHospitalId, syncInputsFromHospital]);

  useEffect(() => {
    loadResponderDataRef.current = loadResponderData;
  }, [loadResponderData]);

  useEffect(() => {
    loadResponderData();
  }, []);

  useEffect(() => {
    if (selectedHospital) {
      syncInputsFromHospital(selectedHospital);
    }
  }, [selectedHospital, syncInputsFromHospital]);

  useEffect(() => {
    const socket = createResponderSocket();
    setSocketInstance(socket);

    const joinHospitalRoom = () => {
      setSocketConnected(true);
      socket.emit("join_room", {
        room: "hospital_room",
        role: "hospital",
        userName: userNameRef.current
      });
      const ownHospitalId =
        selectedHospitalRef.current?._id ||
        currentUser?.assignedHospital;
      if (ownHospitalId) {
        socket.emit("join_room", {
          room: `hospital_${ownHospitalId}`,
          role: "hospital",
          userName: userNameRef.current
        });
      }
    };

    if (socket.connected) joinHospitalRoom();
    socket.on("connect", joinHospitalRoom);
    socket.on("disconnect", () => setSocketConnected(false));

    const handleIncomingAlert = (rawAlert) => {
      const targetHospitalId =
        rawAlert?.targetHospitalId ||
        rawAlert?.assignedHospital?._id ||
        rawAlert?.assignedHospital;
      const ownHospitalId =
        selectedHospitalRef.current?._id ||
        currentUser?.assignedHospital;
      if (!targetHospitalId || String(targetHospitalId) !== String(ownHospitalId || "")) return;
      const normalized = normalizeEmergencyAlert(
        rawAlert,
        selectedHospitalRef.current?.location || null
      );
      setAlerts((prev) => {
        const exists = prev.some((item) => item.id === normalized.id);
        if (exists) {
          return prev.map((item) => (item.id === normalized.id ? { ...item, ...normalized } : item));
        }
        return [normalized, ...prev];
      });
      setSelectedAlertId((prevId) => prevId || normalized.id);
      showFeedback("alert", `New SOS Alert: ${normalized.incidentType} (${normalized.severity})`);
      if (rawAlert.notificationId) {
        socket.emit("notification:acknowledge", {
          notificationId: rawAlert.notificationId
        });
      }
    };

    const handleAutomaticAssignment = (payload) => {
      const ownHospitalId =
        selectedHospitalRef.current?._id ||
        currentUser?.assignedHospital;
      if (
        payload?.targetHospitalId &&
        String(payload.targetHospitalId) === String(ownHospitalId || "")
      ) {
        loadResponderDataRef.current?.();
      }
    };

    const handleStatusUpdate = (payload) => {
      if (!payload?.emergencyId) return;
      setAlerts((prev) =>
        prev.map((item) =>
          item.id === String(payload.emergencyId)
            ? {
                ...item,
                status: payload.status || item.status,
                eta: payload.eta || item.eta,
                assignedHospital: payload.hospitalName
                  ? { name: payload.hospitalName }
                  : item.assignedHospital
              }
            : item
        )
      );
    };

    const handleBedsUpdated = (payload) => {
      if (!payload?.hospitalId) return;
      setHospitals((prev) =>
        prev.map((h) =>
          h._id === String(payload.hospitalId)
            ? {
                ...h,
                icuBeds: payload.icuBeds || h.icuBeds,
                generalBeds: payload.generalBeds || h.generalBeds,
                status: payload.status || h.status
              }
            : h
        )
      );
    };

    socket.on("new_sos_alert", handleIncomingAlert);
    socket.on("hospital:auto-assigned", handleAutomaticAssignment);
    socket.on("emergency_status_updated", handleStatusUpdate);
    socket.on("hospital_beds_updated", handleBedsUpdated);
    const handleRequestCreated = (reqDoc) => {
      if (!reqDoc?.requestId) return;
      if (String(reqDoc.hospitalId || "") !== String(selectedHospitalRef.current?._id || "")) return;
      setPendingRequests((prev) =>
        prev.some((r) => r.requestId === reqDoc.requestId) ? prev : [reqDoc, ...prev]
      );
      showFeedback("alert", `New Ambulance Request ${reqDoc.requestId} for ${reqDoc.hospitalName || "ER"}`);
    };
    const handleRequestUpdated = (reqDoc) => {
      if (!reqDoc?.requestId) return;
      if (String(reqDoc.hospitalId || "") !== String(selectedHospitalRef.current?._id || "")) return;
      setPendingRequests((prev) =>
        prev.filter((r) => r.requestId !== reqDoc.requestId || reqDoc.status === "REQUESTED")
      );
    };
    socket.on("ambulance:request:created", handleRequestCreated);
    socket.on("ambulance:request:updated", handleRequestUpdated);

    return () => {
      socket.off("connect", joinHospitalRoom);
      socket.off("disconnect");
      socket.off("new_sos_alert", handleIncomingAlert);
      socket.off("hospital:auto-assigned", handleAutomaticAssignment);
      socket.off("emergency_status_updated", handleStatusUpdate);
      socket.off("hospital_beds_updated", handleBedsUpdated);
      socket.off("ambulance:request:created", handleRequestCreated);
      socket.off("ambulance:request:updated", handleRequestUpdated);
      socket.disconnect();
    };
  }, []);

  const persistBeds = async (nextIcu, nextGeneral, nextStatus = hospitalStatus) => {
    if (!selectedHospital) {
      showFeedback("error", "Select a hospital before updating bed counts.");
      return;
    }

    setSavingBeds(true);
    try {
      const payload = {
        icuAvailable: Math.max(0, Number(nextIcu.available) || 0),
        icuTotal: Math.max(0, Number(nextIcu.total) || 0),
        generalAvailable: Math.max(0, Number(nextGeneral.available) || 0),
        generalTotal: Math.max(0, Number(nextGeneral.total) || 0),
        status: nextStatus
      };

      const data = await responderFetch(
        `/api/responder/hospital/${selectedHospital._id}/beds`,
        {
          method: "PATCH",
          body: JSON.stringify(payload)
        }
      );

      if (data.hospital) {
        setHospitals((prev) =>
          prev.map((h) => (h._id === data.hospital._id ? data.hospital : h))
        );
        syncInputsFromHospital(data.hospital);
      }

      showFeedback("success", `Saved bed counts for ${selectedHospital.name} in MongoDB.`);
    } catch (err) {
      showFeedback("error", err.message || "Failed to save bed availability.");
    } finally {
      setSavingBeds(false);
    }
  };

  const handleStepBed = (type, delta) => {
    if (!selectedHospital) return;
    if (type === "icu") {
      const nextAvailable = Math.max(0, icuInput.available + delta);
      const nextTotal = Math.max(icuInput.total, nextAvailable);
      const nextIcu = { available: nextAvailable, total: nextTotal };
      setIcuInput(nextIcu);
      persistBeds(nextIcu, generalInput);
    } else {
      const nextAvailable = Math.max(0, generalInput.available + delta);
      const nextTotal = Math.max(generalInput.total, nextAvailable);
      const nextGeneral = { available: nextAvailable, total: nextTotal };
      setGeneralInput(nextGeneral);
      persistBeds(icuInput, nextGeneral);
    }
  };

  const handleAcceptPatient = async (alert) => {
    if (!selectedHospital) {
      showFeedback("error", "Select a hospital first to reserve a bed.");
      return;
    }

    const chosenBedType =
      bedChoiceByAlert[alert.id] || (alert.severity === "Severe" || alert.severity === "Critical" ? "icu" : "general");
    const availableUnit = ambulances.find((a) => a.status === "Available");

    setAcceptingId(alert.id);
    try {
      const data = await responderFetch(
        `/api/responder/hospital/${selectedHospital._id}/accept-patient`,
        {
          method: "POST",
          body: JSON.stringify({
            emergencyId: alert.id,
            bedType: chosenBedType,
            eta: alert.eta,
            ambulanceId: availableUnit?._id
          })
        }
      );

      if (data.hospital) {
        setHospitals((prev) =>
          prev.map((h) => (h._id === data.hospital._id ? data.hospital : h))
        );
        syncInputsFromHospital(data.hospital);
      }

      setAlerts((prev) =>
        prev.map((item) =>
          item.id === alert.id
            ? {
                ...item,
                status: "assigned",
                assignedHospital: selectedHospital,
                assignedAmbulance: data.ambulance || item.assignedAmbulance
              }
            : item
        )
      );
      setSelectedAlertId(alert.id);

      showFeedback(
        "success",
        data.message ||
          `${chosenBedType === "icu" ? "ICU" : "General"} bed reserved at ${selectedHospital.name} for ${alert.incidentType}.`
      );
    } catch (err) {
      showFeedback("error", err.message || "Could not reserve bed.");
    } finally {
      setAcceptingId("");
    }
  };

  const handleRejectPatient = async (alert, reasonOverride) => {
    if (!selectedHospital) {
      showFeedback("error", "Select a hospital before rejecting this request.");
      return;
    }

    const reason = (reasonOverride ?? rejectDraftByAlert[alert.id] ?? "").trim();
    if (reason.length < 3) {
      showFeedback("error", "Please enter a rejection reason (at least 3 characters).");
      return;
    }

    setRejectingId(alert.id);
    try {
      const data = await responderFetch(
        `/api/responder/hospital/${selectedHospital._id}/reject-patient`,
        {
          method: "POST",
          body: JSON.stringify({
            emergencyId: alert.id,
            reason
          })
        }
      );
      setRejectingModalAlertId("");
      setRejectDraftByAlert((prev) => ({ ...prev, [alert.id]: "" }));
      await loadResponderData();
      showFeedback("success", data.message || "Emergency request rejected.");
    } catch (err) {
      showFeedback("error", err.message || "Could not reject this emergency request.");
    } finally {
      setRejectingId("");
    }
  };

  const icuPct =
    icuInput.total > 0 ? Math.min(100, Math.round((icuInput.available / icuInput.total) * 100)) : 0;
  const generalPct =
    generalInput.total > 0
      ? Math.min(100, Math.round((generalInput.available / generalInput.total) * 100))
      : 0;

  return (
    <div className="responder-container">
      <div className="responder-header">
        <div>
          <span className="eyebrow">MEMBER 2 · HOSPITAL ER PORTAL</span>
          <h2>Hospital ER & Live Bed Command</h2>
          <p>
            Manage ICU/General bed capacity in real time and accept incoming SOS trauma alerts
          </p>
        </div>

        <div className="responder-header-actions">
          <span className={`socket-pill ${socketConnected ? "online" : "offline"}`}>
            <Radio size={13} />
            {socketConnected ? "hospital_room Live" : "Connecting..."}
          </span>

          <select
            className="responder-select"
            value={selectedHospitalId}
            onChange={(e) => setSelectedHospitalId(e.target.value)}
            disabled={hospitals.length === 0}
          >
            {hospitals.length === 0 ? (
              <option value="">No hospitals loaded</option>
            ) : (
              hospitals.map((h) => (
                <option key={h._id} value={h._id}>
                  {h.name} ({h.status})
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            className="admin-btn refresh-btn"
            onClick={loadResponderData}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "spin-icon" : ""} /> Sync DB
          </button>
        </div>
      </div>

      {feedback.text && (
        <div className={`responder-toast ${feedback.type || "success"}`}>
          {feedback.type === "error" ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {!selectedHospital && !loading && (
        <div className="content-card responder-empty-banner">
          <Hospital size={24} />
          <div>
            <strong>No hospital records found in MongoDB</strong>
            <p>
              Initialize the sample hospitals via Admin Control → Seed Presentation Data, then
              click Sync DB to manage live ICU and General beds.
            </p>
          </div>
        </div>
      )}

      {/* Live Bed Management Section */}
      {selectedHospital && (
        <section className="bed-command-grid">
          <div className="content-card bed-card icu-card">
            <div className="bed-card-top">
              <div className="bed-icon red-bg">
                <HeartPulse size={22} />
              </div>
              <div>
                <span className="eyebrow">CRITICAL CARE CAPACITY</span>
                <h3>ICU Beds Available</h3>
              </div>
              <span
                className={`ai-match-badge ${icuInput.available > 0 ? "ready" : "full"}`}
              >
                {icuInput.available > 0 ? "AI Match Ready" : "ICU Full"}
              </span>
            </div>

            <div className="bed-stepper-row">
              <button
                type="button"
                className="stepper-btn"
                onClick={() => handleStepBed("icu", -1)}
                disabled={savingBeds || icuInput.available <= 0}
                title="Decrease available ICU beds"
              >
                <Minus size={18} />
              </button>
              <div className="bed-count-display">
                <strong>{icuInput.available}</strong>
                <span>of {icuInput.total} total</span>
              </div>
              <button
                type="button"
                className="stepper-btn plus"
                onClick={() => handleStepBed("icu", 1)}
                disabled={savingBeds}
                title="Increase available ICU beds"
              >
                <Plus size={18} />
              </button>
            </div>

            <div className="bed-progress-track">
              <div className="bed-progress-fill icu" style={{ width: `${icuPct}%` }} />
            </div>

            <div className="bed-inputs-row">
              <label>
                Available
                <input
                  type="number"
                  min="0"
                  value={icuInput.available}
                  onChange={(e) =>
                    setIcuInput((prev) => ({
                      ...prev,
                      available: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                />
              </label>
              <label>
                Total Capacity
                <input
                  type="number"
                  min="0"
                  value={icuInput.total}
                  onChange={(e) =>
                    setIcuInput((prev) => ({
                      ...prev,
                      total: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                />
              </label>
            </div>
          </div>

          <div className="content-card bed-card general-card">
            <div className="bed-card-top">
              <div className="bed-icon blue-bg">
                <BedDouble size={22} />
              </div>
              <div>
                <span className="eyebrow">WARD & TRAUMA CAPACITY</span>
                <h3>General Beds Available</h3>
              </div>
              <span
                className={`ai-match-badge ${generalInput.available > 0 ? "ready" : "full"}`}
              >
                {generalInput.available > 0 ? "Accepting" : "Ward Full"}
              </span>
            </div>

            <div className="bed-stepper-row">
              <button
                type="button"
                className="stepper-btn"
                onClick={() => handleStepBed("general", -1)}
                disabled={savingBeds || generalInput.available <= 0}
                title="Decrease available General beds"
              >
                <Minus size={18} />
              </button>
              <div className="bed-count-display">
                <strong>{generalInput.available}</strong>
                <span>of {generalInput.total} total</span>
              </div>
              <button
                type="button"
                className="stepper-btn plus"
                onClick={() => handleStepBed("general", 1)}
                disabled={savingBeds}
                title="Increase available General beds"
              >
                <Plus size={18} />
              </button>
            </div>

            <div className="bed-progress-track">
              <div className="bed-progress-fill general" style={{ width: `${generalPct}%` }} />
            </div>

            <div className="bed-inputs-row">
              <label>
                Available
                <input
                  type="number"
                  min="0"
                  value={generalInput.available}
                  onChange={(e) =>
                    setGeneralInput((prev) => ({
                      ...prev,
                      available: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                />
              </label>
              <label>
                Total Capacity
                <input
                  type="number"
                  min="0"
                  value={generalInput.total}
                  onChange={(e) =>
                    setGeneralInput((prev) => ({
                      ...prev,
                      total: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                />
              </label>
            </div>
          </div>

          <div className="content-card bed-card hospital-meta-card">
            <div className="bed-card-top">
              <div className="bed-icon green-bg">
                <ShieldCheck size={22} />
              </div>
              <div>
                <span className="eyebrow">FACILITY STATUS</span>
                <h3>{selectedHospital.name}</h3>
                {(selectedHospital.isDemoData || selectedHospital.availabilityMode === "demo") && (
                  <p className="hospital-demo-warning">
                    SIMULATION MODE — synthetic facility and bed data; not a live hospital or real-time availability.
                  </p>
                )}
              </div>
            </div>

            <div className="hospital-meta-list">
              <div>
                <span>Location</span>
                <strong>{selectedHospital.location?.address || "Address unavailable"}</strong>
              </div>
              <div>
                <span>ER Phone</span>
                <strong>{selectedHospital.phone}</strong>
              </div>
              <div>
                <span>Trauma Center</span>
                <strong>{selectedHospital.traumaCenter ? "Level-1 Active" : "Standard"}</strong>
              </div>
            </div>

            <div className="hospital-status-controls">
              <label>
                Portal Status
                <select
                  value={hospitalStatus}
                  onChange={(e) => setHospitalStatus(e.target.value)}
                >
                  <option value="Online">Online</option>
                  <option value="Full">Full</option>
                  <option value="Offline">Offline</option>
                </select>
              </label>

              <button
                type="button"
                className="primary-button"
                onClick={() => persistBeds(icuInput, generalInput, hospitalStatus)}
                disabled={savingBeds}
              >
                {savingBeds ? "Saving..." : "Save Bed Counts"}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Incoming SOS Alerts + Real-Time Dispatch Chat */}
      <section className="responder-split-grid">
        <div className="content-card sos-feed-card">
          <div className="card-heading">
            <div>
              <h3>Incoming SOS Alerts</h3>
              <p>Only incidents automatically assigned to this hospital are shown.</p>
            </div>
          </div>

          {pendingRequests.length > 0 && (
            <div className="pending-requests-strip">
              {pendingRequests.map((reqDoc) => (
                <div key={reqDoc.requestId} className="pending-request-row">
                  <div>
                    <strong>
                      Ambulance Request {reqDoc.requestId} · {reqDoc.hospitalName || "ER"}
                    </strong>
                    <small>
                      Report {reqDoc.reportId} · Accident ({reqDoc.accidentLatitude.toFixed(4)},{" "}
                      {reqDoc.accidentLongitude.toFixed(4)})
                    </small>
                  </div>
                  <span className="status-pill">{reqDoc.status}</span>
                </div>
              ))}
            </div>
          )}

          {alerts.length === 0 ? (
            <div className="dispatch-empty">
              Listening on <code>hospital_room</code> for live SOS alerts...
            </div>
          ) : (
            <div className="sos-alert-list">
              {alerts.map((alert) => {
                const isSelected = selectedAlert?.id === alert.id;
                const isAssigned =
                  alert.status === "assigned" ||
                  alert.status === "en_route" ||
                  alert.status === "hospital_admitted" ||
                  alert.status === "resolved";
                const defaultBed =
                  alert.coordination?.reservedBedType ||
                  (alert.severity === "Severe" || alert.severity === "Critical" ? "icu" : "general");
                const bedChoice = bedChoiceByAlert[alert.id] || defaultBed;
                const isRejectOpen = rejectingModalAlertId === alert.id;

                return (
                  <div
                    key={alert.id}
                    className={`sos-alert-item ${isSelected ? "selected" : ""}`}
                    onClick={() => setSelectedAlertId(alert.id)}
                  >
                    <div className="sos-alert-top">
                      <div className="sos-alert-badges">
                        <span className={`severity-tag ${alert.severity.toLowerCase()}`}>
                          {alert.severity}
                        </span>
                        <span className={`status-pill ${alert.status}`}>
                          {alert.status.replace("_", " ").toUpperCase()}
                        </span>
                        {alert.coordination?.hospitalStatus && (
                          <span className="status-pill">
                            {alert.coordination.hospitalStatus}
                          </span>
                        )}
                      </div>
                      <span className="sos-eta-chip">
                        <Clock size={13} /> ETA {alert.eta}
                      </span>
                    </div>

                    <h4>
                      {alert.incidentType}
                      {alert.reportId ? ` · ${alert.reportId}` : ""}
                    </h4>
                    <p className="sos-desc">{alert.description}</p>

                    <div className="sos-meta-grid">
                      <span>
                        <MapPin size={14} /> {alert.location.address} ({formatCoords(alert.location)})
                      </span>
                      <span>
                        <Droplets size={14} /> Blood Group: <strong>{alert.bloodGroup}</strong>
                        {alert.allergies && alert.allergies !== "None reported"
                          ? ` · Allergies: ${alert.allergies}`
                          : ""}
                      </span>
                      {(alert.medicalConditions || alert.currentMedications) && (
                        <span>
                          Medical Info:{" "}
                          {[alert.medicalConditions, alert.currentMedications]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                      <span>
                        <Phone size={14} /> {alert.witnessName}
                        {alert.witnessPhone ? ` · ${alert.witnessPhone}` : ""}
                      </span>
                    </div>

                    <div
                      className="sos-alert-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        className="bed-type-select"
                        value={bedChoice}
                        onChange={(e) =>
                          setBedChoiceByAlert((prev) => ({
                            ...prev,
                            [alert.id]: e.target.value
                          }))
                        }
                        disabled={isAssigned}
                      >
                        <option value="icu">Reserve ICU Bed</option>
                        <option value="general">Reserve General Bed</option>
                      </select>

                      <button
                        type="button"
                        className="primary-button accept-btn"
                        disabled={!selectedHospital || acceptingId === alert.id || isAssigned}
                        onClick={() => handleAcceptPatient(alert)}
                      >
                        {acceptingId === alert.id
                          ? "Reserving..."
                          : isAssigned
                          ? `Accepted (${alert.assignedHospital?.name || "Assigned"})`
                          : "Accept Patient"}
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={!selectedHospital || rejectingId === alert.id || isAssigned}
                        onClick={() => {
                          setRejectingModalAlertId(isRejectOpen ? "" : alert.id);
                          setRejectDraftByAlert((prev) => ({
                            ...prev,
                            [alert.id]: prev[alert.id] ?? "Hospital capacity or specialist unavailable"
                          }));
                        }}
                      >
                        {rejectingId === alert.id ? "Rejecting..." : "Reject Request"}
                      </button>
                    </div>
                    {isRejectOpen && !isAssigned && (
                      <div
                        className="hospital-reject-box"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={rejectDraftByAlert[alert.id] || ""}
                          onChange={(e) =>
                            setRejectDraftByAlert((prev) => ({
                              ...prev,
                              [alert.id]: e.target.value
                            }))
                          }
                          placeholder="Reason for rejection (min 3 characters)"
                          aria-label={`Rejection reason for ${alert.reportId || alert.incidentType}`}
                        />
                        <button
                          type="button"
                          className="primary-button"
                          disabled={rejectingId === alert.id}
                          onClick={() => handleRejectPatient(alert)}
                        >
                          Confirm Reject
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => setRejectingModalAlertId("")}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <DispatchChat
          socket={socketInstance}
          connected={socketConnected}
          room={selectedAlert ? `emergency_${selectedAlert.id}` : "hospital_room"}
          senderName={selectedHospital?.name || currentUser?.name || "ER Dispatch"}
          senderRole="hospital"
          quickReplies={ER_QUICK_REPLIES}
          title="ER-to-Scene Dispatch Chat"
          subtitle="Send live trauma readiness updates to the witness & ambulance"
          activeIncidentLabel={
            selectedAlert
              ? `${selectedAlert.incidentType} · ${selectedAlert.location.address}`
              : "Hospital Room Broadcast"
          }
        />
      </section>
    </div>
  );
}
