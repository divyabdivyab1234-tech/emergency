const mongoose = require("mongoose");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const AmbulanceRequest = require("../models/ambulanceRequest");
const hospitalRoutes = require("../routes/hospitalRoutes");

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
    const query = Emergency.find();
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

    // Find or auto-assign an ambulance unit
    let assignedAmb = null;
    if (ambulanceId && isValidObjectId(ambulanceId)) {
      assignedAmb = await Ambulance.findById(ambulanceId);
    } else if (ambulanceId) {
      assignedAmb = await Ambulance.findOne({ vehicleNumber: ambulanceId });
    }
    if (!assignedAmb) {
      assignedAmb =
        (await Ambulance.findOne({ hospital: hospital._id, status: "Available" })) ||
        (await Ambulance.findOne({ status: "Available" }));
    }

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

      if (matchingReq) {
        matchingReq.status = "EN_ROUTE";
        matchingReq.ambulanceId = assignedAmb?.vehicleNumber || "KA-01-EM-1081";
        matchingReq.vehicleNumber = assignedAmb?.vehicleNumber || "KA-01-EM-1081";
        matchingReq.currentLatitude =
          assignedAmb?.currentLocation?.lat ?? hospital.location?.lat ?? matchingReq.hospitalLatitude;
        matchingReq.currentLongitude =
          assignedAmb?.currentLocation?.lng ?? hospital.location?.lng ?? matchingReq.hospitalLongitude;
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
        eta: eta || "8 mins",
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
      if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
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
