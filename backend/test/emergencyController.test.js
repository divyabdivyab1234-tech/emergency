const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const notificationService = require("../services/emergencyNotificationService");
const originalDispatch = notificationService.dispatchEmergencyNotifications;
let dispatchCount = 0;
notificationService.dispatchEmergencyNotifications = async () => {
  dispatchCount += 1;
};
const {
  assessEmergency,
  createEmergency
} = require("../controllers/emergencyController");
after(() => {
  notificationService.dispatchEmergencyNotifications = originalDispatch;
});

const createResponse = () => ({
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

test("SOS assessment returns critical severity for critical symptoms", async () => {
  const response = createResponse();
  await assessEmergency(
    { body: { incidentType: "Medical Emergency", description: "Victim is unconscious" } },
    response
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.assessment.severity, "Critical");
  assert.ok(response.body.assessment.score >= 82);
});

test("SOS creation validates coordinates and is idempotent without leaking retry payload data", async (t) => {
  const originalCreate = Emergency.create;
  const originalFindOne = Emergency.findOne;
  t.after(() => {
    Emergency.create = originalCreate;
    Emergency.findOne = originalFindOne;
  });

  const invalidResponse = createResponse();
  await createEmergency(
    { body: { reportId: "ER0123456789ABCDEF0123456789ABCDEF", latitude: 91, longitude: 77 } },
    invalidResponse
  );
  assert.equal(invalidResponse.statusCode, 400);

  const reportId = "ER0123456789ABCDEF0123456789ABCDEF";
  let storedEmergency = null;
  let createCount = 0;
  dispatchCount = 0;
  Emergency.findOne = async () => storedEmergency;
  Emergency.create = async (data) => {
    createCount += 1;
    storedEmergency = {
      ...data,
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date()
    };
    return storedEmergency;
  };
  const request = {
    headers: {},
    io: {},
    body: {
      reportId,
      incidentType: "Emergency SOS",
      description: "Unconscious after road accident",
      severity: "Severe",
      latitude: 12.9716,
      longitude: 77.5946,
      witnessPhone: "555-0100",
      victimProfile: { bloodGroup: "O+", familyPhone: "555-0101" }
    }
  };
  const firstResponse = createResponse();
  await createEmergency(request, firstResponse);
  assert.equal(firstResponse.statusCode, 201);
  assert.equal(firstResponse.body.emergency.reportId, reportId);
  assert.equal(firstResponse.body.emergency.severity, "Critical");
  assert.equal(firstResponse.body.emergency.severityAssessment.severity, "Critical");

  const retryResponse = createResponse();
  await createEmergency(request, retryResponse);
  assert.equal(retryResponse.statusCode, 200);
  assert.equal(retryResponse.body.duplicate, true);
  assert.equal(retryResponse.body.emergency.severity, "Critical");
  assert.equal(Object.hasOwn(retryResponse.body.emergency, "victimProfile"), false);
  assert.equal(Object.hasOwn(retryResponse.body.emergency, "witnessPhone"), false);
  assert.equal(createCount, 1);
  assert.equal(dispatchCount, 2);
});
