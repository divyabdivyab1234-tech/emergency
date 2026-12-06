const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");
const Emergency = require("../models/Emergency");
const notificationService = require("../services/emergencyNotificationService");
const {
  haversineDistanceKm,
  isCoordinate,
  validateLatLng,
  estimateTravelMinutes
} = require("../utils/geospatial");
const { analyzeEmergencyAssessment } = require("../services/severityAssessmentService");
const { createRateLimiter } = require("../middleware/rateLimitMiddleware");
const { createEmergency } = require("../controllers/emergencyController");
const { getCitizenPoliceTracking } = require("../controllers/emergencyController");
const { rankEligibleHospitals } = require("../services/hospitalRankingService");
const EmergencyNotification = require("../models/EmergencyNotification");
const PoliceNotification = require("../models/PoliceNotification");

test("geospatial utilities validate coordinates and compute Haversine estimates", () => {
  assert.equal(isCoordinate(12.9716, -90, 90), true);
  assert.equal(isCoordinate(95, -90, 90), false);
  assert.deepEqual(validateLatLng("12.9716", "77.5946"), {
    valid: true,
    latitude: 12.9716,
    longitude: 77.5946
  });
  assert.equal(validateLatLng("", "77.5946").valid, false);
  assert.equal(validateLatLng(12.97, 200).valid, false);

  const dist = haversineDistanceKm(12.9716, 77.5946, 12.9352, 77.6245);
  assert.ok(dist > 4 && dist < 6);
  assert.ok(estimateTravelMinutes(dist) >= 2);
  assert.equal(estimateTravelMinutes(null), null);
});

test("preliminary triage labels engine honestly and incorporates symptoms, medical context, and image flag", () => {
  const assessment = analyzeEmergencyAssessment({
    incidentType: "Road Accident",
    description: "Driver has leg fracture",
    symptoms: ["bleeding", "dizzy"],
    medicalContext: {
      medicalConditions: "Asthma and hypertension",
      currentMedications: "Warfarin blood thinner",
      allergies: "Penicillin"
    },
    imageProvided: true
  });

  assert.equal(assessment.engine, "rule_based_preliminary_triage");
  assert.equal(assessment.severity, "High");
  assert.equal(assessment.imageProvided, true);
  assert.equal(assessment.imageAnalyzed, false);
  assert.ok(assessment.recommendedFacilities.includes("Blood Bank"));
  assert.ok(assessment.recommendedFacilities.includes("ICU"));
  assert.ok(assessment.patientRiskFactors.some((item) => item.includes("Anticoagulant")));
});

test("hospital ranking accepts demo database records and distinguishes demo availability", () => {
  const emergency = {
    location: { lat: 12.9716, lng: 77.5946 },
    severity: "Critical",
    severityAssessment: { recommendedFacilities: ["Emergency Department", "ICU"] }
  };
  const hospitals = [
    {
      _id: new mongoose.Types.ObjectId(),
      name: "Demo City Care",
      status: "Online",
      availabilityMode: "demo",
      location: { lat: 12.9716, lng: 77.5946 },
      emergencyDepartment: true,
      traumaCenter: true,
      ambulanceAvailable: true,
      facilities: { emergency: true, icu: true, traumaCare: true },
      icuBeds: { available: 8, total: 8 }
    },
    {
      _id: new mongoose.Types.ObjectId(),
      name: "Demo LifeLine",
      status: "Online",
      availabilityMode: "demo",
      location: { lat: 12.9352, lng: 77.6245 },
      emergencyDepartment: true,
      facilities: { emergency: true, icu: true },
      icuBeds: { available: 5, total: 5 }
    },
    {
      _id: new mongoose.Types.ObjectId(),
      name: "No Emergency Service",
      status: "Online",
      availabilityMode: "verified",
      location: { lat: 12.9250, lng: 77.5938 },
      emergencyDepartment: false,
      facilities: { emergency: false, icu: true },
      icuBeds: { available: 4, total: 4 }
    }
  ];

  const ranked = rankEligibleHospitals(emergency, hospitals, 50);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].hospitalName, "Demo City Care");
  assert.equal(ranked[0].availabilityMode, "demo");
  assert.match(ranked[0].selectionReason, /simulation mode availability/i);
});

