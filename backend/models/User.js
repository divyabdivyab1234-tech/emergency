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
      enum: ["witness", "user", "hospital", "admin", "ambulance", "police"],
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
    familyPhone: {
      type: String,
      trim: true,
      default: ""
    },
    // Optional details if role is hospital
    hospitalName: {
      type: String,
      default: ""
    },
    // Optional details if role is police
    policeStationName: {
      type: String,
      default: ""
    },
    stationId: {
      type: String,
      default: ""
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("User", userSchema);
