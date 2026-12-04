import { useEffect, useState } from "react";
import { Ambulance, Clock, Hospital, MapPin, Radio, ShieldCheck } from "lucide-react";
import { io } from "socket.io-client";
import { getEmergency } from "../services/emergencyService";
import AmbulanceMap from "./AmbulanceMap";
import "./AmbulanceTracking.css";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const statusLabel = (status) =>
  ({
    pending: "Emergency received",
    assigned: "Hospital accepted",
    en_route: "Ambulance en route",
    awaiting_ambulance: "Waiting for ambulance availability",
    hospital_admitted: "Arrived at hospital",
    resolved: "Resolved",
    cancelled: "Cancelled"
  })[status] || status?.replaceAll("_", " ") || "Processing";

export default function EmergencyProgress({ emergency: initialEmergency }) {
  const [emergency, setEmergency] = useState(initialEmergency);
  const [ambulanceLocation, setAmbulanceLocation] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const emergencyId = initialEmergency?._id || initialEmergency?.id || initialEmergency?.reportId;
    if (!emergencyId) return undefined;
    let active = true;

    const refresh = async () => {
      try {
        const latest = await getEmergency(emergencyId);
        if (active) {
          setEmergency(latest);
          setError("");
        }
      } catch (loadError) {
        if (active) setError(loadError.message);
      }
    };

    refresh();
    const intervalId = window.setInterval(refresh, 5000);
    const socket = io(API_BASE_URL, { transports: ["websocket", "polling"] });
    const joinRooms = () => {
      socket.emit("join_room", { room: `emergency_${emergencyId}`, role: "victim" });
      if (initialEmergency?.reportId) {
        socket.emit("join_room", { room: `report_${initialEmergency.reportId}`, role: "victim" });
      }
    };
    socket.on("connect", joinRooms);
    socket.on("emergency_status_updated", (payload) => {
      if (
        String(payload?.emergencyId) === String(initialEmergency?._id || initialEmergency?.id) ||
        payload?.reportId === initialEmergency?.reportId
      ) {
        setEmergency((previous) => ({
          ...previous,
          status: payload.status || previous?.status,
          hospitalConfirmationStatus:
            payload.hospitalConfirmationStatus || previous?.hospitalConfirmationStatus,
          hospitalOffer: payload.hospitalOffer || previous?.hospitalOffer,
          estimatedArrivalMinutes:
            payload.estimatedArrivalMinutes ?? previous?.estimatedArrivalMinutes,
          ambulanceRequestId: payload.requestId || previous?.ambulanceRequestId,
          policeStatus: payload.policeStatus || previous?.policeStatus,
          assignedHospital: payload.hospitalName
            ? { ...(previous?.assignedHospital || {}), name: payload.hospitalName }
            : previous?.assignedHospital,
          message: payload.message || previous?.message
        }));
      }
    });
    socket.on("police_status_updated", (payload) => {
      if (payload?.reportId === initialEmergency?.reportId || String(payload?.emergencyId) === String(initialEmergency?._id || initialEmergency?.id)) {
        setEmergency((previous) => ({
          ...previous,
          policeStatus: payload.status || payload.alert?.status || previous?.policeStatus
        }));
      }
    });
    socket.on("contact_notification_updated", (payload) => {
      if (
        payload?.reportId === initialEmergency?.reportId ||
        String(payload?.emergencyId) === String(initialEmergency?._id || initialEmergency?.id)
      ) {
        setEmergency((previous) => ({
          ...previous,
          contactNotificationStatus:
            payload.status || previous?.contactNotificationStatus,
          contactNotificationError:
            payload.error || previous?.contactNotificationError
        }));
      }
    });
    socket.on("ambulance_location_updated", (payload) => {
      if (String(payload?.emergencyId) === String(initialEmergency?._id || initialEmergency?.id)) {
        setAmbulanceLocation(payload);
      }
    });

    return () => {
      active = false;
      window.clearInterval(intervalId);
      socket.disconnect();
    };
  }, [initialEmergency?._id, initialEmergency?.id, initialEmergency?.reportId]);

  if (!emergency) {
    return (
      <section className="page-section">
        <div className="content-card">
          <h2>No active emergency</h2>
          <p>Activate SOS to begin automatic emergency dispatch.</p>
        </div>
      </section>
    );
  }

  const activeOffer =
    emergency.hospitalOffer ||
    emergency.hospitalCandidates?.[emergency.hospitalCandidateIndex] ||
    null;
  const confirmedHospital = emergency.hospitalConfirmationStatus === "confirmed";
  const hospitalName = confirmedHospital
    ? emergency.assignedHospital?.name || activeOffer?.hospitalName
    : activeOffer?.hospitalName;
  const location = emergency.location || {};
  const ambulancePosition =
    ambulanceLocation &&
    Number.isFinite(Number(ambulanceLocation.lat)) &&
    Number.isFinite(Number(ambulanceLocation.lng))
      ? {
          latitude: Number(ambulanceLocation.lat),
          longitude: Number(ambulanceLocation.lng)
        }
      : emergency.assignedAmbulance?.currentLocation?.lat != null &&
          emergency.assignedAmbulance?.currentLocation?.lng != null
        ? {
            latitude: emergency.assignedAmbulance.currentLocation.lat,
            longitude: emergency.assignedAmbulance.currentLocation.lng
          }
        : null;
  const hospitalLocation = confirmedHospital ? emergency.assignedHospital?.location : null;
  const trackingRequest =
    Number.isFinite(location.lat) && Number.isFinite(location.lng)
      ? {
          accidentLatitude: location.lat,
          accidentLongitude: location.lng,
          hospitalLatitude: hospitalLocation?.lat ?? hospitalLocation?.latitude,
          hospitalLongitude: hospitalLocation?.lng ?? hospitalLocation?.longitude,
          hospitalName: emergency.assignedHospital?.name,
          ambulanceId: emergency.assignedAmbulance?.vehicleNumber,
          status: emergency.status
        }
      : null;

  return (
    <section className="page-section">
      <div className="page-heading">
        <div>
          <h1>Emergency Progress</h1>
          <p>Hospital selection and responder coordination are automatic.</p>
        </div>
        <span className="socket-pill online"><Radio size={13} /> Live updates</span>
      </div>

      {error && <div className="responder-toast error" role="alert">{error}</div>}
      <div className="success-message">
        <ShieldCheck size={22} />
        <div>
          <strong>Emergency {emergency.reportId}</strong>
          <p>{statusLabel(emergency.status)} · {emergency.severity} severity</p>
          <small>{emergency.triage?.analysisMethod === "ai" ? "AI assessment" : "Rule-based fallback assessment"}</small>
        </div>
      </div>

      <div className="dashboard-grid">
        <article className="content-card">
          <div className="card-icon"><Hospital size={24} /></div>
          <h3>Automatically selected hospital</h3>
          <p>{hospitalName || "Searching verified nearby hospital availability..."}</p>
          <strong>
            {confirmedHospital
              ? "Admission request accepted"
              : emergency.hospitalConfirmationStatus === "awaiting_response"
                ? "Admission request sent · waiting for confirmation"
                : emergency.hospitalConfirmationStatus === "rejected_all"
                  ? "No hospital accepted the request"
                  : emergency.hospitalConfirmationStatus === "no_suitable_hospital"
                    ? "No suitable hospital with verified availability found"
                    : "Hospital request is being prepared"}
          </strong>
          {activeOffer?.distanceKm != null && (
            <p>
              {activeOffer.distanceKm} km · estimated {activeOffer.estimatedTravelMinutes} min
              {activeOffer.travelTimeSource === "google_maps_traffic"
                ? " (traffic-aware)"
                : " (distance-based estimate)"}
            </p>
          )}
          {confirmedHospital && emergency.assignedHospital?.phone && (
            <p>Hospital contact: {emergency.assignedHospital.phone}</p>
          )}
          {confirmedHospital && emergency.assignedHospital?.location?.address && (
            <p>{emergency.assignedHospital.location.address}</p>
          )}
        </article>

        <article className="content-card">
          <div className="card-icon"><Ambulance size={24} /></div>
          <h3>Ambulance dispatch</h3>
          <p>
            {emergency.assignedAmbulance?.vehicleNumber ||
              (emergency.status === "awaiting_ambulance"
                ? "No verified available ambulance; admin notified"
                : "Awaiting hospital confirmation")}
          </p>
          {emergency.assignedAmbulance?.driverName && (
            <p>{emergency.assignedAmbulance.driverName} · {emergency.assignedAmbulance.driverPhone}</p>
          )}
          {emergency.estimatedArrivalMinutes != null && (
            <p><Clock size={15} /> ETA about {emergency.estimatedArrivalMinutes} min</p>
          )}
          {ambulancePosition && (
            <p>
              Live ambulance position: {ambulancePosition.latitude.toFixed(5)},{" "}
              {ambulancePosition.longitude.toFixed(5)}
            </p>
          )}
          {emergency.assignedAmbulance && trackingRequest && (
            <AmbulanceMap request={trackingRequest} ambulanceLocation={ambulancePosition} />
          )}
          {emergency.assignedAmbulance && !ambulancePosition && (
            <p>Waiting for the ambulance to report its GPS position.</p>
          )}
        </article>

        <article className="content-card">
          <div className="card-icon"><MapPin size={24} /></div>
          <h3>Location & police response</h3>
          <p>{location.address || "GPS location captured"}</p>
          <p>{Number(location.lat).toFixed(6)}, {Number(location.lng).toFixed(6)}</p>
          <strong>Police status: {emergency.policeStatus || "Alert being sent"}</strong>
          <p>
            Emergency contact notification:{" "}
            {{
              not_attempted: "pending",
              not_provided: "no contact number registered",
              not_configured: "not sent — notification webhook is not configured",
              submitted: "accepted by notification webhook",
              failed: "failed"
            }[emergency.contactNotificationStatus] ||
              emergency.contactNotificationStatus ||
              "pending"}
          </p>
          {emergency.contactNotificationError && (
            <small>{emergency.contactNotificationError}</small>
          )}
        </article>

        <article className="content-card">
          <div className="card-icon"><Clock size={24} /></div>
          <h3>Emergency details</h3>
          <p>{emergency.incidentType}</p>
          <p>{emergency.description}</p>
          <p>{emergency.triage?.summary}</p>
          {emergency.triage?.fallbackReason && (
            <small>Fallback reason: {emergency.triage.fallbackReason}</small>
          )}
        </article>
      </div>

      {emergency.message && <p className="disclaimer">{emergency.message}</p>}
    </section>
  );
}
