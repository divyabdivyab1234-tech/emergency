const express = require("express");
const router = express.Router();
const { verifyToken, requireRole } = require("../middleware/authMiddleware");
const {
  geocodeForPoliceSos,
  locateNearestStation,
  triggerPoliceSosAlert,
  retryPoliceAlert,
  getPoliceStations,
  registerPoliceStation,
  getPoliceAlerts,
  getPoliceAlertByEmergency,
  acceptPoliceAlert,
  updatePoliceAlertStatus
} = require("../controllers/policeController");

// Public / Citizen SOS & Tracking endpoints
router.get("/geocode", geocodeForPoliceSos);
router.post("/locate-nearest", locateNearestStation);
router.post("/sos-alert", triggerPoliceSosAlert);
router.post("/alerts/:id/retry", retryPoliceAlert);
router.get("/alerts/by-emergency/:id", getPoliceAlertByEmergency);
router.get("/stations", getPoliceStations);

// Protected Police & Admin endpoints
router.post("/stations", verifyToken, requireRole("police", "admin"), registerPoliceStation);
router.get("/alerts", verifyToken, requireRole("police", "admin"), getPoliceAlerts);
router.patch("/alerts/:id/accept", verifyToken, requireRole("police", "admin"), acceptPoliceAlert);
router.patch("/alerts/:id/status", verifyToken, requireRole("police", "admin"), updatePoliceAlertStatus);

module.exports = router;
