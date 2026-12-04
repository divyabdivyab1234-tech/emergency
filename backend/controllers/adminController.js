const bcrypt = require("bcryptjs");
const Emergency = require("../models/Emergency");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const User = require("../models/User");
const hospitalRoutes = require("../routes/hospitalRoutes");

exports.createManagedUser = async (req, res) => {
  const { name, email, password, role } = req.body || {};
  const allowedRoles = ["admin", "hospital", "ambulance", "police"];
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (
    typeof name !== "string" ||
    !name.trim() ||
    !normalizedEmail.includes("@") ||
    typeof password !== "string" ||
    password.length < 6 ||
    !allowedRoles.includes(role)
  ) {
    return res.status(400).json({
      success: false,
      message: "Provide a name, valid email, password of at least 6 characters, and an authorized staff role."
    });
  }

  try {
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role
    });

    return res.status(201).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    console.error("Failed to provision staff account:", error);
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "An account with this email already exists."
          : "Failed to create staff account."
    });
  }
};

// @desc    Get Admin Dashboard 4 Summary Cards & High-level KPIs
// @route   GET /api/admin/stats
exports.getAdminStats = async (req, res) => {
  try {
    const totalEmergencies = await Emergency.countDocuments();
    const activeEmergencies = await Emergency.countDocuments({
      status: { $in: ["pending", "assigned", "en_route", "hospital_admitted"] }
    });
    const activeAmbulances = await Ambulance.countDocuments({
      status: { $in: ["Dispatched", "EnRoute", "Busy"] }
    });
    const hospitalsOnline = await Hospital.countDocuments({
      status: "Online"
    });

    // Also get bed summaries across all hospitals
    const hospitals = await Hospital.find();
    let totalAvailableIcu = 0;
    let totalAvailableGeneral = 0;
    hospitals.forEach((h) => {
      totalAvailableIcu += h.icuBeds ? h.icuBeds.available : 0;
      totalAvailableGeneral += h.generalBeds ? h.generalBeds.available : 0;
    });

    return res.status(200).json({
      success: true,
      data: {
        totalEmergencies,
        activeEmergencies,
        activeAmbulances,
        hospitalsOnline,
        totalAvailableIcu,
        totalAvailableGeneral
      }
    });
  } catch (error) {
    console.error("Admin stats error:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching admin stats.",
      error: error.message
    });
  }
};

// @desc    Get coordinates & severity for accident Heatmap Layer
// @route   GET /api/admin/heatmap
exports.getHeatmapData = async (req, res) => {
  try {
    const emergencies = await Emergency.find()
      .select("location severity incidentType createdAt status")
      .sort({ createdAt: -1 });

    // Map into heatmap points format
    const points = emergencies
      .filter((e) => e.location && typeof e.location.lat === "number" && typeof e.location.lng === "number")
      .map((e) => {
        let weight = 1;
        if (e.severity === "Critical" || e.severity === "Severe") weight = 3;
        else if (e.severity === "High" || e.severity === "Moderate") weight = 2;

        return {
          id: e._id,
          lat: e.location.lat,
          lng: e.location.lng,
          weight,
          severity: e.severity,
          incidentType: e.incidentType,
          status: e.status,
          address: e.location.address || "Bengaluru",
          createdAt: e.createdAt
        };
      });

    return res.status(200).json({
      success: true,
      count: points.length,
      points
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching heatmap data.",
      error: error.message
    });
  }
};

// @desc    Get all emergencies with filters
// @route   GET /api/admin/emergencies
exports.getAllEmergencies = async (req, res) => {
  try {
    const emergencies = await Emergency.find()
      .populate("assignedHospital", "name location phone")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: emergencies.length,
      emergencies
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error retrieving emergencies.",
      error: error.message
    });
  }
};

