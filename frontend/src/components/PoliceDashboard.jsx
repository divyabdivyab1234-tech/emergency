import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock3,
  ExternalLink,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  Siren
} from "lucide-react";
import { createResponderSocket } from "../utils/responderUtils";
import {
  acknowledgePoliceDelivery,
  acknowledgePoliceAlert,
  acceptPoliceAlert,
  getAssignedPoliceUnit,
  getPoliceAlerts,
  rejectPoliceAlert,
  updatePoliceUnitLocation,
  updatePoliceAlertStatus
} from "../services/policeService";

const formatDate = (value) => {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
};

const getCoordinates = (location) => {
  if (location?.lat == null || location?.lng == null) return null;
  const latitude = Number(location?.lat);
  const longitude = Number(location?.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
};

export default function PoliceDashboard({ currentUser }) {
  const [alerts, setAlerts] = useState([]);
  const [selectedStatuses, setSelectedStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [updatingId, setUpdatingId] = useState("");
  const [unit, setUnit] = useState(null);
  const [gpsStatus, setGpsStatus] = useState("Not sharing");
  const [rejectReasons, setRejectReasons] = useState({});
  const watchIdRef = useRef(null);

  const loadAlerts = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const data = await getPoliceAlerts();
      const nextAlerts = data.alerts || [];
      setAlerts(nextAlerts);
      setError("");
      try {
        const unitData = await getAssignedPoliceUnit();
        setUnit(unitData.unit || null);
      } catch (unitError) {
        setError(unitError.message || "Unable to load the assigned police unit.");
      }
      return nextAlerts;
    } catch (requestError) {
      setError(requestError.message || "Unable to load police alerts.");
      return null;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const confirmPendingDeliveries = useCallback(async (records) => {
    const pending = (records || []).filter((alert) => alert.status === "Pending");
    const results = await Promise.allSettled(
      pending.map((alert) => acknowledgePoliceDelivery(alert._id))
    );
    if (results.some((result) => result.status === "rejected")) {
      setFeedback("Some alert delivery receipts could not be recorded.");
    }
    if (pending.length > 0) await loadAlerts();
  }, [loadAlerts]);

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      const records = await loadAlerts();
      if (active && records) await confirmPendingDeliveries(records);
    };
    initialize();

    const socket = createResponderSocket();
    const joinPoliceRoom = () => {
      socket.emit("join_room", {
        room: "police_room",
        role: "police",
        userName: currentUser?.name || "Police dashboard"
      });
    };
    const handleNewAlert = async (alert) => {
      if (alert?.notificationId) {
        try {
          await acknowledgePoliceDelivery(alert.notificationId);
        } catch (ackError) {
          setFeedback(ackError.message || "Could not record alert delivery.");
        }
      }
      if (active) await loadAlerts();
    };
    const refreshAlerts = () => {
      if (active) loadAlerts();
    };

    socket.on("connect", joinPoliceRoom);
    socket.on("police_emergency_alert", handleNewAlert);
    socket.on("police_stations_updated", refreshAlerts);
    socket.on("police_alert_status_updated", refreshAlerts);
    if (socket.connected) joinPoliceRoom();

    const timer = window.setInterval(refreshAlerts, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
      socket.off("connect", joinPoliceRoom);
      socket.off("police_emergency_alert", handleNewAlert);
      socket.off("police_stations_updated", refreshAlerts);
      socket.off("police_alert_status_updated", refreshAlerts);
      socket.disconnect();
    };
  }, [confirmPendingDeliveries, currentUser?.name, loadAlerts]);

  useEffect(() => () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
  }, []);

  const runAlertAction = async (alert, action, successMessage) => {
    setUpdatingId(alert._id);
    setFeedback("");
    try {
      await action();
      setFeedback(successMessage);
      await loadAlerts();
    } catch (requestError) {
      setFeedback(requestError.message || "Unable to update this police alert.");
    } finally {
      setUpdatingId("");
    }
  };

  const startLiveGps = (alert) => {
    if (unit?.isDemoData) {
      setFeedback("Live browser GPS is disabled for Simulation Mode units.");
      return;
    }
    if (!navigator.geolocation) {
      setFeedback("This browser does not support live GPS.");
      return;
    }
    if (!unit?._id || String(alert.assignedUnitId?._id || alert.assignedUnitId) !== String(unit._id)) {
      setFeedback("Accept the alert with your assigned unit before sharing its GPS.");
      return;
    }
    if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
    setGpsStatus("Requesting location permission");
    watchIdRef.current = navigator.geolocation.watchPosition(
      async ({ coords }) => {
        try {
          const locationData = await updatePoliceUnitLocation(
            unit._id,
            coords.latitude,
            coords.longitude
          );
          if (locationData.unit) setUnit(locationData.unit);
          setGpsStatus(`Live GPS updated ${new Date().toLocaleTimeString()}`);
        } catch (requestError) {
          setGpsStatus(requestError.message || "GPS update failed");
        }
      },
      (geoError) => setGpsStatus(`GPS unavailable: ${geoError.message}`),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    setGpsStatus("Live GPS sharing active");
  };

  const stopLiveGps = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStatus("Not sharing");
  };

  const saveStatus = async (alert) => {
    const status = selectedStatuses[alert._id];
    const currentStatus = alert.notificationStatus || alert.alertStatus;
    if (!status || status === currentStatus) return;
    setUpdatingId(alert._id);
    setFeedback("");
    try {
      await updatePoliceAlertStatus(alert._id, status);
      setFeedback(`Alert ${alert.reportId} updated to ${status}.`);
      await loadAlerts();
    } catch (requestError) {
      setFeedback(requestError.message || "Unable to update alert status.");
    } finally {
      setUpdatingId("");
    }
  };

  return (
    <section className="page-section police-dashboard">
      <div className="page-heading">
        <div>
          <span className="eyebrow">AUTHORIZED RESPONDER PORTAL</span>
          <h1>Police Alerts</h1>
          <p>Review internal application alerts and record your response status.</p>
        </div>
        <button
          className="secondary-button"
          type="button"
          onClick={() => loadAlerts(true)}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
          Refresh
        </button>
      </div>

      <div className="police-dashboard-notice">
        <ShieldAlert size={20} />
        <p>
          These are internal application alerts, not an official police dispatch. The system does
          not contact a police station or emergency service. Share unit GPS only after accepting an alert.
        </p>
      </div>
      {unit && (
        <div className="police-unit-status">
          <strong>Assigned unit: {unit.unitId}</strong>
          <span>{unit.stationId?.name || "Station unavailable"} · {unit.availability}</span>
          {unit.isDemoData && <span className="police-station-warning">SIMULATION MODE — synthetic unit; not a real police unit or dispatch.</span>}
          <span>GPS: {gpsStatus}</span>
          {unit.currentLatitude != null && unit.currentLongitude != null && (
            <span>
              Last shared position: {Number(unit.currentLatitude).toFixed(5)}, {Number(unit.currentLongitude).toFixed(5)}
            </span>
          )}
          {unit.isSimulated && <span className="police-station-warning">Current coordinates are Simulation Mode data.</span>}
        </div>
      )}

      {feedback && <div className="police-feedback" role="status">{feedback}</div>}
      {error && <div className="emergency-inline-error" role="alert">{error}</div>}

      {loading ? (
        <div className="empty-state"><span className="spin"><RefreshCw size={24} /></span><p>Loading police alerts...</p></div>
      ) : alerts.length === 0 ? (
        <div className="empty-state">
          <Siren size={30} />
          <p>No police alerts have been received.</p>
        </div>
      ) : (
        <div className="police-alert-list">
          {alerts.map((alert) => {
            const emergency = alert.emergencyId || {};
            const location = emergency.location || {};
            const coordinates = getCoordinates(location);
            const stations = alert.nearbyStations || alert.stations || [];
            const currentStatus = alert.notificationStatus || alert.alertStatus || "ALERT_CREATED";
            const selectedStatus = selectedStatuses[alert._id] || "";
            return (
              <article className="police-alert-card" key={alert._id}>
                <header className="police-alert-header">
                  <div>
                    <span className={`severity-pill ${String(emergency.severity || "Moderate").toLowerCase()}`}>
                      {emergency.severity || "Severity unavailable"}
                    </span>
                    <h2>Report {alert.reportId || emergency.reportId || "Unavailable"}</h2>
                  </div>
                  <div className={`police-alert-status ${String(currentStatus).toLowerCase().replaceAll("_", "-").replaceAll(" ", "-")}`}>
                    {currentStatus}
                  </div>
                </header>

                <div className="police-alert-details">
                  <p><MapPin size={16} /><span>{location.address || "Address unavailable"}</span></p>
                  <p><Clock3 size={16} /><span>{formatDate(emergency.createdAt || alert.createdAt)}</span></p>
                  <p><Siren size={16} /><span>{emergency.incidentType || "Emergency"} — {emergency.description || "No incident description provided."}</span></p>
                  {coordinates && (
                    <p className="police-coordinates">
                      <MapPin size={16} />
                      <span>{coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}</span>
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${coordinates.latitude}&mlon=${coordinates.longitude}#map=16/${coordinates.latitude}/${coordinates.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View map <ExternalLink size={14} />
                      </a>
                    </p>
                  )}
                </div>

                <div className="police-coordination-grid">
                  <div>
                    <strong>Hospital coordination</strong>
                    <span className={`delivery-status ${String(alert.hospitalNotificationStatus || "Pending").toLowerCase()}`}>
                      {alert.hospitalNotificationStatus || "Pending"}
                    </span>
                  </div>
                  <div>
                    <strong>Police alert delivery</strong>
                    <span className={`delivery-status ${String(alert.status || "Pending").toLowerCase()}`}>
                      {alert.status || "Pending"}
                    </span>
                  </div>
                </div>

                {stations.length > 0 && (
                  <div className="police-station-list">
                    <h3>Nearby stations identified</h3>
                    {stations.slice(0, 5).map((station) => (
                      <div className="police-station-row" key={station.osmId || station.name}>
                        <div>
                          <strong>{station.name || "Name unavailable"}</strong>
                          <span>{station.address || "Address information unavailable"}</span>
                          <span>{Number.isFinite(station.distanceKm) ? `${station.distanceKm.toFixed(1)} km away` : "Distance unavailable"}</span>
                          {station.contact?.phone && (
                            <a href={`tel:${station.contact.phone}`}><Phone size={14} /> {station.contact.phone}</a>
                          )}
                        </div>
                        {Number.isFinite(station.latitude) && Number.isFinite(station.longitude) && (
                          <a
                            href={`https://www.openstreetmap.org/?mlat=${station.latitude}&mlon=${station.longitude}#map=16/${station.latitude}/${station.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`View ${station.name || "station"} on map`}
                          >
                            <MapPin size={18} />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {alert.stationDiscoveryStatus === "Failed" && (
                  <p className="police-station-warning">Nearby station data is temporarily unavailable.</p>
                )}
                {alert.stationDiscoveryStatus === "Succeeded" && stations.length === 0 && (
                  <p className="police-station-warning">No nearby police stations were identified in the search radius.</p>
                )}

                <div className="police-status-editor">
                  {["ALERT_CREATED", "NOTIFICATION_SENT"].includes(currentStatus) && (
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={updatingId === alert._id}
                      onClick={() => runAlertAction(
                        alert,
                        () => acknowledgePoliceAlert(alert._id),
                        `Alert ${alert.reportId} acknowledged.`
                      )}
                    >
                      Acknowledge
                    </button>
                  )}
                  {["ALERT_CREATED", "NOTIFICATION_SENT", "ACKNOWLEDGED"].includes(currentStatus) && (
                    <>
                      <button
                        className="primary-button"
                        type="button"
                        disabled={!unit || updatingId === alert._id}
                        onClick={() => runAlertAction(
                          alert,
                          () => acceptPoliceAlert(alert._id),
                          `Alert ${alert.reportId} accepted by your unit.`
                        )}
                      >
                        Accept response
                      </button>
                      <input
                        aria-label={`Rejection reason for ${alert.reportId}`}
                        value={rejectReasons[alert._id] || ""}
                        placeholder="Reason if unavailable"
                        onChange={(event) => setRejectReasons((current) => ({
                          ...current,
                          [alert._id]: event.target.value
                        }))}
                      />
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={updatingId === alert._id || (rejectReasons[alert._id] || "").trim().length < 3}
                        onClick={() => runAlertAction(
                          alert,
                          () => rejectPoliceAlert(alert._id, rejectReasons[alert._id]),
                          `Alert ${alert.reportId} marked unavailable.`
                        )}
                      >
                        Cannot respond
                      </button>
                    </>
                  )}
                  {unit && String(alert.assignedUnitId?._id || alert.assignedUnitId) === String(unit._id) &&
                    ["ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED"].includes(currentStatus) && (
                    <>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => startLiveGps(alert)}
                        disabled={Boolean(unit.isDemoData)}
                      >
                        {unit.isDemoData ? "Live GPS disabled in Simulation Mode" : "Share live GPS"}
                      </button>
                      <button className="secondary-button" type="button" onClick={stopLiveGps}>
                        Stop GPS
                      </button>
                      <label htmlFor={`police-status-${alert._id}`}>Response status</label>
                      <select
                        id={`police-status-${alert._id}`}
                        value={selectedStatus}
                        onChange={(event) => setSelectedStatuses((current) => ({
                          ...current,
                          [alert._id]: event.target.value
                        }))}
                      >
                        <option value="">Select a status</option>
                        {(currentStatus === "ARRIVED"
                          ? ["COMPLETED"]
                          : currentStatus === "APPROACHING"
                            ? ["ARRIVED"]
                            : currentStatus === "RESPONDING"
                              ? ["APPROACHING", "ARRIVED"]
                              : currentStatus === "ACCEPTED"
                                ? ["RESPONDING", "ARRIVED"]
                                : []).map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                      <button
                        className="primary-button"
                        type="button"
                        onClick={() => saveStatus(alert)}
                        disabled={!selectedStatus || updatingId === alert._id}
                      >
                        <CheckCircle2 size={16} />
                        {updatingId === alert._id ? "Saving..." : "Save status"}
                      </button>
                    </>
                  )}
                </div>

                {alert.statusHistory?.length > 0 && (
                  <details className="police-status-history">
                    <summary>Status history</summary>
                    <ul>
                      {alert.statusHistory.slice().reverse().map((entry, index) => (
                        <li key={`${entry.status}-${entry.changedAt}-${index}`}>
                          <strong>{entry.status}</strong>
                          <span>{formatDate(entry.changedAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
