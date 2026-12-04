const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const isValidCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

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
      age: Number(medical.age || user?.age) || null,
      bloodGroup: medical.bloodGroup || user?.bloodGroup || "Unknown",
      allergies: medical.allergies || user?.allergies || "None reported",
      familyPhone: medical.emergencyContact || user?.familyPhone || "",
      medicalConditions: medical.medicalConditions || user?.medicalConditions || ""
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
}) => {
  if (
    !isValidCoordinate(latitude, -90, 90) ||
    !isValidCoordinate(longitude, -180, 180)
  ) {
    throw new Error("Emergency report requires valid GPS coordinates.");
  }

  return {
    reportId: `ER${Date.now().toString().slice(-8)}`,
    incidentType,
    description,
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

  const response = await fetch(`${API_BASE_URL}/api/emergencies`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...localReport,
      photoUrl: reportInput.photoUrl || "",
      ...victimContext
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.emergency) {
    throw new Error(data.message || `Emergency dispatch failed (${response.status}).`);
  }

  return {
    ...localReport,
    ...data.emergency,
    id: data.emergency._id,
    reportId: data.emergency.reportId,
    latitude: data.emergency.location.lat,
    longitude: data.emergency.location.lng,
    locationText: data.emergency.location.address,
    persisted: true
  };
};

export const assessEmergencySeverity = async (
  description,
  incidentType = "",
  photoUrl = "",
  victimProfile = {}
) => {
  const response = await fetch(`${API_BASE_URL}/api/emergencies/assess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ description, incidentType, photoUrl, victimProfile })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to complete emergency assessment.");
  }
  return data.assessment;
};

export const getEmergency = async (id) => {
  const response = await fetch(`${API_BASE_URL}/api/emergencies/${encodeURIComponent(id)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.emergency) {
    throw new Error(data.message || `Could not load emergency (${response.status}).`);
  }
  return data.emergency;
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
