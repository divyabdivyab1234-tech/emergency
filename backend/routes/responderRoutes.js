const express = require("express");
const jwt = require("jsonwebtoken");
const router = express.Router();
const {
  getResponderHospitals,
  getResponderAmbulances,
  getResponderEmergencies,
  updateHospitalBeds,
  respondToHospitalRequest,
  acceptPatient,
  updateAmbulanceStatus
} = require("../controllers/responderController");

// Enforce responder role when a JWT is provided while keeping direct demo calls functional
const requireResponderIfAuthenticated = (...allowedRoles) => {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return next();
    }

    try {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET || "fallback_secret_key"
      );
      req.user = decoded;

      if (!allowedRoles.includes(decoded.role)) {
        return res.status(403).json({
          success: false,
          message: `Forbidden. Requires one of: ${allowedRoles.join(", ")}`
        });
      }

      return next();
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token."
      });
    }
  };
};

router.get("/hospitals", getResponderHospitals);
router.get("/ambulances", getResponderAmbulances);
router.get("/emergencies", getResponderEmergencies);

router.patch(
  "/hospital/:id/beds",
  requireResponderIfAuthenticated("hospital", "admin"),
  updateHospitalBeds
);

router.post(
  "/hospital/:id/emergencies/:emergencyId/response",
  requireResponderIfAuthenticated("hospital", "admin"),
  (req, res, next) => {
    req.body = { ...(req.body || {}), emergencyId: req.params.emergencyId };
    return respondToHospitalRequest(req, res, next);
  }
);

router.post(
  "/hospital/:id/accept-patient",
  requireResponderIfAuthenticated("hospital", "admin"),
  acceptPatient
);

router.patch(
  "/ambulance/:id/status",
  requireResponderIfAuthenticated("ambulance", "hospital", "admin"),
  updateAmbulanceStatus
);

module.exports = router;
