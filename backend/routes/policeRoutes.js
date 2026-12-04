const express = require("express");
const {
  getPoliceAlerts,
  updatePoliceAlertStatus
} = require("../controllers/policeController");
const { verifyToken, requireRole } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(verifyToken, requireRole("police", "admin"));
router.get("/alerts", getPoliceAlerts);
router.patch("/alerts/:id/status", updatePoliceAlertStatus);

module.exports = router;
