const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const mongoUri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/smart_rescue";
const mongoHost = new URL(mongoUri).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(mongoHost)) {
  throw new Error("Stage 6B verification is restricted to local MongoDB.");
}
if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET must be configured before running the demo workflow.");
}
if (process.env.NODE_ENV === "production") {
  throw new Error("Stage 6B verification cannot run in production mode.");
}

process.env.ENABLE_DEMO_WORKFLOW = "true";

const { io: connectSocket } = require("../../frontend/node_modules/socket.io-client");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const EmergencyNotification = require("../models/EmergencyNotification");
const AmbulanceRequest = require("../models/ambulanceRequest");
const PoliceNotification = require("../models/PoliceNotification");
const PoliceStation = require("../models/PoliceStation");
const PoliceUnit = require("../models/PoliceUnit");
const TrackingLocation = require("../models/TrackingLocation");
const User = require("../models/User");
const { getJwtSecret } = require("../middleware/authMiddleware");
const { haversineDistanceKm } = require("../utils/geospatial");
const coordinationService = require("../services/coordinationService");

const runTag = crypto.randomBytes(4).toString("hex").toUpperCase();
const created = {
  users: [],
  hospitals: [],
  ambulances: [],
  emergencies: [],
  stations: [],
  units: []
};
const sockets = [];
let serverModule;

const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const waitFor = async (predicate, message, timeoutMs = 10000) => {
  const endTime = Date.now() + timeoutMs;
  while (Date.now() < endTime) {
    const result = await predicate();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out while ${message}.`);
};

const reserveLocalPort = async () => {
  const probe = http.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

const createToken = (user, expiresIn = "10m") =>
  jwt.sign(
    {
      id: String(user._id),
      role: user.role,
      email: user.email,
      name: user.name
    },
    getJwtSecret(),
    { expiresIn }
  );

const api = async (baseUrl, route, token, method = "GET", body) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
};

const createSocket = async (baseUrl, token, onConnect) => {
  const socket = connectSocket(baseUrl, {
    auth: { token },
    extraHeaders: { Origin: "http://localhost:5173" },
    reconnection: false
  });
  const events = [];
  socket.onAny((event, payload) => events.push({ event, payload }));
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket.IO connection timed out.")), 5000);
    socket.once("connect", () => {
      clearTimeout(timer);
      if (onConnect) onConnect(socket);
      resolve();
    });
    socket.once("connect_error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Socket.IO connection failed: ${error.message}`));
    });
  });
  await delay(100);
  return { socket, events };
};

const waitForEvent = (events, name, predicate, message) =>
  waitFor(
    () => events.find((entry) => entry.event === name && predicate(entry.payload)),
    message
  );

const makeReportId = () =>
  `ER${crypto.randomBytes(16).toString("hex").toUpperCase()}`;

const createDemoUser = async (role, email, assigned = {}) => {
  const user = await User.create({
    name: `DEMO SIMULATION ONLY ${role} ${runTag}`,
    email,
    password: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
    role,
    ...assigned
  });
  created.users.push(user._id);
  return user;
};

const createEmergency = async (baseUrl, token, location, reportId = makeReportId()) => {
  const result = await api(baseUrl, "/api/emergencies", token, "POST", {
    reportId,
    incidentType: "Emergency SOS",
    description: "DEMO SIMULATION ONLY: severe trauma and breathing difficulty.",
    latitude: location.lat,
    longitude: location.lng,
    locationText: "Synthetic coordinates used only for Stage 6B verification."
  });
  assert.equal(result.response.status, 201, "SOS creation should succeed.");
  created.emergencies.push(result.data.emergency._id);
  return result.data;
};

const getCoordination = (baseUrl, token, reportId) =>
  api(baseUrl, `/api/emergencies/coordination/${reportId}`, token);

