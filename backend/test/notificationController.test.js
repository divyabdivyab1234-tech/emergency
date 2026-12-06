const test = require("node:test");
const assert = require("node:assert/strict");
const Emergency = require("../models/Emergency");
const EmergencyNotification = require("../models/EmergencyNotification");
const PoliceNotification = require("../models/PoliceNotification");
const { getPublicNotificationStatus } = require("../controllers/notificationController");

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

test("public status endpoint validates its capability ID and omits private fields", async (t) => {
  const originalEmergencyFind = Emergency.findOne;
  const originalNotificationFind = EmergencyNotification.find;
  const originalPoliceNotificationFind = PoliceNotification.findOne;
  t.after(() => {
    Emergency.findOne = originalEmergencyFind;
    EmergencyNotification.find = originalNotificationFind;
    PoliceNotification.findOne = originalPoliceNotificationFind;
  });

  const invalidResponse = createResponse();
  await getPublicNotificationStatus(
    { params: { reportId: "ER123" } },
    invalidResponse
  );
  assert.equal(invalidResponse.statusCode, 400);

  const reportId = "ER0123456789ABCDEF0123456789ABCDEF";
  const emergencyId = "507f1f77bcf86cd799439011";
  Emergency.findOne = () => ({
    select: async () => ({ _id: emergencyId, reportId })
  });
  EmergencyNotification.find = () => ({
    select: async () => [
      { recipientType: "hospital", status: "Sent", deliveryConfirmedAt: new Date() },
      {
        recipientType: "police",
        status: "Pending",
        stationDiscoveryStatus: "Succeeded",
        alertStatus: "New"
      }
    ]
  });
  PoliceNotification.findOne = () => ({
    select: async () => null
  });

  const response = createResponse();
  await getPublicNotificationStatus({ params: { reportId } }, response);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.notifications.hospital.deliveryStatus, "Sent");
  assert.deepEqual(response.body.notifications.police.deliveryStatus, "Pending");
  assert.equal(Object.hasOwn(response.body, "victimProfile"), false);
  assert.equal(Object.hasOwn(response.body, "witnessPhone"), false);
});
