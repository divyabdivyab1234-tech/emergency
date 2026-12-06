const test = require("node:test");
const assert = require("node:assert/strict");
const PoliceNotification = require("../models/PoliceNotification");
const EmergencyNotification = require("../models/EmergencyNotification");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const { getPoliceAlerts } = require("../controllers/policeController");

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

const createQuery = (records) => ({
  populate() {
    return this;
  },
  sort() {
    return this;
  },
  limit() {
    return this;
  },
  select() {
    return this;
  },
  lean: async () => records
});

const stubPoliceAlerts = (t, records, populationCalls) => {
  const originals = {
    policeFind: PoliceNotification.find,
    emergencyFind: EmergencyNotification.find,
    assignmentFind: EmergencyAssignment.find
  };
  PoliceNotification.find = () => ({
    populate(option) {
      populationCalls.push(option);
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => records
  });
  EmergencyNotification.find = () => createQuery([]);
  EmergencyAssignment.find = () => createQuery([]);
  t.after(() => {
    PoliceNotification.find = originals.policeFind;
    EmergencyNotification.find = originals.emergencyFind;
    EmergencyAssignment.find = originals.assignmentFind;
  });
};

test("police alerts omit other officers' assigned-unit GPS", async (t) => {
  const officerId = "507f1f77bcf86cd799439011";
  const populationCalls = [];
  stubPoliceAlerts(
    t,
    [{
      _id: "507f1f77bcf86cd799439012",
      emergencyId: { _id: "507f1f77bcf86cd799439013", coordination: {} },
      assignedUnitId: null,
      lastLocation: { latitude: 12.9, longitude: 77.6 }
    }],
    populationCalls
  );

  const response = createResponse();
  await getPoliceAlerts({ user: { id: officerId, role: "police" } }, response);

  const unitPopulation = populationCalls.find((option) => option.path === "assignedUnitId");
  assert.deepEqual(unitPopulation.match, { officerId });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.alerts[0].assignedUnitId, null);
  assert.equal(Object.hasOwn(response.body.alerts[0], "lastLocation"), false);
});

test("admin police alerts retain location visibility without officer scoping", async (t) => {
  const populationCalls = [];
  const unitLocation = { latitude: 12.9, longitude: 77.6 };
  stubPoliceAlerts(
    t,
    [{
      _id: "507f1f77bcf86cd799439014",
      emergencyId: { _id: "507f1f77bcf86cd799439015", coordination: {} },
      assignedUnitId: { unitId: "UNIT-1", currentLatitude: 12.9, currentLongitude: 77.6 },
      lastLocation: unitLocation
    }],
    populationCalls
  );

  const response = createResponse();
  await getPoliceAlerts({
    user: { id: "507f1f77bcf86cd799439016", role: "admin" }
  }, response);

  const unitPopulation = populationCalls.find((option) => option.path === "assignedUnitId");
  assert.equal(Object.hasOwn(unitPopulation, "match"), false);
  assert.deepEqual(response.body.alerts[0].lastLocation, unitLocation);
});
