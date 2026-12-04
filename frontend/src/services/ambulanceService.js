import { io } from "socket.io-client";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const getAuthHeaders = (includeJson = false) => {
  const headers = {};
  const token = localStorage.getItem("smartrescue_token");
  if (includeJson) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
};

export const createAmbulanceRequest = async (payload) => {
  const response = await fetch(`${API_BASE_URL}/api/ambulance/requests`, {
    method: "POST",
    headers: getAuthHeaders(true),
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to request ambulance");
  }
  return data;
};

export const getAmbulanceRequests = async (params = {}) => {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.hospitalId) query.set("hospitalId", params.hospitalId);
  const qs = query.toString() ? `?${query.toString()}` : "";
  const response = await fetch(`${API_BASE_URL}/api/ambulance/requests${qs}`, {
    headers: getAuthHeaders()
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || "Failed to load ambulance requests");
  }
  return data;
};

export const acceptAmbulanceRequest = async (requestId, payload = {}) => {
  const response = await fetch(
    `${API_BASE_URL}/api/ambulance/requests/${encodeURIComponent(requestId)}/accept`,
    {
      method: "PATCH",
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload)
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || "Failed to accept ambulance request");
  }
  return data;
};

export const getCurrentAmbulanceRequest = async (reportId) => {
  const query = reportId ? `?reportId=${encodeURIComponent(reportId)}` : "";
  const response = await fetch(`${API_BASE_URL}/api/ambulance/current${query}`, {
    headers: getAuthHeaders()
  });
  const data = await response.json();
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(data.message || "No ambulance request found");
  }
  return data;
};

export const getAmbulanceTracking = async (requestId) => {
  const response = await fetch(
    `${API_BASE_URL}/api/ambulance/tracking/${encodeURIComponent(requestId)}`,
    { headers: getAuthHeaders() }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to load ambulance tracking");
  }
  return data;
};

export const updateAmbulanceLocation = async (
  ambulanceId,
  requestId,
  latitude,
  longitude
) => {
  const response = await fetch(
    `${API_BASE_URL}/api/ambulance/${encodeURIComponent(ambulanceId)}/location`,
    {
      method: "PUT",
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        requestId,
        latitude,
        longitude,
        timestamp: new Date().toISOString()
      })
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "Failed to update ambulance location");
  }
  return data;
};

export const createAmbulanceSocket = () =>
  io(API_BASE_URL, {
    transports: ["websocket", "polling"],
    auth: {
      token: localStorage.getItem("smartrescue_token")
    }
  });
