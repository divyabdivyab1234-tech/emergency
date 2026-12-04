const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { randomUUID } = require("crypto");
const Emergency = require("../models/Emergency");
const User = require("../models/User");
const { analyzeEmergency } = require("../services/emergencyTriageService");
const { offerRankedHospital } = require("../services/hospitalDispatchService");
const { dispatchPoliceAlert } = require("../services/policeAutoDispatchService");
const { notifyEmergencyContact } = require("../services/emergencyContactNotificationService");

const validatePhotoData = (photoUrl) =>
  !photoUrl ||
  (typeof photoUrl === "string" &&
    photoUrl.length <= 7_000_000 &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(photoUrl));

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
    const body = req.body || {};
    const description = String(body.description || "").trim();
    if (description.length > 2000 || !validatePhotoData(body.photoUrl)) {
      return res.status(400).json({
        success: false,
        message: "Assessment details or image are invalid. Images must be PNG, JPEG, or WebP under 5 MB."
      });
    }

    const assessment = await analyzeEmergency({
      incidentType: String(body.incidentType || ""),
      description,
      victimProfile: body.victimProfile || {},
      photoUrl: body.photoUrl || ""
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
    if (!validatePhotoData(body.photoUrl)) {
      return res.status(400).json({
        success: false,
        message: "Emergency image must be PNG, JPEG, or WebP and smaller than 5 MB."
      });
    }

    const reportId = `ER-${randomUUID()}`;

    const address =
      String(body.locationText || body.location?.address || "").trim() ||
      `GPS coordinates: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    const allowedIncidents = Emergency.schema.path("incidentType").enumValues;
    const rawIncident = body.incidentType || "Emergency SOS";
    if (!allowedIncidents.includes(rawIncident)) {
      return res.status(400).json({
        success: false,
        message: "Unsupported emergency type."
      });
    }
    const incidentType = rawIncident;

    const victimProfile = {
      age: null,
      bloodGroup: body.victimProfile?.bloodGroup || user?.bloodGroup || "Unknown",
      allergies: body.victimProfile?.allergies || user?.allergies || "None reported",
      familyPhone: body.victimProfile?.familyPhone || user?.familyPhone || "",
      medicalConditions: body.victimProfile?.medicalConditions || user?.medicalConditions || ""
    };
    const rawAge = body.victimProfile?.age ?? user?.age;
    if (rawAge !== undefined && rawAge !== null && rawAge !== "") {
      const age = Number(rawAge);
      if (!Number.isInteger(age) || age < 0 || age > 130) {
        return res.status(400).json({
          success: false,
          message: "Victim age must be a whole number between 0 and 130."
        });
      }
      victimProfile.age = age;
    }
    const description =
      typeof body.description === "string"
        ? body.description.trim().slice(0, 2000)
        : "Immediate emergency assistance requested";
    const triage = await analyzeEmergency({
      incidentType,
      description,
      victimProfile,
      photoUrl: body.photoUrl || ""
    });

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
      description,
      severity: triage.severity,
      triage,
      status: "pending",
      policeStatus: "Dispatching",
      victimProfile
    });

    if (req.io) {
      const alertPayload = {
        _id: emergency._id,
        id: emergency._id.toString(),
        reportId: emergency.reportId,
        incidentType: emergency.incidentType,
        severity: emergency.severity,
        triage: emergency.triage,
        status: emergency.status,
        description: emergency.description,
        location: emergency.location,
        witnessName: emergency.witnessName,
        witnessPhone: emergency.witnessPhone,
        victimProfile: emergency.victimProfile,
        hospitalConfirmationStatus: emergency.hospitalConfirmationStatus,
        createdAt: emergency.createdAt,
        timestamp: emergency.createdAt
      };

      req.io.to("admin_room").emit("new_sos_alert", alertPayload);
      req.io.to("hospital_room").emit("new_sos_alert", alertPayload);
      req.io.to("ambulance_room").emit("new_sos_alert", alertPayload);
      req.io.emit("global_emergency_alert", alertPayload);
    }

    const dispatchWarnings = [];
    try {
      await offerRankedHospital(emergency, req.io);
    } catch (error) {
      console.error("Automatic hospital selection failed:", error);
      emergency.hospitalConfirmationStatus = "no_suitable_hospital";
      await emergency.save();
      dispatchWarnings.push("Hospital matching could not be completed. Admin has been notified.");
      req.io?.to("admin_room").emit("emergency_dispatch_error", {
        emergencyId: emergency._id.toString(),
        reportId: emergency.reportId,
        message: error.message
      });
    }

    try {
      const contactNotification = await notifyEmergencyContact(emergency);
      emergency.contactNotificationStatus = contactNotification.status;
      emergency.contactNotificationAttemptedAt = new Date();
      emergency.contactNotificationError = contactNotification.error;
      await emergency.save();

      if (contactNotification.status === "not_configured") {
        dispatchWarnings.push(
          "Emergency contact was not notified because no contact notification webhook is configured."
        );
      } else if (contactNotification.status === "not_provided") {
        dispatchWarnings.push("No registered emergency contact is available to notify.");
      } else if (contactNotification.status === "failed") {
        dispatchWarnings.push("Emergency contact notification failed.");
      }

      req.io?.to(`emergency_${emergency._id}`).emit("contact_notification_updated", {
        emergencyId: emergency._id.toString(),
        reportId: emergency.reportId,
        status: emergency.contactNotificationStatus,
        error: emergency.contactNotificationError
      });
      req.io?.to(`report_${emergency.reportId}`).emit("contact_notification_updated", {
        emergencyId: emergency._id.toString(),
        reportId: emergency.reportId,
        status: emergency.contactNotificationStatus,
        error: emergency.contactNotificationError
      });
    } catch (error) {
      console.error("Emergency contact notification failed:", error);
      emergency.contactNotificationStatus = "failed";
      emergency.contactNotificationAttemptedAt = new Date();
      emergency.contactNotificationError = "Emergency contact notification could not be completed.";
      await emergency.save();
      dispatchWarnings.push("Emergency contact notification failed.");
    }

    dispatchPoliceAlert(emergency, req.io).catch((error) => {
      console.error("Automatic police notification failed:", error);
      Emergency.findByIdAndUpdate(emergency._id, { policeStatus: "Dispatch Failed" })
        .then(() => {
          req.io?.to("admin_room").emit("emergency_dispatch_error", {
            emergencyId: emergency._id.toString(),
            reportId: emergency.reportId,
            service: "police",
            message: error.message
          });
          req.io?.to(`emergency_${emergency._id}`).emit("police_status_updated", {
            emergencyId: emergency._id.toString(),
            reportId: emergency.reportId,
            status: "Dispatch Failed"
          });
        })
        .catch((updateError) => {
          console.error("Could not save police dispatch failure status:", updateError);
        });
    });

    return res.status(201).json({
      success: true,
      message: "Emergency recorded. Automatic hospital and police dispatch started.",
      emergency: (() => {
        const report = emergency.toObject();
        delete report.photoUrl;
        return report;
      })(),
      reportId: emergency.reportId,
      dispatchWarnings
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
      .select("-photoUrl")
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
      .select("-photoUrl")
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
