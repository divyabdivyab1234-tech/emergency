const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const PoliceStation = require("../models/PoliceStation");
const PoliceAlert = require("../models/PoliceAlert");
const User = require("../models/User");
const {
  geocodeAddress,
  findNearestSuitablePoliceStation,
  buildEmergencyAlertMessage,
  dispatchPoliceNotification,
  isValidCoords
} = require("../services/policeLocatorService");

const extractOptionalUser = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  try {
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET || "fallback_secret_key");
    return await User.findById(decoded.id).select("-password");
  } catch {
    return null;
  }
};

const emitTargetedPoliceUpdate = (io, alert, eventName = "police_status_updated") => {
  if (!io || !alert) return;

  const payload = {
    alertId: alert._id?.toString(),
    alertCode: alert.alertCode,
    emergencyId: alert.emergencyId?.toString() || null,
    reportId: alert.reportId,
    status: alert.status,
    accepted: alert.accepted,
    acceptedAt: alert.acceptedAt,
    deliveryStatus: alert.deliveryStatus,
    deliveryMode: alert.deliveryMode,
    isSimulated: alert.isSimulated,
    station: alert.stationSnapshot,
    policeStationId: alert.policeStation?.toString() || null,
    stationKey: alert.stationSnapshot?.stationKey || "",
    alert,
    timestamp: new Date().toISOString()
  };

  if (alert.policeStation) {
    io.to(`police_station_${alert.policeStation.toString()}`).emit(eventName, payload);
  }
  if (alert.stationSnapshot?.stationKey) {
    io.to(`police_station_${alert.stationSnapshot.stationKey}`).emit(eventName, payload);
  }
  if (alert.emergencyId) {
    io.to(`emergency_${alert.emergencyId.toString()}`).emit(eventName, payload);
  }
  if (alert.reportId) {
    io.to(`report_${alert.reportId}`).emit(eventName, payload);
  }

  io.to("admin_room").emit(eventName, payload);
  io.emit("police_alert_sync", payload);
};

// @desc    Geocode a landmark or address into coordinates when GPS is unavailable
// @route   GET /api/police/geocode
exports.geocodeForPoliceSos = async (req, res) => {
  try {
    const location = (req.query.location || "").trim();
    if (!location) {
      return res.status(400).json({
        success: false,
        message: "Please enter a landmark or address."
      });
    }

    const result = await geocodeAddress(location);
    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Could not resolve that landmark or address to coordinates."
      });
    }

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    return res.status(502).json({
      success: false,
      message: error.message || "Geocoding failed."
    });
  }
};

// @desc    Locate only the nearest suitable police station for given coordinates
// @route   POST /api/police/locate-nearest
exports.locateNearestStation = async (req, res) => {
  try {
    const body = req.body || {};
    let lat = Number(body.latitude ?? body.lat);
    let lng = Number(body.longitude ?? body.lng);
    let resolvedAddress = body.locationText || "";

    if (!isValidCoords(lat, lng) && body.locationText) {
      const geocoded = await geocodeAddress(body.locationText);
      if (!geocoded) {
        return res.status(404).json({
          success: false,
          message: "Unable to geocode the provided address or landmark."
        });
      }
      lat = geocoded.latitude;
      lng = geocoded.longitude;
      resolvedAddress = geocoded.displayName;
    }

    if (!isValidCoords(lat, lng)) {
      return res.status(400).json({
        success: false,
        message: "Valid GPS coordinates or a landmark/address are required."
      });
    }

    const lookup = await findNearestSuitablePoliceStation(lat, lng, {
      radiusKm: body.radiusKm
    });

    if (!lookup.found) {
      return res.status(404).json({
        success: false,
        message: lookup.reason,
        providersChecked: lookup.providersChecked
      });
    }

    return res.status(200).json({
      success: true,
      coordinates: { latitude: lat, longitude: lng, address: resolvedAddress },
      station: lookup.station,
      candidatesEvaluated: lookup.candidatesEvaluated,
      providersChecked: lookup.providersChecked
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to locate nearest police station.",
      error: error.message
    });
  }
};

