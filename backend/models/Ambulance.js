const mongoose = require("mongoose");

const ambulanceSchema = new mongoose.Schema(
  {
    vehicleNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    driverName: {
      type: String,
      required: true
    },
    driverPhone: {
      type: String,
      required: true
    },
    currentLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null }
    },
    availabilitySource: {
      type: String,
      enum: ["unknown", "staff_reported", "sample"],
      default: "unknown"
    },
    status: {
      type: String,
      enum: ["Available", "Dispatched", "EnRoute", "Busy", "Offline"],
      default: "Offline"
    },
    hospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      default: null
    },
    currentEmergency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      default: null
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Ambulance", ambulanceSchema);
