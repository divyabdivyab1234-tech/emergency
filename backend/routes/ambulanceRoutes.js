const express = require("express");
const mongoose = require("mongoose");
const AmbulanceRequest = require("../models/ambulanceRequest");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");

const router = express.Router();

const isCoordinate = (value, minimum, maximum) =>
  typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// List ambulance requests (for Hospital ER and Ambulance Driver portals)
router.get("/requests", async (req, res) => {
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

router.post("/requests", async (req, res) => {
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

    const requestId = `AR${Date.now().toString().slice(-8)}`;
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
          witnessPhone: linkedEmergency.witnessPhone,
          victimProfile: linkedEmergency.victimProfile,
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
router.patch("/requests/:requestId/accept", async (req, res) => {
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
    if (request.status !== "REQUESTED") {
      return res.status(409).json({
        success: false,
        message: "This ambulance request is no longer awaiting acceptance."
      });
    }
    if (!ambulanceId) {
      return res.status(400).json({
        success: false,
        message: "A registered ambulance ID is required."
      });
    }

    let ambulance = null;
    if (ambulanceId && mongoose.Types.ObjectId.isValid(ambulanceId)) {
      ambulance = await Ambulance.findById(ambulanceId);
    } else if (ambulanceId) {
      ambulance = await Ambulance.findOne({ vehicleNumber: ambulanceId });
    }
    if (!ambulance) {
      return res.status(404).json({
        success: false,
        message: "The selected ambulance was not found."
      });
    }

    const sampleAmbulancesAllowed = process.env.ALLOW_SAMPLE_AMBULANCES === "true";
    const availabilityIsVerified =
      ambulance.availabilitySource === "staff_reported" ||
      (sampleAmbulancesAllowed && ambulance.availabilitySource === "sample");
    if (ambulance.status !== "Available" || !availabilityIsVerified) {
      return res.status(409).json({
        success: false,
        message: "The selected ambulance is not verified as available."
      });
    }

    if (requestedStatus && requestedStatus !== "EN_ROUTE") {
      return res.status(400).json({
        success: false,
        message: "Ambulance request acceptance can only set status to EN_ROUTE."
      });
    }

    request.ambulanceId = ambulance.vehicleNumber;
    request.vehicleNumber = ambulance.vehicleNumber;
    request.status = "EN_ROUTE";

    if (ambulance.currentLocation?.lat != null && ambulance.currentLocation?.lng != null) {
      request.currentLatitude = ambulance.currentLocation.lat;
      request.currentLongitude = ambulance.currentLocation.lng;
      request.lastUpdated = new Date();
    }

    await request.save();

    ambulance.status = "EnRoute";
    if (request.emergencyId) {
      ambulance.currentEmergency = request.emergencyId;
    }
    await ambulance.save();

    if (request.emergencyId) {
      await Emergency.findByIdAndUpdate(request.emergencyId, {
        status: request.status === "EN_ROUTE" ? "en_route" : "assigned",
        assignedAmbulance: ambulance._id,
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
          eta: eta || null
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

router.get("/tracking/:requestId", async (req, res) => {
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

    res.json({ success: true, request });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to load ambulance tracking"
    });
  }
});

router.get("/current", async (req, res) => {
  try {
    const filter = req.query.reportId ? { reportId: req.query.reportId } : {};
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

router.put("/:ambulanceId/location", async (req, res) => {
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

    const distanceToHospital = haversineKm(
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
