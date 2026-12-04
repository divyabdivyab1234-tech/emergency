const express = require("express");
const router = express.Router();
const {
  getAdminStats,
  getHeatmapData,
  getAllEmergencies,
  updateEmergencyStatus,
  getAllHospitals,
  seedDemoData,
  createManagedUser
} = require("../controllers/adminController");
const { verifyToken, requireAdmin } = require("../middleware/authMiddleware");

// Protect all admin routes with JWT + Admin role check
router.use(verifyToken, requireAdmin);

router.post("/users", createManagedUser);

// Stats for the 4 Admin KPI Cards
router.get("/stats", getAdminStats);

// Accident coordinates for Google Maps Heatmap Layer
router.get("/heatmap", getHeatmapData);

// Emergency incident management
router.get("/emergencies", getAllEmergencies);
router.patch("/emergencies/:id/status", updateEmergencyStatus);

// Hospital availability list
router.get("/hospitals", getAllHospitals);

// Seed sample data for presentation / viva demo
router.post("/seed", seedDemoData);

module.exports = router;
