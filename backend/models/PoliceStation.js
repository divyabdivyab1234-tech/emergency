const mongoose = require("mongoose");

const policeStationSchema = new mongoose.Schema(
  {
    stationKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true
    },
    name: {
      type: String,
      required: [true, "Police station name is required"],
      trim: true
    },
    address: {
      type: String,
      default: "Address unavailable",
      trim: true
    },
    city: {
      type: String,
      default: "",
      trim: true
    },
    phone: {
      type: String,
      default: "",
      trim: true
    },
    location: {
      lat: { type: Number, required: true, min: -90, max: 90 },
      lng: { type: Number, required: true, min: -180, max: 180 }
    },
    source: {
      type: String,
      enum: ["google_places", "openstreetmap", "registered"],
      default: "openstreetmap"
    },
    placeId: {
      type: String,
      default: ""
    },
    officerEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: ""
    },
    status: {
      type: String,
      enum: ["Online", "Busy", "Offline"],
      default: "Online"
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("PoliceStation", policeStationSchema);