test("createEmergency retrieves consented authenticated medical profile and ignores unauthenticated client medical claims", async (t) => {
  const originalUserFindById = User.findById;
  const originalEmergencyCreate = Emergency.create;
  const originalDispatch = notificationService.dispatchEmergencyNotifications;
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "stage1-test-secret";

  let capturedDocs = [];
  notificationService.dispatchEmergencyNotifications = async () => {};
  Emergency.create = async (doc) => {
    const created = { ...doc, _id: new mongoose.Types.ObjectId(), createdAt: new Date() };
    capturedDocs.push(created);
    return created;
  };

  t.after(() => {
    User.findById = originalUserFindById;
    Emergency.create = originalEmergencyCreate;
    notificationService.dispatchEmergencyNotifications = originalDispatch;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  const makeRes = () => ({
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  });

  // 1. Unauthenticated caller supplying fake victimProfile should NOT mark medicalProfileAvailable
  const anonRes = makeRes();
  await createEmergency(
    {
      headers: {},
      io: {},
      body: {
        latitude: 12.9716,
        longitude: 77.5946,
        victimProfile: { bloodGroup: "AB-", allergies: "Latex" }
      }
    },
    anonRes
  );
  assert.equal(anonRes.statusCode, 201);
  assert.equal(capturedDocs[0].medicalProfileAvailable, false);
  assert.equal(capturedDocs[0].victimProfile.bloodGroup, "Unknown");

  // 2. Authenticated consented citizen retrieves verified profile from User record
  const userId = new mongoose.Types.ObjectId();
  User.findById = () => ({
    select: async () => ({
      _id: userId,
      name: "Asha Rao",
      role: "witness",
      phone: "+91 90000 11111",
      bloodGroup: "O+",
      allergies: "Sulfa drugs",
      medicalConditions: "Diabetes",
      currentMedications: "Metformin",
      medicalHistory: "Appendectomy 2019",
      familyPhone: "+91 90000 22222",
      medicalConsent: { shareDuringEmergency: true }
    })
  });
  const token = jwt.sign({ id: userId.toString(), role: "witness" }, process.env.JWT_SECRET);
  const authRes = makeRes();
  await createEmergency(
    {
      headers: { authorization: `Bearer ${token}` },
      io: {},
      body: {
        latitude: 12.9716,
        longitude: 77.5946,
        description: "Chest pain and fainted"
      }
    },
    authRes
  );
  assert.equal(authRes.statusCode, 201);
  assert.equal(capturedDocs[1].medicalProfileAvailable, true);
  assert.equal(capturedDocs[1].victimProfile.bloodGroup, "O+");
  assert.equal(capturedDocs[1].victimProfile.currentMedications, "Metformin");
  assert.equal(capturedDocs[1].coordination.hospitalStatus, "Searching");
  assert.equal(capturedDocs[1].coordination.policeStatus, "Searching");
});

test("hospital notifications persist explicit request and response states", () => {
  const alertStatus = EmergencyNotification.schema.path("alertStatus");
  assert.ok(alertStatus.enumValues.includes("Request Sent"));
  assert.ok(alertStatus.enumValues.includes("Accepted"));
  assert.ok(alertStatus.enumValues.includes("Rejected"));
  assert.ok(alertStatus.enumValues.includes("Bed Confirmed"));
});

test("citizen police tracking exposes only real unit location and station data", async (t) => {
  const originalEmergencyFindOne = Emergency.findOne;
  const originalPoliceFindOne = PoliceNotification.findOne;
  const emergencyId = new mongoose.Types.ObjectId();
  const reportId = "ER1234567890ABCDEF1234567890ABCDEF";

  Emergency.findOne = () => ({
    select: async () => ({
      _id: emergencyId,
      reportId,
      reportedBy: new mongoose.Types.ObjectId("64b000000000000000000001"),
      location: { address: "Test location", lat: 12.9716, lng: 77.5946 },
      updatedAt: new Date()
    })
  });
  PoliceNotification.findOne = () => ({
    populate() { return this; },
    lean: async () => ({
      notificationStatus: "RESPONDING",
      deliveryStatus: "Sent",
      stationDiscoveryStatus: "Succeeded",
      nearbyStations: [],
      policeStationId: {
        _id: new mongoose.Types.ObjectId(),
        name: "Registered Police Station",
        address: "Verified address",
        location: { lat: 12.96, lng: 77.58 },
        phone: "5550100",
        isVerifiedContact: true
      },
      assignedUnitId: {
        unitId: "POL-101",
        availability: "Responding"
      },
      lastLocation: {
        latitude: 12.965,
        longitude: 77.585,
        updatedAt: new Date(),
        isSimulated: false
      },
      statusHistory: [{ status: "RESPONDING", changedAt: new Date() }]
    })
  });

  t.after(() => {
    Emergency.findOne = originalEmergencyFindOne;
    PoliceNotification.findOne = originalPoliceFindOne;
  });

  const makeRes = () => ({
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  });

  const res = makeRes();
  await getCitizenPoliceTracking(
    {
      params: { reportId },
      user: { id: "64b000000000000000000001", role: "witness" }
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.police.notificationStatus, "RESPONDING");
  assert.equal(res.body.police.station.name, "Registered Police Station");
  assert.equal(res.body.police.assignedUnit.unitId, "POL-101");
  assert.equal(res.body.police.unitLocation.isSimulated, false);
  assert.equal(res.body.policeTrackingUnavailable, false);
});

test("rate limiter blocks requests exceeding threshold within window", () => {
  const limiter = createRateLimiter({ windowMs: 10000, maxRequests: 2 });
  const req = { ip: "127.0.0.1", baseUrl: "/api/auth", path: "/login" };
  let nextCount = 0;

  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    set(key, val) {
      this.headers[key] = val;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  });

  limiter(req, makeRes(), () => {
    nextCount += 1;
  });
  limiter(req, makeRes(), () => {
    nextCount += 1;
  });
  const blockedRes = makeRes();
  limiter(req, blockedRes, () => {
    nextCount += 1;
  });

  assert.equal(nextCount, 2);
  assert.equal(blockedRes.statusCode, 429);
  assert.ok(blockedRes.headers["Retry-After"]);
});
