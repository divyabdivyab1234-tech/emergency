const mongoose = require("mongoose");

const emergencySchema = new mongoose.Schema(
  {
    reportId: {
      type: String,
      index: true,
      default: () => `ER${Date.now().toString().slice(-8)}`
    },
    reportedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    witnessName: {
      type: String,
      default: "Anonymous Witness"
    },
    witnessPhone: {
      type: String,
      default: ""
    },
    incidentType: {
      type: String,
      enum: [
        "Road Accident",
        "Medical Emergency",
        "Cardiac Emergency",
        "Fire Emergency",
        "Fall / Fracture",
        "Respiratory Distress",
        "Emergency SOS",
        "Other"
      ],
      default: "Road Accident"
    },
    location: {
      address: { type: String, default: "GPS Location Captured" },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true }
    },
    photoUrl: {
      type: String,
      default: ""
    },
    description: {
      type: String,
      default: ""
    },
    // Predicted by AI (Member 4) or set manually
    severity: {
      type: String,
      enum: ["Low", "Medium", "High", "Critical", "Severe", "Moderate", "Minor"],
      default: "Moderate"
    },
    triage: {
      severity: { type: String, enum: ["Low", "Medium", "High", "Critical"], default: "Medium" },
      score: { type: Number, min: 0, max: 100, default: 50 },
      summary: { type: String, default: "" },
      requiredFacilities: { type: [String], default: ["Emergency Department"] },
      analysisMethod: {
        type: String,
        enum: ["ai", "rule_based_fallback"],
        default: "rule_based_fallback"
      },
      fallbackReason: { type: String, default: "" },
      imageAnalyzed: { type: Boolean, default: false }
    },
    hospitalCandidates: [
      {
        hospitalId: { type: mongoose.Schema.Types.ObjectId, ref: "Hospital", required: true },
        hospitalName: { type: String, required: true },
        rank: { type: Number, required: true },
        score: { type: Number, required: true },
        distanceKm: { type: Number, required: true },
        estimatedTravelMinutes: { type: Number, required: true },
        travelTimeSource: { type: String, default: "distance_estimate" },
        availabilitySource: { type: String, default: "staff_reported" },
        status: {
          type: String,
          enum: ["pending", "requested", "accepted", "rejected", "unavailable"],
          default: "pending"
        }
      }
    ],
    hospitalCandidateIndex: { type: Number, default: -1 },
    hospitalConfirmationStatus: {
      type: String,
      enum: [
        "not_requested",
        "awaiting_response",
        "confirmed",
        "rejected_all",
        "no_suitable_hospital"
      ],
      default: "not_requested"
    },
    contactNotificationStatus: {
      type: String,
      enum: ["not_attempted", "not_provided", "not_configured", "submitted", "failed"],
      default: "not_attempted"
    },
    contactNotificationAttemptedAt: {
      type: Date,
      default: null
    },
    contactNotificationError: {
      type: String,
      default: ""
    },
    // Life cycle status of the emergency
    status: {
      type: String,
      enum: [
        "pending",
        "assigned",
        "en_route",
        "awaiting_ambulance",
        "hospital_admitted",
        "resolved",
        "cancelled"
      ],
      default: "pending"
    },
    assignedHospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      default: null
    },
    assignedAmbulance: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ambulance",
      default: null
    },
    ambulanceRequestId: { type: String, default: "" },
    estimatedArrivalMinutes: { type: Number, min: 0, default: null },
    assignedPoliceStation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceStation",
      default: null
    },
    policeAlert: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PoliceAlert",
      default: null
    },
    policeStatus: {
      type: String,
      default: ""
    },
    victimProfile: {
      age: { type: Number, min: 0, max: 130, default: null },
      bloodGroup: { type: String, default: "" },
      allergies: { type: String, default: "" },
      familyPhone: { type: String, default: "" },
      medicalConditions: { type: String, default: "" }
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Emergency", emergencySchema);
