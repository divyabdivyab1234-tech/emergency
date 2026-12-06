const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const EmergencyNotification = require("../models/EmergencyNotification");
const PoliceNotification = require("../models/PoliceNotification");
const PoliceStation = require("../models/PoliceStation");
const PoliceUnit = require("../models/PoliceUnit");
const TrackingLocation = require("../models/TrackingLocation");
const { findNearbyPoliceStations, getRegisteredStations } = require("./policeStationService");
const { isCoordinate } = require("../utils/geospatial");
const { isSimulationModeEnabled } = require("../utils/demoWorkflow");

const TERMINAL_STATUSES = new Set(["COMPLETED", "REJECTED", "CANCELLED"]);
const discoveryRetryCooldowns = new Map();

const makeError = (message, status) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const pushStatus = (status, changedBy = null, reason = "") => ({
  status,
  changedBy,
  changedAt: new Date(),
  reason
});

const emitPoliceStatus = (io, notification, emergency, extra = {}) => {
  if (!io || !notification || !emergency) return;

  const payload = {
    emergencyId: String(emergency._id),
    reportId: emergency.reportId,
    notificationStatus: notification.notificationStatus,
    deliveryStatus: notification.deliveryStatus,
    assignedUnitId: notification.assignedUnitId
      ? String(notification.assignedUnitId._id || notification.assignedUnitId)
      : null,
    location: notification.lastLocation,
    updatedAt: notification.updatedAt,
    ...extra
  };

  const statusPayload = { ...payload };
  delete statusPayload.location;
  io.to("police_room").emit("police:status-update", statusPayload);
  io.to("admin_room").emit("police:status-update", payload);
  io.to(`emergency_${emergency._id}`).emit("police:status-update", payload);
  io.to(`report_${emergency.reportId}`).emit("police:status-update", payload);
}

const mapEmergencyPoliceStatus = (notificationStatus, discoveryAvailable) => {
  if (notificationStatus === "ACKNOWLEDGED" || ["ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"].includes(notificationStatus)) {
    return "Acknowledged";
  }
  if (notificationStatus === "NOTIFICATION_SENT") return "Sent";
  if (notificationStatus === "REJECTED") return "Failed";
  return discoveryAvailable ? "Identified" : "Notification Pending";
};

const syncEmergencyPoliceStatus = async (emergencyId, policeStatus) => {
  if (!emergencyId || !policeStatus) return;
  await Emergency.updateOne(
    { _id: emergencyId },
    { $set: { "coordination.policeStatus": policeStatus } }
  ).catch(() => {});
};

const mapNearbyStationsSnapshot = (stations = []) =>
  (stations || []).map((station) => {
    const registeredMatch = String(station.id || "").match(/^db\/([a-f0-9]{24})$/i);
    const stationId = registeredMatch ? registeredMatch[1] : null;
    return {
      stationId,
      sourceId: String(station.id || ""),
      source:
        station.source === "demo_simulation"
          ? "demo_simulation"
          : station.source === "registered_database"
            ? "registered_database"
            : "openstreetmap",
      name: station.name || "Name unavailable",
      address: station.address || "Address information unavailable",
      latitude: station.latitude,
      longitude: station.longitude,
      distanceKm: station.distanceKm,
      phone: station.contact?.phone || null,
      isVerifiedContact: Boolean(stationId && station.contact?.phone)
    };
  });

