const express = require("express");
const AmbulanceRequest = require("../models/ambulanceRequest");

const router = express.Router();

const isCoordinate = (value, minimum, maximum) =>
  typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;

router.post("/requests", async (req, res) => {
  try {
    const {
      reportId,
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

    const requestId = `AR${Date.now().toString().slice(-8)}`;
    const request = await AmbulanceRequest.create({
      requestId,
      reportId,
      hospitalId,
      hospitalName,
      hospitalLatitude,
      hospitalLongitude,
      accidentLatitude,
      accidentLongitude,
      status: "REQUESTED"
    });

    res.status(201).json({ success: true, request });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to create ambulance request",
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

    if (
      req.params.ambulanceId !== req.params.ambulanceId.trim() ||
      !req.params.ambulanceId ||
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
      ambulanceId: req.params.ambulanceId
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Ambulance is not assigned to this request"
      });
    }

    const distanceToHospital =
      6371 *
      2 *
      Math.atan2(
        Math.sqrt(
          Math.sin(
            ((request.hospitalLatitude - latitude) * Math.PI) /
              180 /
              2
          ) ** 2 +
            Math.cos((latitude * Math.PI) / 180) *
              Math.cos((request.hospitalLatitude * Math.PI) / 180) *
              Math.sin(
                ((request.hospitalLongitude - longitude) * Math.PI) /
                  180 /
                  2
              ) ** 2
        ),
        Math.sqrt(
          1 -
            (
              Math.sin(
                ((request.hospitalLatitude - latitude) * Math.PI) /
                  180 /
                  2
              ) ** 2 +
              Math.cos((latitude * Math.PI) / 180) *
                Math.cos((request.hospitalLatitude * Math.PI) / 180) *
                Math.sin(
                  ((request.hospitalLongitude - longitude) * Math.PI) /
                    180 /
                    2
                ) ** 2
            )
        )
      );

    const status = distanceToHospital <= 0.15 ? "ARRIVED" : "EN_ROUTE";
    const lastUpdated = timestamp ? new Date(timestamp) : new Date();
    request.currentLatitude = latitude;
    request.currentLongitude = longitude;
    request.lastUpdated = Number.isNaN(lastUpdated.getTime()) ? new Date() : lastUpdated;
    request.status = status;
    await request.save();

    req.app.get("io")?.to(requestId).emit("ambulance:location:update", {
      ambulanceId: request.ambulanceId,
      requestId,
      latitude,
      longitude,
      timestamp: request.lastUpdated.toISOString(),
      status
    });

    res.json({ success: true, request, distanceToHospital });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update ambulance location"
    });
  }
});

module.exports = router;
