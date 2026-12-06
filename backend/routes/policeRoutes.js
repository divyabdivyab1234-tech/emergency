const express = require("express");
const {
  getPoliceAlerts,
  acknowledgePoliceAlert,
  acceptPoliceAlert,
  rejectPoliceAlert,
  updatePoliceAlertStatus,
  updatePoliceUnitLocation,
  updatePoliceUnitAvailability,
  getAssignedPoliceUnit,
  getAvailablePoliceUnits,
  createPoliceStation,
  createPoliceUnit,
  getPoliceTracking
} = require("../controllers/policeController");
const { verifyToken, requireRole } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(verifyToken, requireRole("police", "admin"));
router.get("/alerts", getPoliceAlerts);
router.post("/alerts/:id/acknowledge", acknowledgePoliceAlert);
router.post("/alerts/:id/accept", acceptPoliceAlert);
router.post("/alerts/:id/reject", rejectPoliceAlert);
router.patch("/alerts/:id/status", updatePoliceAlertStatus);
router.get("/units/me", getAssignedPoliceUnit);
router.get("/units/available", requireRole("admin"), getAvailablePoliceUnits);
router.post("/units/:id/location", updatePoliceUnitLocation);
router.post("/units/:id/status", updatePoliceUnitAvailability);
router.get("/tracking/:reportId", getPoliceTracking);
router.post("/stations", requireRole("admin"), createPoliceStation);
router.post("/units", requireRole("admin"), createPoliceUnit);

module.exports = router;
