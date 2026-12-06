const EmergencyNotification = require("../models/EmergencyNotification");
const Emergency = require("../models/Emergency");
const User = require("../models/User");
const mongoose = require("mongoose");
const policeResponseService = require("./policeResponseService");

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
        returnDocument: "after",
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
    { returnDocument: "after" }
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
  const assignedHospitalId =
    emergency.assignedHospital?._id || emergency.assignedHospital || null;
  const policeLifecyclePromise = policeResponseService
    .createPoliceNotification(emergency)
    .catch((error) => {
      console.error("Could not persist police response alert:", error.message);
      return null;
    });
  if (!io) {
    await policeLifecyclePromise;
    return;
  }

  const [hospitalClaim, policeClaim] = await Promise.all([
    assignedHospitalId
      ? claimForDelivery(hospitalNotification)
      : Promise.resolve(null),
    claimForDelivery(policeNotification)
  ]);
  const basePayload = getEmergencyPayload(emergency);
  const deliveryTasks = [];

  if (hospitalClaim) {
    deliveryTasks.push(
      (async () => {
        try {
          io.to(`hospital_${assignedHospitalId}`).emit("new_sos_alert", {
            ...basePayload,
            notificationId: hospitalNotification._id.toString(),
            targetHospitalId: String(assignedHospitalId),
            coordinationStatus: "Pending"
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
        try {
          io.to("police_room").emit("police_emergency_alert", {
            ...basePayload,
            notificationId: policeNotification._id.toString(),
            stations: [],
            stationDiscoveryStatus: "Pending"
          });
        } catch (error) {
          await markDeliveryFailed(policeNotification, error);
          throw error;
        }

        const lifecycle = await policeLifecyclePromise;
        if (lifecycle) {
          await policeResponseService.markPoliceNotificationSent(emergency, io);
          io.to("police_room").emit("police_stations_updated", {
            notificationId: policeNotification._id.toString(),
            policeNotificationId: lifecycle._id.toString(),
            reportId: emergency.reportId,
            available: lifecycle.stationDiscoveryStatus === "Succeeded",
            stations: lifecycle.nearbyStations,
            notificationStatus: "NOTIFICATION_SENT"
          });
        }
      })()
    );
  }

  io.to("admin_room").emit("new_sos_alert", basePayload);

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

  if (notification.recipientType === "hospital" && user.role === "hospital") {
    const [staff, emergency] = await Promise.all([
      User.findById(user.id).select("assignedHospital"),
      Emergency.findById(notification.emergencyId).select("assignedHospital")
    ]);
    if (
      !staff?.assignedHospital ||
      String(staff.assignedHospital) !== String(emergency?.assignedHospital || "")
    ) {
      const error = new Error("This notification is not assigned to your hospital.");
      error.status = 403;
      throw error;
    }
  }

  if (notification.recipientType === "police") {
    const result = await policeResponseService.recordPoliceDelivery(
      notification.emergencyId,
      user.id
    );
    return result.delivery || EmergencyNotification.findById(notification._id);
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
    { returnDocument: "after" }
  );

  return updated || EmergencyNotification.findById(notification._id);
};

module.exports = {
  acknowledgeNotification,
  dispatchEmergencyNotifications
};
