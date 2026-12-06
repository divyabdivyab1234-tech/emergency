const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const EmergencyNotification = require("../models/EmergencyNotification");
const PoliceNotification = require("../models/PoliceNotification");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const PoliceStation = require("../models/PoliceStation");
const PoliceUnit = require("../models/PoliceUnit");
const User = require("../models/User");
const policeResponseService = require("../services/policeResponseService");
const { isCoordinate } = require("../utils/geospatial");

const getPoliceAlerts = async (req, res) => {
  try {
    const isAdmin = req.user.role === "admin";
    const records = await PoliceNotification.find()
      .populate({
        path: "emergencyId",
        select: "reportId incidentType severity description location status coordination createdAt"
      })
      .populate("policeStationId", "name address location phone isVerifiedContact isDemoData")
      .populate({
        path: "assignedUnitId",
        select: "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated isDemoData",
        ...(isAdmin ? {} : { match: { officerId: req.user.id } })
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const emergencyIds = records.map((record) => record.emergencyId?._id).filter(Boolean);
    const [deliveries, assignments] = await Promise.all([
      EmergencyNotification.find({
        emergencyId: { $in: emergencyIds },
        recipientType: "police"
      })
        .select("emergencyId status deliveryConfirmedAt")
        .lean(),
      EmergencyAssignment.find({ emergencyId: { $in: emergencyIds } })
        .select("emergencyId hospitalStatus")
        .lean()
    ]);
    const deliveryByEmergency = new Map(
      deliveries.map((delivery) => [String(delivery.emergencyId), delivery])
    );
    const hospitalStatusByEmergency = new Map(
      assignments.map((assignment) => [String(assignment.emergencyId), assignment.hospitalStatus])
    );

    return res.status(200).json({
      success: true,
      count: records.length,
      alerts: records.map((record) => {
        const delivery = deliveryByEmergency.get(String(record.emergencyId?._id));
        const alert = { ...record };
        if (!isAdmin && !record.assignedUnitId) {
          delete alert.lastLocation;
        }
        return {
          ...alert,
          status: delivery?.status || record.deliveryStatus,
          deliveryConfirmedAt: delivery?.deliveryConfirmedAt || null,
          hospitalNotificationStatus:
            hospitalStatusByEmergency.get(String(record.emergencyId?._id)) ||
            record.emergencyId?.coordination?.hospitalStatus ||
            "Pending"
        };
      })
    });
  } catch (error) {
    console.error("Failed to load police alerts:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load police alerts."
    });
  }
};

const respond = (handler) => async (req, res) => {
  try {
    const alert = await handler(req);
    return res.status(200).json({ success: true, alert });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Police response could not be updated."
    });
  }
};

const acknowledgePoliceAlert = respond((req) =>
  policeResponseService.acknowledgePoliceAlert(
    req.params.id,
    { id: req.user.id, role: req.user.role },
    req.io
  )
);

const acceptPoliceAlert = respond((req) =>
  policeResponseService.acceptPoliceAlert(
    req.params.id,
    { id: req.user.id, role: req.user.role },
    req.io
  )
);

const rejectPoliceAlert = respond((req) =>
  policeResponseService.rejectPoliceAlert(
    req.params.id,
    req.body?.reason,
    { id: req.user.id, role: req.user.role },
    req.io
  )
);

const updatePoliceAlertStatus = respond((req) =>
  policeResponseService.updatePoliceResponseStatus(
    req.params.id,
    req.body?.status,
    { id: req.user.id, role: req.user.role },
    req.io
  )
);

const updatePoliceUnitLocation = async (req, res) => {
  const { latitude, longitude, isSimulated = false } = req.body || {};
  if (!isCoordinate(latitude, -90, 90) || !isCoordinate(longitude, -180, 180)) {
    return res.status(400).json({
      success: false,
      message: "Valid numeric latitude and longitude are required."
    });
  }

  try {
    const result = await policeResponseService.updatePoliceUnitLocation({
      unitId: req.params.id,
      user: { id: req.user.id, role: req.user.role },
      latitude,
      longitude,
      isSimulated: Boolean(isSimulated),
      io: req.io
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Could not update police location."
    });
  }
};

const updatePoliceUnitAvailability = async (req, res) => {
  const { availability } = req.body || {};
  if (!["Available", "Unavailable", "Offline"].includes(availability)) {
    return res.status(400).json({
      success: false,
      message: "Availability must be Available, Unavailable, or Offline."
    });
  }
  try {
    const query = mongoose.Types.ObjectId.isValid(req.params.id)
      ? { _id: req.params.id }
      : { unitId: req.params.id };
    if (req.user.role !== "admin") query.officerId = req.user.id;
    const unit = await PoliceUnit.findOne(query);
    if (!unit) {
      return res.status(404).json({
        success: false,
        message: "Assigned police unit not found."
      });
    }
    if (unit.currentEmergencyId) {
      return res.status(409).json({
        success: false,
        message: "Complete or cancel the active response before changing unit availability."
      });
    }
    unit.availability = availability;
    await unit.save();
    return res.status(200).json({ success: true, unit });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Could not update police unit availability."
    });
  }
};

