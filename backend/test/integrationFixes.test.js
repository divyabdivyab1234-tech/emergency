const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const AmbulanceRequest = require("../models/ambulanceRequest");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const Emergency = require("../models/Emergency");
const coordinationService = require("../services/coordinationService");
const {
  rankEligibleHospitals,
  isHospitalAllowedForAutomaticAssignment
} = require("../services/hospitalRankingService");
const {
  sanitizeAmbulanceRequestForWitness
} = require("../utils/sanitizeAmbulanceRequestForWitness");

test("hospital ranking excludes zero-bed verified hospitals and avoids the word Demo in selectionReason", () => {
  const emergency = {
    location: { lat: 12.9716, lng: 77.5946 },
    severity: "Moderate",
    severityAssessment: { recommendedFacilities: ["Emergency Department"] }
  };
  const hospitals = [
    {
      _id: new mongoose.Types.ObjectId(),
      name: "Zero Bed Hospital",
      status: "Online",
      availabilityMode: "verified",
      location: { lat: 12.9716, lng: 77.5946 },
      emergencyDepartment: true,
      facilities: { emergency: true, icu: false },
      icuBeds: { available: 0, total: 0 },
      generalBeds: { available: 0, total: 5 }
    },
    {
      _id: new mongoose.Types.ObjectId(),
      name: "City Care Hospital",
      status: "Online",
      availabilityMode: "demo",
      isDemoData: true,
      location: { lat: 12.9716, lng: 77.5946 },
      emergencyDepartment: true,
      facilities: { emergency: true, icu: true, traumaCare: true },
      icuBeds: { available: 8, total: 8 },
      generalBeds: { available: 5, total: 5 }
    }
  ];

  const ranked = rankEligibleHospitals(emergency, hospitals, 50);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].hospitalName, "City Care Hospital");
  assert.equal(/demo/i.test(ranked[0].selectionReason), false);
  assert.equal(isHospitalAllowedForAutomaticAssignment(hospitals[1], false), false);
  assert.equal(isHospitalAllowedForAutomaticAssignment(hospitals[1], true), true);
  assert.equal(isHospitalAllowedForAutomaticAssignment(hospitals[0], true), true);
});

test("available ambulance with older idle GPS timestamp within 200 km is eligible for dispatch", async (t) => {
  const originals = {
    EmergencyFindOne: Emergency.findOne,
    EmergencyFindByIdAndUpdate: Emergency.findByIdAndUpdate,
    AmbulanceRequestFindOne: AmbulanceRequest.findOne,
    AmbulanceRequestCreate: AmbulanceRequest.create,
    EmergencyAssignmentFindOne: EmergencyAssignment.findOne,
    EmergencyAssignmentFindOneAndUpdate: EmergencyAssignment.findOneAndUpdate,
    AmbulanceFind: Ambulance.find,
    AmbulanceFindOneAndUpdate: Ambulance.findOneAndUpdate,
    HospitalFindById: Hospital.findById
  };

  const emergencyId = new mongoose.Types.ObjectId();
  const hospitalId = new mongoose.Types.ObjectId();
  const ambulanceId = new mongoose.Types.ObjectId();
  const staleIdleDate = new Date(Date.now() - 4 * 60 * 60 * 1000);

  Emergency.findOne = async () => ({
    _id: emergencyId,
    reportId: "ER11112222333344445555666677778888",
    assignedHospital: hospitalId,
    location: { lat: 12.9716, lng: 77.5946 },
    coordination: {}
  });
  AmbulanceRequest.findOne = () => ({ sort: async () => null });
  const assignmentDoc = {
    emergencyId,
    ambulanceStatus: "Pending",
    ambulanceCandidates: [],
    activityLog: [],
    save: async () => assignmentDoc
  };
  EmergencyAssignment.findOneAndUpdate = async () => assignmentDoc;
  Ambulance.find = () => ({
    lean: async () => [
      {
        _id: ambulanceId,
        vehicleNumber: "KA-01-EM-108",
        driverName: "Raghav",
        driverPhone: "9876543210",
        ambulanceType: "ALS",
        status: "Available",
        currentLocation: { lat: 12.97, lng: 77.595 },
        lastLocationUpdate: staleIdleDate,
        isSimulated: false,
        isDemoData: false
      }
    ]
  });
  Ambulance.findOneAndUpdate = async () => ({
    _id: ambulanceId,
    vehicleNumber: "KA-01-EM-108",
    driverName: "Raghav",
    driverPhone: "9876543210",
    ambulanceType: "ALS",
    status: "Dispatched",
    currentLocation: { lat: 12.97, lng: 77.595 },
    lastLocationUpdate: staleIdleDate,
    isSimulated: false,
    isDemoData: false
  });
  Hospital.findById = () => ({
    lean: async () => ({
      _id: hospitalId,
      name: "City Care Hospital",
      address: "MG Road, Bengaluru",
      location: { lat: 12.9716, lng: 77.5946 }
    })
  });
  AmbulanceRequest.create = async (doc) => doc;
  Emergency.findByIdAndUpdate = () => ({
    populate() { return this; },
    then: (resolve) =>
      resolve({
        _id: emergencyId,
        reportId: "ER11112222333344445555666677778888",
        assignedHospital: { _id: hospitalId, name: "City Care Hospital" },
        coordination: { ambulanceRequested: true, ambulanceStatus: "Dispatch Requested" }
      })
  });

  t.after(() => {
    Emergency.findOne = originals.EmergencyFindOne;
    Emergency.findByIdAndUpdate = originals.EmergencyFindByIdAndUpdate;
    AmbulanceRequest.findOne = originals.AmbulanceRequestFindOne;
    AmbulanceRequest.create = originals.AmbulanceRequestCreate;
    EmergencyAssignment.findOne = originals.EmergencyAssignmentFindOne;
    EmergencyAssignment.findOneAndUpdate = originals.EmergencyAssignmentFindOneAndUpdate;
    Ambulance.find = originals.AmbulanceFind;
    Ambulance.findOneAndUpdate = originals.AmbulanceFindOneAndUpdate;
    Hospital.findById = originals.HospitalFindById;
  });

  const result = await coordinationService.requestAndAssignAmbulance({
    emergencyIdOrReportId: emergencyId,
    user: { id: "witness-1", role: "witness" },
    io: null
  });

  assert.ok(result.request);
  assert.equal(result.request.hospitalName, "City Care Hospital");
  assert.equal(result.request.hospitalAddress, "MG Road, Bengaluru");
  assert.equal(result.request.status, "DISPATCH_REQUESTED");

  const sanitizedPending = sanitizeAmbulanceRequestForWitness(result.request);
  assert.equal(Object.hasOwn(sanitizedPending, "driverName"), false);
  assert.equal(Object.hasOwn(sanitizedPending, "vehicleNumber"), false);
  assert.equal(Object.hasOwn(sanitizedPending, "isSimulatedLocation"), true);

  const sanitizedConfirmed = sanitizeAmbulanceRequestForWitness({
    ...result.request,
    status: "ASSIGNED"
  });
  assert.equal(sanitizedConfirmed.vehicleNumber, "KA-01-EM-108");
  assert.equal(sanitizedConfirmed.driverName, "Raghav");
  assert.equal(sanitizedConfirmed.ambulanceType, "ALS");
});
