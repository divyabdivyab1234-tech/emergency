const EmergencyNotification = require("../models/EmergencyNotification");
const mongoose = require("mongoose");

const ALERT_STATUSES = ["Acknowledged", "En Route", "On Scene", "Resolved"];

exports.getPoliceAlerts = async (req, res) => {
  try {
    const alertRecords = await EmergencyNotification.find({ recipientType: "police" })
      .populate({
        path: "emergencyId",
        select: "reportId incidentType severity severityAssessment description location status createdAt"
      })
      .sort({ createdAt: -1 })
      .limit(100);
    const emergencyIds = alertRecords
      .map((alert) => alert.emergencyId?._id)
      .filter(Boolean);
    const hospitalNotifications = await EmergencyNotification.find({
      emergencyId: { $in: emergencyIds },
      recipientType: "hospital"
    }).select("emergencyId status");
    const hospitalStatusByEmergency = new Map(
      hospitalNotifications.map((notification) => [
        String(notification.emergencyId),
        notification.status
      ])
    );
    const alerts = alertRecords.map((alert) => ({
      ...alert.toObject(),
      hospitalNotificationStatus:
        hospitalStatusByEmergency.get(String(alert.emergencyId?._id)) || "Pending"
    }));

    return res.status(200).json({
      success: true,
      count: alerts.length,
      alerts
    });
  } catch (error) {
    console.error("Failed to load police alerts:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load police alerts."
    });
  }
};

exports.updatePoliceAlertStatus = async (req, res) => {
  const { status } = req.body || {};
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "Police alert ID is invalid."
    });
  }

  if (!ALERT_STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Status must be one of: ${ALERT_STATUSES.join(", ")}.`
    });
  }

  try {
    const now = new Date();
    const set = {
      alertStatus: status,
      statusUpdatedBy: req.user.id,
      statusUpdatedAt: now,
      status: "Sent",
      deliveryConfirmedBy: req.user.id,
      deliveryConfirmedAt: now
    };
    if (status === "Acknowledged") {
      set.acknowledgedBy = req.user.id;
      set.acknowledgedAt = now;
    }

    const notification = await EmergencyNotification.findOneAndUpdate(
      { _id: req.params.id, recipientType: "police" },
      {
        $set: set,
        $push: {
          statusHistory: {
            status,
            changedBy: req.user.id,
            changedAt: now
          }
        }
      },
      { new: true, runValidators: true }
    ).populate({
      path: "emergencyId",
      select: "reportId incidentType severity severityAssessment description location status createdAt"
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Police alert not found."
      });
    }

    if (req.io) {
      req.io.to("admin_room").emit("police_alert_status_updated", notification);
      req.io.to("police_room").emit("police_alert_status_updated", notification);
    }

    return res.status(200).json({
      success: true,
      notification
    });
  } catch (error) {
    console.error("Failed to update police alert:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update police alert."
    });
  }
};