const createPoliceNotification = async (emergency) => {
  const existing = await PoliceNotification.findOne({ emergencyId: emergency._id });
  if (existing) return existing;

  const radiusKm = Number(process.env.POLICE_SEARCH_RADIUS_KM) || 10;
  let registered = [];
  try {
    registered = await getRegisteredStations(
      emergency.location.lat,
      emergency.location.lng,
      radiusKm
    );
  } catch (error) {
    console.error("Registered police station lookup failed:", error.message);
  }

  const initialStations = mapNearbyStationsSnapshot(registered);
  const nearestRegistered = initialStations.find((station) => station.stationId);
  const initialDiscoveryStatus = initialStations.length > 0 ? "Succeeded" : "Pending";

  let created;
  try {
    created = await PoliceNotification.findOneAndUpdate(
      { emergencyId: emergency._id },
      {
        $setOnInsert: {
          emergencyId: emergency._id,
          reportId: emergency.reportId,
          policeStationId: nearestRegistered?.stationId || null,
          notificationStatus: "ALERT_CREATED",
          deliveryStatus: "Pending",
          stationDiscoveryStatus: initialDiscoveryStatus,
          nearbyStations: initialStations,
          statusHistory: [pushStatus("ALERT_CREATED")]
        }
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
    await syncEmergencyPoliceStatus(
      emergency._id,
      initialStations.length > 0 ? "Identified" : "Notification Pending"
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    return PoliceNotification.findOne({ emergencyId: emergency._id });
  }

  // Enrich with OpenStreetMap/Overpass in the background so alert creation is never blocked
  findNearbyPoliceStations(emergency.location.lat, emergency.location.lng, radiusKm)
    .then(async (discovery) => {
      if (!created?._id) return;
      if (discovery.available) {
        const mergedStations = mapNearbyStationsSnapshot(discovery.stations);
        const firstRegistered = mergedStations.find((station) => station.stationId);
        await PoliceNotification.updateOne(
          { _id: created._id },
          {
            $set: {
              stationDiscoveryStatus: "Succeeded",
              nearbyStations: mergedStations,
              ...(firstRegistered?.stationId && !created.policeStationId
                ? { policeStationId: firstRegistered.stationId }
                : {})
            }
          }
        );
      } else if (initialStations.length === 0) {
        await PoliceNotification.updateOne(
          { _id: created._id, stationDiscoveryStatus: "Pending" },
          { $set: { stationDiscoveryStatus: "Failed" } }
        );
      }
    })
    .catch((error) => {
      console.error("Background police station enrichment failed:", error.message);
    });

  return created;
};

const retryPoliceStationDiscoveryIfNeeded = async (notification, emergency, io = null) => {
  if (
    mongoose.connection.readyState !== 1 ||
    !notification ||
    !emergency?.location ||
    !Number.isFinite(Number(emergency.location.lat)) ||
    !Number.isFinite(Number(emergency.location.lng))
  ) {
    return notification;
  }
  if (
    notification.stationDiscoveryStatus === "Succeeded" &&
    Array.isArray(notification.nearbyStations) &&
    notification.nearbyStations.length > 0
  ) {
    return notification;
  }

  const cacheKey = String(emergency._id);
  const lastAttempt = discoveryRetryCooldowns.get(cacheKey) || 0;
  if (Date.now() - lastAttempt < 15000) {
    return notification;
  }
  discoveryRetryCooldowns.set(cacheKey, Date.now());

  try {
    const discovery = await findNearbyPoliceStations(
      Number(emergency.location.lat),
      Number(emergency.location.lng),
      Number(process.env.POLICE_SEARCH_RADIUS_KM) || 10
    );
    if (!discovery.available) return notification;

    const nearbyStations = mapNearbyStationsSnapshot(discovery.stations);
    const nearestRegistered = nearbyStations.find((station) => station.stationId);
    const updated = await PoliceNotification.findOneAndUpdate(
      { _id: notification._id },
      {
        $set: {
          stationDiscoveryStatus: "Succeeded",
          nearbyStations,
          ...(nearestRegistered?.stationId && !notification.policeStationId
            ? { policeStationId: nearestRegistered.stationId }
            : {})
        }
      },
      { returnDocument: "after" }
    )
      .populate("policeStationId", "name address location phone isVerifiedContact isDemoData")
      .populate(
        "assignedUnitId",
        "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated isDemoData"
      )
      .lean();

    if (updated && io) {
      io.to("police_room").emit("police_stations_updated", {
        policeNotificationId: String(updated._id),
        reportId: emergency.reportId,
        available: true,
        stations: updated.nearbyStations,
        notificationStatus: updated.notificationStatus
      });
      io.to(`report_${emergency.reportId}`).emit("police:status-update", {
        emergencyId: String(emergency._id),
        reportId: emergency.reportId,
        notificationStatus: updated.notificationStatus
      });
    }
    return updated || notification;
  } catch (error) {
    console.error("Retry police station discovery failed:", error.message);
    return notification;
  }
};

const markPoliceNotificationSent = async (emergency, io) => {
  const notification = await PoliceNotification.findOneAndUpdate(
    {
      emergencyId: emergency._id,
      notificationStatus: "ALERT_CREATED"
    },
    {
      $set: { notificationStatus: "NOTIFICATION_SENT" },
      $push: { statusHistory: pushStatus("NOTIFICATION_SENT") }
    },
    { returnDocument: "after" }
  );
  if (notification) {
    await syncEmergencyPoliceStatus(emergency._id, "Sent");
    emitPoliceStatus(io, notification, emergency);
  }
  return notification || PoliceNotification.findOne({ emergencyId: emergency._id });
};

const recordPoliceDelivery = async (emergencyId, userId) => {
  const [delivery, policeNotification] = await Promise.all([
    EmergencyNotification.findOneAndUpdate(
      { emergencyId, recipientType: "police", status: { $ne: "Sent" } },
      {
        $set: {
          status: "Sent",
          deliveryConfirmedBy: userId,
          deliveryConfirmedAt: new Date(),
          failureReason: ""
        }
      },
      { returnDocument: "after" }
    ),
    PoliceNotification.findOneAndUpdate(
      { emergencyId, deliveryStatus: { $ne: "Sent" } },
      { $set: { deliveryStatus: "Sent" } },
      { returnDocument: "after" }
    )
  ]);
  return { delivery, policeNotification };
};

const acknowledgePoliceAlert = async (notificationId, user, io) => {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw makeError("Police alert ID is invalid.", 400);
  }
  const notification = await PoliceNotification.findById(notificationId);
  if (!notification) throw makeError("Police alert not found.", 404);
  if (TERMINAL_STATUSES.has(notification.notificationStatus)) {
    throw makeError("This police alert is no longer active.", 409);
  }
  if (notification.notificationStatus === "ACKNOWLEDGED") return notification;
  if (!["ALERT_CREATED", "NOTIFICATION_SENT"].includes(notification.notificationStatus)) {
    throw makeError("This police alert cannot be acknowledged in its current state.", 409);
  }

  const now = new Date();
  const updated = await PoliceNotification.findOneAndUpdate(
    {
      _id: notification._id,
      notificationStatus: { $in: ["ALERT_CREATED", "NOTIFICATION_SENT"] }
    },
    {
      $set: { notificationStatus: "ACKNOWLEDGED", acknowledgedAt: now },
      $push: { statusHistory: pushStatus("ACKNOWLEDGED", user.id) }
    },
    { returnDocument: "after" }
  );
  if (!updated) throw makeError("The police alert changed; refresh and try again.", 409);
  const emergency = await Emergency.findById(updated.emergencyId).select("_id reportId");
  await syncEmergencyPoliceStatus(updated.emergencyId, "Acknowledged");
  emitPoliceStatus(io, updated, emergency);
  return updated;
};

const acceptPoliceAlert = async (notificationId, user, io) => {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw makeError("Police alert ID is invalid.", 400);
  }

  const unit = await PoliceUnit.findOne({
    officerId: user.id,
    availability: "Available",
    currentEmergencyId: null
  });
  if (!unit) {
    throw makeError("No available police unit is assigned to this account.", 403);
  }
  const isSimulatedUnit = Boolean(unit.isDemoData || unit.isSimulated);
  if (!isSimulationModeEnabled() && isSimulatedUnit) {
    throw makeError("Simulated police units are only available in Simulation Mode.", 403);
  }

  const notification = await PoliceNotification.findById(notificationId);
  if (!notification) throw makeError("Police alert not found.", 404);
  if (notification.assignedUnitId) {
    if (String(notification.assignedUnitId) === String(unit._id)) return notification;
    throw makeError("Another police unit has already accepted this emergency.", 409);
  }
  if (!["ALERT_CREATED", "NOTIFICATION_SENT", "ACKNOWLEDGED"].includes(notification.notificationStatus)) {
    throw makeError("This police alert is no longer available for acceptance.", 409);
  }

  const claimedUnit = await PoliceUnit.findOneAndUpdate(
    {
      _id: unit._id,
      officerId: user.id,
      availability: "Available",
      currentEmergencyId: null
    },
    {
      $set: {
        availability: "Assigned",
        currentEmergencyId: notification.emergencyId
      }
    },
    { returnDocument: "after" }
  );
  if (!claimedUnit) throw makeError("The police unit is no longer available.", 409);

  const now = new Date();
  const accepted = await PoliceNotification.findOneAndUpdate(
    {
      _id: notification._id,
      assignedUnitId: null,
      notificationStatus: { $in: ["ALERT_CREATED", "NOTIFICATION_SENT", "ACKNOWLEDGED"] }
    },
    {
      $set: {
        assignedUnitId: claimedUnit._id,
        notificationStatus: "ACCEPTED",
        acceptedAt: now
      },
      $push: { statusHistory: pushStatus("ACCEPTED", user.id) }
    },
    { returnDocument: "after" }
  );

  if (!accepted) {
    await PoliceUnit.updateOne(
      { _id: claimedUnit._id, currentEmergencyId: notification.emergencyId },
      { $set: { availability: "Available", currentEmergencyId: null } }
    );
    throw makeError("Another police unit has already accepted this emergency.", 409);
  }

  const emergency = await Emergency.findById(accepted.emergencyId).select("_id reportId");
  await syncEmergencyPoliceStatus(accepted.emergencyId, "Acknowledged");
  emitPoliceStatus(io, accepted, emergency);
  if (io) {
    io.to("police_room").emit("police:unit-accepted", {
      emergencyId: String(accepted.emergencyId),
      reportId: accepted.reportId,
      unitId: claimedUnit.unitId,
      officerId: String(user.id)
    });
  }
  return accepted;
};

const rejectPoliceAlert = async (notificationId, reason, user, io) => {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw makeError("Police alert ID is invalid.", 400);
  }
  const trimmedReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (trimmedReason.length < 3) {
    throw makeError("A rejection reason of at least 3 characters is required.", 400);
  }

  const now = new Date();
  const notification = await PoliceNotification.findOneAndUpdate(
    {
      _id: notificationId,
      assignedUnitId: null,
      notificationStatus: { $in: ["ALERT_CREATED", "NOTIFICATION_SENT", "ACKNOWLEDGED"] }
    },
    {
      $set: {
        notificationStatus: "REJECTED",
        rejectedAt: now,
        rejectedReason: trimmedReason
      },
      $push: { statusHistory: pushStatus("REJECTED", user.id, trimmedReason) }
    },
    { returnDocument: "after" }
  );
  if (!notification) {
    throw makeError("This police alert is assigned, closed, or no longer available.", 409);
  }
  const emergency = await Emergency.findById(notification.emergencyId).select("_id reportId");
  await syncEmergencyPoliceStatus(notification.emergencyId, "Failed");
  emitPoliceStatus(io, notification, emergency, { rejectedReason: trimmedReason });
  return notification;
};

