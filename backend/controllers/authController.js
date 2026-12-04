const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Generate JWT Helper
const generateToken = (user) => {
  return jwt.sign(
    {
      id: user._id,
      role: user.role,
      name: user.name,
      email: user.email
    },
    process.env.JWT_SECRET || "fallback_secret_key",
    { expiresIn: "7d" }
  );
};

// @desc    Register a new user (Witness, Hospital Staff, Admin)
// @route   POST /api/auth/register
exports.register = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      role,
      phone,
      bloodGroup,
      allergies,
      familyPhone,
      hospitalName,
      policeStationName,
      stationId
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide name, email, and password."
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    // Hash password with bcryptjs
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const allowedRoles = ["witness", "user", "hospital", "admin", "ambulance", "police"];
    const sanitizedRole = allowedRoles.includes(role) ? role : "witness";

    // Create user
    const newUser = await User.create({
      name,
      email: email.toLowerCase(),
      password: hashedPassword,
      role: sanitizedRole,
      phone: phone || "",
      bloodGroup: bloodGroup || "Unknown",
      allergies: allergies || "None reported",
      familyPhone: familyPhone || "",
      hospitalName: hospitalName || "",
      policeStationName: policeStationName || "",
      stationId: stationId || ""
    });

    const token = generateToken(newUser);

    return res.status(201).json({
      success: true,
      message: "Registration successful!",
      token,
      user: {
        id: newUser._id,
        name: newUser.name,
        email: newUser.email,
        role: newUser.role,
        phone: newUser.phone,
        age: newUser.age,
        bloodGroup: newUser.bloodGroup,
        allergies: newUser.allergies,
        medicalConditions: newUser.medicalConditions,
        familyPhone: newUser.familyPhone,
        hospitalName: newUser.hospitalName,
        policeStationName: newUser.policeStationName,
        stationId: newUser.stationId
      }
    });
  } catch (error) {
    console.error("Registration error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error during registration.",
      error: error.message
    });
  }
};

// @desc    Login user & get JWT token
// @route   POST /api/auth/login
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please enter both email and password."
      });
    }

    // Find user by email
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials."
      });
    }

    // Compare password hash
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials."
      });
    }

    const token = generateToken(user);

    return res.status(200).json({
      success: true,
      message: "Login successful!",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        age: user.age,
        bloodGroup: user.bloodGroup,
        allergies: user.allergies,
        medicalConditions: user.medicalConditions,
        familyPhone: user.familyPhone,
        hospitalName: user.hospitalName,
        policeStationName: user.policeStationName,
        stationId: user.stationId
      }
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error during login.",
      error: error.message
    });
  }
};

// @desc    Get currently logged in user profile
// @route   GET /api/auth/me
exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-password");
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found."
      });
    }

    return res.status(200).json({
      success: true,
      user
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch profile.",
      error: error.message
    });
  }
};

// @desc    Update current user's medical & emergency profile
// @route   PUT /api/auth/profile
exports.updateProfile = async (req, res) => {
  try {
    const body = req.body || {};
    const updates = {};

    if (typeof body.name === "string" && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (body.age !== undefined && body.age !== "") {
      const parsedAge = Number(body.age);
      if (Number.isFinite(parsedAge) && parsedAge >= 0 && parsedAge <= 130) {
        updates.age = Math.floor(parsedAge);
      }
    }
    if (typeof body.phone === "string") {
      updates.phone = body.phone.trim();
    }
    if (typeof body.bloodGroup === "string") {
      updates.bloodGroup = body.bloodGroup || "Unknown";
    }
    if (typeof body.allergies === "string") {
      updates.allergies = body.allergies.trim() || "None reported";
    }
    if (typeof body.medicalConditions === "string") {
      updates.medicalConditions = body.medicalConditions.trim();
    }
    const nextFamilyPhone = body.familyPhone ?? body.emergencyContact;
    if (typeof nextFamilyPhone === "string") {
      updates.familyPhone = nextFamilyPhone.trim();
    }

    const user = await User.findByIdAndUpdate(req.user.id, updates, {
      new: true,
      runValidators: true
    }).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found."
      });
    }

    return res.status(200).json({
      success: true,
      message: "Medical profile updated successfully.",
      user
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to update medical profile.",
      error: error.message
    });
  }
};
