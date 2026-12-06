const mongoose = require("mongoose");

const emergencyNotificationSchema = new mongoose.Schema(
  {
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      required: true,
      index: true
    },
    reportId: {
      type: String,
      required: true,
      index: true
    },
    recipientType: {
      type: String,
      enum: ["hospital", "police"],
      required: true
    },
    stationDiscoveryStatus: {
      type: String,
      enum: ["Pending", "Succeeded", "Failed"],
      default: "Pending"
    },
    stations: [
      {
        osmId: { type: String, default: "" },
        name: { type: String, default: "Name unavailable" },
        address: { type: String, default: "Address information unavailable" },
        latitude: { type: Number, min: -90, max: 90 },
        longitude: { type: Number, min: -180, max: 180 },
        distanceKm: { type: Number, min: 0 },
        contact: {
          phone: { type: String, default: null },
          email: { type: String, default: null },
          website: { type: String, default: null }
        }
      }
    ],
    status: {
      type: String,
      enum: ["Pending", "Sent", "Failed"],
      default: "Pending"
    },
    lastAttemptAt: {
      type: Date,
      default: null
    },
    deliveryAttempts: {
      type: Number,
      min: 0,
      default: 0
    },
    alertStatus: {
      type: String,
      enum: [
        "New",
        "Request Sent",
        "Acknowledged",
        "Accepted",
        "Rejected",
        "Unavailable",
        "Bed Confirmed",
        "En Route",
        "On Scene",
        "Resolved"
      ],
      default: "New"
    },
    statusHistory: {
      type: [
        {
          _id: false,
          status: {
            type: String,
            enum: [
              "New",
              "Request Sent",
              "Acknowledged",
              "Accepted",
              "Rejected",
              "Unavailable",
              "Bed Confirmed",
              "En Route",
              "On Scene",
              "Resolved"
            ],
            required: true
          },
          changedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
          },
          changedAt: {
            type: Date,
            default: Date.now
          }
        }
      ],
      default: () => [{ status: "New" }]
    },
    acknowledgedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    acknowledgedAt: {
      type: Date,
      default: null
    },
    deliveryConfirmedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    deliveryConfirmedAt: {
      type: Date,
      default: null
    },
    statusUpdatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    statusUpdatedAt: {
      type: Date,
      default: null
    },
    failureReason: {
      type: String,
      default: ""
    }
  },
  { timestamps: true }
);

emergencyNotificationSchema.index(
  { emergencyId: 1, recipientType: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  "EmergencyNotification",
  emergencyNotificationSchema
);
