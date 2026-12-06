const mongoose = require("mongoose");

const ambulanceSchema = new mongoose.Schema(
  {
    vehicleNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    driverName: {
      type: String,
      required: true
    },
    driverPhone: {
      type: String,
      required: true
    },
    ambulanceType: {
      type: String,
      default: "Basic Life Support (BLS)"
    },
    currentLocation: {
      lat: { type: Number, default: null, min: -90, max: 90 },
      lng: { type: Number, default: null, min: -180, max: 180 }
    },
    lastLocationUpdate: {
      type: Date,
      default: null
    },
    isSimulated: {
      type: Boolean,
      default: false
    },
    isDemoData: {
      type: Boolean,
      default: false
    },
    status: {
      type: String,
      enum: [
        "Available",
        "Dispatched",
        "EnRoute",
        "ArrivedAtIncident",
        "PatientPickedUp",
        "EnRouteToHospital",
        "ArrivedAtHospital",
        "Busy",
        "Offline"
      ],
      default: "Available"
    },
    hospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      default: null
    },
    currentEmergency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Emergency",
      default: null
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Ambulance", ambulanceSchema);
