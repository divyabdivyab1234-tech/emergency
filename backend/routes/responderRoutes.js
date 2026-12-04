const express = require("express");
const router = express.Router();
const {
  getResponderHospitals,
  getResponderAmbulances,
  getResponderEmergencies,
  updateHospitalBeds,
  acceptPatient,
  updateAmbulanceStatus
} = require("../controllers/responderController");
const { verifyToken, requireRole } = require("../middleware/authMiddleware");

router.get(
  "/hospitals",
  verifyToken,
  requireRole("hospital", "ambulance", "admin"),
  getResponderHospitals
);
router.get(
  "/ambulances",
  verifyToken,
  requireRole("hospital", "ambulance", "admin"),
  getResponderAmbulances
);
router.get(
  "/emergencies",
  verifyToken,
  requireRole("hospital", "ambulance", "admin"),
  getResponderEmergencies
);

router.patch(
  "/hospital/:id/beds",
  verifyToken,
  requireRole("hospital", "admin"),
  updateHospitalBeds
);

router.post(
  "/hospital/:id/accept-patient",
  verifyToken,
  requireRole("hospital", "admin"),
  acceptPatient
);

router.patch(
  "/ambulance/:id/status",
  verifyToken,
  requireRole("ambulance", "hospital", "admin"),
  updateAmbulanceStatus
);

module.exports = router;
