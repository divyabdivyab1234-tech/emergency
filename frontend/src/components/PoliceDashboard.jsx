import { useCallback, useEffect, useState } from "react";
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
  getPoliceAlerts,
  updatePoliceAlertStatus
} from "../services/policeService";

const ALERT_STATUSES = ["Acknowledged", "En Route", "On Scene", "Resolved"];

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

  const loadAlerts = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const data = await getPoliceAlerts();
      const nextAlerts = data.alerts || [];
      setAlerts(nextAlerts);
      setError("");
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

  const saveStatus = async (alert) => {
    const status = selectedStatuses[alert._id];
    if (!status || status === alert.alertStatus) return;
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
          not contact a police station or emergency service.
        </p>
      </div>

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
            const stations = alert.stations || [];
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
                  <div className={`police-alert-status ${String(alert.alertStatus || "New").toLowerCase().replaceAll(" ", "-")}`}>
                    {alert.alertStatus || "New"}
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
                  <label htmlFor={`police-status-${alert._id}`}>Update alert status</label>
                  <select
                    id={`police-status-${alert._id}`}
                    value={selectedStatus}
                    onChange={(event) =>
                      setSelectedStatuses((current) => ({
                        ...current,
                        [alert._id]: event.target.value
                      }))
                    }
                  >
                    <option value="">Select a status</option>
                    {ALERT_STATUSES.map((status) => (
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
