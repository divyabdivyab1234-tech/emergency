const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const AmbulanceRequest = require("../models/ambulanceRequest");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const Emergency = require("../models/Emergency");
const coordinationService = require("../services/coordinationService");

test("ambulance request returns duplicate instead of creating another active request", async (t) => {
  const originalRequestFindOne = AmbulanceRequest.findOne;
  const originalAssignmentFindOne = EmergencyAssignment.findOne;
  const originalEmergencyFindOne = Emergency.findOne;

  const emergencyId = new mongoose.Types.ObjectId();
  const activeRequest = {
    toObject: () => ({
      requestId: "AR1234567890ABCDEF1234567890ABCDEF",
      reportId: "ER1234567890ABCDEF1234567890ABCDEF",
      status: "DISPATCH_REQUESTED",
      ambulanceId: "AMB-01",
      vehicleNumber: "AMB-01",
      assignedAmbulanceDocId: new mongoose.Types.ObjectId(),
      currentLatitude: 12.9716,
      currentLongitude: 77.5946
    }),
    status: "DISPATCH_REQUESTED"
  };

  Emergency.findOne = async () => ({
    _id: emergencyId,
    reportId: "ER1234567890ABCDEF1234567890ABCDEF",
    assignedHospital: new mongoose.Types.ObjectId(),
    location: { lat: 12.9716, lng: 77.5946 }
  });
  AmbulanceRequest.findOne = () => ({
    sort: async () => activeRequest
  });
  EmergencyAssignment.findOne = () => ({
    lean: async () => ({
      emergencyId,
      ambulanceStatus: "Dispatch Requested"
    })
  });

  t.after(() => {
    Emergency.findOne = originalEmergencyFindOne;
    AmbulanceRequest.findOne = originalRequestFindOne;
    EmergencyAssignment.findOne = originalAssignmentFindOne;
  });

  const result = await coordinationService.requestAndAssignAmbulance({
    emergencyIdOrReportId: "ER1234567890ABCDEF1234567890ABCDEF",
    user: { id: null, role: "witness" },
    io: null
  });

  assert.equal(result.duplicate, true);
  assert.equal(result.request.requestId, "AR1234567890ABCDEF1234567890ABCDEF");
  assert.equal(Object.hasOwn(result.request, "ambulanceId"), false);
  assert.equal(result.ambulance, null);
});

test("ambulance request is rejected until automatic hospital selection", async (t) => {
  const originalEmergencyFindOne = Emergency.findOne;
  const emergencyId = new mongoose.Types.ObjectId();

  Emergency.findOne = async () => ({
    _id: emergencyId,
    reportId: "ER2234567890ABCDEF1234567890ABCDEF",
    assignedHospital: null
  });

  t.after(() => {
    Emergency.findOne = originalEmergencyFindOne;
  });

  await assert.rejects(
    coordinationService.requestAndAssignAmbulance({
      emergencyIdOrReportId: "ER2234567890ABCDEF1234567890ABCDEF",
      user: { id: null, role: "witness" },
      io: null
    }),
    (error) => error.status === 409 && /hospital has been selected automatically/.test(error.message)
  );
});

test("ambulance request and tracking models require real request identifiers", () => {
  assert.equal(AmbulanceRequest.schema.path("requestId").isRequired, true);
  assert.equal(AmbulanceRequest.schema.path("reportId").isRequired, true);
  assert.ok(AmbulanceRequest.schema.path("status").enumValues.includes("DISPATCH_REQUESTED"));
  assert.ok(AmbulanceRequest.schema.path("status").enumValues.includes("ASSIGNED"));
});

test("coordination updates reach the authenticated citizen report room", () => {
  const rooms = [];
  const io = {
    to: (room) => ({
      emit: () => rooms.push(room)
    })
  };

  coordinationService.emitToEmergencyRooms(
    io,
    {
      _id: new mongoose.Types.ObjectId(),
      reportId: "ER3234567890ABCDEF1234567890ABCDEF"
    },
    "coordination:updated",
    {}
  );

  assert.ok(rooms.includes("report_ER3234567890ABCDEF1234567890ABCDEF"));
});
