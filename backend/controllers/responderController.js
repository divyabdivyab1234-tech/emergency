const mongoose = require("mongoose");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const User = require("../models/User");
const hospitalRoutes = require("../routes/hospitalRoutes");
const { isSimulationModeEnabled } = require("../utils/demoWorkflow");
const coordinationService = require("../services/coordinationService");
const { isCoordinate } = require("../utils/geospatial");

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const parseNonNegativeInt = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return Math.floor(num);
};

// @desc    Get all hospitals for responder portals
// @route   GET /api/responder/hospitals
exports.getResponderHospitals = async (req, res) => {
  try {
    const filter = {};
    if (req.user.role === "hospital") {
      const user = await User.findById(req.user.id).select("assignedHospital");
      if (!user?.assignedHospital) {
        return res.status(403).json({
          success: false,
          message: "No hospital is assigned to this staff account."
        });
      }
      filter._id = user.assignedHospital;
    }
    const hospitals = await Hospital.find(filter).sort({ name: 1 });
    return res.status(200).json({
      success: true,
      count: hospitals.length,
      hospitals
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch hospitals.",
      error: error.message
    });
  }
};

// @desc    Get all ambulances with hospital & assigned emergency info
// @route   GET /api/responder/ambulances
exports.getResponderAmbulances = async (req, res) => {
  try {
    let filter = {};
    if (req.user.role === "ambulance") {
      const user = await User.findById(req.user.id).select("assignedAmbulance");
      if (!user?.assignedAmbulance) {
        return res.status(403).json({
          success: false,
          message: "No ambulance is assigned to this staff account."
        });
      }
      filter._id = user.assignedAmbulance;
    } else if (req.user.role === "hospital") {
      const user = await User.findById(req.user.id).select("assignedHospital");
      if (!user?.assignedHospital) {
        return res.status(403).json({
          success: false,
          message: "No hospital is assigned to this staff account."
        });
      }
      const emergencyIds = await Emergency.find({ assignedHospital: user.assignedHospital })
        .distinct("assignedAmbulance");
      filter._id = { $in: emergencyIds.filter(Boolean) };
    }
    const ambulances = await Ambulance.find(filter)
      .populate("hospital", "name phone location status icuBeds generalBeds")
      .populate({
        path: "currentEmergency",
        populate: { path: "assignedHospital", select: "name phone location" }
      })
      .sort({ vehicleNumber: 1 });

    return res.status(200).json({
      success: true,
      count: ambulances.length,
      ambulances
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch ambulances.",
      error: error.message
    });
  }
};