const findRemoteLocation = async () => {
  const hospitals = await Hospital.find().select("location").lean();
  const coordinates = [];
  for (let latitude = -80; latitude <= 80; latitude += 20) {
    for (let longitude = -180; longitude < 180; longitude += 30) {
      coordinates.push({ lat: latitude, lng: longitude });
    }
  }
  const scored = coordinates.map((point) => {
    const nearest = hospitals.reduce((minimum, hospital) => {
      const lat = Number(hospital.location?.lat ?? hospital.location?.latitude);
      const lng = Number(hospital.location?.lng ?? hospital.location?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return minimum;
      return Math.min(minimum, haversineDistanceKm(point.lat, point.lng, lat, lng));
    }, Number.POSITIVE_INFINITY);
    return { point, nearest };
  });
  const remote = scored.sort((a, b) => b.nearest - a.nearest)[0];
  if (!remote || remote.nearest <= 50) {
    throw new Error("Could not choose a test location outside the local hospital search radius.");
  }
  return remote.point;
};

const cleanup = async () => {
  if (mongoose.connection.readyState !== 1) return;
  for (const emergencyId of created.emergencies) {
    coordinationService.clearHospitalTimer(emergencyId);
    coordinationService.clearAmbulanceTimer(emergencyId);
  }
  await Promise.all([
    EmergencyNotification.deleteMany({ emergencyId: { $in: created.emergencies } }),
    AmbulanceRequest.deleteMany({ emergencyId: { $in: created.emergencies } }),
    EmergencyAssignment.deleteMany({ emergencyId: { $in: created.emergencies } }),
    PoliceNotification.deleteMany({ emergencyId: { $in: created.emergencies } }),
    TrackingLocation.deleteMany({ emergencyId: { $in: created.emergencies } }),
    Emergency.deleteMany({ _id: { $in: created.emergencies } }),
    PoliceUnit.deleteMany({ _id: { $in: created.units } }),
    PoliceStation.deleteMany({ _id: { $in: created.stations } }),
    Ambulance.deleteMany({ _id: { $in: created.ambulances } }),
    Hospital.deleteMany({ _id: { $in: created.hospitals } }),
    User.deleteMany({ _id: { $in: created.users } })
  ]);
};

const run = async () => {
  const port = await reserveLocalPort();
  process.env.PORT = String(port);
  serverModule = require("../server");
  await serverModule.startServer();
  const baseUrl = `http://127.0.0.1:${port}`;

  const status = await api(baseUrl, "/api/status");
  assert.equal(status.response.status, 200, "Backend health check should pass.");

  const location = { lat: 0.1, lng: 0.1 };
  const primary = await Hospital.create({
    name: `DEMO SIMULATION ONLY Stage 6B ${runTag} - Highest Ranked`,
    email: `demo-primary-${runTag.toLowerCase()}@invalid.example`,
    address: "Synthetic test address — not a real hospital",
    city: "Demo-only coordinates",
    phone: "0000000000",
    location: { lat: location.lat, lng: location.lng, address: "Synthetic test address" },
    icuBeds: { total: 5, available: 5 },
    generalBeds: { total: 5, available: 5 },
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
    availabilityMode: "demo",
    isDemoData: true,
    status: "Online"
  });
  const fallback = await Hospital.create({
    name: `DEMO SIMULATION ONLY Stage 6B ${runTag} - Fallback`,
    email: `demo-fallback-${runTag.toLowerCase()}@invalid.example`,
    address: "Synthetic test address — not a real hospital",
    city: "Demo-only coordinates",
    phone: "0000000000",
    location: { lat: location.lat + 0.00005, lng: location.lng, address: "Synthetic test address" },
    icuBeds: { total: 5, available: 5 },
    generalBeds: { total: 5, available: 5 },
    emergencyDepartment: true,
    facilities: { emergency: true, icu: true },
    availabilityMode: "demo",
    isDemoData: true,
    status: "Online"
  });
  created.hospitals.push(primary._id, fallback._id);

  const ambulance = await Ambulance.create({
    vehicleNumber: `DEMO6B-${runTag}-AMB-01`,
    driverName: "DEMO SIMULATION ONLY",
    driverPhone: "0000000000",
    currentLocation: { lat: location.lat + 0.0001, lng: location.lng + 0.0001 },
    lastLocationUpdate: new Date(),
    isSimulated: true,
    isDemoData: true,
    status: "Available"
  });
  created.ambulances.push(ambulance._id);

  const station = await PoliceStation.create({
    name: `DEMO SIMULATION ONLY Stage 6B ${runTag} - Not a real station`,
    stationCode: `DEMO6B-${runTag}`,
    address: "Synthetic test location — not a real police station",
    city: "Demo-only coordinates",
    isVerifiedContact: false,
    isDemoData: true,
    location,
    status: "Online"
  });
  created.stations.push(station._id);

  const citizen = await createDemoUser(
    "witness",
    `demo-citizen-${runTag.toLowerCase()}@invalid.example`
  );
  const primaryStaff = await createDemoUser(
    "hospital",
    `demo-primary-staff-${runTag.toLowerCase()}@invalid.example`,
    { assignedHospital: primary._id, hospitalName: primary.name }
  );
  const fallbackStaff = await createDemoUser(
    "hospital",
    `demo-fallback-staff-${runTag.toLowerCase()}@invalid.example`,
    { assignedHospital: fallback._id, hospitalName: fallback.name }
  );
  const ambulanceStaff = await createDemoUser(
    "ambulance",
    `demo-ambulance-${runTag.toLowerCase()}@invalid.example`,
    { assignedAmbulance: ambulance._id }
  );
  const policeStaff = await createDemoUser(
    "police",
    `demo-police-${runTag.toLowerCase()}@invalid.example`
  );
  const policeWithoutUnit = await createDemoUser(
    "police",
    `demo-police-no-unit-${runTag.toLowerCase()}@invalid.example`
  );
  const unit = await PoliceUnit.create({
    unitId: `DEMO6B-${runTag}-POLICE-01`,
    stationId: station._id,
    officerId: policeStaff._id,
    availability: "Available",
    currentLatitude: location.lat,
    currentLongitude: location.lng,
    isSimulated: true,
    isDemoData: true
  });
  created.units.push(unit._id);

  const citizenToken = createToken(citizen);
  const primaryToken = createToken(primaryStaff);
  const fallbackToken = createToken(fallbackStaff);
  const ambulanceToken = createToken(ambulanceStaff);
  const policeToken = createToken(policeStaff);
  const policeNoUnitToken = createToken(policeWithoutUnit);
  const expiredPoliceToken = createToken(policeStaff, "-1s");

  const primaryRoom = await createSocket(baseUrl, primaryToken, (socket) =>
    socket.emit("join_room", { room: "hospital_room" })
  );
  const fallbackRoom = await createSocket(baseUrl, fallbackToken, (socket) =>
    socket.emit("join_room", { room: "hospital_room" })
  );
  const policeRoom = await createSocket(baseUrl, policeToken, (socket) =>
    socket.emit("join_room", { room: "police_room" })
  );

  const preselectionReportId = makeReportId();
  const preselectionEmergency = await Emergency.create({
    reportId: preselectionReportId,
    reportedBy: citizen._id,
    location: { ...location, address: "Synthetic preselection test" },
    description: "DEMO SIMULATION ONLY — preselection guard test",
    severity: "Critical",
    status: "pending"
  });
  created.emergencies.push(preselectionEmergency._id);
  const unauthenticatedRequest = await api(
    baseUrl,
    `/api/emergencies/${preselectionReportId}/request-ambulance`,
    null,
    "POST"
  );
  assert.equal(unauthenticatedRequest.response.status, 401, "Ambulance requests require authentication.");
  const preselectionRequest = await api(
    baseUrl,
    `/api/emergencies/${preselectionReportId}/request-ambulance`,
    citizenToken,
    "POST"
  );
  assert.equal(preselectionRequest.response.status, 409, "Ambulance request must wait for hospital selection.");

  const emergencyResult = await createEmergency(baseUrl, citizenToken, location);
  const reportId = emergencyResult.reportId;
  const emergencyId = emergencyResult.emergency._id;
  const citizenRoom = await createSocket(baseUrl, citizenToken, (socket) =>
    socket.emit("emergency:watch", { reportId })
  );
  created.emergencies.push(emergencyId);

  const selected = await waitFor(async () => {
    const result = await getCoordination(baseUrl, citizenToken, reportId);
    return result.data.selectedHospital?._id ? result.data : null;
  }, "automatic hospital selection");
  assert.equal(selected.selectedHospital.name, primary.name, "AI should choose the highest-ranked eligible demo hospital.");
  assert.equal(selected.selectedHospital.isDemoData, true);
  assert.equal(selected.selectedHospital.availabilityMode, "demo");
  assert.equal(selected.hospitalResponse.bedReserved, false, "Selection must not imply bed confirmation.");
  assert.ok(["icu", "general"].includes(selected.hospitalSelection.requestedBedType));
  await waitForEvent(primaryRoom.events, "hospital:auto-assigned", (event) =>
    String(event.targetHospitalId) === String(primary._id), "primary hospital notification delivery");
  await waitForEvent(primaryRoom.events, "new_sos_alert", (event) =>
    String(event.targetHospitalId) === String(primary._id), "primary incoming SOS alert");
  assert.equal(
    fallbackRoom.events.some((event) => event.event === "new_sos_alert"),
    false,
    "The fallback hospital must not receive the initial request."
  );
  await waitForEvent(policeRoom.events, "police_emergency_alert", (event) =>
    event.reportId === reportId, "police application notification");

  const primaryEmergencies = await api(baseUrl, "/api/responder/emergencies", primaryToken);
  assert.ok(primaryEmergencies.data.emergencies.some((item) => item.reportId === reportId));
  const fallbackBefore = await api(baseUrl, "/api/responder/emergencies", fallbackToken);
  assert.equal(fallbackBefore.data.emergencies.some((item) => item.reportId === reportId), false);

  const rejected = await api(
    baseUrl,
    `/api/responder/hospital/${primary._id}/reject-patient`,
    primaryToken,
    "POST",
    { emergencyId: reportId, reason: "DEMO SIMULATION ONLY — unit rejection test" }
  );
  assert.equal(rejected.response.status, 200, "Primary hospital should be able to reject its request.");
  await waitForEvent(fallbackRoom.events, "new_sos_alert", (event) =>
    String(event.targetHospitalId) === String(fallback._id), "fallback hospital notification delivery");
  await waitForEvent(citizenRoom.events, "coordination:updated", (event) =>
    event.reportId === reportId, "citizen hospital fallback update");

  const fallbackEmergencies = await api(baseUrl, "/api/responder/emergencies", fallbackToken);
  assert.ok(fallbackEmergencies.data.emergencies.some((item) => item.reportId === reportId));
  const accepted = await api(
    baseUrl,
    `/api/responder/hospital/${fallback._id}/accept-patient`,
    fallbackToken,
    "POST",
    { emergencyId: reportId, bedType: selected.hospitalSelection.requestedBedType }
  );
  assert.equal(
    accepted.response.status,
    200,
    `Fallback hospital should accept and reserve a demo bed: ${accepted.data.message || "no response message"}`
  );

  const confirmed = await waitFor(async () => {
    const result = await getCoordination(baseUrl, citizenToken, reportId);
    return result.data.hospitalResponse?.bedReserved ? result.data : null;
  }, "hospital response persistence");
  assert.equal(confirmed.selectedHospital.name, fallback.name);
  assert.equal(confirmed.hospitalResponse.status, "Bed Confirmed");
  assert.equal(confirmed.selectedHospital.isDemoData, true);
  const hospitalNotification = await EmergencyNotification.findOne({
    emergencyId,
    recipientType: "hospital"
  });
  assert.ok(hospitalNotification, "Hospital notification should persist in MongoDB.");
  assert.equal(hospitalNotification.alertStatus, "Bed Confirmed");

  const policeNotification = await waitFor(
    () => PoliceNotification.findOne({ emergencyId }),
    "persisted police notification"
  );
  assert.equal(policeNotification.nearbyStations[0].source, "demo_simulation");
  assert.match(policeNotification.nearbyStations[0].name, /^DEMO SIMULATION ONLY/);

  const expired = await api(baseUrl, "/api/police/alerts", expiredPoliceToken);
  assert.equal(expired.response.status, 401, "Expired responder JWT must be rejected.");
  const wrongRole = await api(baseUrl, "/api/police/alerts", citizenToken);
  assert.equal(wrongRole.response.status, 403, "Citizen cannot access the police dashboard endpoint.");

  const noUnit = await api(
    baseUrl,
    `/api/police/alerts/${policeNotification._id}/accept`,
    policeNoUnitToken,
    "POST",
    {}
  );
  assert.equal(noUnit.response.status, 403, "Police account without an assigned unit cannot accept an alert.");

  const acknowledged = await api(
    baseUrl,
    `/api/police/alerts/${policeNotification._id}/acknowledge`,
    policeToken,
    "POST",
    {}
  );
  assert.equal(acknowledged.response.status, 200);
  const policeAccepted = await api(
    baseUrl,
    `/api/police/alerts/${policeNotification._id}/accept`,
    policeToken,
    "POST",
    {}
  );
  assert.equal(policeAccepted.response.status, 200, "Assigned demo unit should accept its alert.");
  const policeGps = await api(
    baseUrl,
    `/api/police/units/${unit.unitId}/location`,
    policeToken,
    "POST",
    { latitude: location.lat + 0.0002, longitude: location.lng + 0.0002, isSimulated: true }
  );
  assert.equal(policeGps.response.status, 200, "Demo police GPS update should be accepted only in the opt-in workflow.");
  const persistedPolice = await PoliceNotification.findById(policeNotification._id);
  assert.equal(persistedPolice.notificationStatus, "RESPONDING");
  assert.equal(persistedPolice.lastLocation.isSimulated, true);
  const policeTracking = await api(
    baseUrl,
    `/api/emergencies/police-tracking/${reportId}`,
    citizenToken
  );
  assert.equal(policeTracking.response.status, 200);
  assert.equal(policeTracking.data.police.unitLocation.isSimulated, true);
  assert.equal(policeTracking.data.police.assignedUnit.isDemoData, true);

  const ambulanceRequest = await api(
    baseUrl,
    `/api/emergencies/${reportId}/request-ambulance`,
    citizenToken,
    "POST"
  );
  assert.equal(ambulanceRequest.response.status, 201, "Citizen should be able to request ambulance after hospital selection.");
  assert.equal(ambulanceRequest.data.request.isSimulatedLocation, true);
  const duplicateRequest = await api(
    baseUrl,
    `/api/emergencies/${reportId}/request-ambulance`,
    citizenToken,
    "POST"
  );
  assert.equal(duplicateRequest.response.status, 200);
  assert.equal(duplicateRequest.data.duplicate, true);
  assert.equal(
    duplicateRequest.data.request.requestId,
    ambulanceRequest.data.request.requestId,
    "Duplicate requests must return the existing active request."
  );
  const ambulanceAccepted = await api(
    baseUrl,
    `/api/ambulance/requests/${ambulanceRequest.data.request.requestId}/accept`,
    ambulanceToken,
    "PATCH",
    {}
  );
  assert.equal(ambulanceAccepted.response.status, 200, "Assigned demo ambulance should accept the dispatch.");
  const ambulanceGps = await api(
    baseUrl,
    `/api/ambulance/${ambulance.vehicleNumber}/location`,
    ambulanceToken,
    "PUT",
    {
      requestId: ambulanceRequest.data.request.requestId,
      latitude: location.lat + 0.0003,
      longitude: location.lng + 0.0003,
      isSimulated: true
    }
  );
  assert.equal(ambulanceGps.response.status, 200, "Demo ambulance GPS update should persist.");
  const ambulanceTracking = await api(
    baseUrl,
    `/api/ambulance/tracking/${ambulanceRequest.data.request.requestId}`,
    citizenToken
  );
  assert.equal(ambulanceTracking.response.status, 200);
  assert.equal(ambulanceTracking.data.request.isSimulatedLocation, true);
  assert.equal(ambulanceTracking.data.request.status, "ASSIGNED");
  assert.equal(policeTracking.data.police.unitLocation.isSimulated, true, "Police tracking remains independent.");

  const citizenConnectCount = { value: 1 };
  citizenRoom.socket.on("connect", () => {
    citizenConnectCount.value += 1;
    citizenRoom.socket.emit("emergency:watch", { reportId });
  });
  citizenRoom.socket.disconnect();
  citizenRoom.socket.connect();
  await waitFor(() => citizenConnectCount.value >= 2, "Socket.IO reconnect");
  await delay(100);
  const reconnectEvent = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket.IO report room was not restored after reconnect.")), 3000);
    citizenRoom.socket.once("demo:reconnect-check", (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
  serverModule.io.to(`report_${reportId}`).emit("demo:reconnect-check", { reportId });
  assert.equal((await reconnectEvent).reportId, reportId);
  const refreshed = await getCoordination(baseUrl, citizenToken, reportId);
  assert.equal(refreshed.response.status, 200);
  assert.equal(refreshed.data.hospitalResponse.status, "Bed Confirmed");
  assert.equal(refreshed.data.ambulanceRequest.isSimulatedLocation, true);
  assert.equal(refreshed.data.police.unitLocation.isSimulated, true);

  const noHospitalLocation = await findRemoteLocation();
  const noHospitalReport = await createEmergency(baseUrl, citizenToken, noHospitalLocation);
  const noHospital = await waitFor(async () => {
    const result = await getCoordination(baseUrl, citizenToken, noHospitalReport.reportId);
    return result.data.assignment?.hospitalStatus === "Failed" ? result.data : null;
  }, "no eligible hospital state");
  assert.equal(noHospital.selectedHospital, null);
  await waitFor(
    () => PoliceNotification.findOne({ emergencyId: noHospital.emergency._id }),
    "police notification for no-hospital emergency"
  );

  const noAmbulanceReport = await createEmergency(baseUrl, citizenToken, location);
  await waitFor(async () => {
    const result = await getCoordination(baseUrl, citizenToken, noAmbulanceReport.reportId);
    return result.data.selectedHospital ? result.data : null;
  }, "second automatic hospital selection");
  const noAmbulance = await api(
    baseUrl,
    `/api/emergencies/${noAmbulanceReport.reportId}/request-ambulance`,
    citizenToken,
    "POST"
  );
  assert.equal(noAmbulance.response.status, 201);
  assert.equal(noAmbulance.data.request, null, "Unavailable ambulance must not create a false assignment.");
  await waitFor(
    () => PoliceNotification.findOne({ emergencyId: noAmbulanceReport.emergency._id }),
    "police notification for no-ambulance emergency"
  );

  process.stdout.write(
    "Stage 6B demo workflow passed: SOS, ranked hospital selection, rejection/fallback/acceptance, " +
      "manual ambulance request/acceptance, separate simulated police and ambulance tracking, " +
      "JWT/role gates, persistence, socket delivery/reconnect, no-resource cases. All created test records are cleaned up.\n"
  );
};

run()
  .catch((error) => {
    console.error("Stage 6B demo workflow failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const socket of sockets) socket.disconnect();
    if (serverModule?.io) {
      await new Promise((resolve) => serverModule.io.close(resolve));
    }
    await cleanup().catch((error) => {
      console.error("Stage 6B fixture cleanup failed:", error.message);
      process.exitCode = 1;
    });
    await mongoose.disconnect();
  });
