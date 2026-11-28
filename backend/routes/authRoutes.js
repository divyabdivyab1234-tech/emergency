const express = require("express");
const router = express.Router();
const { register, login, getMe } = require("../controllers/authController");
const { verifyToken } = require("../middleware/authMiddleware");

// Public endpoints
router.post("/register", register);
router.post("/login", login);

// Protected endpoint
router.get("/me", verifyToken, getMe);

module.exports = router;
