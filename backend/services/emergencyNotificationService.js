const EmergencyNotification = require("../models/EmergencyNotification");
const mongoose = require("mongoose");
const { findNearbyPoliceStations } = require("./policeStationService");

const getEmergencyPayload = (emergency) => ({
  _id: emergency._id,
  id: emergency._id.toString(),
  reportId: emergency.reportId,
  incidentType: emergency.incidentType,
  severity: emergency.severity,
  severityAssessment: emergency.severityAssessment,
  status: emergency.status,
  description: emergency.description,
  location: emergency.location,
  createdAt: emergency.createdAt,
  timestamp: emergency.createdAt
});

const ensureNotification = async (emergency, recipientType) => {
  const filter = { emergencyId: emergency._id, recipientType };
  try {
    return await EmergencyNotification.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          emergencyId: emergency._id,
          reportId: emergency.reportId,
          recipientType,
          statusHistory: [{ status: "New" }]
        }
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true
      }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const notification = await EmergencyNotification.findOne(filter);
    if (!notification) throw error;
    return notification;
  }
};

const claimForDelivery = (notification) =>
  EmergencyNotification.findOneAndUpdate(
    {
      _id: notification._id,
      status: { $ne: "Sent" },
      $or: [
        { lastAttemptAt: null },
        { lastAttemptAt: { $lt: new Date(Date.now() - 60 * 1000) } }
      ]
    },
    {
      status: "Pending",
      lastAttemptAt: new Date(),
      failureReason: "",
      $inc: { deliveryAttempts: 1 }
    },
    { new: true }
  );

const markDeliveryFailed = async (notification, error) => {
  await EmergencyNotification.findOneAndUpdate(
    { _id: notification._id, status: "Pending" },
    {
      status: "Failed",
      failureReason: String(error.message || "Notification could not be emitted").slice(0, 300)
    }
  );
};

const dispatchEmergencyNotifications = async (emergency, io) => {
  const [hospitalNotification, policeNotification] = await Promise.all([
    ensureNotification(emergency, "hospital"),
    ensureNotification(emergency, "police")
  ]);
  if (!io) return;

  const [hospitalClaim, policeClaim] = await Promise.all([
    claimForDelivery(hospitalNotification),
    claimForDelivery(policeNotification)
  ]);
  const basePayload = getEmergencyPayload(emergency);
  const deliveryTasks = [];

  if (hospitalClaim) {
    deliveryTasks.push(
      (async () => {
        try {
          io.to("hospital_room").emit("new_sos_alert", {
            ...basePayload,
            notificationId: hospitalNotification._id.toString(),
            witnessName: emergency.witnessName,
            witnessPhone: emergency.witnessPhone,
            victimProfile: {
              bloodGroup: emergency.victimProfile?.bloodGroup || "Unknown",
              allergies: emergency.victimProfile?.allergies || "None reported"
            }
          });
        } catch (error) {
          await markDeliveryFailed(hospitalNotification, error);
          throw error;
        }
      })()
    );
  }

  if (policeClaim) {
    deliveryTasks.push(
      (async () => {
        const stationDiscoveryPromise = findNearbyPoliceStations(
            emergency.location.lat,
            emergency.location.lng,
            10
          ).catch((error) => {
            console.error("Police station discovery for alert failed:", error);
            return { available: false, stations: [] };
          });

        try {
          io.to("police_room").emit("police_emergency_alert", {
            ...basePayload,
            notificationId: policeNotification._id.toString(),
            stations: policeNotification.stations || [],
            stationDiscoveryStatus: policeNotification.stationDiscoveryStatus
          });
        } catch (error) {
          await markDeliveryFailed(policeNotification, error);
          throw error;
        }

        const stationDiscovery = await stationDiscoveryPromise;
        const stations = stationDiscovery.stations.map((station) => ({
          osmId: station.id,
          name: station.name,
          address: station.address,
          latitude: station.latitude,
          longitude: station.longitude,
          distanceKm: station.distanceKm,
          contact: station.contact
        }));
        await EmergencyNotification.findByIdAndUpdate(policeNotification._id, {
          stationDiscoveryStatus: stationDiscovery.available ? "Succeeded" : "Failed",
          stations
        });
        io.to("police_room").emit("police_stations_updated", {
          notificationId: policeNotification._id.toString(),
          reportId: emergency.reportId,
          available: stationDiscovery.available,
          stations
        });
      })()
    );
  }

  io.to("admin_room").emit("new_sos_alert", basePayload);
  io.to("ambulance_room").emit("new_sos_alert", basePayload);
  io.emit("global_emergency_alert", basePayload);

  const results = await Promise.allSettled(deliveryTasks);
  results
    .filter((result) => result.status === "rejected")
    .forEach((result) =>
      console.error("Emergency notification delivery failed:", result.reason)
    );
};

const acknowledgeNotification = async (notificationId, user) => {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    const error = new Error("Emergency notification ID is invalid.");
    error.status = 400;
    throw error;
  }

  const notification = await EmergencyNotification.findById(notificationId);
  if (!notification) {
    const error = new Error("Emergency notification not found.");
    error.status = 404;
    throw error;
  }

  const permittedRole =
    user.role === "admin" ||
    (notification.recipientType === "hospital" && user.role === "hospital") ||
    (notification.recipientType === "police" && user.role === "police");
  if (!permittedRole) {
    const error = new Error("You are not authorized to acknowledge this notification.");
    error.status = 403;
    throw error;
  }

  const now = new Date();
  const update = {
    $set: {
      status: "Sent",
      deliveryConfirmedBy: user.id,
      deliveryConfirmedAt: now,
      failureReason: ""
    }
  };
  const updated = await EmergencyNotification.findOneAndUpdate(
    { _id: notification._id, status: { $ne: "Sent" } },
    update,
    { new: true }
  );

  return updated || EmergencyNotification.findById(notification._id);
};

module.exports = {
  acknowledgeNotification,
  dispatchEmergencyNotifications
};
