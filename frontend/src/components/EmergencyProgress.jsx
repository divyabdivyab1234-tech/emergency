import { useEffect, useState } from "react";
import {
  Ambulance,
  CheckCircle2,
  Circle,
  Hospital,
  LoaderCircle,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Siren,
  XCircle
} from "lucide-react";
import { getNearbyHospitals, geocodeLocation } from "../services/hospitalService";
import {
  getEmergencyNotificationStatus,
  getNearbyPoliceStations
} from "../services/emergencyService";
import { getCurrentAmbulanceRequest } from "../services/ambulanceService";

const isValidCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

const getStepIcon = (state) => {
  if (state === "done") return CheckCircle2;
  if (state === "loading") return LoaderCircle;
  if (state === "failed") return XCircle;
  return Circle;
};

const formatDistance = (distance) =>
  distance != null && Number.isFinite(Number(distance))
    ? `${Number(distance).toFixed(1)} km`
    : "Distance unavailable";

function EmergencyProgress({
  emergency,
  flow,
  submitting,
  onManualLocation,
  onRetryLocation,
  onRetryRegistration,
  onBrowseHospitals,
  onStartNewEmergency
}) {
  const [locationText, setLocationText] = useState("");
  const [locationError, setLocationError] = useState("");
  const [resolvingLocation, setResolvingLocation] = useState(false);
  const [hospitalDiscovery, setHospitalDiscovery] = useState({ state: "idle", hospitals: [], error: "" });
  const [policeDiscovery, setPoliceDiscovery] = useState({ state: "idle", stations: [], error: "" });
  const [notificationStatus, setNotificationStatus] = useState(null);
  const [notificationError, setNotificationError] = useState("");
  const [ambulanceStatus, setAmbulanceStatus] = useState(null);
  const [ambulanceError, setAmbulanceError] = useState("");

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

    getNearbyHospitals({ latitude, longitude, radius: 25 })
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

    return () => {
      active = false;
    };
  }, [hasLocation, latitude, longitude]);

  useEffect(() => {
    if (!isPersisted || !emergency?.reportId) return undefined;
    let active = true;

    const refreshStatus = async () => {
      try {
        const data = await getEmergencyNotificationStatus(emergency.reportId);
        if (active) {
          setNotificationStatus(data.notifications);
          setNotificationError("");
        }
      } catch (error) {
        if (active) setNotificationError(error.message);
      }
    };

    refreshStatus();
    const timer = window.setInterval(refreshStatus, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [emergency?.reportId, isPersisted]);

  useEffect(() => {
    if (!isPersisted || !emergency?.reportId) return undefined;
    let active = true;

    const refreshAmbulance = async () => {
      try {
        const data = await getCurrentAmbulanceRequest(emergency.reportId);
        if (active) {
          setAmbulanceStatus(data?.request || null);
          setAmbulanceError("");
        }
      } catch (error) {
        if (active) setAmbulanceError(error.message);
      }
    };

    refreshAmbulance();
    const timer = window.setInterval(refreshAmbulance, 8000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [emergency?.reportId, isPersisted]);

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

  const reportState = emergency
    ? isPersisted
      ? "done"
      : "failed"
    : flow?.phase === "registering"
      ? "loading"
      : flow?.phase === "locating"
        ? "idle"
      : flow?.phase === "registration-failed"
        ? "failed"
        : "idle";
  const locationState = hasLocation ? "done" : flow?.phase === "locating" ? "loading" : "idle";
  const hospitalState =
    hasLocation && hospitalDiscovery.state === "idle" ? "loading" : hospitalDiscovery.state;
  const policeState =
    hasLocation && policeDiscovery.state === "idle" ? "loading" : policeDiscovery.state;
  const severityState = emergency?.severityAssessment
    ? "done"
    : isPersisted
      ? "done"
      : flow?.phase === "registering"
        ? "loading"
        : "idle";

  const renderStep = (label, state, detail) => {
    const Icon = getStepIcon(state);
    return (
      <li className={`emergency-progress-step ${state}`} key={label}>
        <Icon size={20} className={state === "loading" ? "spin" : ""} />
        <div>
          <strong>{label}</strong>
          {detail && <span>{detail}</span>}
        </div>
      </li>
    );
  };

  const notificationLabel = (status) => {
    if (status === "Sent") return "Dashboard confirmed receipt";
    if (status === "Failed") return "Delivery failed";
    return "Pending dashboard confirmation";
  };

  return (
    <section className="page-section emergency-progress-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">EMERGENCY COORDINATION</span>
          <h1>{isPersisted ? "SOS response progress" : "Emergency SOS"}</h1>
          <p>Hospital and police coordination begin in parallel after registration.</p>
        </div>
        <a className="emergency-call-button" href="tel:112">
          <Phone size={18} />
          Call official emergency services (112)
        </a>
      </div>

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
            {locationError && <p className="emergency-inline-error" role="alert">{locationError}</p>}
            <div className="emergency-progress-actions">
              <button className="primary-button" type="submit" disabled={resolvingLocation || submitting}>
                {resolvingLocation || submitting ? "Registering..." : "Use this location"}
              </button>
              <button className="secondary-button" type="button" onClick={onRetryLocation} disabled={submitting}>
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
            <button className="primary-button" type="button" onClick={onRetryRegistration} disabled={submitting}>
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
              {emergency.persistenceError || "Dashboard notifications and dispatch were not started."}
              {" "}You can still search hospitals or call emergency services directly.
            </p>
            <button className="secondary-button" type="button" onClick={onRetryRegistration} disabled={submitting}>
              <RefreshCw size={16} /> Retry registration
            </button>
          </div>
        </div>
      )}

      <div className="emergency-progress-summary">
        <div className="emergency-progress-title">
          <div className="emergency-progress-icon"><Siren size={24} /></div>
          <div>
            <h2>{isPersisted ? "Emergency report registered" : "Report registration required"}</h2>
            <p>
              {emergency?.reportId
                ? `Report ID: ${emergency.reportId}`
                : flow?.reportId
                  ? `Report ID: ${flow.reportId}`
                  : "No report ID available yet"}
            </p>
          </div>
        </div>
        <ul className="emergency-progress-list">
          {renderStep(
            "Emergency report",
            reportState,
            reportState === "done"
              ? "Stored by the emergency reporting service"
              : reportState === "failed"
                ? "Not registered; no responder notification was sent"
                : flow?.phase === "locating" || flow?.phase === "location-required"
                  ? "Registration begins after GPS or a manual location is provided"
                  : "Registration is in progress"
          )}
          {renderStep(
            "Incident location",
            locationState,
            hasLocation
              ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
              : "Waiting for GPS or manually entered location"
          )}
          {renderStep(
            "Severity assessment",
            severityState,
            emergency?.severityAssessment?.summary ||
              (isPersisted ? emergency.severity : "Available after server registration")
          )}
          {renderStep(
            "Nearby hospitals",
            hospitalState,
            hospitalState === "done"
              ? `${hospitalDiscovery.hospitals.length} hospitals identified`
              : hospitalDiscovery.error || "Searching in the background"
          )}
          {renderStep(
            "Nearby police stations",
            policeState,
            policeState === "done"
              ? `${policeDiscovery.stations.length} stations identified from OpenStreetMap`
              : policeDiscovery.error || "Searching in parallel with hospitals"
          )}
        </ul>

        {isPersisted && (
          <div className="emergency-notification-grid">
            <NotificationCard
              title="Hospital notification"
              icon={Hospital}
              status={notificationStatus?.hospital?.deliveryStatus || "Pending"}
              detail={notificationError || notificationLabel(notificationStatus?.hospital?.deliveryStatus)}
            />
            <NotificationCard
              title="Police dashboard alert"
              icon={ShieldCheck}
              status={notificationStatus?.police?.deliveryStatus || "Pending"}
              detail={
                notificationError ||
                notificationLabel(notificationStatus?.police?.deliveryStatus)
              }
            />
          </div>
        )}

        <div className="emergency-ambulance-status">
          <Ambulance size={20} />
          <div>
            <strong>Ambulance request</strong>
            <span>
              {ambulanceError
                ? `Status unavailable: ${ambulanceError}`
                : ambulanceStatus
                  ? `${ambulanceStatus.status} · ${ambulanceStatus.requestId}`
                  : isPersisted
                    ? "Waiting for hospital selection"
                    : "Available after a report is registered"}
            </span>
          </div>
        </div>

        {hospitalDiscovery.hospitals.length > 0 && (
          <div className="emergency-discovery-results">
            <h3><Hospital size={18} /> Nearest hospitals</h3>
            <ul>
              {hospitalDiscovery.hospitals.slice(0, 3).map((hospital, index) => (
                <li key={hospital._id || hospital.id || `${hospital.name}-${index}`}>
                  <span>{hospital.name || "Hospital"}</span>
                  <small>{formatDistance(hospital.distanceKm ?? hospital.distance)}</small>
                </li>
              ))}
            </ul>
          </div>
        )}

        {policeDiscovery.stations.length > 0 && (
          <div className="emergency-discovery-results">
            <h3><ShieldAlert size={18} /> Nearest police stations</h3>
            <ul>
              {policeDiscovery.stations.slice(0, 3).map((station) => (
                <li key={station.id}>
                  <span>
                    <strong>{station.name}</strong>
                    <small>{station.address}</small>
                    {station.contact?.phone && <small>{station.contact.phone}</small>}
                  </span>
                  <small>{formatDistance(station.distanceKm)}</small>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="emergency-internal-notice">
          Police alerts are internal application notifications only. No police station or emergency service
          has been contacted through an official dispatch integration.
        </p>
        <div className="emergency-progress-actions">
          {hasLocation && (
            <button className="primary-button" type="button" onClick={onBrowseHospitals}>
              <Hospital size={17} /> Continue to hospital selection
            </button>
          )}
          <button className="secondary-button" type="button" onClick={onStartNewEmergency}>
            Start another report
          </button>
        </div>
      </div>
    </section>
  );
}

function NotificationCard({ title, icon: Icon, status, detail }) {
  return (
    <div className={`emergency-notification-card ${status.toLowerCase()}`}>
      <Icon size={19} />
      <div>
        <strong>{title}</strong>
        <span>{status}: {detail}</span>
      </div>
    </div>
  );
}

export default EmergencyProgress;
