const EmergencyNotification = require("../models/EmergencyNotification");
const Emergency = require("../models/Emergency");
const PoliceNotification = require("../models/PoliceNotification");
const User = require("../models/User");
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

    const [notifications, policeAlert] = await Promise.all([
      EmergencyNotification.find({
        emergencyId: emergency._id,
        recipientType: { $in: ["hospital", "police"] }
      }).select("recipientType status stationDiscoveryStatus alertStatus deliveryConfirmedAt updatedAt"),
      PoliceNotification.findOne({ emergencyId: emergency._id }).select(
        "notificationStatus deliveryStatus stationDiscoveryStatus acknowledgedAt acceptedAt completedAt lastLocation updatedAt"
      )
    ]);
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
          deliveryStatus: policeAlert?.deliveryStatus || police?.status || "Pending",
          notificationStatus: policeAlert?.notificationStatus || "ALERT_CREATED",
          stationDiscoveryStatus:
            policeAlert?.stationDiscoveryStatus || police?.stationDiscoveryStatus || "Pending",
          acknowledgedAt: policeAlert?.acknowledgedAt || null,
          acceptedAt: policeAlert?.acceptedAt || null,
          completedAt: policeAlert?.completedAt || null,
          location: policeAlert?.lastLocation || null,
          updatedAt: policeAlert?.updatedAt || police?.updatedAt || null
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
    let emergencyIds;
    if (req.user.role === "hospital") {
      const hospitalStaff = await User.findById(req.user.id).select("assignedHospital");
      if (!hospitalStaff?.assignedHospital) {
        return res.status(403).json({
          success: false,
          message: "No hospital is assigned to this staff account."
        });
      }
      emergencyIds = await Emergency.find({ assignedHospital: hospitalStaff.assignedHospital })
        .distinct("_id");
    }
    const medicalProjection =
      req.user.role === "hospital" ? "victimProfile witnessPhone witnessName" : "";
    const notifications = await EmergencyNotification.find({
      recipientType: { $in: recipientTypes },
      ...(emergencyIds ? { emergencyId: { $in: emergencyIds } } : {})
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