// @desc    Trigger SOS -> Detect nearest police station -> Send targeted alert (with dedup)
// @route   POST /api/police/sos-alert
exports.triggerPoliceSosAlert = async (req, res) => {
  try {
    const body = req.body || {};
    let lat = Number(body.latitude ?? body.lat ?? body.location?.lat);
    let lng = Number(body.longitude ?? body.lng ?? body.location?.lng);
    let locationAddress = body.locationText || body.location?.address || "";

    if (!isValidCoords(lat, lng) && body.locationText) {
      const geocoded = await geocodeAddress(body.locationText);
      if (!geocoded) {
        return res.status(404).json({
          success: false,
          message: "Unable to convert that landmark/address to GPS coordinates."
        });
      }
      lat = geocoded.latitude;
      lng = geocoded.longitude;
      locationAddress = geocoded.displayName;
    }

    if (!isValidCoords(lat, lng)) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude (or a landmark/address) are required."
      });
    }

    const user = await extractOptionalUser(req);
    const providedEmergencyId =
      body.emergencyId && mongoose.Types.ObjectId.isValid(body.emergencyId)
        ? body.emergencyId
        : null;
    const providedReportId =
      typeof body.reportId === "string" && body.reportId.trim() ? body.reportId.trim() : "";

    // Find existing emergency if already created by SOS/report flow
    let emergency = null;
    if (providedEmergencyId) {
      emergency = await Emergency.findById(providedEmergencyId);
    } else if (providedReportId) {
      emergency = await Emergency.findOne({ reportId: providedReportId }).sort({ createdAt: -1 });
    }

    const reportId =
      emergency?.reportId || providedReportId || `SR${Date.now().toString().slice(-6)}`;
    const dedupeKey = emergency?._id ? `emg_${emergency._id.toString()}` : `rep_${reportId}`;

    // Prevent duplicate alerts for the same incident
    const existingAlert = await PoliceAlert.findOne({
      $or: [
        { dedupeKey },
        ...(emergency?._id ? [{ emergencyId: emergency._id }] : []),
        { reportId }
      ]
    }).populate("policeStation");

    if (existingAlert) {
      return res.status(200).json({
        success: true,
        duplicatePrevented: true,
        message: "Police alert already dispatched for this incident.",
        alert: existingAlert,
        station: existingAlert.stationSnapshot,
        emergency
      });
    }

    const allowedIncidents = Emergency.schema.path("incidentType").enumValues;
    const rawIncident = body.incidentType || emergency?.incidentType || "Emergency SOS";
    const incidentType = allowedIncidents.includes(rawIncident) ? rawIncident : "Other";

    const allowedSeverities = Emergency.schema.path("severity").enumValues;
    const rawSeverity = body.severity || emergency?.severity || "Severe";
    const severity = allowedSeverities.includes(rawSeverity) ? rawSeverity : "Severe";

    const description =
      (typeof body.description === "string" && body.description.trim()) ||
      emergency?.description ||
      "Emergency SOS activated";

    const resolvedAddress =
      locationAddress || `GPS (${lat.toFixed(6)}, ${lng.toFixed(6)})`;

    if (!emergency) {
      emergency = await Emergency.create({
        reportId,
        reportedBy: user?._id || null,
        witnessName: body.witnessName || user?.name || "Citizen",
        witnessPhone: body.witnessPhone || user?.phone || "",
        incidentType,
        location: {
          address: resolvedAddress,
          lat,
          lng
        },
        description,
        severity,
        status: "pending",
        victimProfile: {
          bloodGroup: user?.bloodGroup || "Unknown",
          allergies: user?.allergies || "None reported",
          familyPhone: user?.familyPhone || ""
        }
      });
    }

    // Detect ONLY the nearest suitable police station
    const lookup = await findNearestSuitablePoliceStation(lat, lng, {
      radiusKm: body.radiusKm
    });

    const selectedStation = lookup.found ? lookup.station : null;
    const savedStation = lookup.found ? lookup.savedStation : null;
    const timestamp = emergency.createdAt || new Date();
    const isSimulated = !process.env.POLICE_WEBHOOK_URL;

    // Minimize personal details: share only reporter name/phone if provided
    const userContact = {
      name: body.shareContact === false ? "" : body.witnessName || user?.name || "",
      phone: body.shareContact === false ? "" : body.witnessPhone || user?.phone || ""
    };

    const { message, mapsUrl } = buildEmergencyAlertMessage({
      reportId,
      incidentType: rawIncident,
      severity,
      lat,
      lng,
      description,
      timestamp,
      userContact,
      isSimulated
    });

    const alertCode = `PA-${reportId}`;
    const provisionalAlert = {
      alertCode,
      reportId,
      alertMessage: message,
      severity,
      incidentType: rawIncident,
      location: {
        address: resolvedAddress,
        lat,
        lng,
        googleMapsUrl: mapsUrl
      }
    };

    const delivery = await dispatchPoliceNotification({
      alert: provisionalAlert,
      station: selectedStation,
      simulateFailure: Boolean(body.simulateFailure)
    });

    const createdAlert = await PoliceAlert.create({
      alertCode,
      emergencyId: emergency._id,
      reportId,
      dedupeKey: `emg_${emergency._id.toString()}`,
      policeStation: savedStation?._id || null,
      stationSnapshot: selectedStation
        ? {
            stationKey: selectedStation.stationKey,
            name: selectedStation.name,
            address: selectedStation.address,
            phone: selectedStation.phone || "",
            lat: selectedStation.location.lat,
            lng: selectedStation.location.lng,
            distanceKm: selectedStation.distanceKm,
            source: selectedStation.source
          }
        : {
            stationKey: "",
            name: "No police station available within search radius",
            address: "",
            phone: "",
            lat: null,
            lng: null,
            distanceKm: null,
            source: ""
          },
      incidentType: rawIncident,
      severity,
      description,
      location: {
        address: resolvedAddress,
        lat,
        lng,
        googleMapsUrl: mapsUrl
      },
      userContact,
      alertMessage: message,
      deliveryMode: delivery.deliveryMode,
      isSimulated: delivery.isSimulated,
      deliveryStatus: delivery.deliveryStatus,
      deliveryAttempts: 1,
      lastAttemptAt: delivery.attemptedAt,
      deliveryError: delivery.deliveryError || (!lookup.found ? lookup.reason : ""),
      status: "Alert Received",
      statusHistory: [
        {
          status: "Alert Received",
          updatedAt: new Date(),
          updatedBy: "SmartRescue Auto-Dispatch",
          note: selectedStation
            ? `Targeted nearest station: ${selectedStation.name} (${selectedStation.distanceKm} km)`
            : lookup.reason
        }
      ]
    });

    emergency.assignedPoliceStation = savedStation?._id || null;
    emergency.policeAlert = createdAlert._id;
    emergency.policeStatus = "Alert Received";
    await emergency.save();

    if (req.io) {
      // Emit targeted alert ONLY to the selected police station rooms + admin/user rooms
      emitTargetedPoliceUpdate(req.io, createdAlert, "police_sos_alert");

      if (body.broadcastToResponders) {
        const generalPayload = {
          _id: emergency._id,
          id: emergency._id.toString(),
          reportId: emergency.reportId,
          incidentType: emergency.incidentType,
          severity: emergency.severity,
          status: emergency.status,
          description: emergency.description,
          location: emergency.location,
          createdAt: emergency.createdAt,
          timestamp: emergency.createdAt
        };
        req.io.to("admin_room").emit("new_sos_alert", generalPayload);
        req.io.to("hospital_room").emit("new_sos_alert", generalPayload);
        req.io.to("ambulance_room").emit("new_sos_alert", generalPayload);
      }
    }

    const statusCode = delivery.deliveryStatus === "sent" ? 201 : 207;
    return res.status(statusCode).json({
      success: true,
      stationFound: lookup.found,
      message:
        delivery.deliveryStatus === "sent"
          ? `Alert dispatched to nearest police station: ${selectedStation.name}`
          : delivery.deliveryError || lookup.reason,
      alert: createdAlert,
      station: createdAlert.stationSnapshot,
      emergency,
      candidatesEvaluated: lookup.candidatesEvaluated,
      providersChecked: lookup.providersChecked
    });
  } catch (error) {
    console.error("Trigger police SOS alert error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to trigger nearest police station alert.",
      error: error.message
    });
  }
};

