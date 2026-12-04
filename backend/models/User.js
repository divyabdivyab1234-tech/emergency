const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: 6
    },
    role: {
      type: String,
      enum: ["witness", "hospital", "admin", "ambulance", "police"],
      default: "witness"
    },
    phone: {
      type: String,
      trim: true,
      default: ""
    },
    age: {
      type: Number,
      default: null
    },
    // Emergency Medical Info (For quick retrieval when SOS is triggered)
    bloodGroup: {
      type: String,
      enum: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "Unknown", ""],
      default: "Unknown"
    },
    allergies: {
      type: String,
      default: "None reported"
    },
    medicalConditions: {
      type: String,
      default: ""
    },
    currentMedications: {
      type: String,
      default: ""
    },
    medicalHistory: {
      type: String,
      default: ""
    },
    medicalConsent: {
      shareDuringEmergency: {
        type: Boolean,
        default: true
      },
      consentedAt: {
        type: Date,
        default: null
      }
    },
    familyPhone: {
      type: String,
      trim: true,
      default: ""
    },
    // Optional staff scoping details
    hospitalName: {
      type: String,
      default: ""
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
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("User", userSchema);
