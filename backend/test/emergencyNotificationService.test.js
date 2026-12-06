const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const EmergencyNotification = require("../models/EmergencyNotification");
const policeResponseService = require("../services/policeResponseService");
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

const mockPoliceResponseService = (t, records) => {
  const originals = {
    createPoliceNotification: policeResponseService.createPoliceNotification,
    markPoliceNotificationSent: policeResponseService.markPoliceNotificationSent,
    recordPoliceDelivery: policeResponseService.recordPoliceDelivery
  };
  const lifecycleNotification = {
    _id: new mongoose.Types.ObjectId(),
    stationDiscoveryStatus: "Succeeded",
    nearbyStations: [{ name: "Mock Station" }]
  };
  policeResponseService.createPoliceNotification = async () => lifecycleNotification;
  policeResponseService.markPoliceNotificationSent = async () => {};
  policeResponseService.recordPoliceDelivery = async () => {
    const delivery = [...records.values()].find(
      (notification) => notification.recipientType === "police"
    );
    delivery.status = "Sent";
    delivery.deliveryConfirmedAt = new Date();
    return { delivery, policeNotification: lifecycleNotification };
  };
  t.after(() => {
    Object.assign(policeResponseService, originals);
  });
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
  mockPoliceResponseService(t, records);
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

  const events = [];
  await dispatchEmergencyNotifications(emergency, createIO(events));

  const policeAlert = events.find((event) => event.event === "police_emergency_alert");
  assert.equal(
    events.some((event) => event.event === "new_sos_alert" && event.room === "hospital_room"),
    false
  );
  assert.ok(policeAlert);
  assert.equal(policeAlert.payload.reportId, emergency.reportId);
  assert.deepEqual(policeAlert.payload.location, emergency.location);
  assert.equal(policeAlert.payload.victimProfile, undefined);
  assert.equal(policeAlert.payload.witnessPhone, undefined);

  const policeNotification = [...records.values()].find(
    (notification) => notification.recipientType === "police"
  );
  assert.equal(policeNotification.status, "Pending");
  assert.equal(policeNotification.stationDiscoveryStatus, "Pending");
  const stationsUpdate = events.find((event) => event.event === "police_stations_updated");
  assert.equal(stationsUpdate.payload.stations[0].name, "Mock Station");
  assert.equal(stationsUpdate.payload.available, true);

  await acknowledgeNotification(policeNotification._id.toString(), {
    id: new mongoose.Types.ObjectId().toString(),
    role: "police"
  });
  assert.equal(policeNotification.status, "Sent");
  assert.equal(policeNotification.alertStatus, "New");
  assert.ok(policeNotification.deliveryConfirmedAt);
  assert.equal(policeNotification.statusHistory.length, 1);
});

test("hospital SOS details are emitted only to the selected hospital room", async (t) => {
  const records = createNotificationStore(t);
  mockPoliceResponseService(t, records);
  const hospitalId = new mongoose.Types.ObjectId();
  const emergency = {
    _id: new mongoose.Types.ObjectId(),
    reportId: "ER11223344556677889900AABBCCDDEEFF",
    incidentType: "Emergency SOS",
    severity: "Critical",
    severityAssessment: { severity: "Critical" },
    status: "pending",
    description: "Mocked emergency",
    location: { address: "Test location", lat: 12.97881, lng: 77.59802 },
    assignedHospital: hospitalId,
    createdAt: new Date()
  };
  const events = [];

  await dispatchEmergencyNotifications(emergency, createIO(events));

  const hospitalAlert = events.find(
    (event) => event.event === "new_sos_alert" && event.room === `hospital_${hospitalId}`
  );
  assert.ok(hospitalAlert);
  assert.equal(hospitalAlert.payload.targetHospitalId, String(hospitalId));
  assert.equal(
    events.some((event) => event.event === "new_sos_alert" && event.room === "hospital_room"),
    false
  );
});

test("socket delivery exceptions mark the affected notification failed", async (t) => {
  const records = createNotificationStore(t);
  mockPoliceResponseService(t, records);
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
  console.error = () => {};
  t.after(() => {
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