// @desc    Retry failed or pending police alert delivery
// @route   POST /api/police/alerts/:id/retry
exports.retryPoliceAlert = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid alert ID." });
    }

    const alert = await PoliceAlert.findById(id).populate("policeStation");
    if (!alert) {
      return res.status(404).json({ success: false, message: "Police alert not found." });
    }

    if (alert.deliveryStatus === "sent") {
      return res.status(200).json({
        success: true,
        duplicatePrevented: true,
        message: "Alert was already delivered successfully.",
        alert
      });
    }

    let station = alert.policeStation;
    if (!station && isValidCoords(alert.location?.lat, alert.location?.lng)) {
      const lookup = await findNearestSuitablePoliceStation(
        alert.location.lat,
        alert.location.lng
      );
      if (lookup.found && lookup.savedStation) {
        station = lookup.savedStation;
        alert.policeStation = station._id;
        alert.stationSnapshot = {
          stationKey: lookup.station.stationKey,
          name: lookup.station.name,
          address: lookup.station.address,
          phone: lookup.station.phone || "",
          lat: lookup.station.location.lat,
          lng: lookup.station.location.lng,
          distanceKm: lookup.station.distanceKm,
          source: lookup.station.source
        };
      }
    }

    const delivery = await dispatchPoliceNotification({
      alert,
      station,
      simulateFailure: Boolean(req.body?.simulateFailure)
    });

    alert.deliveryMode = delivery.deliveryMode;
    alert.isSimulated = delivery.isSimulated;
    alert.deliveryStatus = delivery.deliveryStatus;
    alert.deliveryAttempts += 1;
    alert.lastAttemptAt = delivery.attemptedAt;
    alert.deliveryError = delivery.deliveryError;
    await alert.save();

    if (alert.emergencyId && station) {
      await Emergency.findByIdAndUpdate(alert.emergencyId, {
        assignedPoliceStation: station._id,
        policeStatus: alert.status
      });
    }

    if (req.io) {
      emitTargetedPoliceUpdate(
        req.io,
        alert,
        delivery.deliveryStatus === "sent" ? "police_sos_alert" : "police_status_updated"
      );
    }

    return res.status(delivery.deliveryStatus === "sent" ? 200 : 502).json({
      success: delivery.deliveryStatus === "sent",
      message:
        delivery.deliveryStatus === "sent"
          ? `Retry succeeded. Alert delivered to ${alert.stationSnapshot?.name || "police station"}.`
          : delivery.deliveryError || "Retry failed.",
      alert
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error retrying police alert.",
      error: error.message
    });
  }
};