const updatePoliceResponseStatus = async (notificationId, status, user, io) => {
  const allowed = new Set(["RESPONDING", "APPROACHING", "ARRIVED", "COMPLETED"]);
  if (!allowed.has(status)) throw makeError("Unsupported police response status.", 400);

  const notification = await PoliceNotification.findById(notificationId);
  if (!notification) throw makeError("Police alert not found.", 404);
  if (TERMINAL_STATUSES.has(notification.notificationStatus)) {
    throw makeError("This police response is already closed.", 409);
  }
  const unit = await PoliceUnit.findOne({
    _id: notification.assignedUnitId,
    officerId: user.id,
    currentEmergencyId: notification.emergencyId
  });
  if (!unit) throw makeError("This police unit is not assigned to the alert.", 403);

  const current = notification.notificationStatus;
  const transitions = {
    RESPONDING: ["ACCEPTED"],
    APPROACHING: ["RESPONDING"],
    ARRIVED: ["RESPONDING", "APPROACHING"],
    COMPLETED: ["ARRIVED"]
  };
  if (!transitions[status].includes(current)) {
    throw makeError(`Cannot change police response from ${current} to ${status}.`, 409);
  }
  if (status === "RESPONDING" && !unit.lastLocationUpdate) {
    throw makeError("Share a valid GPS location before starting the response.", 409);
  }

  const now = new Date();
  const fields = { notificationStatus: status };
  if (status === "RESPONDING") fields.respondingAt = now;
  if (status === "ARRIVED") fields.arrivedAt = now;
  if (status === "COMPLETED") fields.completedAt = now;
  const updated = await PoliceNotification.findOneAndUpdate(
    { _id: notification._id, notificationStatus: current, assignedUnitId: unit._id },
    { $set: fields, $push: { statusHistory: pushStatus(status, user.id) } },
    { returnDocument: "after" }
  );
  if (!updated) throw makeError("The police alert changed; refresh and try again.", 409);

  if (status === "COMPLETED") {
    await PoliceUnit.updateOne(
      { _id: unit._id, currentEmergencyId: notification.emergencyId },
      { $set: { availability: "Available", currentEmergencyId: null } }
    );
  } else {
    await PoliceUnit.updateOne({ _id: unit._id }, { $set: { availability: "Responding" } });
  }

  const emergency = await Emergency.findById(updated.emergencyId).select("_id reportId");
  emitPoliceStatus(io, updated, emergency);
  return updated;
};

