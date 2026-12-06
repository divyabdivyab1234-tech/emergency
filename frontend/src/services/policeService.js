import { responderFetch } from "../utils/responderUtils";

export const getPoliceAlerts = () => responderFetch("/api/police/alerts");

export const getAssignedPoliceUnit = () => responderFetch("/api/police/units/me");

export const acknowledgePoliceDelivery = (notificationId) =>
  responderFetch(`/api/notifications/${encodeURIComponent(notificationId)}/acknowledge`, {
    method: "POST"
  });

export const acknowledgePoliceAlert = (notificationId) =>
  responderFetch(`/api/police/alerts/${encodeURIComponent(notificationId)}/acknowledge`, {
    method: "POST"
  });

export const acceptPoliceAlert = (notificationId) =>
  responderFetch(`/api/police/alerts/${encodeURIComponent(notificationId)}/accept`, {
    method: "POST"
  });

export const rejectPoliceAlert = (notificationId, reason) =>
  responderFetch(`/api/police/alerts/${encodeURIComponent(notificationId)}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason })
  });

export const updatePoliceAlertStatus = (notificationId, status) =>
  responderFetch(`/api/police/alerts/${encodeURIComponent(notificationId)}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status })
  });

export const updatePoliceUnitLocation = (unitId, latitude, longitude) =>
  responderFetch(`/api/police/units/${encodeURIComponent(unitId)}/location`, {
    method: "POST",
    body: JSON.stringify({ latitude, longitude, isSimulated: false })
  });

export const getCitizenPoliceTracking = (reportId) =>
  responderFetch(`/api/emergencies/police-tracking/${encodeURIComponent(reportId)}`);
