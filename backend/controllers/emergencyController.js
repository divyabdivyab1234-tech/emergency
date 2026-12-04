const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const User = require("../models/User");
const { getJwtSecret } = require("../middleware/authMiddleware");
const { validateLatLng } = require("../utils/geospatial");
const { analyzeEmergencyAssessment } = require("../services/severityAssessmentService");
const { recordAuditLog } = require("../services/auditLogService");
const { findNearbyPoliceStations } = require("../services/policeStationService");
const notificationService = require("../services/emergencyNotificationService");

const extractOptionalUser = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return null;
  }

  if (!authHeader.startsWith("Bearer ")) {
    const error = new Error("Invalid authorization header.");
    error.status = 401;
    throw error;
  }

  const token = authHeader.split(" ")[1];
  const decoded = jwt.verify(token, getJwtSecret());
  const user = await User.findById(decoded.id).select("-password");
  if (!user) {
    const error = new Error("The authenticated account was not found.");
    error.status = 401;
    throw error;
  }
  return user;
};

const startNotificationDispatch = (emergency, io) => {
  notificationService.dispatchEmergencyNotifications(emergency, io).catch((error) => {
    console.error("Could not start emergency notifications:", error);
  });
};

const ensureInitialAssignmentRecord = async (emergency) => {
  if (!emergency?._id || mongoose.connection.readyState !== 1) return null;
  try {
    return await EmergencyAssignment.findOneAndUpdate(
      { emergencyId: emergency._id },
      {
        $setOnInsert: {
          emergencyId: emergency._id,
          reportId: emergency.reportId,
          hospitalStatus: "Searching",
          ambulanceStatus: "Pending",
          activityLog: [
            {
              stage: "sos_created",
              message: "Emergency registered; hospital and police coordination initialized.",
              actorRole: "system"
            }
          ]
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    console.error("Could not initialize emergency assignment record:", error.message);
    return null;
  }
};

const getEmergencyRetryPayload = (emergency) => ({
  _id: emergency._id,
  id: emergency._id,
  reportId: emergency.reportId,
  incidentType: emergency.incidentType,
  severity: emergency.severity,
  severityAssessment: emergency.severityAssessment,
  status: emergency.status,
  coordination: emergency.coordination,
  medicalProfileAvailable: Boolean(emergency.medicalProfileAvailable),
  location: emergency.location,
  createdAt: emergency.createdAt
});

// @desc    Rule-based preliminary triage assessment for emergency description
// @route   POST /api/emergencies/assess
exports.assessEmergency = async (req, res) => {
  try {
    const {
      description = "",
      incidentType = "",
      symptoms = [],
      imageProvided = false
    } = req.body || {};
    if (!String(description).trim() && (!Array.isArray(symptoms) || symptoms.length === 0)) {
      return res.status(400).json({
        success: false,
        message: "Please provide an emergency description or symptoms to assess."
      });
    }

    const user = await extractOptionalUser(req).catch(() => null);
    const medicalContext =
      user && user.medicalConsent?.shareDuringEmergency !== false ? user : null;

    const assessment = analyzeEmergencyAssessment({
      description: String(description),
      incidentType: String(incidentType),
      symptoms,
      medicalContext,
      imageProvided: Boolean(imageProvided)
    });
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
    const { valid, latitude: lat, longitude: lng } = validateLatLng(
      body.latitude ?? body.location?.lat ?? body.location?.latitude,
      body.longitude ?? body.location?.lng ?? body.location?.longitude
    );

    if (!valid) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude coordinates are required."
      });
    }

    const suppliedReportId =
      typeof body.reportId === "string" ? body.reportId.trim() : "";
    if (suppliedReportId.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Report ID must be 80 characters or fewer."
      });
    }

    const user = await extractOptionalUser(req);
    if (suppliedReportId) {
      const existingEmergency = await Emergency.findOne({ reportId: suppliedReportId });
      if (existingEmergency) {
        const isOwner =
          user && String(existingEmergency.reportedBy || "") === String(user._id);
        const isResponder =
          user && ["admin", "hospital", "ambulance"].includes(user.role);
        if (existingEmergency.reportedBy && !isOwner && !isResponder) {
          return res.status(403).json({
            success: false,
            message: "You are not authorized to access this emergency report."
          });
        }

        startNotificationDispatch(existingEmergency, req.io);
        return res.status(200).json({
          success: true,
          message: "This emergency report was already registered.",
          emergency: getEmergencyRetryPayload(existingEmergency),
          reportId: existingEmergency.reportId,
          duplicate: true
        });
      }
    }

    const reportId =
      suppliedReportId || `ER${crypto.randomBytes(16).toString("hex").toUpperCase()}`;

    const address =
      body.locationText ||
      body.location?.address ||
      `GPS coordinates: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    const allowedIncidents = Emergency.schema.path("incidentType").enumValues;
    const rawIncident = body.incidentType || "Emergency SOS";
    const incidentType = allowedIncidents.includes(rawIncident) ? rawIncident : "Other";

    const description =
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim().slice(0, 2000)
        : "Immediate emergency assistance requested";
    const symptoms = Array.isArray(body.symptoms)
      ? body.symptoms.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : typeof body.symptoms === "string"
        ? body.symptoms.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20)
        : [];

    const canRetrieveMedicalProfile =
      Boolean(user) && user.medicalConsent?.shareDuringEmergency !== false;
    const hasProfileDetails = Boolean(
      canRetrieveMedicalProfile &&
        ((user.bloodGroup && user.bloodGroup !== "Unknown") ||
          (user.allergies && user.allergies !== "None reported") ||
          user.medicalConditions ||
          user.currentMedications ||
          user.medicalHistory ||
          user.familyPhone)
    );

    const severityAssessment = analyzeEmergencyAssessment({
      description,
      incidentType,
      symptoms,
      medicalContext: canRetrieveMedicalProfile ? user : null,
      imageProvided: Boolean(body.photoUrl)
    });
    const allowedSeverities = Emergency.schema.path("severity").enumValues;
    const requestedSeverity = body.severity;
    const severity =
      incidentType !== "Emergency SOS" &&
      allowedSeverities.includes(requestedSeverity)
        ? requestedSeverity
        : severityAssessment.severity;

    const victimProfile = canRetrieveMedicalProfile
      ? {
          fullName: user.name || "",
          bloodGroup: user.bloodGroup || "Unknown",
          allergies: user.allergies || "None reported",
          medicalConditions: user.medicalConditions || "",
          currentMedications: user.currentMedications || "",
          medicalHistory: user.medicalHistory || "",
          familyPhone: user.familyPhone || ""
        }
      : {
          fullName: "",
          bloodGroup: "Unknown",
          allergies: "None reported",
          medicalConditions: "",
          currentMedications: "",
          medicalHistory: "",
          familyPhone: ""
        };

    const emergency = await Emergency.create({
      reportId,
      reportedBy: user?._id || null,
      witnessName: body.witnessName || user?.name || "Anonymous Witness",
      witnessPhone: user?.phone || body.witnessPhone || "",
      incidentType,
      location: {
        address,
        lat,
        lng
      },
      idempotencyKey: reportId,
      photoUrl: body.photoUrl || "",
      description,
      symptoms,
      severity,
      severityAssessment,
      status: "pending",
      coordination: {
        hospitalStatus: "Searching",
        policeStatus: "Searching",
        ambulanceStatus: "Pending",
        overallStatus: "Coordinating"
      },
      medicalProfileAvailable: hasProfileDetails,
      medicalProfileSharedWithHospital: hasProfileDetails,
      victimProfile
    });

    await ensureInitialAssignmentRecord(emergency);
    if (hasProfileDetails) {
      await recordAuditLog({
        action: "MEDICAL_PROFILE_SHARED",
        actorId: user._id,
        actorRole: user.role,
        targetType: "Emergency",
        targetId: emergency.reportId,
        emergencyId: emergency._id,
        details: {
          sharedWith: "authorized_hospital_coordination",
          fieldsIncluded: ["bloodGroup", "allergies", "medicalConditions", "currentMedications"]
        },
        ipAddress: req.ip
      });
    }

    startNotificationDispatch(emergency, req.io);

    return res.status(201).json({
      success: true,
      message: "Emergency report saved. Application notifications are pending dashboard confirmation.",
      emergency,
      reportId: emergency.reportId,
      assessment: severityAssessment
    });
  } catch (error) {
    if (error.code === 11000 && req.body?.reportId) {
      const existingEmergency = await Emergency.findOne({
        $or: [
          { reportId: String(req.body.reportId).trim() },
          { idempotencyKey: String(req.body.reportId).trim() }
        ]
      });
      if (existingEmergency) {
        startNotificationDispatch(existingEmergency, req.io);
        return res.status(200).json({
          success: true,
          message: "This emergency report was already registered.",
          emergency: getEmergencyRetryPayload(existingEmergency),
          reportId: existingEmergency.reportId,
          duplicate: true
        });
      }
    }

    if (
      error.status === 401 ||
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token."
      });
    }

    console.error("Create emergency error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create emergency report.",
      error: error.message
    });
  }
};

// @desc    Find nearby police stations using OpenStreetMap
// @route   GET /api/emergencies/police-stations/nearby
exports.getNearbyPoliceStations = async (req, res) => {
  const { valid, latitude, longitude } = validateLatLng(req.query.lat, req.query.lng);
  const radiusKm = req.query.radius === undefined ? 10 : Number(req.query.radius);

  if (!valid) {
    return res.status(400).json({
      success: false,
      message: "Valid latitude and longitude coordinates are required."
    });
  }

  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100) {
    return res.status(400).json({
      success: false,
      message: "Radius must be greater than 0 and no greater than 100 km."
    });
  }

  try {
    const result = await findNearbyPoliceStations(latitude, longitude, radiusKm);
    if (!result.available) {
      return res.status(502).json({
        success: false,
        message: "Police station discovery is temporarily unavailable.",
        available: false,
        stations: [],
        radiusKm
      });
    }

    return res.status(200).json({
      success: true,
      ...result,
      count: result.stations.length
    });
  } catch (error) {
    console.error("Police station discovery error:", error);
    return res.status(502).json({
      success: false,
      message: "Police station discovery is temporarily unavailable.",
      available: false,
      stations: [],
      radiusKm
    });
  }
};

// @desc    Get recent emergencies
// @route   GET /api/emergencies
exports.getEmergencies = async (req, res) => {
  try {
    const filter = {};
    if (req.query.reportId) filter.reportId = req.query.reportId;
    if (req.user.role === "witness") filter.reportedBy = req.user.id;
    const emergencyQuery = Emergency.find(filter);
    if (req.user.role === "police") {
      emergencyQuery.select("-victimProfile -witnessPhone -medicalProfileAvailable -medicalProfileSharedWithHospital");
    } else if (req.user.role === "ambulance") {
      emergencyQuery.select("-victimProfile.familyPhone -victimProfile.medicalHistory -witnessPhone");
    }
    const emergencies = await emergencyQuery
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

    if (req.user.role === "witness") {
      query.reportedBy = req.user.id;
    }

    const emergency = await Emergency.findOne(query)
      .populate("assignedHospital", "name phone location icuBeds generalBeds")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency not found."
      });
    }

    if (req.user.role === "police") {
      const emergencyData = emergency.toObject();
      delete emergencyData.victimProfile;
      delete emergencyData.witnessPhone;
      return res.status(200).json({
        success: true,
        emergency: emergencyData
      });
    }
    if (req.user.role === "ambulance") {
      const emergencyData = emergency.toObject();
      if (emergencyData.victimProfile) {
        delete emergencyData.victimProfile.familyPhone;
        delete emergencyData.victimProfile.medicalHistory;
      }
      delete emergencyData.witnessPhone;
      return res.status(200).json({
        success: true,
        emergency: emergencyData
      });
    }

    if (
      (req.user.role === "hospital" || req.user.role === "admin") &&
      emergency.medicalProfileAvailable
    ) {
      await recordAuditLog({
        action: "MEDICAL_PROFILE_VIEWED",
        actorId: req.user.id,
        actorRole: req.user.role,
        targetType: "Emergency",
        targetId: emergency.reportId,
        emergencyId: emergency._id,
        ipAddress: req.ip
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
