const mongoose = require("mongoose");

const policeStationSnapshotSchema = new mongoose.Schema(
  {
    _id: false,
    stationId: { type: mongoose.Schema.Types.ObjectId, ref: "PoliceStation", default: null },
    sourceId: { type: String, default: "" },
    source: {
      type: String,
      enum: ["registered_database", "openstreetmap", "demo_simulation"],
      required: true
    },
    name: { type: String, default: "Name unavailable" },
    address: { type: String, default: "Address information unavailable" },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    distanceKm: { type: Number, min: 0 },
    phone: { type: String, default: null },
    isVerifiedContact: { type: Boolean, default: false }
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    _id: false,
    status: {
      type: String,
      enum: [
        "ALERT_CREATED",
        "NOTIFICATION_SENT",
        "ACKNOWLEDGED",
        "ACCEPTED",
        "RESPONDING",
        "APPROACHING",
        "ARRIVED",
        "COMPLETED",
        "REJECTED",
        "CANCELLED"
      ],
      required: true
    },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    changedAt: { type: Date, default: Date.now },
    reason: { type: String, default: "" }
  },
  { _id: false }
);

const policeNotificationSchema = new mongoose.Schema(
  {
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      required: true,
      unique: true,
      index: true
    },
    reportId: { type: String, required: true, index: true },
    policeStationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceStation",
      default: null
    },
    assignedUnitId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceUnit",
      default: null,
      index: true
    },
    notificationStatus: {
      type: String,
      enum: [
        "ALERT_CREATED",
        "NOTIFICATION_SENT",
        "ACKNOWLEDGED",
        "ACCEPTED",
        "RESPONDING",
        "APPROACHING",
        "ARRIVED",
        "COMPLETED",
        "REJECTED",
        "CANCELLED"
      ],
      default: "ALERT_CREATED",
      index: true
    },
    deliveryStatus: {
      type: String,
      enum: ["Pending", "Sent", "Failed"],
      default: "Pending"
    },
    stationDiscoveryStatus: {
      type: String,
      enum: ["Pending", "Succeeded", "Failed"],
      default: "Pending"
    },
    nearbyStations: { type: [policeStationSnapshotSchema], default: [] },
    acknowledgedAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    respondingAt: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    rejectedReason: { type: String, default: "" },
    lastLocation: {
      latitude: { type: Number, min: -90, max: 90, default: null },
      longitude: { type: Number, min: -180, max: 180, default: null },
      updatedAt: { type: Date, default: null },
      isSimulated: { type: Boolean, default: false }
    },
    statusHistory: { type: [statusHistorySchema], default: [] }
  },
  { timestamps: true }
);

policeNotificationSchema.index({ reportId: 1, notificationStatus: 1 });

module.exports = mongoose.model("PoliceNotification", policeNotificationSchema);