// @desc    Get emergencies for hospital ER & ambulance dispatch
// @route   GET /api/responder/emergencies
exports.getResponderEmergencies = async (req, res) => {
  try {
    const filter = {};
    if (req.user.role === "ambulance") {
      const user = await User.findById(req.user.id).select("assignedAmbulance");
      if (!user?.assignedAmbulance) {
        return res.status(403).json({
          success: false,
          message: "No ambulance is assigned to this staff account."
        });
      }
      filter.assignedAmbulance = user.assignedAmbulance;
    } else if (req.user.role === "hospital") {
      const user = await User.findById(req.user.id).select("assignedHospital");
      if (!user?.assignedHospital) {
        return res.status(403).json({
          success: false,
          message: "No hospital is assigned to this staff account."
        });
      }
      filter.assignedHospital = user.assignedHospital;
    }
    const query = Emergency.find(filter);
    if (req.user.role === "ambulance") {
      query.select("-victimProfile.familyPhone -witnessPhone");
    }
    const emergencies = await query
      .populate("assignedHospital", "name phone location icuBeds generalBeds")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status")
      .sort({ createdAt: -1 })
      .limit(30);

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

// @desc    Update hospital ICU and general bed availability in MongoDB
// @route   PATCH /api/responder/hospital/:id/beds
exports.updateHospitalBeds = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid hospital ID."
      });
    }

    const hospital = await Hospital.findById(id);
    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found."
      });
    }
    if (hospital.isDemoData && !isSimulationModeEnabled()) {
      return res.status(403).json({
        success: false,
        message: "Simulated hospital records are only available in Simulation Mode."
      });
    }
    if (req.user.role === "hospital") {
      const user = await User.findById(req.user.id).select("assignedHospital");
      if (String(user?.assignedHospital || "") !== String(hospital._id)) {
        return res.status(403).json({
          success: false,
          message: "This account is not authorized to update this hospital."
        });
      }
    }

    const body = req.body || {};
    const icuAvailable = parseNonNegativeInt(
      body.icuAvailable ?? body.icuBeds?.available ?? body.icuBedsAvailable
    );
    const icuTotal = parseNonNegativeInt(
      body.icuTotal ?? body.icuBeds?.total ?? body.icuBedsTotal
    );
    const generalAvailable = parseNonNegativeInt(
      body.generalAvailable ?? body.generalBeds?.available ?? body.generalBedsAvailable
    );
    const generalTotal = parseNonNegativeInt(
      body.generalTotal ?? body.generalBeds?.total ?? body.generalBedsTotal
    );

    if (
      Number.isNaN(icuAvailable) ||
      Number.isNaN(icuTotal) ||
      Number.isNaN(generalAvailable) ||
      Number.isNaN(generalTotal)
    ) {
      return res.status(400).json({
        success: false,
        message: "Bed counts must be non-negative numbers."
      });
    }

    if (icuTotal !== null) hospital.icuBeds.total = icuTotal;
    if (generalTotal !== null) hospital.generalBeds.total = generalTotal;

    if (icuAvailable !== null) {
      if (icuAvailable > hospital.icuBeds.total) {
        hospital.icuBeds.total = icuAvailable;
      }
      hospital.icuBeds.available = icuAvailable;
    }

    if (generalAvailable !== null) {
      if (generalAvailable > hospital.generalBeds.total) {
        hospital.generalBeds.total = generalAvailable;
      }
      hospital.generalBeds.available = generalAvailable;
    }

    if (body.status && ["Online", "Full", "Offline"].includes(body.status)) {
      hospital.status = body.status;
    } else if (hospital.status !== "Offline") {
      const totalAvailable = hospital.icuBeds.available + hospital.generalBeds.available;
      hospital.status = totalAvailable === 0 ? "Full" : "Online";
    }
    hospital.availabilityMode = hospital.isDemoData ? "demo" : "verified";
    hospital.isAvailable = hospital.status === "Online";

    await hospital.save();
    hospitalRoutes.clearNearbyCache?.();

    if (req.io) {
      req.io.emit("hospital_beds_updated", {
        hospitalId: hospital._id,
        name: hospital.name,
        icuBeds: hospital.icuBeds,
        generalBeds: hospital.generalBeds,
        status: hospital.status,
        updatedAt: new Date().toISOString()
      });
    }

    return res.status(200).json({
      success: true,
      message: "Hospital bed availability updated.",
      hospital
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to update hospital beds.",
      error: error.message
    });
  }
};

// @desc    Reserve a bed and accept an incoming SOS patient
// @route   POST /api/responder/hospital/:id/accept-patient
exports.acceptPatient = async (req, res) => {
  try {
    const { id } = req.params;
    const { emergencyId, bedType } = req.body || {};

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid hospital ID."
      });
    }
    const hospital = await Hospital.findById(id);
    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found."
      });
    }
    if (req.user.role === "hospital") {
      const hospitalStaff = await User.findById(req.user.id).select("assignedHospital");
      if (String(hospitalStaff?.assignedHospital || "") !== String(hospital._id)) {
        return res.status(403).json({
          success: false,
          message: "This account is not authorized to accept emergencies for this hospital."
        });
      }
    }
    if (!emergencyId) {
      return res.status(400).json({ success: false, message: "An emergency ID is required." });
    }

    const result = await coordinationService.acceptEmergencyForHospital({
      hospitalId: hospital._id,
      emergencyIdOrReportId: emergencyId,
      bedType,
      user: { id: req.user.id, role: req.user.role },
      io: req.io
    });
    hospitalRoutes.clearNearbyCache?.();
    return res.status(200).json({
      success: true,
      message: `${String(result.assignment.reservedBedType || bedType).toUpperCase()} bed confirmation recorded at ${hospital.name}.`,
      hospital: result.hospital,
      emergency: result.emergency,
      assignment: result.assignment
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Failed to accept patient."
    });
  }
};

