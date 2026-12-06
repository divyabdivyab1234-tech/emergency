const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../models/User");
const AmbulanceRequest = require("../models/ambulanceRequest");
const setupSocketHandlers = require("../socket/socketHandler");

const createSocketHarness = (user) => {
  const handlers = new Map();
  const emitted = [];
  const socket = {
    id: "test-socket",
    data: { user },
    rooms: new Set(["test-socket"]),
    on(event, handler) {
      handlers.set(event, handler);
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    join(room) {
      this.rooms.add(room);
    },
    leave(room) {
      this.rooms.delete(room);
    },
    to() {
      return { emit() {} };
    }
  };
  let connectionHandler;
  const io = {
    use() {},
    on(event, handler) {
      if (event === "connection") connectionHandler = handler;
    },
    to() {
      return { emit() {} };
    }
  };
  setupSocketHandlers(io);
  connectionHandler(socket);
  return { socket, handlers, emitted };
};

test("hospital and ambulance dashboard aliases join only the account's assigned room", async (t) => {
  const originalFindById = User.findById;
  const hospitalId = "507f1f77bcf86cd799439011";
  const otherHospitalId = "507f1f77bcf86cd799439012";
  const ambulanceId = "507f1f77bcf86cd799439013";
  User.findById = () => ({
    select: async () => ({ assignedHospital: hospitalId, assignedAmbulance: ambulanceId })
  });
  t.after(() => {
    User.findById = originalFindById;
  });

  const hospital = createSocketHarness({ id: "hospital-user", role: "hospital" });
  await hospital.handlers.get("join_room")({ room: "hospital_room" });
  await hospital.handlers.get("join_room")({ room: `hospital_${otherHospitalId}` });
  assert.equal(hospital.socket.rooms.has(`hospital_${hospitalId}`), true);
  assert.equal(hospital.socket.rooms.has("hospital_room"), false);
  assert.equal(hospital.socket.rooms.has(`hospital_${otherHospitalId}`), false);
  assert.equal(hospital.emitted.some((item) => item.event === "room_join_error"), true);

  const ambulance = createSocketHarness({ id: "ambulance-user", role: "ambulance" });
  await ambulance.handlers.get("join_room")({ room: "ambulance_room" });
  await ambulance.handlers.get("join_room")({
    room: `ambulance_${otherHospitalId}`
  });
  assert.equal(ambulance.socket.rooms.has(`ambulance_${ambulanceId}`), true);
  assert.equal(ambulance.socket.rooms.has("ambulance_room"), false);
  assert.equal(ambulance.socket.rooms.has(`ambulance_${otherHospitalId}`), false);
});

test("ambulance request rooms require matching facility assignment and authentication", async (t) => {
  const originalFindById = User.findById;
  const originalRequestFindOne = AmbulanceRequest.findOne;
  const assignedAmbulanceId = "507f1f77bcf86cd799439021";
  const otherAmbulanceId = "507f1f77bcf86cd799439022";
  const assignedHospitalId = "507f1f77bcf86cd799439024";
  const otherHospitalId = "507f1f77bcf86cd799439025";
  const requestId = `AR${"A".repeat(32)}`;
  User.findById = (id) => ({
    select: async () => ({
      assignedAmbulance:
        id === "assigned-ambulance-user" ? assignedAmbulanceId : otherAmbulanceId,
      assignedHospital:
        id === "assigned-hospital-user" ? assignedHospitalId : otherHospitalId
    })
  });
  AmbulanceRequest.findOne = () => ({
    select: async () => ({
      emergencyId: "507f1f77bcf86cd799439023",
      hospitalId: assignedHospitalId,
      assignedAmbulanceDocId: assignedAmbulanceId
    })
  });
  t.after(() => {
    User.findById = originalFindById;
    AmbulanceRequest.findOne = originalRequestFindOne;
  });

  const unrelatedAmbulance = createSocketHarness({
    id: "other-ambulance-user",
    role: "ambulance",
    assignedAmbulance: otherAmbulanceId
  });
  await unrelatedAmbulance.handlers.get("ambulance:join")({ requestId });
  assert.equal(unrelatedAmbulance.socket.rooms.has(requestId), false);

  const assignedAmbulance = createSocketHarness({
    id: "assigned-ambulance-user",
    role: "ambulance"
  });
  await assignedAmbulance.handlers.get("ambulance:join")({ requestId });
  assert.equal(assignedAmbulance.socket.rooms.has(requestId), true);

  const unrelatedHospital = createSocketHarness({
    id: "other-hospital-user",
    role: "hospital"
  });
  await unrelatedHospital.handlers.get("ambulance:join")({ requestId });
  assert.equal(unrelatedHospital.socket.rooms.has(requestId), false);

  const assignedHospital = createSocketHarness({
    id: "assigned-hospital-user",
    role: "hospital"
  });
  await assignedHospital.handlers.get("ambulance:join")({ requestId });
  assert.equal(assignedHospital.socket.rooms.has(requestId), true);

  const anonymous = createSocketHarness(null);
  await anonymous.handlers.get("ambulance:join")({ requestId });
  assert.equal(anonymous.socket.rooms.has(requestId), false);
});

test("only an authenticated report owner or admin can join citizen report updates", async (t) => {
  const originalEmergencyFindOne = require("../models/Emergency").findOne;
  const reportId = `ER${"B".repeat(32)}`;
  require("../models/Emergency").findOne = () => ({
    select: async () => ({
      _id: "507f1f77bcf86cd799439031",
      reportedBy: "507f1f77bcf86cd799439032"
    })
  });
  t.after(() => {
    require("../models/Emergency").findOne = originalEmergencyFindOne;
  });

  const anonymous = createSocketHarness(null);
  await anonymous.handlers.get("emergency:watch")({ reportId });
  assert.equal(anonymous.socket.rooms.has(`report_${reportId}`), false);

  const otherWitness = createSocketHarness({
    id: "507f1f77bcf86cd799439033",
    role: "witness"
  });
  await otherWitness.handlers.get("emergency:watch")({ reportId });
  assert.equal(otherWitness.socket.rooms.has(`report_${reportId}`), false);
});
