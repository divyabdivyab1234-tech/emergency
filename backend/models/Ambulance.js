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
      lat: { type: Number, default: 12.9716 },
      lng: { type: Number, default: 77.5946 }
    },
    status: {
      type: String,
      enum: ["Available", "Dispatched", "EnRoute", "Busy", "Offline"],
      default: "Available"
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
