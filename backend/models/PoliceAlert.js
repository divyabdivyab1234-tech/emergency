const mongoose = require("mongoose");

const POLICE_STATUS_STAGES = [
  "Alert Received",
  "Police Dispatched",
  "Officer on the Way",
  "Police Arrived",
  "Case Completed"
];

const policeAlertSchema = new mongoose.Schema(
  {
    alertCode: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      default: null,
      index: true
    },
    reportId: {
      type: String,
      required: true,
      index: true
    },
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    policeStation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceStation",
      default: null,
      index: true
    },
    stationSnapshot: {
      stationKey: { type: String, default: "" },
      name: { type: String, default: "" },
      address: { type: String, default: "" },
      phone: { type: String, default: "" },
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      distanceKm: { type: Number, default: null },
      source: { type: String, default: "" }
    },
    incidentType: {
      type: String,
      default: "Emergency SOS"
    },
    severity: {
      type: String,
      default: "Severe"
    },
    description: {
      type: String,
      default: ""
    },
    location: {
      address: { type: String, default: "" },
      lat: { type: Number, required: true, min: -90, max: 90 },
      lng: { type: Number, required: true, min: -180, max: 180 },
      googleMapsUrl: { type: String, default: "" }
    },
    userContact: {
      name: { type: String, default: "" },
      phone: { type: String, default: "" }
    },
    alertMessage: {
      type: String,
      required: true
    },
    deliveryMode: {
      type: String,
      enum: ["simulated_demo", "webhook", "unavailable"],
      default: "simulated_demo"
    },
    isSimulated: {
      type: Boolean,
      default: true
    },
    deliveryStatus: {
      type: String,
      enum: ["pending", "sent", "failed"],
      default: "pending"
    },
    deliveryAttempts: {
      type: Number,
      default: 0
    },
    lastAttemptAt: {
      type: Date,
      default: null
    },
    deliveryError: {
      type: String,
      default: ""
    },
    accepted: {
      type: Boolean,
      default: false
    },
    acceptedAt: {
      type: Date,
      default: null
    },
    acceptedBy: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      name: { type: String, default: "" }
    },
    status: {
      type: String,
      enum: POLICE_STATUS_STAGES,
      default: "Alert Received"
    },
    statusHistory: [
      {
        status: { type: String, enum: POLICE_STATUS_STAGES, required: true },
        updatedAt: { type: Date, default: Date.now },
        updatedBy: { type: String, default: "System" },
        note: { type: String, default: "" }
      }
    ]
  },
  {
    timestamps: true
  }
);

policeAlertSchema.statics.STATUS_STAGES = POLICE_STATUS_STAGES;

module.exports = mongoose.model("PoliceAlert", policeAlertSchema);
