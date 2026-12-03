const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const User = require("../models/User");

const CRITICAL_KEYWORDS = [
  "unconscious",
  "not breathing",
  "stopped breathing",
  "cardiac arrest",
  "heart attack",
  "chest pain",
  "severe bleeding",
  "heavy bleeding",
  "head injury",
  "head trauma",
  "unresponsive",
  "stroke",
  "seizure",
  "choking",
  "burn",
  "critical",
  "pile-up",
  "trapped"
];

const HIGH_KEYWORDS = [
  "fracture",
  "broken",
  "bleeding",
  "accident",
  "collision",
  "crash",
  "injury",
  "pain",
  "difficulty breathing",
  "shortness of breath",
  "fainted",
  "dizzy",
  "vomiting"
];

const analyzeEmergencyText = (description = "", incidentType = "") => {
  const text = `${incidentType} ${description}`.toLowerCase();
  const matchedCritical = CRITICAL_KEYWORDS.filter((kw) => text.includes(kw));
  const matchedHigh = HIGH_KEYWORDS.filter((kw) => text.includes(kw));

  let severity = "Moderate";
  let score = 45;
  let summary =
    "Medical evaluation is recommended. Monitor symptoms closely and contact nearby care if condition worsens.";
  const recommendedFacilities = ["Emergency Department"];
  const firstAidSteps = [
    "Keep the patient calm, seated or lying comfortably, and monitor responsiveness.",
    "Gather medical profile details (blood group, allergies, medications) for responders."
  ];

  if (matchedCritical.length > 0 || text.includes("cardiac")) {
    severity = "Critical";
    score = Math.min(98, 82 + matchedCritical.length * 4);
    summary =
      "Immediate emergency medical intervention and ambulance dispatch are strongly recommended.";
    recommendedFacilities.push("ICU", "Trauma Care", "Ventilator", "Ambulance");
    if (text.includes("bleeding")) {
      recommendedFacilities.push("Blood Bank");
    }
    firstAidSteps.unshift(
      "Activate Emergency SOS immediately and keep airway clear; do not move the victim unnecessarily if spinal/head trauma is suspected."
    );
    if (text.includes("bleeding")) {
      firstAidSteps.push("Apply firm, direct pressure with a clean cloth to control bleeding.");
    }
    if (text.includes("not breathing") || text.includes("cardiac")) {
      firstAidSteps.push("Begin CPR if trained and the person has no pulse or normal breathing.");
    }
  } else if (matchedHigh.length > 0 || text.includes("road accident")) {
    severity = "High";
    score = Math.min(80, 62 + matchedHigh.length * 4);
    summary =
      "Urgent medical attention is advised. Dispatching emergency transport or visiting an emergency center promptly is recommended.";
    recommendedFacilities.push("Trauma Care", "Ambulance");
    if (text.includes("breathing")) {
      recommendedFacilities.push("Oxygen");
    }
    firstAidSteps.unshift(
      "Ensure the scene is safe from traffic or hazards before assisting the injured person."
    );
    if (text.includes("fracture") || text.includes("broken")) {
      firstAidSteps.push("Immobilize the injured limb without attempting to realign the bone.");
    }
  }

  return {
    severity,
    score,
    summary,
    recommendedFacilities: [...new Set(recommendedFacilities)],
    firstAidSteps,
    matchedKeywords: [...new Set([...matchedCritical, ...matchedHigh])]
  };
};

const extractOptionalUser = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  try {
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "fallback_secret_key"
    );
    return await User.findById(decoded.id).select("-password");
  } catch {
    return null;
  }
};

// @desc    AI-style triage assessment for emergency description
// @route   POST /api/emergencies/assess
exports.assessEmergency = async (req, res) => {
  try {
    const { description = "", incidentType = "" } = req.body || {};
    if (!String(description).trim()) {
      return res.status(400).json({
        success: false,
        message: "Please provide an emergency description to assess."
      });
    }

    const assessment = analyzeEmergencyText(String(description), String(incidentType));
    return res.status(200).json({
      success: true,
      assessment
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to assess emergency.",
      error: error.message
    });
  }
};

