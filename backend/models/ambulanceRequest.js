const mongoose = require("mongoose");

const ambulanceRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true, index: true },
    reportId: { type: String, required: true },
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      default: null
    },
    hospitalId: { type: String, default: "" },
    hospitalName: { type: String, default: "" },
    hospitalAddress: { type: String, default: "" },
    hospitalLatitude: { type: Number, default: null, min: -90, max: 90 },
    hospitalLongitude: { type: Number, default: null, min: -180, max: 180 },
    accidentLatitude: { type: Number, required: true, min: -90, max: 90 },
    accidentLongitude: { type: Number, required: true, min: -180, max: 180 },
    ambulanceId: { type: String, default: undefined },
    assignedAmbulanceDocId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ambulance",
      default: null
    },
    vehicleNumber: { type: String, default: "" },
    ambulanceType: { type: String, default: "" },
    driverName: { type: String, default: "" },
    driverPhone: { type: String, default: "" },
    status: {
      type: String,
      enum: [
        "REQUESTED",
        "DISPATCH_REQUESTED",
        "ACCEPTED",
        "ASSIGNED",
        "EN_ROUTE",
        "ARRIVED_AT_INCIDENT",
        "PATIENT_PICKED_UP",
        "EN_ROUTE_TO_HOSPITAL",
        "ARRIVED_AT_HOSPITAL",
        "ARRIVED",
        "COMPLETED",
        "REJECTED",
        "FAILED"
      ],
      default: "REQUESTED"
    },
    currentLatitude: { type: Number, default: null, min: -90, max: 90 },
    currentLongitude: { type: Number, default: null, min: -180, max: 180 },
    isSimulatedLocation: { type: Boolean, default: false },
    lastUpdated: { type: Date, default: null },
    rejectedReason: { type: String, default: "" },
    etaMinutes: { type: Number, default: null },
    distanceKm: { type: Number, default: null },
    isEtaApproximate: { type: Boolean, default: true }
  },
  { timestamps: true }
);

ambulanceRequestSchema.index({ emergencyId: 1, createdAt: -1 });
ambulanceRequestSchema.index({ reportId: 1, createdAt: -1 });

module.exports = mongoose.model("AmbulanceRequest", ambulanceRequestSchema);