// @desc    Update emergency status (Admin / Dispatcher action)
// @route   PATCH /api/admin/emergencies/:id/status
exports.updateEmergencyStatus = async (req, res) => {
  try {
    const { status, severity, assignedHospital, assignedAmbulance } = req.body;
    const updateFields = {};

    if (status) updateFields.status = status;
    if (severity) updateFields.severity = severity;
    if (assignedHospital) updateFields.assignedHospital = assignedHospital;
    if (assignedAmbulance) updateFields.assignedAmbulance = assignedAmbulance;

    const updated = await Emergency.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: "Emergency not found." });
    }

    if (req.io) {
      const payload = {
        emergencyId: updated._id,
        status: updated.status
      };
      req.io.emit("emergency_status_updated", payload);
      req.io.to(`emergency_${updated._id}`).emit("emergency_status_updated", payload);
    }

    return res.status(200).json({
      success: true,
      message: "Emergency status updated.",
      emergency: updated
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating emergency.",
      error: error.message
    });
  }
};

// @desc    Get list of all hospitals with real-time bed counts
// @route   GET /api/admin/hospitals
exports.getAllHospitals = async (req, res) => {
  try {
    const hospitals = await Hospital.find().sort({ name: 1 });
    return res.status(200).json({
      success: true,
      count: hospitals.length,
      hospitals
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error retrieving hospitals.",
      error: error.message
    });
  }
};

