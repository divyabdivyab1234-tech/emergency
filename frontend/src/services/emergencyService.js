const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const isValidCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

export const generateEmergencyReportId = () => {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("Secure emergency report IDs are unavailable in this browser.");
  }

  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const randomPart = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `ER${randomPart.toUpperCase()}`;
};

const getSavedVictimContext = () => {
  let medical = {};
  let user = null;

  try {
    medical = JSON.parse(localStorage.getItem("medicalProfile") || "{}") || {};
  } catch {
    medical = {};
  }

  try {
    user = JSON.parse(localStorage.getItem("smartrescue_user") || "null");
  } catch {
    user = null;
  }

  return {
    witnessName: medical.name || user?.name || "Anonymous Witness",
    witnessPhone: user?.phone || "",
    victimProfile: {
      bloodGroup: medical.bloodGroup || user?.bloodGroup || "Unknown",
      allergies: medical.allergies || user?.allergies || "None reported",
      familyPhone: medical.emergencyContact || user?.familyPhone || ""
    }
  };
};

export const getCurrentLocation = () =>
  new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const error = new Error("Geolocation is not supported by this browser.");
      error.code = "UNSUPPORTED";
      reject(error);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (
          !isValidCoordinate(coords.latitude, -90, 90) ||
          !isValidCoordinate(coords.longitude, -180, 180)
        ) {
          reject(new Error("GPS returned invalid coordinates."));
          return;
        }

        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude
        });
      },
      reject,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );
  });

export const createEmergencyReport = ({
  latitude,
  longitude,
  incidentType,
  description = "",
  locationText,
  severity = "Severe",
  reportId = generateEmergencyReportId()
}) => {
  if (
    !isValidCoordinate(latitude, -90, 90) ||
    !isValidCoordinate(longitude, -180, 180)
  ) {
    throw new Error("Emergency report requires valid GPS coordinates.");
  }

  return {
    reportId,
    incidentType,
    description,
    severity,
    locationText: locationText || "Location captured from GPS",
    latitude,
    longitude,
    timestamp: new Date().toISOString()
  };
};

export const submitEmergencyReport = async (reportInput) => {
  const localReport = createEmergencyReport(reportInput);
  const victimContext = getSavedVictimContext();
  const token = localStorage.getItem("smartrescue_token");

  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/emergencies`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...localReport,
        photoUrl: reportInput.photoUrl || "",
        ...victimContext
      })
    });

  } catch (error) {
    console.warn("Could not reach the emergency reporting service:", error.message);
    return {
      ...localReport,
      persisted: false,
      persistenceError: "The server could not be reached. This report was not registered."
    };
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || `Emergency registration failed (${response.status}).`);
  }

  const emergency = data.emergency || {};
  return {
    ...localReport,
    _id: emergency._id,
    id: emergency._id,
    reportId: data.reportId || emergency.reportId || localReport.reportId,
    severity: emergency.severity || data.assessment?.severity || localReport.severity,
    severityAssessment: emergency.severityAssessment || data.assessment || null,
    status: emergency.status || "pending",
    createdAt: emergency.createdAt || localReport.timestamp,
    persisted: true
  };
};

export const getNearbyPoliceStations = async ({
  latitude,
  longitude,
  radius = 10
}) => {
  const params = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
    radius: String(radius)
  });
  const response = await fetch(
    `${API_BASE_URL}/api/emergencies/police-stations/nearby?${params}`
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to identify nearby police stations.");
  }
  return data;
};

export const getEmergencyNotificationStatus = async (reportId) => {
  const response = await fetch(
    `${API_BASE_URL}/api/emergencies/notification-status/${encodeURIComponent(reportId)}`
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to load notification status.");
  }
  return data;
};

export const getEmergencyCoordinationStatus = async (reportId) => {
  const response = await fetch(
    `${API_BASE_URL}/api/emergencies/coordination/${encodeURIComponent(reportId)}`
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to load response coordination status.");
  }
  return data;
};

export const requestEmergencyAmbulance = async (reportId) => {
  const token = localStorage.getItem("smartrescue_token");
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(
    `${API_BASE_URL}/api/emergencies/${encodeURIComponent(reportId)}/request-ambulance`,
    { method: "POST", headers }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to request an ambulance.");
  }
  return data;
};

export const assessEmergencySeverity = async (description, incidentType = "") => {
  const response = await fetch(`${API_BASE_URL}/api/emergencies/assess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ description, incidentType })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to complete emergency assessment.");
  }
  return data.assessment;
};

export const saveUserMedicalProfile = async (profile) => {
  localStorage.setItem("medicalProfile", JSON.stringify(profile));
  const token = localStorage.getItem("smartrescue_token");

  if (!token) {
    return { savedToServer: false, user: null };
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      name: profile.name,
      age: profile.age,
      bloodGroup: profile.bloodGroup,
      allergies: profile.allergies,
      medicalConditions: profile.medicalConditions,
      familyPhone: profile.emergencyContact
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Saved locally, but server sync failed.");
  }

  if (data.user) {
    localStorage.setItem("smartrescue_user", JSON.stringify(data.user));
  }
  return { savedToServer: true, user: data.user };
};
