const express = require("express");
const crypto = require("crypto");
const mongoose = require("mongoose");
const AmbulanceRequest = require("../models/ambulanceRequest");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const { verifyToken, verifyOptionalToken, requireRole, requireRoleIfAuthenticated } = require("../middleware/authMiddleware");
const { haversineDistanceKm, isCoordinate } = require("../utils/geospatial");

const router = express.Router();

// List ambulance requests (for Hospital ER and Ambulance Driver portals)
router.get("/requests", verifyToken, requireRole("hospital", "ambulance", "admin"), async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) {
      filter.status = req.query.status;
    }
    if (req.query.hospitalId) {
      filter.hospitalId = req.query.hospitalId;
    }
    const requests = await AmbulanceRequest.find(filter)
      .sort({ createdAt: -1 })
      .limit(40);
    res.json({ success: true, count: requests.length, requests });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to load ambulance requests",
      error: error.message
    });
  }
});

router.post("/requests", verifyOptionalToken, requireRoleIfAuthenticated("witness", "hospital", "admin"), async (req, res) => {
  try {
    const {
      reportId,
      emergencyId: providedEmergencyId,
      hospitalId,
      hospitalName,
      hospitalLatitude,
      hospitalLongitude,
      accidentLatitude,
      accidentLongitude
    } = req.body;

    if (
      !reportId ||
      !hospitalId ||
      !isCoordinate(hospitalLatitude, -90, 90) ||
      !isCoordinate(hospitalLongitude, -180, 180) ||
      !isCoordinate(accidentLatitude, -90, 90) ||
      !isCoordinate(accidentLongitude, -180, 180)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid report, hospital, and accident coordinates are required"
      });
    }

    let linkedEmergency = null;
    if (providedEmergencyId && mongoose.Types.ObjectId.isValid(providedEmergencyId)) {
      linkedEmergency = await Emergency.findById(providedEmergencyId);
    }
    if (!linkedEmergency) {
      linkedEmergency = await Emergency.findOne({ reportId }).sort({ createdAt: -1 });
    }
    if (
      req.user?.role === "witness" &&
      (!linkedEmergency || String(linkedEmergency.reportedBy || "") !== String(req.user.id))
    ) {
      return res.status(404).json({
        success: false,
        message: "Emergency report not found."
      });
    }

    if (!linkedEmergency) {
      linkedEmergency = await Emergency.create({
        reportId,
        incidentType: "Emergency SOS",
        severity: "Severe",
        description: `Ambulance requested for ${hospitalName || "selected hospital"}`,
        location: {
          address: `GPS (${accidentLatitude.toFixed(4)}, ${accidentLongitude.toFixed(4)})`,
          lat: accidentLatitude,
          lng: accidentLongitude
        },
        status: "pending",
        ...(mongoose.Types.ObjectId.isValid(hospitalId) ? { assignedHospital: hospitalId } : {})
      });
    } else if (mongoose.Types.ObjectId.isValid(hospitalId) && !linkedEmergency.assignedHospital) {
      linkedEmergency.assignedHospital = hospitalId;
      await linkedEmergency.save();
    }

    const requestId = `AR${crypto.randomBytes(16).toString("hex").toUpperCase()}`;
    const request = await AmbulanceRequest.create({
      requestId,
      reportId,
      emergencyId: linkedEmergency?._id || null,
      hospitalId,
      hospitalName,
      hospitalLatitude,
      hospitalLongitude,
      accidentLatitude,
      accidentLongitude,
      status: "REQUESTED"
    });

    const io = req.app.get("io");
    if (io) {
      io.to("hospital_room").emit("ambulance:request:created", request);
      io.to("ambulance_room").emit("ambulance:request:created", request);
      io.to("admin_room").emit("ambulance:request:created", request);

      if (linkedEmergency) {
        const alertPayload = {
          _id: linkedEmergency._id,
          id: linkedEmergency._id.toString(),
          reportId: linkedEmergency.reportId,
          incidentType: linkedEmergency.incidentType,
          severity: linkedEmergency.severity,
          status: linkedEmergency.status,
          description: linkedEmergency.description,
          location: linkedEmergency.location,
          witnessName: linkedEmergency.witnessName,
          createdAt: linkedEmergency.createdAt,
          timestamp: linkedEmergency.createdAt
        };
        io.to("hospital_room").emit("new_sos_alert", alertPayload);
        io.to("ambulance_room").emit("new_sos_alert", alertPayload);
        io.to("admin_room").emit("new_sos_alert", alertPayload);
      }
    }

    res.status(201).json({ success: true, request });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to create ambulance request",
      error: error.message
    });
  }
});

