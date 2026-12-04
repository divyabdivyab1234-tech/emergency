const express = require("express");
const {
  getNotifications,
  acknowledgeNotificationRequest
} = require("../controllers/notificationController");
const { verifyToken, requireRole } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(verifyToken, requireRole("hospital", "police", "admin"));
router.get("/", getNotifications);
router.post("/:id/acknowledge", acknowledgeNotificationRequest);

module.exports = router;
