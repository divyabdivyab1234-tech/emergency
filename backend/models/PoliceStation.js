const mongoose = require("mongoose");

const policeStationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Police station name is required"],
      trim: true
    },
    stationCode: {
      type: String,
      trim: true,
      default: ""
    },
    address: {
      type: String,
      trim: true,
      default: "Address information unavailable"
    },
    city: {
      type: String,
      trim: true,
      default: ""
    },
    phone: {
      type: String,
      trim: true,
      default: ""
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: ""
    },
    isVerifiedContact: {
      type: Boolean,
      default: false
    },
    isDemoData: {
      type: Boolean,
      default: false
    },
    location: {
      lat: { type: Number, required: true, min: -90, max: 90 },
      lng: { type: Number, required: true, min: -180, max: 180 }
    },
    geoLocation: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point"
      },
      coordinates: {
        type: [Number],
        validate: {
          validator: (coordinates) =>
            !coordinates ||
            coordinates.length === 0 ||
            (coordinates.length === 2 &&
              coordinates[0] >= -180 &&
              coordinates[0] <= 180 &&
              coordinates[1] >= -90 &&
              coordinates[1] <= 90),
          message: "Coordinates must be [longitude, latitude]"
        }
      }
    },
    status: {
      type: String,
      enum: ["Online", "Busy", "Offline"],
      default: "Online"
    }
  },
  { timestamps: true }
);

policeStationSchema.index({ geoLocation: "2dsphere" });

policeStationSchema.pre("validate", function () {
  if (
    this.location &&
    Number.isFinite(this.location.lat) &&
    Number.isFinite(this.location.lng)
  ) {
    this.geoLocation = {
      type: "Point",
      coordinates: [this.location.lng, this.location.lat]
    };
  }
});

module.exports = mongoose.model("PoliceStation", policeStationSchema);