// Accept / dispatch an ambulance request (used by Hospital ER or Ambulance Driver)
router.patch("/requests/:requestId/accept", verifyToken, requireRole("hospital", "ambulance", "admin"), async (req, res) => {
  try {
    const { requestId } = req.params;
    const { ambulanceId, status: requestedStatus, eta } = req.body || {};

    const request = await AmbulanceRequest.findOne({ requestId });
    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Ambulance request not found"
      });
    }

    let ambulance = null;
    if (ambulanceId && mongoose.Types.ObjectId.isValid(ambulanceId)) {
      ambulance = await Ambulance.findById(ambulanceId);
    } else if (ambulanceId) {
      ambulance = await Ambulance.findOne({ vehicleNumber: ambulanceId });
    }
    if (!ambulance) {
      ambulance = await Ambulance.findOne({ status: "Available" }).sort({ updatedAt: 1 });
    }
    if (!ambulance) {
      ambulance = await Ambulance.findOne().sort({ updatedAt: 1 });
    }

    const assignedAmbulanceCode =
      ambulance?.vehicleNumber || ambulanceId || request.ambulanceId || "KA-01-EM-1081";

    request.ambulanceId = assignedAmbulanceCode;
    request.vehicleNumber = ambulance?.vehicleNumber || assignedAmbulanceCode;
    request.status = requestedStatus || "EN_ROUTE";

    if (ambulance?.currentLocation?.lat != null && ambulance?.currentLocation?.lng != null) {
      request.currentLatitude = ambulance.currentLocation.lat;
      request.currentLongitude = ambulance.currentLocation.lng;
      request.lastUpdated = new Date();
    } else if (request.currentLatitude == null || request.currentLongitude == null) {
      request.currentLatitude = request.hospitalLatitude;
      request.currentLongitude = request.hospitalLongitude;
      request.lastUpdated = new Date();
    }

    await request.save();

    if (ambulance) {
      ambulance.status = request.status === "EN_ROUTE" ? "EnRoute" : "Dispatched";
      if (request.emergencyId) {
        ambulance.currentEmergency = request.emergencyId;
      }
      await ambulance.save();
    }

    if (request.emergencyId) {
      await Emergency.findByIdAndUpdate(request.emergencyId, {
        status: request.status === "EN_ROUTE" ? "en_route" : "assigned",
        ...(ambulance ? { assignedAmbulance: ambulance._id } : {}),
        ...(mongoose.Types.ObjectId.isValid(request.hospitalId)
          ? { assignedHospital: request.hospitalId }
          : {})
      });
    }

    const io = req.app.get("io");
    if (io) {
      io.to(request.requestId).emit("ambulance:request:updated", request);
      io.to("hospital_room").emit("ambulance:request:updated", request);
      io.to("ambulance_room").emit("ambulance:request:updated", request);
      io.to("admin_room").emit("ambulance:request:updated", request);

      if (request.currentLatitude != null && request.currentLongitude != null) {
        io.to(request.requestId).emit("ambulance:location:update", {
          ambulanceId: request.ambulanceId,
          requestId: request.requestId,
          latitude: request.currentLatitude,
          longitude: request.currentLongitude,
          timestamp: (request.lastUpdated || new Date()).toISOString(),
          status: request.status
        });
      }

      if (request.emergencyId) {
        const statusPayload = {
          emergencyId: request.emergencyId.toString(),
          requestId: request.requestId,
          ambulanceId: request.ambulanceId,
          status: request.status === "EN_ROUTE" ? "en_route" : "assigned",
          hospitalName: request.hospitalName,
          eta: eta || "7 mins"
        };
        io.emit("emergency_status_updated", statusPayload);
        io.to(`emergency_${request.emergencyId}`).emit("emergency_status_updated", statusPayload);
      }
    }

    res.json({ success: true, request, ambulance });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to accept ambulance request",
      error: error.message
    });
  }
});