// @desc    Create and broadcast a new emergency / SOS report
// @route   POST /api/emergencies
exports.createEmergency = async (req, res) => {
  try {
    const body = req.body || {};
    const lat = Number(body.latitude ?? body.location?.lat ?? body.location?.latitude);
    const lng = Number(body.longitude ?? body.location?.lng ?? body.location?.longitude);

    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude coordinates are required."
      });
    }

    const user = await extractOptionalUser(req);
    const reportId =
      typeof body.reportId === "string" && body.reportId.trim()
        ? body.reportId.trim()
        : `ER${Date.now().toString().slice(-8)}`;

    const address =
      body.locationText ||
      body.location?.address ||
      `GPS coordinates: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    const allowedIncidents = Emergency.schema.path("incidentType").enumValues;
    const rawIncident = body.incidentType || "Emergency SOS";
    const incidentType = allowedIncidents.includes(rawIncident) ? rawIncident : "Other";

    const allowedSeverities = Emergency.schema.path("severity").enumValues;
    const rawSeverity = body.severity || "Severe";
    const severity = allowedSeverities.includes(rawSeverity) ? rawSeverity : "Severe";

    const victimProfile = {
      bloodGroup: body.victimProfile?.bloodGroup || user?.bloodGroup || "Unknown",
      allergies: body.victimProfile?.allergies || user?.allergies || "None reported",
      familyPhone: body.victimProfile?.familyPhone || user?.familyPhone || ""
    };

    const emergency = await Emergency.create({
      reportId,
      reportedBy: user?._id || null,
      witnessName: body.witnessName || user?.name || "Anonymous Witness",
      witnessPhone: body.witnessPhone || user?.phone || "",
      incidentType,
      location: {
        address,
        lat,
        lng
      },
      photoUrl: body.photoUrl || "",
      description: body.description || "Immediate emergency assistance requested",
      severity,
      status: "pending",
      victimProfile
    });

    if (req.io) {
      const alertPayload = {
        _id: emergency._id,
        id: emergency._id.toString(),
        reportId: emergency.reportId,
        incidentType: emergency.incidentType,
        severity: emergency.severity,
        status: emergency.status,
        description: emergency.description,
        location: emergency.location,
        witnessName: emergency.witnessName,
        witnessPhone: emergency.witnessPhone,
        victimProfile: emergency.victimProfile,
        createdAt: emergency.createdAt,
        timestamp: emergency.createdAt
      };

      req.io.to("admin_room").emit("new_sos_alert", alertPayload);
      req.io.to("hospital_room").emit("new_sos_alert", alertPayload);
      req.io.to("ambulance_room").emit("new_sos_alert", alertPayload);
      req.io.emit("global_emergency_alert", alertPayload);
    }

    return res.status(201).json({
      success: true,
      message: "Emergency report saved and responders alerted.",
      emergency,
      reportId: emergency.reportId
    });
  } catch (error) {
    console.error("Create emergency error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create emergency report.",
      error: error.message
    });
  }
};

// @desc    Get recent emergencies
// @route   GET /api/emergencies
exports.getEmergencies = async (req, res) => {
  try {
    const filter = req.query.reportId ? { reportId: req.query.reportId } : {};
    const emergencies = await Emergency.find(filter)
      .populate("assignedHospital", "name phone location")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status")
      .sort({ createdAt: -1 })
      .limit(50);

    return res.status(200).json({
      success: true,
      count: emergencies.length,
      emergencies
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch emergencies.",
      error: error.message
    });
  }
};

// @desc    Get emergency by MongoDB _id or reportId
// @route   GET /api/emergencies/:id
exports.getEmergencyById = async (req, res) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { $or: [{ _id: id }, { reportId: id }] }
      : { reportId: id };

    const emergency = await Emergency.findOne(query)
      .populate("assignedHospital", "name phone location icuBeds generalBeds")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency not found."
      });
    }

    return res.status(200).json({
      success: true,
      emergency
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch emergency.",
      error: error.message
    });
  }
};