const getAssignedPoliceUnit = async (req, res) => {
  try {
    const unit = await PoliceUnit.findOne({ officerId: req.user.id })
      .populate("stationId", "name address location")
      .select("-__v");
    return res.status(200).json({ success: true, unit: unit || null });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Could not load the assigned police unit."
    });
  }
};

const getAvailablePoliceUnits = async (_req, res) => {
  try {
    const units = await PoliceUnit.find({ availability: "Available", currentEmergencyId: null })
      .populate("stationId", "name address location")
      .populate("officerId", "name email")
      .sort({ unitId: 1 })
      .lean();
    return res.status(200).json({ success: true, count: units.length, units });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Could not load available police units."
    });
  }
};

const createPoliceStation = async (req, res) => {
  const body = req.body || {};
  const latitude = body.latitude ?? body.location?.lat;
  const longitude = body.longitude ?? body.location?.lng;
  if (
    typeof body.name !== "string" ||
    !body.name.trim() ||
    !isCoordinate(latitude, -90, 90) ||
    !isCoordinate(longitude, -180, 180)
  ) {
    return res.status(400).json({
      success: false,
      message: "Station name and valid numeric coordinates are required."
    });
  }

  try {
    const station = await PoliceStation.create({
      name: body.name.trim(),
      stationCode: typeof body.stationCode === "string" ? body.stationCode.trim() : "",
      address: typeof body.address === "string" ? body.address.trim() : "",
      city: typeof body.city === "string" ? body.city.trim() : "",
      phone: typeof body.phone === "string" ? body.phone.trim() : "",
      email: typeof body.email === "string" ? body.email.trim().toLowerCase() : "",
      isVerifiedContact: body.isVerifiedContact === true,
      location: { lat: latitude, lng: longitude },
      status: ["Online", "Busy", "Offline"].includes(body.status) ? body.status : "Online"
    });
    return res.status(201).json({ success: true, station });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || "Could not create police station."
    });
  }
};

const createPoliceUnit = async (req, res) => {
  const body = req.body || {};
  if (
    typeof body.unitId !== "string" ||
    !body.unitId.trim() ||
    !mongoose.Types.ObjectId.isValid(body.stationId) ||
    !mongoose.Types.ObjectId.isValid(body.officerId)
  ) {
    return res.status(400).json({
      success: false,
      message: "Unit ID, registered station ID, and authorized police officer ID are required."
    });
  }

  try {
    const [station, officer, existingUnit] = await Promise.all([
      PoliceStation.findById(body.stationId),
      User.findOne({ _id: body.officerId, role: "police" }),
      PoliceUnit.findOne({ officerId: body.officerId })
    ]);
    if (!station) {
      return res.status(404).json({ success: false, message: "Police station not found." });
    }
    if (!officer) {
      return res.status(404).json({ success: false, message: "Police officer account not found." });
    }
    if (existingUnit) {
      return res.status(409).json({
        success: false,
        message: "This police officer already has an assigned unit."
      });
    }

    const unit = await PoliceUnit.create({
      unitId: body.unitId.trim(),
      stationId: station._id,
      officerId: officer._id
    });
    return res.status(201).json({ success: true, unit });
  } catch (error) {
    return res.status(error.code === 11000 ? 409 : 400).json({
      success: false,
      message: error.code === 11000 ? "Unit ID or officer assignment already exists." : error.message
    });
  }
};

const getPoliceTracking = async (req, res) => {
  const reportId = String(req.params.reportId || "");
  if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
    return res.status(400).json({ success: false, message: "A valid emergency report ID is required." });
  }
  try {
    const notification = await PoliceNotification.findOne({ reportId })
      .populate("assignedUnitId", "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated")
      .lean();
    if (!notification) {
      return res.status(404).json({ success: false, message: "Police tracking is not available." });
    }
    if (req.user.role !== "admin") {
      const assigned = await PoliceUnit.exists({
        _id: notification.assignedUnitId?._id || notification.assignedUnitId,
        officerId: req.user.id
      });
      if (!assigned) {
        return res.status(403).json({ success: false, message: "This alert is not assigned to your unit." });
      }
    }
    const history = await require("../models/TrackingLocation")
      .find({ emergencyId: notification.emergencyId, unitType: "police" })
      .sort({ recordedAt: -1 })
      .limit(50)
      .lean();
    return res.status(200).json({ success: true, notification, history });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Could not load police tracking." });
  }
};

module.exports = {
  getPoliceAlerts,
  acknowledgePoliceAlert,
  acceptPoliceAlert,
  rejectPoliceAlert,
  updatePoliceAlertStatus,
  updatePoliceUnitLocation,
  updatePoliceUnitAvailability,
  getAssignedPoliceUnit,
  getAvailablePoliceUnits,
  createPoliceStation,
  createPoliceUnit,
  getPoliceTracking
};
