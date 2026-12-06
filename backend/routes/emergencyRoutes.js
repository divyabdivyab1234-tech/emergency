const express = require("express");
const router = express.Router();
const {
  assessEmergency,
  createEmergency,
  getNearbyPoliceStations,
  getEmergencyCoordinationStatus,
  getCitizenPoliceTracking,
  requestEmergencyAmbulance,
  getEmergencies,
  getEmergencyById
} = require("../controllers/emergencyController");
const { getPublicNotificationStatus } = require("../controllers/notificationController");
const { verifyToken, requireRole } = require("../middleware/authMiddleware");
const { createRateLimiter } = require("../middleware/rateLimitMiddleware");

const sosLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: "Too many emergency requests from this connection. Please wait briefly."
});

router.post("/assess", assessEmergency);
router.get("/police-stations/nearby", getNearbyPoliceStations);
router.get("/notification-status/:reportId", getPublicNotificationStatus);
router.get("/coordination/:reportId", getEmergencyCoordinationStatus);
router.get(
  "/police-tracking/:reportId",
  verifyToken,
  requireRole("witness", "admin"),
  getCitizenPoliceTracking
);
router.post(
  "/:reportId/request-ambulance",
  sosLimiter,
  verifyToken,
  requireRole("witness", "admin"),
  requestEmergencyAmbulance
);
router.post("/", sosLimiter, createEmergency);
router.get(
  "/",
  verifyToken,
  requireRole("witness", "hospital", "ambulance", "police", "admin"),
  getEmergencies
);
router.get(
  "/:id",
  verifyToken,
  requireRole("witness", "hospital", "ambulance", "police", "admin"),
  getEmergencyById
);

module.exports = router;
