const mongoose = require("mongoose");

const ambulanceRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true, index: true },
    reportId: { type: String, required: true },
    hospitalId: { type: String, required: true },
    hospitalName: { type: String, default: "" },
    hospitalLatitude: { type: Number, required: true, min: -90, max: 90 },
    hospitalLongitude: { type: Number, required: true, min: -180, max: 180 },
    accidentLatitude: { type: Number, required: true, min: -90, max: 90 },
    accidentLongitude: { type: Number, required: true, min: -180, max: 180 },
    ambulanceId: { type: String, default: undefined },
    status: {
      type: String,
      enum: ["REQUESTED", "ACCEPTED", "ASSIGNED", "EN_ROUTE", "ARRIVED", "COMPLETED"],
      default: "REQUESTED"
    },
    currentLatitude: { type: Number, default: null, min: -90, max: 90 },
    currentLongitude: { type: Number, default: null, min: -180, max: 180 },
    lastUpdated: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("AmbulanceRequest", ambulanceRequestSchema);
