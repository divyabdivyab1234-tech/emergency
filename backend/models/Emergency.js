const mongoose = require("mongoose");
const crypto = require("crypto");

const emergencySchema = new mongoose.Schema(
  {
    reportId: {
      type: String,
      index: true,
      default: () => `ER${crypto.randomBytes(16).toString("hex").toUpperCase()}`
    },
    idempotencyKey: {
      type: String,
      unique: true,
      sparse: true,
      select: false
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
      lat: { type: Number, required: true, min: -90, max: 90 },
      lng: { type: Number, required: true, min: -180, max: 180 }
    },
    photoUrl: {
      type: String,
      default: ""
    },
    description: {
      type: String,
      default: ""
    },
    symptoms: {
      type: [String],
      default: []
    },
    // Preliminary triage classification (rule-based unless an external model is explicitly configured)
    severity: {
      type: String,
      enum: ["Critical", "Severe", "High", "Moderate", "Minor"],
      default: "Moderate"
    },
    severityAssessment: {
      engine: {
        type: String,
        default: "rule_based_preliminary_triage"
      },
      severity: {
        type: String,
        enum: ["Critical", "Severe", "High", "Moderate", "Minor"],
        default: "Moderate"
      },
      score: { type: Number, min: 0, max: 100, default: 45 },
      summary: { type: String, default: "" },
      disclaimer: {
        type: String,
        default:
          "Rule-based preliminary triage support only; not a medical diagnosis and does not delay dispatch."
      },
      recommendedFacilities: { type: [String], default: [] },
      firstAidSteps: { type: [String], default: [] },
      matchedKeywords: { type: [String], default: [] },
      patientRiskFactors: { type: [String], default: [] },
      imageProvided: { type: Boolean, default: false },
      imageAnalyzed: { type: Boolean, default: false }
    },
    // Life cycle status of the emergency
    status: {
      type: String,
      enum: [
        "pending",
        "assigned",
        "en_route",
        "hospital_admitted",
        "completed",
        "resolved",
        "cancelled"
      ],
      default: "pending"
    },
    coordination: {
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
      policeStatus: {
        type: String,
        enum: [
          "Searching",
          "Identified",
          "Notification Pending",
          "Sent",
          "Acknowledged",
          "Failed"
        ],
        default: "Searching"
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
      overallStatus: {
        type: String,
        enum: [
          "Registered",
          "Coordinating",
          "Hospital Assigned",
          "Ambulance Dispatched",
          "In Progress",
          "Completed",
          "Escalation Required",
          "Cancelled"
        ],
        default: "Registered"
      },
      reservedBedType: {
        type: String,
        enum: ["icu", "general", ""],
        default: ""
      },
      bedReservedAt: { type: Date, default: null },
      hospitalAcceptedAt: { type: Date, default: null },
      hospitalConfirmed: { type: Boolean, default: false },
      selectionReason: { type: String, default: "" },
      selectedHospitalDistanceKm: { type: Number, default: null },
      ambulanceRequested: { type: Boolean, default: false },
      ambulanceConfirmed: { type: Boolean, default: false },
      escalationReason: { type: String, default: "" },
      completedAt: { type: Date, default: null }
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
    medicalProfileAvailable: {
      type: Boolean,
      default: false
    },
    medicalProfileSharedWithHospital: {
      type: Boolean,
      default: false
    },
    victimProfile: {
      fullName: { type: String, default: "" },
      bloodGroup: { type: String, default: "" },
      allergies: { type: String, default: "" },
      medicalConditions: { type: String, default: "" },
      currentMedications: { type: String, default: "" },
      medicalHistory: { type: String, default: "" },
      familyPhone: { type: String, default: "" }
    }
  },
  {
    timestamps: true
  }
);

emergencySchema.index({ status: 1, createdAt: -1 });
emergencySchema.index({ reportedBy: 1, createdAt: -1 });
emergencySchema.index({ "location.lat": 1, "location.lng": 1 });

module.exports = mongoose.model("Emergency", emergencySchema);
