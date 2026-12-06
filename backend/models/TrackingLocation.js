const mongoose = require("mongoose");

const trackingLocationSchema = new mongoose.Schema(
  {
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      required: true,
      index: true
    },
    unitType: {
      type: String,
      enum: ["ambulance", "police"],
      required: true
    },
    unitId: {
      type: String,
      required: true
    },
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    speed: { type: Number, default: null },
    heading: { type: Number, default: null },
    isSimulated: { type: Boolean, default: false },
    recordedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

trackingLocationSchema.index({ emergencyId: 1, unitType: 1, recordedAt: -1 });

module.exports = mongoose.model("TrackingLocation", trackingLocationSchema);
