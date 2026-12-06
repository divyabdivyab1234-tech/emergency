const express = require("express");
const router = express.Router();
const {
  getResponderHospitals,
  getResponderAmbulances,
  getResponderEmergencies,
  updateHospitalBeds,
  acceptPatient,
  rejectPatient,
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

router.post(
  "/hospital/:id/reject-patient",
  verifyToken,
  requireRole("hospital", "admin"),
  rejectPatient
);

router.patch(
  "/ambulance/:id/status",
  verifyToken,
  requireRole("ambulance", "admin"),
  updateAmbulanceStatus
);

module.exports = router;
