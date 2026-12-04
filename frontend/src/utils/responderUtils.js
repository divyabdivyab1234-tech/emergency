import { io } from "socket.io-client";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

export const createResponderSocket = () => {
  return io(API_BASE_URL, {
    transports: ["websocket", "polling"],
    autoConnect: true,
    auth: {
      token: localStorage.getItem("smartrescue_token")
    }
  });
};

export const responderFetch = async (path, options = {}) => {
  const token = localStorage.getItem("smartrescue_token");
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || `Request failed (${response.status})`);
  }

  return data;
};

export const calculateDistanceKm = (lat1, lng1, lat2, lng2) => {
  if (
    !Number.isFinite(Number(lat1)) ||
    !Number.isFinite(Number(lng1)) ||
    !Number.isFinite(Number(lat2)) ||
    !Number.isFinite(Number(lng2))
  ) {
    return null;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLng = toRad(Number(lng2) - Number(lng1));
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(Number(lat1))) *
      Math.cos(toRad(Number(lat2))) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

export const estimateEtaMinutes = (distanceKm, speedKmh = 38) => {
  if (distanceKm === null || !Number.isFinite(distanceKm)) return null;
  return Math.max(2, Math.round((distanceKm / speedKmh) * 60));
};

export const formatCoords = (location) => {
  const lat = Number(location?.lat);
  const lng = Number(location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "Coordinates unavailable";
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
};

export const normalizeEmergencyAlert = (raw, referenceLocation = null) => {
  const id = raw?._id || raw?.id || `sos_${Date.now()}`;
  const lat = Number(raw?.location?.lat);
  const lng = Number(raw?.location?.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  let computedEta = raw?.eta || "";
  let distanceKm = null;
  if (hasCoords && referenceLocation) {
    distanceKm = calculateDistanceKm(
      referenceLocation.lat,
      referenceLocation.lng,
      lat,
      lng
    );
    const mins = estimateEtaMinutes(distanceKm);
    if (!computedEta && mins !== null) {
      computedEta = `${mins} mins`;
    }
  }

  return {
    id: String(id),
    incidentType: raw?.incidentType || "Emergency SOS",
    severity: raw?.severity || "Severe",
    status: raw?.status || "pending",
    description: raw?.description || "Immediate emergency assistance requested.",
    location: {
      address: raw?.location?.address || (hasCoords ? `GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})` : "Bengaluru"),
      lat: hasCoords ? lat : 12.9716,
      lng: hasCoords ? lng : 77.5946
    },
    bloodGroup:
      raw?.victimProfile?.bloodGroup ||
      raw?.victim?.bloodGroup ||
      raw?.bloodGroup ||
      "Unknown",
    allergies:
      raw?.victimProfile?.allergies ||
      raw?.victim?.allergies ||
      "None reported",
    witnessName: raw?.witnessName || raw?.victim?.name || "Citizen / Witness",
    witnessPhone: raw?.witnessPhone || raw?.victim?.phone || "",
    assignedHospital: raw?.assignedHospital || null,
    assignedAmbulance: raw?.assignedAmbulance || null,
    eta: computedEta || "7 mins",
    distanceKm,
    timestamp: raw?.createdAt || raw?.timestamp || new Date().toISOString()
  };
};
