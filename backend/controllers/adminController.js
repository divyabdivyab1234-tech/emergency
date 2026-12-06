const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const User = require("../models/User");

exports.createManagedUser = async (req, res) => {
  const { name, email, password, role, assignedHospital, assignedAmbulance } = req.body || {};
  const allowedRoles = ["admin", "hospital", "ambulance", "police"];
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (
    typeof name !== "string" ||
    !name.trim() ||
    !normalizedEmail.includes("@") ||
    typeof password !== "string" ||
    password.length < 6 ||
    !allowedRoles.includes(role)
  ) {
    return res.status(400).json({
      success: false,
      message: "Provide a name, valid email, password of at least 6 characters, and an authorized staff role."
    });
  }

  try {
    if (
      (role === "hospital" && !mongoose.Types.ObjectId.isValid(assignedHospital)) ||
      (role === "ambulance" && !mongoose.Types.ObjectId.isValid(assignedAmbulance))
    ) {
      return res.status(400).json({
        success: false,
        message:
          role === "hospital"
            ? "A registered hospital must be assigned to hospital staff."
            : "A registered ambulance must be assigned to ambulance staff."
      });
    }

    const [hospital, ambulance] = await Promise.all([
      role === "hospital" ? Hospital.findById(assignedHospital) : null,
      role === "ambulance" ? Ambulance.findById(assignedAmbulance) : null
    ]);
    if (role === "hospital" && !hospital) {
      return res.status(404).json({ success: false, message: "Assigned hospital not found." });
    }
    if (role === "ambulance" && !ambulance) {
      return res.status(404).json({ success: false, message: "Assigned ambulance not found." });
    }

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role,
      ...(hospital ? { assignedHospital: hospital._id, hospitalName: hospital.name } : {}),
      ...(ambulance ? { assignedAmbulance: ambulance._id } : {})
    });

    return res.status(201).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        assignedHospital: user.assignedHospital || null,
        assignedAmbulance: user.assignedAmbulance || null
      }
    });
  } catch (error) {
    console.error("Failed to provision staff account:", error);
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "An account with this email already exists."
          : "Failed to create staff account."
    });
  }
};

// @desc    Get Admin Dashboard 4 Summary Cards & High-level KPIs
// @route   GET /api/admin/stats
exports.getAdminStats = async (req, res) => {
  try {
    const totalEmergencies = await Emergency.countDocuments();
    const activeEmergencies = await Emergency.countDocuments({
      status: { $in: ["pending", "assigned", "en_route", "hospital_admitted"] }
    });
    const activeAmbulances = await Ambulance.countDocuments({
      status: { $in: ["Dispatched", "EnRoute", "Busy"] }
    });
    const hospitalsOnline = await Hospital.countDocuments({
      status: "Online"
    });

    // Also get bed summaries across all hospitals
    const hospitals = await Hospital.find();
    let totalAvailableIcu = 0;
    let totalAvailableGeneral = 0;
    hospitals.forEach((h) => {
      totalAvailableIcu += h.icuBeds ? h.icuBeds.available : 0;
      totalAvailableGeneral += h.generalBeds ? h.generalBeds.available : 0;
    });

    return res.status(200).json({
      success: true,
      data: {
        totalEmergencies,
        activeEmergencies,
        activeAmbulances,
        hospitalsOnline,
        totalAvailableIcu,
        totalAvailableGeneral
      }
    });
  } catch (error) {
    console.error("Admin stats error:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching admin stats.",
      error: error.message
    });
  }
};

// @desc    Get coordinates & severity for accident Heatmap Layer
// @route   GET /api/admin/heatmap
exports.getHeatmapData = async (req, res) => {
  try {
    const emergencies = await Emergency.find()
      .select("location severity incidentType createdAt status")
      .sort({ createdAt: -1 });

    // Map into heatmap points format
    const points = emergencies
      .filter((e) => e.location && typeof e.location.lat === "number" && typeof e.location.lng === "number")
      .map((e) => {
        let weight = 1;
        if (e.severity === "Critical" || e.severity === "Severe") weight = 3;
        else if (e.severity === "High" || e.severity === "Moderate") weight = 2;

        return {
          id: e._id,
          lat: e.location.lat,
          lng: e.location.lng,
          weight,
          severity: e.severity,
          incidentType: e.incidentType,
          status: e.status,
          address: e.location.address || "Location unavailable",
          createdAt: e.createdAt
        };
      });

    return res.status(200).json({
      success: true,
      count: points.length,
      points
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching heatmap data.",
      error: error.message
    });
  }
};

// @desc    Get all emergencies with filters
// @route   GET /api/admin/emergencies
exports.getAllEmergencies = async (req, res) => {
  try {
    const emergencies = await Emergency.find()
      .populate("assignedHospital", "name location phone")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: emergencies.length,
      emergencies
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error retrieving emergencies.",
      error: error.message
    });
  }
};

// @desc    Update emergency status (Admin / Dispatcher action)
// @route   PATCH /api/admin/emergencies/:id/status
exports.updateEmergencyStatus = async (req, res) => {
  try {
    const { status, severity, assignedHospital, assignedAmbulance } = req.body;
    const updateFields = {};

    if (status) updateFields.status = status;
    if (severity) updateFields.severity = severity;
    if (assignedHospital) updateFields.assignedHospital = assignedHospital;
    if (assignedAmbulance) updateFields.assignedAmbulance = assignedAmbulance;

    const updated = await Emergency.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: "Emergency not found." });
    }

    if (req.io) {
      const payload = {
        emergencyId: updated._id,
        status: updated.status
      };
      req.io.emit("emergency_status_updated", payload);
      req.io.to(`emergency_${updated._id}`).emit("emergency_status_updated", payload);
    }

    return res.status(200).json({
      success: true,
      message: "Emergency status updated.",
      emergency: updated
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating emergency.",
      error: error.message
    });
  }
};

// @desc    Get list of all hospitals with real-time bed counts
// @route   GET /api/admin/hospitals
exports.getAllHospitals = async (req, res) => {
  try {
    const hospitals = await Hospital.find().sort({ name: 1 });
    return res.status(200).json({
      success: true,
      count: hospitals.length,
      hospitals
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error retrieving hospitals.",
      error: error.message
    });
  }
};

// @route   POST /api/admin/seed
exports.seedDemoData = async (_req, res) => res.status(410).json({
  success: false,
  message: "Synthetic dispatch records are disabled. Register verified hospital and ambulance data instead."
});
