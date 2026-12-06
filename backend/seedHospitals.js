const mongoose = require("mongoose");
const dotenv = require("dotenv");

const Hospital = require("./models/Hospital");
const PoliceStation = require("./models/PoliceStation");

dotenv.config();

const hospitals = [
  {
    name: "City Care Hospital",
    legacyNames: ["Demo City Care Hospital"],
    address: "MG Road, Bengaluru, Karnataka",
    city: "Bengaluru",
    phone: "08012345678",

    location: {
      latitude: 12.9716,
      longitude: 77.5946,
      lat: 12.9716,
      lng: 77.5946
    },
    icuBeds: { total: 8, available: 8 },
    generalBeds: { total: 5, available: 5 },
    geoLocation: {
      type: "Point",
      coordinates: [77.5946, 12.9716]
    },

    emergencyDepartment: true,
    traumaCenter: true,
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

    rating: 4.5,
    availabilityMode: "demo",
    isDemoData: true,
    isAvailable: true,
    status: "Online"
  },

  {
    name: "LifeLine Medical Centre",
    legacyNames: ["Demo LifeLine Medical Centre"],
    address: "Koramangala, Bengaluru",
    city: "Bengaluru",
    phone: "08023456789",

    location: {
      latitude: 12.9352,
      longitude: 77.6245,
      lat: 12.9352,
      lng: 77.6245
    },
    icuBeds: { total: 5, available: 5 },
    generalBeds: { total: 4, available: 4 },
    geoLocation: {
      type: "Point",
      coordinates: [77.6245, 12.9352]
    },

    emergencyDepartment: true,
    traumaCenter: false,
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
      traumaBeds: 4
    },

    rating: 4.3,
    availabilityMode: "demo",
    isDemoData: true,
    isAvailable: true,
    status: "Online"
  },

  {
    name: "Green Valley Hospital",
    legacyNames: ["Demo Green Valley Hospital"],
    address: "Jayanagar, Bengaluru",
    city: "Bengaluru",
    phone: "08034567890",

    location: {
      latitude: 12.9250,
      longitude: 77.5938,
      lat: 12.9250,
      lng: 77.5938
    },
    icuBeds: { total: 2, available: 2 },
    generalBeds: { total: 4, available: 4 },
    geoLocation: {
      type: "Point",
      coordinates: [77.5938, 12.9250]
    },

    emergencyDepartment: true,
    traumaCenter: true,
    ambulanceAvailable: false,
    bloodBank: true,
    oxygenAvailable: false,

    facilities: {
      emergency: true,
      icu: true,
      traumaCare: true,
      bloodBank: true,
      ventilator: false
    },

    availability: {
      emergency: true,
      icuBeds: 2,
      ventilators: 0,
      traumaBeds: 4
    },

    rating: 4.1,
    availabilityMode: "demo",
    isDemoData: true,
    isAvailable: true,
    status: "Online"
  }
];

const policeStations = [
  {
    name: "Byatarayanapura Police Station",
    stationCode: "SIM-PS-MYR",
    address: "Mysore Road, Bapuji Nagar, Bengaluru",
    city: "Bengaluru",
    phone: "",
    isVerifiedContact: false,
    isDemoData: true,
    location: { lat: 12.9462, lng: 77.5471 },
    geoLocation: { type: "Point", coordinates: [77.5471, 12.9462] },
    status: "Online"
  },
  {
    name: "Chamarajpet Police Station",
    stationCode: "SIM-PS-CHM",
    address: "Chamarajpet Main Road, Bengaluru",
    city: "Bengaluru",
    phone: "",
    isVerifiedContact: false,
    isDemoData: true,
    location: { lat: 12.9577, lng: 77.5658 },
    geoLocation: { type: "Point", coordinates: [77.5658, 12.9577] },
    status: "Online"
  },
  {
    name: "Cubbon Park Police Station",
    stationCode: "SIM-PS-CBP",
    address: "Kasturba Road, MG Road Area, Bengaluru",
    city: "Bengaluru",
    phone: "",
    isVerifiedContact: false,
    isDemoData: true,
    location: { lat: 12.9762, lng: 77.5929 },
    geoLocation: { type: "Point", coordinates: [77.5929, 12.9762] },
    status: "Online"
  },
  {
    name: "Jayanagar Police Station",
    stationCode: "SIM-PS-JYN",
    address: "4th Block, Jayanagar, Bengaluru",
    city: "Bengaluru",
    phone: "",
    isVerifiedContact: false,
    isDemoData: true,
    location: { lat: 12.9279, lng: 77.5838 },
    geoLocation: { type: "Point", coordinates: [77.5838, 12.9279] },
    status: "Online"
  },
  {
    name: "Koramangala Police Station",
    stationCode: "SIM-PS-KRM",
    address: "80 Feet Road, Koramangala, Bengaluru",
    city: "Bengaluru",
    phone: "",
    isVerifiedContact: false,
    isDemoData: true,
    location: { lat: 12.9345, lng: 77.6266 },
    geoLocation: { type: "Point", coordinates: [77.6266, 12.9345] },
    status: "Online"
  }
];

async function seedHospitals() {
  try {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/smart_rescue");

    for (const entry of hospitals) {
      const { legacyNames, ...hospitalData } = entry;
      await Hospital.updateOne(
        { name: { $in: [hospitalData.name, ...(legacyNames || [])] } },
        { $set: hospitalData },
        { upsert: true }
      );
    }

    for (const station of policeStations) {
      await PoliceStation.updateOne(
        { stationCode: station.stationCode },
        { $set: station },
        { upsert: true }
      );
    }

    console.log("Simulation hospitals and fallback police stations inserted or updated.");
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

seedHospitals();