// @desc    Get police stations stored in MongoDB
// @route   GET /api/police/stations
exports.getPoliceStations = async (req, res) => {
  try {
    const stations = await PoliceStation.find().sort({ name: 1 });
    return res.status(200).json({
      success: true,
      count: stations.length,
      stations
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch police stations.",
      error: error.message
    });
  }
};

// @desc    Register or update a police station in MongoDB (Police/Admin only)
// @route   POST /api/police/stations
exports.registerPoliceStation = async (req, res) => {
  try {
    const { name, address, city, phone, lat, lng, status } = req.body || {};
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: "Station name is required." });
    }
    if (!isValidCoords(parsedLat, parsedLng)) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude are required."
      });
    }

    const stationKey = `reg_${String(name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")}_${parsedLat.toFixed(3)}_${parsedLng.toFixed(3)}`;

    const station = await PoliceStation.findOneAndUpdate(
      { stationKey },
      {
        stationKey,
        name: String(name).trim(),
        address: String(address || "").trim() || "Registered Police Station",
        city: String(city || "").trim(),
        phone: String(phone || "").trim(),
        location: { lat: parsedLat, lng: parsedLng },
        source: "registered",
        officerEmail: req.user?.email || "",
        status: ["Online", "Busy", "Offline"].includes(status) ? status : "Online"
      },
      { new: true, upsert: true }
    );

    return res.status(201).json({
      success: true,
      message: "Police station saved.",
      station
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to save police station.",
      error: error.message
    });
  }
};

