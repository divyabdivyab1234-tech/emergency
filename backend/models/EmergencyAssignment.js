const mongoose = require("mongoose");

const hospitalCandidateSchema = new mongoose.Schema(
  {
    _id: false,
    hospitalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      required: true
    },
    hospitalName: { type: String, default: "" },
    distanceKm: { type: Number, min: 0, default: null },
    emergencyScore: { type: Number, default: 0 },
    requestedBedType: { type: String, enum: ["icu", "general"], default: "general" },
    status: {
      type: String,
      enum: ["Queued", "Awaiting Acceptance", "Accepted", "Rejected", "Timed Out", "Unavailable"],
      default: "Queued"
    },
    notifiedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    respondedAt: { type: Date, default: null },
    respondedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, default: "" }
  },
  { _id: false }
);

const ambulanceCandidateSchema = new mongoose.Schema(
  {
    _id: false,
    ambulanceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ambulance",
      required: true
    },
    vehicleNumber: { type: String, default: "" },
    distanceKm: { type: Number, min: 0, default: null },
    estimatedArrivalMinutes: { type: Number, min: 0, default: null },
    status: {
      type: String,
      enum: ["Queued", "Dispatch Requested", "Accepted", "Rejected", "Timed Out", "Unavailable"],
      default: "Queued"
    },
    requestedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    respondedAt: { type: Date, default: null },
    respondedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, default: "" }
  },
  { _id: false }
);

const emergencyAssignmentSchema = new mongoose.Schema(
  {
    emergencyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      required: true,
      unique: true,
      index: true
    },
    reportId: {
      type: String,
      required: true,
      index: true
    },
    hospitalStatus: {
      type: String,
      enum: [
        "Searching",
        "Assigned",
        "Awaiting Acceptance",
        "Accepted",
        "Rejected",
        "Failed"
      ],
      default: "Searching"
    },
    currentHospitalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      default: null
    },
    reservedBedType: {
      type: String,
      enum: ["icu", "general", ""],
      default: ""
    },
    bedReserved: {
      type: Boolean,
      default: false
    },
    hospitalCandidates: {
      type: [hospitalCandidateSchema],
      default: []
    },
    ambulanceStatus: {
      type: String,
      enum: [
        "Pending",
        "Searching",
        "Dispatch Requested",
        "Assigned",
        "En Route",
        "Arrived at Incident",
        "Patient Picked Up",
        "En Route to Hospital",
        "Arrived at Hospital",
        "Completed",
        "Failed"
      ],
      default: "Pending"
    },
    currentAmbulanceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ambulance",
      default: null
    },
    ambulanceCandidates: {
      type: [ambulanceCandidateSchema],
      default: []
    },
    activityLog: {
      type: [
        {
          _id: false,
          stage: { type: String, required: true },
          message: { type: String, required: true },
          actorRole: { type: String, default: "system" },
          timestamp: { type: Date, default: Date.now }
        }
      ],
      default: []
    }
  },
  { timestamps: true }
);

emergencyAssignmentSchema.index({ hospitalStatus: 1, updatedAt: -1 });
emergencyAssignmentSchema.index({ ambulanceStatus: 1, updatedAt: -1 });

module.exports = mongoose.model("EmergencyAssignment", emergencyAssignmentSchema);
