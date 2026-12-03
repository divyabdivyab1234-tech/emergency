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
      trim: true,
      default: ""
    },
    address: {
      type: String,
      trim: true,
      default: ""
    },
    city: {
      type: String,
      trim: true,
      default: "Bengaluru"
    },
    phone: {
      type: String,
      required: [true, "Emergency contact phone is required"]
    },
    location: {
      address: { type: String, default: "" },
      city: { type: String, default: "Bengaluru" },
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 }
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
    icuBeds: {
      total: { type: Number, default: 20 },
      available: { type: Number, default: 12 }
    },
    generalBeds: {
      total: { type: Number, default: 60 },
      available: { type: Number, default: 45 }
    },
    emergencyDepartment: {
      type: Boolean,
      default: true
    },
    traumaCenter: {
      type: Boolean,
      default: true
    },
    ambulanceAvailable: {
      type: Boolean,
      default: true
    },
    bloodBank: {
      type: Boolean,
      default: true
    },
    oxygenAvailable: {
      type: Boolean,
      default: true
    },
    isAvailable: {
      type: Boolean,
      default: true
    },
    facilities: {
      emergency: { type: Boolean, default: true },
      icu: { type: Boolean, default: true },
      traumaCare: { type: Boolean, default: true },
      bloodBank: { type: Boolean, default: true },
      ventilator: { type: Boolean, default: true }
    },
    availability: {
      emergency: { type: Boolean, default: true },
      icuBeds: { type: Number, default: 12 },
      ventilators: { type: Number, default: 4 },
      traumaBeds: { type: Number, default: 6 }
    },
    rating: {
      type: Number,
      default: 4.3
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

hospitalSchema.index({ geoLocation: "2dsphere" });

hospitalSchema.pre("validate", function () {
  if (!this.location) {
    this.location = {};
  }

  const lat = Number.isFinite(this.location.lat)
    ? this.location.lat
    : Number.isFinite(this.location.latitude)
      ? this.location.latitude
      : undefined;
  const lng = Number.isFinite(this.location.lng)
    ? this.location.lng
    : Number.isFinite(this.location.longitude)
      ? this.location.longitude
      : undefined;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    this.invalidate("location", "Hospital latitude and longitude are required");
  } else {
    this.location.lat = lat;
    this.location.latitude = lat;
    this.location.lng = lng;
    this.location.longitude = lng;
    this.geoLocation = {
      type: "Point",
      coordinates: [lng, lat]
    };
  }

  const resolvedAddress = this.address || this.location.address || "Bengaluru";
  const resolvedCity = this.city || this.location.city || "Bengaluru";
  this.address = resolvedAddress;
  this.city = resolvedCity;
  this.location.address = resolvedAddress;
  this.location.city = resolvedCity;

  if (!this.icuBeds) this.icuBeds = { total: 20, available: 12 };
  if (!this.generalBeds) this.generalBeds = { total: 60, available: 45 };
  if (!this.availability) {
    this.availability = { emergency: true, icuBeds: 12, ventilators: 4, traumaBeds: 6 };
  }

  if (this.isModified("availability.icuBeds") && !this.isModified("icuBeds.available")) {
    this.icuBeds.available = Math.max(0, Number(this.availability.icuBeds) || 0);
    if (this.icuBeds.total < this.icuBeds.available) {
      this.icuBeds.total = this.icuBeds.available;
    }
  } else {
    this.availability.icuBeds = Math.max(0, Number(this.icuBeds.available) || 0);
  }

  if (this.isModified("availability.traumaBeds") && !this.isModified("generalBeds.available")) {
    this.generalBeds.available = Math.max(0, Number(this.availability.traumaBeds) || 0);
    if (this.generalBeds.total < this.generalBeds.available) {
      this.generalBeds.total = this.generalBeds.available;
    }
  } else if (!Number.isFinite(this.availability.traumaBeds) || this.isModified("generalBeds.available")) {
    this.availability.traumaBeds = Math.max(0, Number(this.generalBeds.available) || 0);
  }

  if (!this.facilities) this.facilities = {};
  this.facilities.emergency =
    this.facilities.emergency ?? this.emergencyDepartment ?? this.availability.emergency ?? true;
  this.facilities.icu =
    this.facilities.icu ?? (this.icuBeds.total > 0 || this.availability.icuBeds > 0);
  this.facilities.traumaCare = this.facilities.traumaCare ?? this.traumaCenter ?? true;
  this.facilities.bloodBank = this.facilities.bloodBank ?? this.bloodBank ?? true;
  this.facilities.ventilator =
    this.facilities.ventilator ?? (this.availability.ventilators > 0);

  this.availability.emergency = this.facilities.emergency;
  this.isAvailable = this.status !== "Offline" && this.status !== "Full";
});

module.exports = mongoose.model("Hospital", hospitalSchema);
