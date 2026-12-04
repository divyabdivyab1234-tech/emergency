const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const EmergencyNotification = require("../models/EmergencyNotification");
const {
  acknowledgeNotification,
  dispatchEmergencyNotifications
} = require("../services/emergencyNotificationService");

const createNotificationStore = (t) => {
  const methods = [
    "findOneAndUpdate",
    "findOne",
    "findById",
    "findByIdAndUpdate"
  ];
  const originals = Object.fromEntries(
    methods.map((method) => [method, EmergencyNotification[method]])
  );
  const records = new Map();
  const recordId = (id) => String(id);

  EmergencyNotification.findOneAndUpdate = async (filter, update, options = {}) => {
    if (options.upsert) {
      const key = `${recordId(filter.emergencyId)}:${filter.recipientType}`;
      let record = records.get(key);
      if (!record) {
        record = {
          _id: new mongoose.Types.ObjectId(),
          emergencyId: filter.emergencyId,
          reportId: update.$setOnInsert.reportId,
          recipientType: filter.recipientType,
          status: "Pending",
          alertStatus: "New",
          stationDiscoveryStatus: "Pending",
          stations: [],
          statusHistory: [{ status: "New" }]
        };
        records.set(key, record);
        records.set(record._id.toString(), record);
      }
      return record;
    }

    const record = records.get(recordId(filter._id));
    if (!record) return null;
    if (filter.status?.$ne === "Sent" && record.status === "Sent") return null;
    if (filter.status === "Pending" && record.status !== "Pending") return null;
    if (update.$inc) {
      Object.assign(record, update);
      record.deliveryAttempts = (record.deliveryAttempts || 0) + update.$inc.deliveryAttempts;
    } else if (update.$set) {
      Object.assign(record, update.$set);
    } else {
      Object.assign(record, update);
    }
    return record;
  };
  EmergencyNotification.findOne = async (filter) =>
    [...records.values()].find(
      (record) =>
        record.emergencyId.toString() === filter.emergencyId.toString() &&
        record.recipientType === filter.recipientType
    ) || null;
  EmergencyNotification.findById = async (id) =>
    [...records.values()].find((record) => record._id.toString() === recordId(id)) || null;
  EmergencyNotification.findByIdAndUpdate = async (id, update) => {
    const record = await EmergencyNotification.findById(id);
    if (record) Object.assign(record, update);
    return record;
  };

  t.after(() => {
    for (const method of methods) {
      EmergencyNotification[method] = originals[method];
    }
  });
  return records;
};

const createIO = (events, shouldFailPolice = false) => ({
  to(room) {
    return {
      emit(event, payload) {
        events.push({ room, event, payload });
        if (shouldFailPolice && room === "police_room" && event === "police_emergency_alert") {
          throw new Error("socket emit failed");
        }
      }
    };
  },
  emit(event, payload) {
    events.push({ room: "all", event, payload });
  }
});

test("hospital and police alerts emit concurrently and remain pending until dashboard receipt", async (t) => {
  const records = createNotificationStore(t);
  const originalFetch = global.fetch;
  const emergency = {
    _id: new mongoose.Types.ObjectId(),
    reportId: "ER11223344556677889900AABBCCDDEEFF",
    incidentType: "Emergency SOS",
    severity: "Critical",
    severityAssessment: { severity: "Critical" },
    status: "pending",
    description: "Mocked emergency",
    location: { address: "Test location", lat: 12.97881, lng: 77.59802 },
    createdAt: new Date(),
    witnessName: "Test witness",
    witnessPhone: "555-0100",
    victimProfile: {
      bloodGroup: "O+",
      allergies: "None reported",
      familyPhone: "555-0101"
    }
  };
  let releaseFetch;
  let signalFetchStarted;
  const fetchStarted = new Promise((resolve) => {
    signalFetchStarted = resolve;
  });
  global.fetch = async () => {
    signalFetchStarted();
    return new Promise((resolve) => {
      releaseFetch = resolve;
    });
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const events = [];
  const dispatch = dispatchEmergencyNotifications(emergency, createIO(events));
  await fetchStarted;
  await new Promise((resolve) => setImmediate(resolve));

  const hospitalAlert = events.find(
    (event) => event.event === "new_sos_alert" && event.room === "hospital_room"
  );
  const policeAlert = events.find((event) => event.event === "police_emergency_alert");
  assert.ok(hospitalAlert);
  assert.ok(policeAlert);
  assert.equal(hospitalAlert.payload.reportId, emergency.reportId);
  assert.equal(policeAlert.payload.reportId, emergency.reportId);
  assert.deepEqual(policeAlert.payload.location, emergency.location);
  assert.equal(hospitalAlert.payload.victimProfile.familyPhone, undefined);
  assert.equal(policeAlert.payload.victimProfile, undefined);
  assert.equal(policeAlert.payload.witnessPhone, undefined);

  releaseFetch({
    ok: true,
    json: async () => ({
      elements: [{
        type: "node",
        id: 8801,
        lat: emergency.location.lat,
        lon: emergency.location.lng,
        tags: { amenity: "police", name: "Mock Station" }
      }]
    })
  });
  await dispatch;

  const policeNotification = [...records.values()].find(
    (notification) => notification.recipientType === "police"
  );
  assert.equal(policeNotification.status, "Pending");
  assert.equal(policeNotification.stationDiscoveryStatus, "Succeeded");
  assert.equal(policeNotification.stations[0].name, "Mock Station");

  await acknowledgeNotification(policeNotification._id.toString(), {
    id: new mongoose.Types.ObjectId().toString(),
    role: "police"
  });
  assert.equal(policeNotification.status, "Sent");
  assert.equal(policeNotification.alertStatus, "New");
  assert.ok(policeNotification.deliveryConfirmedAt);
  assert.equal(policeNotification.statusHistory.length, 1);
});

test("socket delivery exceptions mark the affected notification failed", async (t) => {
  const records = createNotificationStore(t);
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  const emergency = {
    _id: new mongoose.Types.ObjectId(),
    reportId: "ERFFEEDDCCBBAA00998877665544332211",
    incidentType: "Emergency SOS",
    severity: "High",
    status: "pending",
    description: "Mock delivery failure",
    location: { address: "Failure test", lat: 13.12345, lng: 77.23456 },
    createdAt: new Date()
  };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ elements: [] })
  });
  console.error = () => {};
  t.after(() => {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  });

  const events = [];
  await dispatchEmergencyNotifications(emergency, createIO(events, true));

  const policeNotification = [...records.values()].find(
    (notification) => notification.recipientType === "police"
  );
  const hospitalNotification = [...records.values()].find(
    (notification) => notification.recipientType === "hospital"
  );
  assert.equal(policeNotification.status, "Failed");
  assert.equal(policeNotification.failureReason, "socket emit failed");
  assert.equal(hospitalNotification.status, "Pending");
});