const updatePoliceUnitLocation = async ({
  unitId,
  user,
  latitude,
  longitude,
  isSimulated = false,
  io
}) => {
  if (!isCoordinate(latitude, -90, 90) || !isCoordinate(longitude, -180, 180)) {
    throw makeError("Valid numeric latitude and longitude are required.", 400);
  }

  const unit = mongoose.Types.ObjectId.isValid(unitId)
    ? await PoliceUnit.findById(unitId)
    : await PoliceUnit.findOne({ unitId });
  if (!unit) throw makeError("Police unit not found.", 404);
  if (
    (!isSimulationModeEnabled() && unit.isDemoData) ||
    (isSimulated && (!isSimulationModeEnabled() || !unit.isDemoData || !unit.isSimulated)) ||
    (unit.isDemoData && !isSimulated)
  ) {
    throw makeError("Simulated police GPS is only available for simulated units in Simulation Mode.", 403);
  }
  if (user.role !== "admin" && String(unit.officerId || "") !== String(user.id)) {
    throw makeError("This police unit is not assigned to your account.", 403);
  }
  if (!unit.currentEmergencyId || !["Assigned", "Responding"].includes(unit.availability)) {
    throw makeError("The police unit has no active accepted emergency.", 409);
  }

  const notification = await PoliceNotification.findOne({
    emergencyId: unit.currentEmergencyId,
    assignedUnitId: unit._id,
    notificationStatus: { $in: ["ACCEPTED", "RESPONDING", "APPROACHING", "ARRIVED"] }
  });
  if (!notification) throw makeError("No active police alert is assigned to this unit.", 404);

  const now = new Date();
  unit.currentLatitude = latitude;
  unit.currentLongitude = longitude;
  unit.lastLocationUpdate = now;
  unit.isSimulated = Boolean(isSimulated);
  if (notification.notificationStatus === "ACCEPTED") {
    unit.availability = "Responding";
  }
  await unit.save();

  const [emergency] = await Promise.all([
    Emergency.findById(unit.currentEmergencyId).select("_id reportId location")
  ]);
  if (!emergency) throw makeError("Emergency not found.", 404);

  await TrackingLocation.create({
    emergencyId: emergency._id,
    unitType: "police",
    unitId: unit.unitId,
    latitude,
    longitude,
    isSimulated: Boolean(isSimulated),
    recordedAt: now
  });

  const notificationStatus =
    notification.notificationStatus === "ACCEPTED" ? "RESPONDING" : notification.notificationStatus;
  if (notificationStatus !== notification.notificationStatus) {
    notification.notificationStatus = notificationStatus;
    notification.respondingAt = now;
    notification.statusHistory.push(pushStatus("RESPONDING", user.id));
  }
  notification.lastLocation = {
    latitude,
    longitude,
    updatedAt: now,
    isSimulated: Boolean(isSimulated)
  };
  await notification.save();

  const publicPayload = {
    reportId: emergency.reportId,
    emergencyId: String(emergency._id),
    unitId: unit.unitId,
    latitude,
    longitude,
    notificationStatus,
    isSimulated: Boolean(isSimulated),
    updatedAt: now.toISOString()
  };
  if (io) {
    io.to("admin_room").emit("police:location-update", publicPayload);
    io.to(`emergency_${emergency._id}`).emit("police:location-update", publicPayload);
    io.to(`report_${emergency.reportId}`).emit("police:location-update", publicPayload);
    if (notificationStatus !== "ACCEPTED") {
      io.to(`report_${emergency.reportId}`).emit("police:status-update", {
        ...publicPayload,
        notificationStatus
      });
    }
  }

  return { unit, notification, emergency, location: publicPayload };
};

const getPoliceAlertForDashboard = (notificationId) =>
  PoliceNotification.findById(notificationId)
    .populate("emergencyId", "reportId incidentType severity severityAssessment description location createdAt")
  .populate("policeStationId", "name address location phone isVerifiedContact isDemoData")
  .populate("assignedUnitId", "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated isDemoData");

module.exports = {
  createPoliceNotification,
  retryPoliceStationDiscoveryIfNeeded,
  markPoliceNotificationSent,
  recordPoliceDelivery,
  acknowledgePoliceAlert,
  acceptPoliceAlert,
  rejectPoliceAlert,
  updatePoliceResponseStatus,
  updatePoliceUnitLocation,
  getPoliceAlertForDashboard,
  emitPoliceStatus,
  mapEmergencyPoliceStatus
};
