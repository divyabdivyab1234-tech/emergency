const mongoose = require("mongoose");

const policeUnitSchema = new mongoose.Schema(
  {
    unitId: {
      type: String,
      required: true,
      trim: true,
      unique: true
    },
    stationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceStation",
      required: true,
      index: true
    },
    officerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      unique: true,
      sparse: true
    },
    availability: {
      type: String,
      enum: ["Available", "Assigned", "Responding", "Unavailable", "Offline"],
      default: "Available",
      index: true
    },
    currentLatitude: { type: Number, default: null, min: -90, max: 90 },
    currentLongitude: { type: Number, default: null, min: -180, max: 180 },
    lastLocationUpdate: { type: Date, default: null },
    isSimulated: { type: Boolean, default: false },
    isDemoData: { type: Boolean, default: false },
    currentEmergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      default: null,
      index: true
    }
  },
  { timestamps: true }
);

policeUnitSchema.index({ officerId: 1, availability: 1 });

module.exports = mongoose.model("PoliceUnit", policeUnitSchema);