// @desc    Reject an incoming SOS request and trigger fallback hospital selection
// @route   POST /api/responder/hospital/:id/reject-patient
exports.rejectPatient = async (req, res) => {
  try {
    const { id } = req.params;
    const { emergencyId, reason } = req.body || {};

    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: "Invalid hospital ID." });
    }
    if (!emergencyId) {
      return res.status(400).json({ success: false, message: "An emergency ID is required." });
    }
    const trimmedReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
    if (trimmedReason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "A rejection reason of at least 3 characters is required."
      });
    }

    const hospital = await Hospital.findById(id);
    if (!hospital) {
      return res.status(404).json({ success: false, message: "Hospital not found." });
    }
    if (req.user.role === "hospital") {
      const hospitalStaff = await User.findById(req.user.id).select("assignedHospital");
      if (String(hospitalStaff?.assignedHospital || "") !== String(hospital._id)) {
        return res.status(403).json({
          success: false,
          message: "This account is not authorized to reject emergencies for this hospital."
        });
      }
    }

    const result = await coordinationService.rejectEmergencyForHospital({
      hospitalId: hospital._id,
      emergencyIdOrReportId: emergencyId,
      reason: trimmedReason,
      user: { id: req.user.id, role: req.user.role },
      io: req.io
    });

    return res.status(200).json({
      success: true,
      message: result.nextHospital
        ? `${hospital.name} rejected the request. The next eligible hospital was selected automatically.`
        : `${hospital.name} rejected the request. No eligible fallback hospital remains.`,
      emergency: result.emergency,
      assignment: result.assignment,
      nextHospital: result.nextHospital
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Failed to reject patient request."
    });
  }
};

// @desc    Update ambulance availability status & latest GPS coordinates
// @route   PATCH /api/responder/ambulance/:id/status
exports.updateAmbulanceStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid ambulance ID."
      });
    }

    const ambulance = await Ambulance.findById(id);
    if (!ambulance) {
      return res.status(404).json({
        success: false,
        message: "Ambulance not found."
      });
    }

    const body = req.body || {};
    const rawStatus = typeof body.status === "string" ? body.status.trim() : "";
    const statusAliases = {
      "EN ROUTE": "EN ROUTE",
      "ARRIVED AT SCENE": "ARRIVED AT SCENE",
      "PATIENT PICKED UP": "PATIENT_PICKED_UP",
      "EN ROUTE TO HOSPITAL": "EN_ROUTE_TO_HOSPITAL",
      "ARRIVED AT HOSPITAL": "ARRIVED_AT_HOSPITAL",
      "PATIENT DELIVERED": "COMPLETED"
    };
    const normalizedStatus = rawStatus
      ? statusAliases[rawStatus.toUpperCase()] || rawStatus.toUpperCase().replace(/\s+/g, "_")
      : "";
    const supportedStatuses = new Set([
      "AVAILABLE",
      "DISPATCH_REQUESTED",
      "ASSIGNED",
      "EN_ROUTE",
      "EN ROUTE",
      "ARRIVED_AT_INCIDENT",
      "ARRIVED AT SCENE",
      "PATIENT_PICKED_UP",
      "EN_ROUTE_TO_HOSPITAL",
      "ARRIVED_AT_HOSPITAL",
      "COMPLETED",
      "PATIENT DELIVERED"
    ]);

    if (rawStatus && !supportedStatuses.has(normalizedStatus)) {
      return res.status(400).json({
        success: false,
        message: "Unsupported ambulance status transition."
      });
    }

    const nextLat = body.lat ?? body.currentLocation?.lat;
    const nextLng = body.lng ?? body.currentLocation?.lng;
    if ((nextLat === undefined) !== (nextLng === undefined)) {
      return res.status(400).json({
        success: false,
        message: "Both GPS coordinates are required when sharing a location."
      });
    }
    const latitude = nextLat === undefined ? undefined : Number(nextLat);
    const longitude = nextLng === undefined ? undefined : Number(nextLng);
    if (
      nextLat !== undefined &&
      (!isCoordinate(latitude, -90, 90) || !isCoordinate(longitude, -180, 180))
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid numeric GPS coordinates are required."
      });
    }

    const result = await coordinationService.recordAmbulanceLocationAndStatus({
      ambulanceId: ambulance._id.toString(),
      emergencyIdOrReportId: body.emergencyId,
      statusKey: normalizedStatus || null,
      latitude,
      longitude,
      speed: body.speed,
      heading: body.heading,
      isSimulated: body.isSimulated === true,
      user: { id: req.user.id, role: req.user.role },
      io: req.io
    });
    return res.status(200).json({
      success: true,
      message: "Ambulance status and location updated.",
      ambulance: result.ambulance,
      emergency: result.emergency,
      request: result.request
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Failed to update ambulance status."
    });
  }
};
