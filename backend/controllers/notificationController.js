const EmergencyNotification = require("../models/EmergencyNotification");
const Emergency = require("../models/Emergency");
const { acknowledgeNotification } = require("../services/emergencyNotificationService");

const getPublicNotificationStatus = async (req, res) => {
  const { reportId } = req.params;
  if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
    return res.status(400).json({
      success: false,
      message: "A valid emergency report ID is required."
    });
  }

  try {
    const emergency = await Emergency.findOne({ reportId }).select("_id reportId");
    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency report not found."
      });
    }

    const notifications = await EmergencyNotification.find({
      emergencyId: emergency._id,
      recipientType: { $in: ["hospital", "police"] }
    }).select("recipientType status stationDiscoveryStatus alertStatus deliveryConfirmedAt updatedAt");
    const byRecipient = new Map(
      notifications.map((notification) => [notification.recipientType, notification])
    );
    const hospital = byRecipient.get("hospital");
    const police = byRecipient.get("police");

    return res.status(200).json({
      success: true,
      reportId: emergency.reportId,
      notifications: {
        hospital: {
          deliveryStatus: hospital?.status || "Pending",
          confirmedAt: hospital?.deliveryConfirmedAt || null,
          updatedAt: hospital?.updatedAt || null
        },
        police: {
          deliveryStatus: police?.status || "Pending",
          stationDiscoveryStatus: police?.stationDiscoveryStatus || "Pending",
          updatedAt: police?.updatedAt || null
        }
      }
    });
  } catch (error) {
    console.error("Failed to load emergency notification status:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load emergency notification status."
    });
  }
};

const getNotifications = async (req, res) => {
  const requestedType = req.query.recipientType;
  let recipientTypes;

  if (req.user.role === "hospital") {
    recipientTypes = ["hospital"];
  } else if (req.user.role === "police") {
    recipientTypes = ["police"];
  } else if (req.user.role === "admin") {
    recipientTypes = requestedType
      ? [requestedType]
      : ["hospital", "police"];
  } else {
    return res.status(403).json({
      success: false,
      message: "This account cannot view emergency notifications."
    });
  }

  if (recipientTypes.some((type) => !["hospital", "police"].includes(type))) {
    return res.status(400).json({
      success: false,
      message: "Invalid notification recipient type."
    });
  }

  try {
    const medicalProjection =
      req.user.role === "hospital" ? "victimProfile witnessPhone witnessName" : "";
    const notifications = await EmergencyNotification.find({
      recipientType: { $in: recipientTypes }
    })
      .populate({
        path: "emergencyId",
        select: `reportId incidentType severity severityAssessment description location status createdAt ${medicalProjection}`
      })
      .sort({ createdAt: -1 })
      .limit(100);

    return res.status(200).json({
      success: true,
      count: notifications.length,
      notifications
    });
  } catch (error) {
    console.error("Failed to load emergency notifications:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load emergency notifications."
    });
  }
};

const acknowledgeNotificationRequest = async (req, res) => {
  try {
    const notification = await acknowledgeNotification(req.params.id, req.user);
    return res.status(200).json({
      success: true,
      notification
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Failed to acknowledge notification."
    });
  }
};

module.exports = {
  getPublicNotificationStatus,
  getNotifications,
  acknowledgeNotificationRequest
};
