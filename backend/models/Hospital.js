const mongoose = require("mongoose");

const hospitalSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Hospital name is required"],
      trim: true
    },
    email: {
      type: String,
      lowercase: true,
      trim: true
    },
    phone: {
      type: String,
      required: [true, "Emergency contact phone is required"]
    },
    location: {
      address: { type: String, default: "" },
      city: { type: String, default: "Bengaluru" },
      lat: { type: Number, required: true },
      lng: { type: Number, required: true }
    },
    icuBeds: {
      total: { type: Number, default: 20 },
      available: { type: Number, default: 12 }
    },
    generalBeds: {
      total: { type: Number, default: 60 },
      available: { type: Number, default: 45 }
    },
    traumaCenter: {
      type: Boolean,
      default: true
    },
    status: {
      type: String,
      enum: ["Online", "Full", "Offline"],
      default: "Online"
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Hospital", hospitalSchema);
