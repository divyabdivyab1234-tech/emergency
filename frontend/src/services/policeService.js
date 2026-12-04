import { responderFetch } from "../utils/responderUtils";

export const getPoliceAlerts = () => responderFetch("/api/police/alerts");

export const acknowledgePoliceDelivery = (notificationId) =>
  responderFetch(`/api/notifications/${encodeURIComponent(notificationId)}/acknowledge`, {
    method: "POST"
  });

export const updatePoliceAlertStatus = (notificationId, status) =>
  responderFetch(`/api/police/alerts/${encodeURIComponent(notificationId)}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status })
  });
