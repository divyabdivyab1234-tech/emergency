const express = require("express");
const router = express.Router();
const {
  assessEmergency,
  createEmergency,
  getEmergencies,
  getEmergencyById
} = require("../controllers/emergencyController");

router.post("/assess", assessEmergency);
router.post("/", createEmergency);
router.get("/", getEmergencies);
router.get("/:id", getEmergencyById);

module.exports = router;
