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
      default: ""
    },
    phone: {
      type: String,
      trim: true,
      default: ""
    },
    location: {
      address: { type: String, default: "" },
      city: { type: String, default: "" },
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
      total: { type: Number, default: 0 },
      available: { type: Number, default: 0 }
    },
    generalBeds: {
      total: { type: Number, default: 0 },
      available: { type: Number, default: 0 }
    },
    emergencyDepartment: {
      type: Boolean,
      default: false
    },
    traumaCenter: {
      type: Boolean,
      default: false
    },
    ambulanceAvailable: {
      type: Boolean,
      default: false
    },
    bloodBank: {
      type: Boolean,
      default: false
    },
    oxygenAvailable: {
      type: Boolean,
      default: false
    },
    isAvailable: {
      type: Boolean,
      default: false
    },
    availabilityMode: {
      type: String,
      enum: ["unverified", "verified", "demo"],
      default: "unverified"
    },
    isDemoData: {
      type: Boolean,
      default: false
    },
    facilities: {
      emergency: { type: Boolean, default: false },
      icu: { type: Boolean, default: false },
      traumaCare: { type: Boolean, default: false },
      bloodBank: { type: Boolean, default: false },
      ventilator: { type: Boolean, default: false }
    },
    availability: {
      emergency: { type: Boolean, default: false },
      icuBeds: { type: Number, default: 0 },
      ventilators: { type: Number, default: 0 },
      traumaBeds: { type: Number, default: 0 }
    },
    rating: {
      type: Number,
      default: null
    },
    status: {
      type: String,
      enum: ["Online", "Full", "Offline"],
      default: "Offline"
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

  const resolvedAddress = this.address || this.location.address || "Address information unavailable";
  const resolvedCity = this.city || this.location.city || "";
  this.address = resolvedAddress;
  this.city = resolvedCity;
  this.location.address = resolvedAddress;
  this.location.city = resolvedCity;

  if (!this.icuBeds) this.icuBeds = { total: 0, available: 0 };
  if (!this.generalBeds) this.generalBeds = { total: 0, available: 0 };
  if (!this.availability) {
    this.availability = { emergency: false, icuBeds: 0, ventilators: 0, traumaBeds: 0 };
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
    this.facilities.emergency ?? this.emergencyDepartment ?? this.availability.emergency ?? false;
  this.facilities.icu =
    this.facilities.icu ?? (this.icuBeds.total > 0 || this.availability.icuBeds > 0);
  this.facilities.traumaCare = this.facilities.traumaCare ?? this.traumaCenter ?? false;
  this.facilities.bloodBank = this.facilities.bloodBank ?? this.bloodBank ?? false;
  this.facilities.ventilator =
    this.facilities.ventilator ?? (this.availability.ventilators > 0);

  this.availability.emergency = this.facilities.emergency;
  this.isAvailable =
    this.availabilityMode !== "unverified" &&
    this.status !== "Offline" &&
    this.status !== "Full";
});

module.exports = mongoose.model("Hospital", hospitalSchema);