// @desc    Get alerts for a specific police station (Police) or all stations (Admin)
// @route   GET /api/police/alerts
exports.getPoliceAlerts = async (req, res) => {
  try {
    const { stationId, stationKey, status } = req.query;
    const filter = {};

    if (stationId && mongoose.Types.ObjectId.isValid(stationId)) {
      filter.policeStation = stationId;
    } else if (stationKey) {
      filter["stationSnapshot.stationKey"] = stationKey;
    } else if (req.user?.role === "police") {
      const orClauses = [];
      if (req.user.stationId && mongoose.Types.ObjectId.isValid(req.user.stationId)) {
        orClauses.push({ policeStation: req.user.stationId });
      }
      if (req.user.policeStationName) {
        orClauses.push({
          "stationSnapshot.name": {
            $regex: req.user.policeStationName.trim(),
            $options: "i"
          }
        });
      }
      if (orClauses.length > 0) {
        filter.$or = orClauses;
      }
    }

    if (status) {
      filter.status = status;
    }

    const alerts = await PoliceAlert.find(filter)
      .populate("policeStation")
      .sort({ createdAt: -1 })
      .limit(60);

    return res.status(200).json({
      success: true,
      count: alerts.length,
      alerts
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch police alerts.",
      error: error.message
    });
  }
};

// @desc    Get police alert status for a specific emergency/report (User tracking view)
// @route   GET /api/police/alerts/by-emergency/:id
exports.getPoliceAlertByEmergency = async (req, res) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { $or: [{ emergencyId: id }, { reportId: id }, { _id: id }] }
      : { $or: [{ reportId: id }, { alertCode: id }] };

    const alert = await PoliceAlert.findOne(query)
      .select("-userContact.phone")
      .populate("policeStation", "name address phone location status");

    if (!alert) {
      return res.status(404).json({
        success: false,
        message: "No police alert found for this emergency."
      });
    }

    return res.status(200).json({
      success: true,
      alert
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch police alert details.",
      error: error.message
    });
  }
};

// @desc    Police station accepts an incoming alert
// @route   PATCH /api/police/alerts/:id/accept
exports.acceptPoliceAlert = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid alert ID." });
    }

    const alert = await PoliceAlert.findById(id);
    if (!alert) {
      return res.status(404).json({ success: false, message: "Police alert not found." });
    }

    alert.accepted = true;
    alert.acceptedAt = alert.acceptedAt || new Date();
    alert.acceptedBy = {
      userId: req.user?.id || null,
      name: req.user?.name || alert.stationSnapshot?.name || "Duty Officer"
    };

    if (alert.status === "Alert Received") {
      alert.status = "Police Dispatched";
      alert.statusHistory.push({
        status: "Police Dispatched",
        updatedAt: new Date(),
        updatedBy: alert.acceptedBy.name,
        note: "Alert accepted and unit dispatched"
      });
    }

    await alert.save();

    if (alert.emergencyId) {
      await Emergency.findByIdAndUpdate(alert.emergencyId, {
        policeStatus: alert.status
      });
    }

    if (req.io) {
      emitTargetedPoliceUpdate(req.io, alert, "police_status_updated");
    }

    return res.status(200).json({
      success: true,
      message: "Emergency alert accepted.",
      alert
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to accept police alert.",
      error: error.message
    });
  }
};

// @desc    Update police response status across the 5 stages
// @route   PATCH /api/police/alerts/:id/status
exports.updatePoliceAlertStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, note } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid alert ID." });
    }

    if (!PoliceAlert.STATUS_STAGES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed stages: ${PoliceAlert.STATUS_STAGES.join(", ")}`
      });
    }

    const alert = await PoliceAlert.findById(id);
    if (!alert) {
      return res.status(404).json({ success: false, message: "Police alert not found." });
    }

    alert.status = status;
    if (status !== "Alert Received" && !alert.accepted) {
      alert.accepted = true;
      alert.acceptedAt = new Date();
      alert.acceptedBy = {
        userId: req.user?.id || null,
        name: req.user?.name || "Duty Officer"
      };
    }

    alert.statusHistory.push({
      status,
      updatedAt: new Date(),
      updatedBy: req.user?.name || "Police Officer",
      note: typeof note === "string" ? note.trim() : ""
    });

    await alert.save();

    if (alert.emergencyId) {
      await Emergency.findByIdAndUpdate(alert.emergencyId, {
        policeStatus: status
      });
    }

    if (req.io) {
      emitTargetedPoliceUpdate(req.io, alert, "police_status_updated");
    }

    return res.status(200).json({
      success: true,
      message: `Police status updated to "${status}".`,
      alert
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to update police alert status.",
      error: error.message
    });
  }
};