// @desc    Seed realistic demo hospitals, ambulances, and emergencies for presentation
// @route   POST /api/admin/seed
exports.seedDemoData = async (req, res) => {
  try {
    // 1. Seed Hospitals (Bengaluru realistic locations)
    const hospitalsData = [
      {
        name: "Manipal Hospital",
        phone: "+91 80 2502 4444",
        email: "emergency@manipal.edu",
        location: {
          address: "HAL Old Airport Rd, Kodihalli, Bengaluru",
          city: "Bengaluru",
          lat: 12.9592,
          lng: 77.6473
        },
        icuBeds: { total: 25, available: 8 },
        generalBeds: { total: 100, available: 62 },
        traumaCenter: true,
        status: "Online"
      },
      {
        name: "Apollo Hospital Bannerghatta",
        phone: "+91 80 2630 4050",
        email: "er@apolloblr.com",
        location: {
          address: "154/11, Opp. IIMB, Bannerghatta Rd, Bengaluru",
          city: "Bengaluru",
          lat: 12.8953,
          lng: 77.5986
        },
        icuBeds: { total: 30, available: 14 },
        generalBeds: { total: 120, available: 75 },
        traumaCenter: true,
        status: "Online"
      },
      {
        name: "Fortis Hospital Cunningham",
        phone: "+91 80 4199 4444",
        email: "help@fortiscunningham.com",
        location: {
          address: "14, Cunningham Rd, Vasanth Nagar, Bengaluru",
          city: "Bengaluru",
          lat: 12.9866,
          lng: 77.5962
        },
        icuBeds: { total: 18, available: 4 },
        generalBeds: { total: 80, available: 31 },
        traumaCenter: true,
        status: "Online"
      },
      {
        name: "Victoria Hospital (BMCRI)",
        phone: "+91 80 2670 1150",
        email: "trauma@victoriahospital.gov",
        location: {
          address: "Kalasipalyam, Bengaluru",
          city: "Bengaluru",
          lat: 12.9634,
          lng: 77.5756
        },
        icuBeds: { total: 40, available: 19 },
        generalBeds: { total: 250, available: 110 },
        traumaCenter: true,
        status: "Online"
      },
      {
        name: "Narayana Institute of Cardiac Sciences",
        phone: "+91 80 7122 2222",
        email: "cardiac@narayanahealth.org",
        location: {
          address: "Bommasandra Industrial Area, Anekal Taluk, Bengaluru",
          city: "Bengaluru",
          lat: 12.8123,
          lng: 77.6922
        },
        icuBeds: { total: 35, available: 11 },
        generalBeds: { total: 150, available: 89 },
        traumaCenter: true,
        status: "Online"
      }
    ];

    await Hospital.deleteMany({});
    const createdHospitals = await Hospital.insertMany(hospitalsData);

    // 2. Seed Ambulances
    const ambulancesData = [
      {
        vehicleNumber: "KA-01-EM-1081",
        driverName: "Ramesh Kumar",
        driverPhone: "+91 98450 11081",
        currentLocation: { lat: 12.965, lng: 77.602 },
        status: "Dispatched",
        hospital: createdHospitals[0]._id
      },
      {
        vehicleNumber: "KA-05-EM-1082",
        driverName: "Suresh Gowda",
        driverPhone: "+91 98450 11082",
        currentLocation: { lat: 12.912, lng: 77.615 },
        status: "EnRoute",
        hospital: createdHospitals[1]._id
      },
      {
        vehicleNumber: "KA-03-EM-1083",
        driverName: "Anil Patil",
        driverPhone: "+91 98450 11083",
        currentLocation: { lat: 12.978, lng: 77.589 },
        status: "Available",
        hospital: createdHospitals[2]._id
      }
    ];

    await Ambulance.deleteMany({});
    const createdAmbulances = await Ambulance.insertMany(ambulancesData);

    // 3. Seed Realistic Emergencies for Heatmap Demonstration
    const sampleEmergencies = [
      {
        witnessName: "Praveen Nair",
        witnessPhone: "+91 98765 43210",
        incidentType: "Road Accident",
        location: {
          address: "MG Road Junction, Bengaluru",
          lat: 12.9754,
          lng: 77.6067
        },
        description: "Two-wheeler collided with a car, severe head trauma.",
        severity: "Severe",
        status: "en_route",
        assignedHospital: createdHospitals[2]._id,
        assignedAmbulance: createdAmbulances[0]._id,
        victimProfile: {
          bloodGroup: "O+",
          allergies: "Penicillin",
          familyPhone: "+91 98440 98440"
        }
      },
      {
        witnessName: "Ananya Roy",
        witnessPhone: "+91 98765 11223",
        incidentType: "Cardiac Emergency",
        location: {
          address: "Indiranagar 100ft Road, Bengaluru",
          lat: 12.9719,
          lng: 77.6412
        },
        description: "Elderly person collapsed in market, pulse is faint.",
        severity: "Severe",
        status: "assigned",
        assignedHospital: createdHospitals[0]._id,
        assignedAmbulance: createdAmbulances[1]._id,
        victimProfile: {
          bloodGroup: "B+",
          allergies: "None",
          familyPhone: "+91 99000 88776"
        }
      },
      {
        witnessName: "Deepak Sharma",
        witnessPhone: "+91 98765 99887",
        incidentType: "Road Accident",
        location: {
          address: "Silk Board Flyover, Bengaluru",
          lat: 12.9172,
          lng: 77.6228
        },
        description: "Cab rear-ended a truck, driver has knee fracture.",
        severity: "Moderate",
        status: "pending",
        victimProfile: {
          bloodGroup: "A+",
          allergies: "None",
          familyPhone: "+91 98451 22334"
        }
      },
      {
        witnessName: "Kavita Rao",
        witnessPhone: "+91 98765 77665",
        incidentType: "Fall / Fracture",
        location: {
          address: "Jayanagar 4th Block, Bengaluru",
          lat: 12.9304,
          lng: 77.5838
        },
        description: "Construction worker fell from 1st floor scaffolding.",
        severity: "Moderate",
        status: "resolved",
        assignedHospital: createdHospitals[1]._id
      },
      {
        witnessName: "Rajesh V",
        witnessPhone: "+91 98765 33445",
        incidentType: "Road Accident",
        location: {
          address: "Hebbal Outer Ring Road, Bengaluru",
          lat: 13.0358,
          lng: 77.597
        },
        description: "Multiple vehicle pile-up due to rain.",
        severity: "Severe",
        status: "resolved",
        assignedHospital: createdHospitals[3]._id
      }
    ];

    await Emergency.deleteMany({});
    await Emergency.insertMany(sampleEmergencies);
    hospitalRoutes.clearNearbyCache?.();

    return res.status(200).json({
      success: true,
      message: "Demo seed data initialized successfully for presentation!",
      counts: {
        hospitals: createdHospitals.length,
        ambulances: createdAmbulances.length,
        emergencies: sampleEmergencies.length
      }
    });
  } catch (error) {
    console.error("Seed demo error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to seed demo data.",
      error: error.message
    });
  }
};
