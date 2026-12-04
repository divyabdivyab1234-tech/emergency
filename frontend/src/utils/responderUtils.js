import { io } from "socket.io-client";

export const API_BASE_URL = "http://localhost:5000";

export const createResponderSocket = () => {
  return io(API_BASE_URL, {
    transports: ["websocket", "polling"],
    autoConnect: true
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
    lat1 === null ||
    lat1 === undefined ||
    lat1 === "" ||
    lng1 === null ||
    lng1 === undefined ||
    lng1 === "" ||
    lat2 === null ||
    lat2 === undefined ||
    lat2 === "" ||
    lng2 === null ||
    lng2 === undefined ||
    lng2 === "" ||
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
  if (
    location?.lat === null ||
    location?.lat === undefined ||
    location?.lat === "" ||
    location?.lng === null ||
    location?.lng === undefined ||
    location?.lng === ""
  ) {
    return "Coordinates unavailable";
  }
  const lat = Number(location?.lat);
  const lng = Number(location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "Coordinates unavailable";
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
};

export const normalizeEmergencyAlert = (raw, referenceLocation = null) => {
  const id = raw?._id || raw?.id || "unknown";
  const rawLat = raw?.location?.lat;
  const rawLng = raw?.location?.lng;
  const lat = Number(raw?.location?.lat);
  const lng = Number(raw?.location?.lng);
  const hasCoords =
    rawLat !== null &&
    rawLat !== undefined &&
    rawLat !== "" &&
    rawLng !== null &&
    rawLng !== undefined &&
    rawLng !== "" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng);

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
      address:
        raw?.location?.address ||
        (hasCoords ? `GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})` : "Location unavailable"),
      lat: hasCoords ? lat : null,
      lng: hasCoords ? lng : null
    },
    bloodGroup:
      raw?.victimProfile?.bloodGroup ||
      raw?.victim?.bloodGroup ||
      raw?.bloodGroup ||
      "Unknown",
    allergies:
      raw?.victimProfile?.allergies ||
      raw?.victim?.allergies ||
      "Not provided",
    witnessName: raw?.witnessName || raw?.victim?.name || "Not provided",
    witnessPhone: raw?.witnessPhone || raw?.victim?.phone || "",
    assignedHospital: raw?.assignedHospital || null,
    assignedAmbulance: raw?.assignedAmbulance || null,
    hospitalCandidates: raw?.hospitalCandidates || [],
    hospitalCandidateIndex: raw?.hospitalCandidateIndex ?? -1,
    hospitalConfirmationStatus: raw?.hospitalConfirmationStatus || "not_requested",
    hospitalOffer:
      raw?.hospitalOffer || raw?.hospitalCandidates?.[raw?.hospitalCandidateIndex] || null,
    triage: raw?.triage || null,
    policeStatus: raw?.policeStatus || "",
    estimatedArrivalMinutes: raw?.estimatedArrivalMinutes ?? null,
    eta: computedEta,
    distanceKm,
    timestamp: raw?.createdAt || raw?.timestamp || new Date().toISOString()
  };
};
