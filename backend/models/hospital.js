const mongoose = require("mongoose");

const hospitalSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    address: {
      type: String,
      required: true
    },

    city: {
      type: String,
      default: "Bengaluru"
    },

    phone: {
      type: String,
      required: true
    },

    location: {
      latitude: {
        type: Number,
        required: true,
        min: -90,
        max: 90
      },
      longitude: {
        type: Number,
        required: true,
        min: -180,
        max: 180
      }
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
            coordinates.length === 2 &&
            coordinates[0] >= -180 &&
            coordinates[0] <= 180 &&
            coordinates[1] >= -90 &&
            coordinates[1] <= 90,
          message: "Coordinates must be [longitude, latitude]"
        }
      }
    },

    emergencyDepartment: {
      type: Boolean,
      default: true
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
      default: true
    },

    facilities: {
      emergency: {
        type: Boolean,
        default: true
      },
      icu: {
        type: Boolean,
        default: false
      },
      traumaCare: {
        type: Boolean,
        default: false
      },
      bloodBank: {
        type: Boolean,
        default: false
      },
      ventilator: {
        type: Boolean,
        default: false
      }
    },

    availability: {
      emergency: {
        type: Boolean,
        default: true
      },
      icuBeds: {
        type: Number,
        default: 0
      },
      ventilators: {
        type: Number,
        default: 0
      },
      traumaBeds: {
        type: Number,
        default: 0
      }
    },

    rating: {
      type: Number,
      default: 4.0
    }
  },
  {
    timestamps: true
  }
);

hospitalSchema.index({ geoLocation: "2dsphere" });

hospitalSchema.pre("save", function () {
  if (this.location?.latitude != null && this.location?.longitude != null) {
    this.geoLocation = {
      type: "Point",
      coordinates: [this.location.longitude, this.location.latitude]
    };
  }
});

module.exports = mongoose.model("Hospital", hospitalSchema);