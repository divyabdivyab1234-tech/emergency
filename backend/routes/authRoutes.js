const express = require("express");
const router = express.Router();
const { register, login, getMe, updateProfile } = require("../controllers/authController");
const { verifyToken } = require("../middleware/authMiddleware");
const { createRateLimiter } = require("../middleware/rateLimitMiddleware");

const authLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  message: "Too many authentication attempts. Please wait a minute and try again."
});

// Public endpoints
router.post("/register", authLimiter, register);
router.post("/login", authLimiter, login);

// Protected endpoints
router.get("/me", verifyToken, getMe);
router.put("/profile", verifyToken, updateProfile);

module.exports = router;
