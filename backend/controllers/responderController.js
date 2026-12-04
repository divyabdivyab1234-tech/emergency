const mongoose = require("mongoose");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const AmbulanceRequest = require("../models/ambulanceRequest");
const hospitalRoutes = require("../routes/hospitalRoutes");
const { randomUUID } = require("crypto");
const {
  distanceKm,
  emitEmergencyUpdate,
  selectNextHospital
} = require("../services/hospitalDispatchService");

const AMBULANCE_STATUS_MAP = {
  available: { ambulanceStatus: "Available", emergencyStatus: null, clearEmergency: true },
  dispatched: { ambulanceStatus: "Dispatched", emergencyStatus: "assigned", clearEmergency: false },
  "en route": { ambulanceStatus: "EnRoute", emergencyStatus: "en_route", clearEmergency: false },
  enroute: { ambulanceStatus: "EnRoute", emergencyStatus: "en_route", clearEmergency: false },
  en_route: { ambulanceStatus: "EnRoute", emergencyStatus: "en_route", clearEmergency: false },
  "arrived at scene": { ambulanceStatus: "Busy", emergencyStatus: "en_route", clearEmergency: false },
  arrived: { ambulanceStatus: "Busy", emergencyStatus: "en_route", clearEmergency: false },
  busy: { ambulanceStatus: "Busy", emergencyStatus: "en_route", clearEmergency: false },
  "patient delivered": {
    ambulanceStatus: "Available",
    emergencyStatus: "hospital_admitted",
    clearEmergency: true
  },
  delivered: {
    ambulanceStatus: "Available",
    emergencyStatus: "hospital_admitted",
    clearEmergency: true
  },
  offline: { ambulanceStatus: "Offline", emergencyStatus: null, clearEmergency: false }
};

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
    const hospitals = await Hospital.find().sort({ name: 1 });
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
    const ambulances = await Ambulance.find()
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
    const emergencies = await Emergency.find()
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

    const body = req.body || {};
    const facilityFields = {
      emergencyDepartment: body.emergencyDepartment,
      traumaCenter: body.traumaCenter
    };
    if (
      facilityFields.emergencyDepartment !== undefined &&
      typeof facilityFields.emergencyDepartment !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Emergency Department availability must be a boolean."
      });
    }
    if (
      facilityFields.traumaCenter !== undefined &&
      typeof facilityFields.traumaCenter !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Trauma Care availability must be a boolean."
      });
    }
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

    if (facilityFields.emergencyDepartment !== undefined) {
      hospital.emergencyDepartment = facilityFields.emergencyDepartment;
      hospital.facilities.emergency = facilityFields.emergencyDepartment;
      hospital.availability.emergency = facilityFields.emergencyDepartment;
    }
    if (facilityFields.traumaCenter !== undefined) {
      hospital.traumaCenter = facilityFields.traumaCenter;
      hospital.facilities.traumaCare = facilityFields.traumaCenter;
    }
    if (
      icuAvailable !== null ||
      generalAvailable !== null ||
      facilityFields.emergencyDepartment !== undefined ||
      facilityFields.traumaCenter !== undefined
    ) {
      hospital.availabilitySource = "staff_reported";
    }
    hospital.facilities.icu = (hospital.icuBeds.available || 0) > 0;

    if (body.status && ["Online", "Full", "Offline"].includes(body.status)) {
      hospital.status = body.status;
    } else if (hospital.status !== "Offline") {
      const totalAvailable = hospital.icuBeds.available + hospital.generalBeds.available;
      hospital.status = totalAvailable === 0 ? "Full" : "Online";
    }

    await hospital.save();
    hospitalRoutes.clearNearbyCache?.();

    if (req.io) {
      req.io.emit("hospital_beds_updated", {
        hospitalId: hospital._id,
        name: hospital.name,
        icuBeds: hospital.icuBeds,
        generalBeds: hospital.generalBeds,
        status: hospital.status,
        availabilitySource: hospital.availabilitySource,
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

exports.respondToHospitalRequest = async (req, res) => {
  try {
    const { id: hospitalId } = req.params;
    const { emergencyId, decision } = req.body || {};
    if (!isValidObjectId(hospitalId) || !isValidObjectId(emergencyId)) {
      return res.status(400).json({
        success: false,
        message: "Valid hospital and emergency IDs are required."
      });
    }
    if (!["accept", "reject"].includes(decision)) {
      return res.status(400).json({
        success: false,
        message: "Decision must be accept or reject."
      });
    }

    const emergency = await Emergency.findById(emergencyId);
    if (!emergency) {
      return res.status(404).json({ success: false, message: "Emergency not found." });
    }
    const candidate = emergency.hospitalCandidates[emergency.hospitalCandidateIndex];
    if (
      emergency.hospitalConfirmationStatus !== "awaiting_response" ||
      !candidate ||
      candidate.status !== "requested" ||
      candidate.hospitalId.toString() !== hospitalId
    ) {
      return res.status(409).json({
        success: false,
        message: "This hospital does not have the active admission request."
      });
    }

    if (decision === "reject") {
      await selectNextHospital(emergency, req.io, "rejected");
      return res.status(200).json({
        success: true,
        message:
          emergency.hospitalConfirmationStatus === "awaiting_response"
            ? "Hospital declined. The next suitable hospital has been contacted."
            : "Hospital declined. No other suitable hospital is available.",
        emergency
      });
    }

    const hospital = await Hospital.findById(hospitalId);
    if (!hospital) {
      await selectNextHospital(emergency, req.io, "unavailable");
      return res.status(409).json({
        success: false,
        message: "Hospital record is unavailable. The next candidate has been contacted."
      });
    }

    const requiresIcu = emergency.triage?.requiredFacilities?.includes("ICU");
    const requiredFacilities = emergency.triage?.requiredFacilities || [];
    const acceptedAvailabilitySources =
      process.env.ALLOW_SAMPLE_HOSPITALS === "true"
        ? ["staff_reported", "sample"]
        : ["staff_reported"];
    const stillSuitable =
      acceptedAvailabilitySources.includes(hospital.availabilitySource) &&
      hospital.status === "Online" &&
      (hospital.facilities?.emergency === true || hospital.emergencyDepartment === true) &&
      (!requiresIcu ||
        ((hospital.icuBeds?.available || 0) > 0 &&
          (hospital.facilities?.icu === true || (hospital.icuBeds?.total || 0) > 0))) &&
      (!requiredFacilities.includes("Trauma Care") ||
        hospital.facilities?.traumaCare === true ||
        hospital.traumaCenter === true) &&
      (!requiredFacilities.includes("Blood Bank") ||
        hospital.facilities?.bloodBank === true ||
        hospital.bloodBank === true) &&
      (!requiredFacilities.includes("Ventilator") || hospital.facilities?.ventilator === true);
    if (!stillSuitable) {
      await selectNextHospital(emergency, req.io, "unavailable");
      return res.status(409).json({
        success: false,
        message: "Required facilities or verified availability changed. The next candidate has been contacted."
      });
    }

    const bedField = requiresIcu ? "icuBeds.available" : "generalBeds.available";
    const availabilityField = requiresIcu ? "availability.icuBeds" : "availability.traumaBeds";
    const reservedHospital = await Hospital.findOneAndUpdate(
      {
        _id: hospital._id,
        status: "Online",
        availabilitySource: { $in: acceptedAvailabilitySources },
        [bedField]: { $gt: 0 }
      },
      {
        $inc: {
          [bedField]: -1,
          [availabilityField]: -1
        }
      },
      { new: true }
    );
    if (!reservedHospital) {
      await selectNextHospital(emergency, req.io, "unavailable");
      return res.status(409).json({
        success: false,
        message: "The required bed is no longer available. The next candidate has been contacted."
      });
    }

    if (
      (reservedHospital.icuBeds?.available || 0) === 0 &&
      (reservedHospital.generalBeds?.available || 0) === 0
    ) {
      reservedHospital.status = "Full";
      await reservedHospital.save();
    }
    hospitalRoutes.clearNearbyCache?.();

    const acceptedEmergency = await Emergency.findOneAndUpdate(
      {
        _id: emergency._id,
        hospitalCandidateIndex: emergency.hospitalCandidateIndex,
        hospitalConfirmationStatus: "awaiting_response",
        hospitalCandidates: {
          $elemMatch: { hospitalId: hospital._id, status: "requested" }
        }
      },
      {
        $set: {
          assignedHospital: hospital._id,
          status: "assigned",
          hospitalConfirmationStatus: "confirmed",
          "hospitalCandidates.$.status": "accepted"
        }
      },
      { new: true }
    );
    if (!acceptedEmergency) {
      const rollbackPath = requiresIcu ? "icuBeds.available" : "generalBeds.available";
      const rollbackAvailability = requiresIcu ? "availability.icuBeds" : "availability.traumaBeds";
      await Hospital.updateOne(
        { _id: hospital._id },
        { $inc: { [rollbackPath]: 1, [rollbackAvailability]: 1 } }
      );
      return res.status(409).json({
        success: false,
        message: "This hospital request has already been handled."
      });
    }

    const ambulanceCandidates = await Ambulance.find({
      status: "Available",
      availabilitySource: {
        $in:
          process.env.ALLOW_SAMPLE_AMBULANCES === "true"
            ? ["staff_reported", "sample"]
            : ["staff_reported"]
      },
      "currentLocation.lat": { $ne: null },
      "currentLocation.lng": { $ne: null }
    }).select("_id vehicleNumber driverName driverPhone currentLocation");
    const locatedAmbulances = ambulanceCandidates.filter(
      (candidateAmbulance) =>
        Number.isFinite(candidateAmbulance.currentLocation?.lat) &&
        candidateAmbulance.currentLocation.lat >= -90 &&
        candidateAmbulance.currentLocation.lat <= 90 &&
        Number.isFinite(candidateAmbulance.currentLocation?.lng) &&
        candidateAmbulance.currentLocation.lng >= -180 &&
        candidateAmbulance.currentLocation.lng <= 180
    );
    locatedAmbulances.sort((a, b) => {
      const distA = distanceKm(
        emergency.location.lat,
        emergency.location.lng,
        a.currentLocation.lat,
        a.currentLocation.lng
      );
      const distB = distanceKm(
        emergency.location.lat,
        emergency.location.lng,
        b.currentLocation.lat,
        b.currentLocation.lng
      );
      return distA - distB;
    });

    let ambulance = null;
    for (const candidateAmbulance of locatedAmbulances) {
      ambulance = await Ambulance.findOneAndUpdate(
        { _id: candidateAmbulance._id, status: "Available" },
        { $set: { status: "EnRoute", currentEmergency: acceptedEmergency._id } },
        { new: true }
      );
      if (ambulance) break;
    }

    let request = null;
    let arrivalMinutes = null;
    if (ambulance) {
      const hospitalLat = reservedHospital.location.lat ?? reservedHospital.location.latitude;
      const hospitalLng = reservedHospital.location.lng ?? reservedHospital.location.longitude;
      arrivalMinutes = Math.max(
        1,
        Math.ceil(
          (distanceKm(
            ambulance.currentLocation.lat,
            ambulance.currentLocation.lng,
            emergency.location.lat,
            emergency.location.lng
          ) /
            30) *
            60
        )
      );
      request = await AmbulanceRequest.create({
        requestId: `AR-${randomUUID()}`,
        reportId: acceptedEmergency.reportId,
        emergencyId: acceptedEmergency._id,
        hospitalId: hospital._id.toString(),
        hospitalName: hospital.name,
        hospitalLatitude: hospitalLat,
        hospitalLongitude: hospitalLng,
        accidentLatitude: emergency.location.lat,
        accidentLongitude: emergency.location.lng,
        ambulanceId: ambulance.vehicleNumber,
        vehicleNumber: ambulance.vehicleNumber,
        status: "EN_ROUTE",
        currentLatitude: ambulance.currentLocation.lat,
        currentLongitude: ambulance.currentLocation.lng,
        lastUpdated: new Date()
      });
      acceptedEmergency.assignedAmbulance = ambulance._id;
      acceptedEmergency.ambulanceRequestId = request.requestId;
      acceptedEmergency.estimatedArrivalMinutes = arrivalMinutes;
      acceptedEmergency.status = "en_route";
      await acceptedEmergency.save();
    } else {
      acceptedEmergency.status = "awaiting_ambulance";
      await acceptedEmergency.save();
      req.io?.to("admin_room").emit("ambulance_unavailable", {
        emergencyId: acceptedEmergency._id.toString(),
        reportId: acceptedEmergency.reportId,
        hospitalName: hospital.name,
        message: "No verified available ambulance could be assigned."
      });
    }

    if (req.io) {
      req.io.emit("hospital_beds_updated", {
        hospitalId: reservedHospital._id,
        name: reservedHospital.name,
        icuBeds: reservedHospital.icuBeds,
        generalBeds: reservedHospital.generalBeds,
        status: reservedHospital.status,
        availabilitySource: reservedHospital.availabilitySource,
        updatedAt: new Date().toISOString()
      });
      emitEmergencyUpdate(req.io, acceptedEmergency, {
        hospitalId: hospital._id.toString(),
        hospitalName: hospital.name,
        hospitalConfirmationStatus: "confirmed",
        ambulanceId: ambulance?._id.toString() || null,
        vehicleNumber: ambulance?.vehicleNumber || "",
        ambulanceStatus: ambulance ? "EnRoute" : "Unavailable",
        requestId: request?.requestId || "",
        estimatedArrivalMinutes: arrivalMinutes,
        eta: arrivalMinutes ? `${arrivalMinutes} mins` : "",
        message: ambulance
          ? "Hospital accepted the admission request; nearest available ambulance dispatched."
          : "Hospital accepted the admission request, but no available ambulance was found."
      });
      if (request) {
        req.io.to("ambulance_room").emit("ambulance:request:created", request);
        req.io.to("admin_room").emit("ambulance:request:created", request);
        req.io.to("hospital_room").emit("ambulance:request:created", request);
        req.io.to(`emergency_${acceptedEmergency._id}`).emit("ambulance:request:created", request);
      }
    }

    return res.status(200).json({
      success: true,
      message: ambulance
        ? `Admission confirmed at ${hospital.name}; ambulance ${ambulance.vehicleNumber} dispatched.`
        : `Admission confirmed at ${hospital.name}; no verified available ambulance was found.`,
      hospital: reservedHospital,
      emergency: acceptedEmergency,
      ambulance,
      request
    });
  } catch (error) {
    console.error("Hospital admission response failed:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to process the hospital admission response.",
      error: error.message
    });
  }
};

// @desc    Reserve a bed and accept an incoming SOS patient
// @route   POST /api/responder/hospital/:id/accept-patient
exports.acceptPatient = async (req, res) => {
  try {
    const { id } = req.params;
    const { emergencyId, bedType = "icu", eta, ambulanceId } = req.body || {};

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

    let assignedAmb = null;
    if (ambulanceId) {
      if (isValidObjectId(ambulanceId)) {
        assignedAmb = await Ambulance.findById(ambulanceId);
      } else {
        assignedAmb = await Ambulance.findOne({ vehicleNumber: ambulanceId });
      }

      const sampleAmbulancesAllowed = process.env.ALLOW_SAMPLE_AMBULANCES === "true";
      const hasKnownLocation =
        Number.isFinite(assignedAmb?.currentLocation?.lat) &&
        assignedAmb.currentLocation.lat >= -90 &&
        assignedAmb.currentLocation.lat <= 90 &&
        Number.isFinite(assignedAmb?.currentLocation?.lng) &&
        assignedAmb.currentLocation.lng >= -180 &&
        assignedAmb.currentLocation.lng <= 180;
      if (!assignedAmb) {
        return res.status(404).json({ success: false, message: "Ambulance not found." });
      }
      if (
        assignedAmb.status !== "Available" ||
        (assignedAmb.availabilitySource !== "staff_reported" &&
          !(sampleAmbulancesAllowed && assignedAmb.availabilitySource === "sample")) ||
        !hasKnownLocation
      ) {
        return res.status(409).json({
          success: false,
          message: "The selected ambulance is not verified available or has no valid GPS position."
        });
      }
    }

    const useIcu = bedType === "icu";
    if (useIcu) {
      if (hospital.icuBeds.available <= 0) {
        return res.status(409).json({
          success: false,
          message: "No ICU beds available at this hospital."
        });
      }
      hospital.icuBeds.available -= 1;
    } else {
      if (hospital.generalBeds.available <= 0) {
        return res.status(409).json({
          success: false,
          message: "No general beds available at this hospital."
        });
      }
      hospital.generalBeds.available -= 1;
    }

    if (hospital.status !== "Offline") {
      const remaining = hospital.icuBeds.available + hospital.generalBeds.available;
      hospital.status = remaining === 0 ? "Full" : "Online";
    }

    await hospital.save();
    hospitalRoutes.clearNearbyCache?.();

    let updatedEmergency = null;
    if (emergencyId && isValidObjectId(emergencyId)) {
      const emergencyUpdate = {
        assignedHospital: hospital._id,
        status: "assigned"
      };
      if (assignedAmb) {
        emergencyUpdate.assignedAmbulance = assignedAmb._id;
      }
      updatedEmergency = await Emergency.findByIdAndUpdate(emergencyId, emergencyUpdate, {
        new: true
      })
        .populate("assignedHospital", "name phone location")
        .populate("assignedAmbulance", "vehicleNumber driverName driverPhone");
    } else if (emergencyId) {
      updatedEmergency = await Emergency.findOneAndUpdate(
        { reportId: emergencyId },
        {
          assignedHospital: hospital._id,
          status: "assigned",
          ...(assignedAmb ? { assignedAmbulance: assignedAmb._id } : {})
        },
        { new: true }
      )
        .populate("assignedHospital", "name phone location")
        .populate("assignedAmbulance", "vehicleNumber driverName driverPhone");
    }

    if (assignedAmb) {
      assignedAmb.status = "Dispatched";
      if (updatedEmergency?._id) {
        assignedAmb.currentEmergency = updatedEmergency._id;
      }
      await assignedAmb.save();
    }

    // Sync matching witness AmbulanceRequest (if one exists for this emergency or reportId)
    let updatedRequest = null;
    const reqLookup = [];
    if (updatedEmergency?._id) reqLookup.push({ emergencyId: updatedEmergency._id });
    if (updatedEmergency?.reportId) reqLookup.push({ reportId: updatedEmergency.reportId });
    if (emergencyId && !isValidObjectId(emergencyId)) reqLookup.push({ reportId: emergencyId });

    if (reqLookup.length > 0) {
      const matchingReq = await AmbulanceRequest.findOne({
        $or: reqLookup,
        status: { $in: ["REQUESTED", "ACCEPTED", "ASSIGNED"] }
      }).sort({ createdAt: -1 });

      if (matchingReq && assignedAmb) {
        matchingReq.status = "EN_ROUTE";
        matchingReq.ambulanceId = assignedAmb.vehicleNumber;
        matchingReq.vehicleNumber = assignedAmb.vehicleNumber;
        matchingReq.currentLatitude = assignedAmb.currentLocation.lat;
        matchingReq.currentLongitude = assignedAmb.currentLocation.lng;
        matchingReq.lastUpdated = new Date();
        updatedRequest = await matchingReq.save();
      }
    }

    if (req.io) {
      req.io.emit("hospital_beds_updated", {
        hospitalId: hospital._id,
        name: hospital.name,
        icuBeds: hospital.icuBeds,
        generalBeds: hospital.generalBeds,
        availability: hospital.availability,
        status: hospital.status,
        updatedAt: new Date().toISOString()
      });

      const statusPayload = {
        emergencyId: updatedEmergency?._id?.toString() || emergencyId,
        status: "assigned",
        hospitalId: hospital._id,
        hospitalName: hospital.name,
        ambulanceId: assignedAmb?._id?.toString() || null,
        vehicleNumber: assignedAmb?.vehicleNumber || "",
        bedReserved: useIcu ? "ICU" : "General",
        eta: eta || null,
        timestamp: new Date().toISOString()
      };

      req.io.emit("emergency_status_updated", statusPayload);
      if (statusPayload.emergencyId) {
        req.io.to(`emergency_${statusPayload.emergencyId}`).emit(
          "emergency_status_updated",
          statusPayload
        );
      }

      if (updatedRequest) {
        req.io.to(updatedRequest.requestId).emit("ambulance:request:updated", updatedRequest);
        req.io.to("ambulance_room").emit("ambulance:request:updated", updatedRequest);
        req.io.to("hospital_room").emit("ambulance:request:updated", updatedRequest);
        req.io.to(updatedRequest.requestId).emit("ambulance:location:update", {
          ambulanceId: updatedRequest.ambulanceId,
          requestId: updatedRequest.requestId,
          latitude: updatedRequest.currentLatitude,
          longitude: updatedRequest.currentLongitude,
          timestamp: updatedRequest.lastUpdated.toISOString(),
          status: updatedRequest.status
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `${useIcu ? "ICU" : "General"} bed reserved at ${hospital.name}${assignedAmb ? ` & ${assignedAmb.vehicleNumber} dispatched` : ""}.`,
      hospital,
      emergency: updatedEmergency,
      ambulance: assignedAmb,
      request: updatedRequest
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to accept patient.",
      error: error.message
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

    const ambulance = await Ambulance.findById(id).populate("hospital", "name");
    if (!ambulance) {
      return res.status(404).json({
        success: false,
        message: "Ambulance not found."
      });
    }

    const body = req.body || {};
    const rawStatus = typeof body.status === "string" ? body.status.trim() : "";
    const mapped = rawStatus ? AMBULANCE_STATUS_MAP[rawStatus.toLowerCase()] : null;

    if (rawStatus && !mapped) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid ambulance status. Supported values: Available, En Route, Arrived at Scene, Patient Delivered, Dispatched, Busy, Offline."
      });
    }

    const nextLat = body.lat ?? body.currentLocation?.lat;
    const nextLng = body.lng ?? body.currentLocation?.lng;

    if (nextLat !== undefined && nextLng !== undefined) {
      const parsedLat = Number(nextLat);
      const parsedLng = Number(nextLng);
      if (
        !Number.isFinite(parsedLat) ||
        parsedLat < -90 ||
        parsedLat > 90 ||
        !Number.isFinite(parsedLng) ||
        parsedLng < -180 ||
        parsedLng > 180
      ) {
        return res.status(400).json({
          success: false,
          message: "GPS coordinates lat and lng must be valid numbers."
        });
      }
      ambulance.currentLocation = { lat: parsedLat, lng: parsedLng };
    }

    const linkedEmergencyId =
      body.emergencyId && isValidObjectId(body.emergencyId)
        ? body.emergencyId
        : ambulance.currentEmergency?.toString();

    if (body.emergencyId && isValidObjectId(body.emergencyId) && !mapped?.clearEmergency) {
      ambulance.currentEmergency = body.emergencyId;
    }

    if (mapped) {
      ambulance.status = mapped.ambulanceStatus;
      if (mapped.ambulanceStatus === "Available") {
        ambulance.availabilitySource = "staff_reported";
      }
      if (mapped.clearEmergency) {
        ambulance.currentEmergency = null;
      }
    }

    await ambulance.save();

    let updatedEmergency = null;
    if (linkedEmergencyId && mapped?.emergencyStatus) {
      const emergencyPatch = { status: mapped.emergencyStatus };
      if (!mapped.clearEmergency) {
        emergencyPatch.assignedAmbulance = ambulance._id;
      }
      updatedEmergency = await Emergency.findByIdAndUpdate(linkedEmergencyId, emergencyPatch, {
        new: true
      }).populate("assignedHospital", "name phone location");
    }

    // Also sync matching AmbulanceRequest(s) for Witness tracking
    let syncedRequest = null;
    const reqOrClauses = [
      { ambulanceId: ambulance._id.toString() },
      { ambulanceId: ambulance.vehicleNumber },
      { vehicleNumber: ambulance.vehicleNumber }
    ];
    if (linkedEmergencyId && isValidObjectId(linkedEmergencyId)) {
      reqOrClauses.push({ emergencyId: linkedEmergencyId });
    }
    if (updatedEmergency?.reportId) {
      reqOrClauses.push({ reportId: updatedEmergency.reportId });
    }
    const activeReq = await AmbulanceRequest.findOne({
      $or: reqOrClauses,
      status: { $ne: "COMPLETED" }
    }).sort({ createdAt: -1 });

    if (activeReq) {
      if (nextLat !== undefined && nextLng !== undefined) {
        activeReq.currentLatitude = ambulance.currentLocation.lat;
        activeReq.currentLongitude = ambulance.currentLocation.lng;
        activeReq.lastUpdated = new Date();
      }
      if (mapped) {
        if (mapped.ambulanceStatus === "EnRoute" || mapped.ambulanceStatus === "Dispatched") {
          activeReq.status = "EN_ROUTE";
        } else if (mapped.ambulanceStatus === "Busy") {
          activeReq.status = "ARRIVED";
        } else if (mapped.clearEmergency) {
          activeReq.status = "COMPLETED";
        }
      }
      if (!activeReq.ambulanceId) {
        activeReq.ambulanceId = ambulance.vehicleNumber;
        activeReq.vehicleNumber = ambulance.vehicleNumber;
      }
      syncedRequest = await activeReq.save();
    }

    if (req.io) {
      if (nextLat !== undefined && nextLng !== undefined) {
        const locationPayload = {
          emergencyId: linkedEmergencyId || null,
          ambulanceId: ambulance._id.toString(),
          vehicleNumber: ambulance.vehicleNumber,
          lat: ambulance.currentLocation.lat,
          lng: ambulance.currentLocation.lng,
          speed: body.speed ?? 0,
          heading: body.heading ?? 0,
          status: rawStatus || ambulance.status,
          timestamp: new Date().toISOString()
        };

        req.io.to("admin_room").emit("ambulance_location_updated", locationPayload);
        if (linkedEmergencyId) {
          req.io.to(`emergency_${linkedEmergencyId}`).emit(
            "ambulance_location_updated",
            locationPayload
          );
        }
        if (syncedRequest) {
          req.io.to(syncedRequest.requestId).emit("ambulance:location:update", {
            ambulanceId: syncedRequest.ambulanceId,
            requestId: syncedRequest.requestId,
            latitude: ambulance.currentLocation.lat,
            longitude: ambulance.currentLocation.lng,
            timestamp: new Date().toISOString(),
            status: syncedRequest.status
          });
        }
      }

      if (mapped) {
        const statusPayload = {
          emergencyId: linkedEmergencyId || null,
          ambulanceId: ambulance._id.toString(),
          vehicleNumber: ambulance.vehicleNumber,
          ambulanceStatus: ambulance.status,
          tripStatus: rawStatus,
          status: mapped.emergencyStatus || ambulance.status,
          hospitalName: updatedEmergency?.assignedHospital?.name || ambulance.hospital?.name || "",
          eta: body.eta || "",
          timestamp: new Date().toISOString()
        };

        req.io.emit("emergency_status_updated", statusPayload);
        req.io.to("admin_room").emit("ambulance_status_updated", statusPayload);
        if (linkedEmergencyId) {
          req.io.to(`emergency_${linkedEmergencyId}`).emit(
            "emergency_status_updated",
            statusPayload
          );
        }
        if (syncedRequest) {
          req.io.to(syncedRequest.requestId).emit("ambulance:request:updated", syncedRequest);
        }
      }
    }

    const populatedAmbulance = await Ambulance.findById(ambulance._id)
      .populate("hospital", "name phone location status icuBeds generalBeds")
      .populate({
        path: "currentEmergency",
        populate: { path: "assignedHospital", select: "name phone location" }
      });

    return res.status(200).json({
      success: true,
      message: "Ambulance status and location updated.",
      tripStatus: rawStatus || ambulance.status,
      ambulance: populatedAmbulance,
      emergency: updatedEmergency
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to update ambulance status.",
      error: error.message
    });
  }
};
