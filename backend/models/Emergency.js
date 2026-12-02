const mongoose = require("mongoose");

const emergencySchema = new mongoose.Schema(
  {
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
        "Cardiac Emergency",
        "Fire Emergency",
        "Fall / Fracture",
        "Respiratory Distress",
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
      enum: ["Severe", "Moderate", "Minor"],
      default: "Moderate"
    },
    // Life cycle status of the emergency
    status: {
      type: String,
      enum: [
        "pending",
        "assigned",
        "en_route",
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
    victimProfile: {
      bloodGroup: { type: String, default: "" },
      allergies: { type: String, default: "" },
      familyPhone: { type: String, default: "" }
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Emergency", emergencySchema);
