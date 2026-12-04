const mongoose = require("mongoose");
const dotenv = require("dotenv");

const Hospital = require("./models/Hospital");

dotenv.config();

const hospitals = [
  {
    name: "City Care Hospital",
    address: "Bengaluru, Karnataka",
    city: "Bengaluru",
    phone: "08012345678",

    location: {
      latitude: 12.9716,
      longitude: 77.5946
    },
    geoLocation: {
      type: "Point",
      coordinates: [77.5946, 12.9716]
    },

    emergencyDepartment: true,
    traumaCenter: true,
    availabilitySource: "sample",
    ambulanceAvailable: true,
    bloodBank: true,
    oxygenAvailable: true,

    facilities: {
      emergency: true,
      icu: true,
      traumaCare: true,
      bloodBank: true,
      ventilator: true
    },

    availability: {
      emergency: true,
      icuBeds: 8,
      ventilators: 4,
      traumaBeds: 5
    },

    rating: 4.5
  },

  {
    name: "LifeLine Medical Centre",
    address: "Koramangala, Bengaluru",
    city: "Bengaluru",
    phone: "08023456789",

    location: {
      latitude: 12.9352,
      longitude: 77.6245
    },
    geoLocation: {
      type: "Point",
      coordinates: [77.6245, 12.9352]
    },

    emergencyDepartment: true,
    traumaCenter: false,
    availabilitySource: "sample",
    ambulanceAvailable: true,
    bloodBank: true,
    oxygenAvailable: true,

    facilities: {
      emergency: true,
      icu: true,
      traumaCare: false,
      bloodBank: true,
      ventilator: true
    },

    availability: {
      emergency: true,
      icuBeds: 5,
      ventilators: 2,
      traumaBeds: 0
    },

    rating: 4.3
  },

  {
    name: "Green Valley Hospital",
    address: "Jayanagar, Bengaluru",
    city: "Bengaluru",
    phone: "08034567890",

    location: {
      latitude: 12.9250,
      longitude: 77.5938
    },
    geoLocation: {
      type: "Point",
      coordinates: [77.5938, 12.9250]
    },

    emergencyDepartment: true,
    traumaCenter: true,
    availabilitySource: "sample",
    ambulanceAvailable: false,
    bloodBank: true,
    oxygenAvailable: false,

    facilities: {
      emergency: true,
      icu: false,
      traumaCare: true,
      bloodBank: true,
      ventilator: false
    },

    availability: {
      emergency: true,
      icuBeds: 0,
      ventilators: 0,
      traumaBeds: 4
    },

    rating: 4.1
  }
];

async function seedHospitals() {
  try {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/smart_rescue");

    await Hospital.deleteMany();

    await Hospital.insertMany(hospitals);

    console.log("Hospitals inserted successfully!");

    process.exit(0);

  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

seedHospitals();