router.get("/tracking/:requestId", verifyOptionalToken, requireRoleIfAuthenticated("witness", "hospital", "ambulance", "admin"), async (req, res) => {
  try {
    const request = await AmbulanceRequest.findOne({
      requestId: req.params.requestId
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Ambulance tracking request not found"
      });
    }

    if (req.user?.role === "witness") {
      const ownedEmergency = await Emergency.findOne({
        _id: request.emergencyId,
        reportedBy: req.user.id
      }).select("_id");
      if (!ownedEmergency) {
        return res.status(404).json({
          success: false,
          message: "Ambulance tracking request not found"
        });
      }
    }

    res.json({ success: true, request });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to load ambulance tracking"
    });
  }
});

router.get("/current", verifyOptionalToken, requireRoleIfAuthenticated("witness", "hospital", "ambulance", "admin"), async (req, res) => {
  try {
    if (typeof req.query.reportId !== "string" || !req.query.reportId.trim()) {
      return res.status(400).json({
        success: false,
        message: "A report ID is required."
      });
    }

    const filter = { reportId: req.query.reportId.trim() };
    if (req.user?.role === "witness") {
      const ownedEmergency = await Emergency.findOne({
        reportId: filter.reportId,
        reportedBy: req.user.id
      }).select("_id");
      if (!ownedEmergency) {
        return res.status(404).json({
          success: false,
          message: "No ambulance request found"
        });
      }
      filter.emergencyId = ownedEmergency._id;
    }
    const request = await AmbulanceRequest.findOne(filter).sort({ createdAt: -1 });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "No ambulance request found"
      });
    }

    res.json({ success: true, request });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to load current ambulance request"
    });
  }
});

router.put("/:ambulanceId/location", verifyToken, requireRole("ambulance", "admin"), async (req, res) => {
  try {
    const { latitude, longitude, requestId, timestamp } = req.body;
    const paramAmbId = req.params.ambulanceId;

    if (
      paramAmbId !== paramAmbId.trim() ||
      !paramAmbId ||
      !requestId ||
      !isCoordinate(latitude, -90, 90) ||
      !isCoordinate(longitude, -180, 180)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid ambulanceId, requestId, latitude, and longitude are required"
      });
    }

    const request = await AmbulanceRequest.findOne({
      requestId,
      $or: [{ ambulanceId: paramAmbId }, { vehicleNumber: paramAmbId }]
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Ambulance is not assigned to this request"
      });
    }

    const distanceToHospital = haversineDistanceKm(
      latitude,
      longitude,
      request.hospitalLatitude,
      request.hospitalLongitude
    );

    const status = distanceToHospital <= 0.15 ? "ARRIVED" : "EN_ROUTE";
    const lastUpdated = timestamp ? new Date(timestamp) : new Date();
    request.currentLatitude = latitude;
    request.currentLongitude = longitude;
    request.lastUpdated = Number.isNaN(lastUpdated.getTime()) ? new Date() : lastUpdated;
    request.status = status;
    await request.save();

    // Sync Ambulance document if found
    const ambQuery = mongoose.Types.ObjectId.isValid(paramAmbId)
      ? { _id: paramAmbId }
      : { vehicleNumber: paramAmbId };
    const ambDoc = await Ambulance.findOneAndUpdate(
      ambQuery,
      {
        currentLocation: { lat: latitude, lng: longitude },
        status: status === "ARRIVED" ? "Busy" : "EnRoute"
      },
      { new: true }
    );

    const io = req.app.get("io");
    if (io) {
      io.to(requestId).emit("ambulance:location:update", {
        ambulanceId: request.ambulanceId,
        requestId,
        latitude,
        longitude,
        timestamp: request.lastUpdated.toISOString(),
        status
      });

      io.to("admin_room").emit("ambulance_location_updated", {
        emergencyId: request.emergencyId?.toString() || null,
        ambulanceId: ambDoc?._id?.toString() || request.ambulanceId,
        vehicleNumber: request.vehicleNumber || request.ambulanceId,
        lat: latitude,
        lng: longitude,
        status,
        timestamp: request.lastUpdated.toISOString()
      });

      if (request.emergencyId) {
        io.to(`emergency_${request.emergencyId}`).emit("ambulance_location_updated", {
          ambulanceId: ambDoc?._id?.toString() || request.ambulanceId,
          lat: latitude,
          lng: longitude,
          timestamp: request.lastUpdated.toISOString()
        });
      }
    }

    res.json({ success: true, request, distanceToHospital });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update ambulance location"
    });
  }
});

module.exports = router;
