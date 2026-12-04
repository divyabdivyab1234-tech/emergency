const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { notifyEmergencyContact } = require("./emergencyContactNotificationService");

const originalWebhookUrl = process.env.EMERGENCY_CONTACT_WEBHOOK_URL;
const originalFetch = global.fetch;

afterEach(() => {
  if (originalWebhookUrl === undefined) {
    delete process.env.EMERGENCY_CONTACT_WEBHOOK_URL;
  } else {
    process.env.EMERGENCY_CONTACT_WEBHOOK_URL = originalWebhookUrl;
  }
  global.fetch = originalFetch;
});

const makeEmergency = (familyPhone = "+1 555 123 4567") => ({
  reportId: "ER-test",
  incidentType: "Road Accident",
  severity: "High",
  description: "Vehicle collision",
  location: { address: "GPS location", lat: 12.9, lng: 77.5 },
  hospitalCandidates: [{ hospitalName: "Candidate Hospital" }],
  hospitalCandidateIndex: 0,
  hospitalConfirmationStatus: "awaiting_response",
  victimProfile: { familyPhone }
});

test("does not claim notification when no emergency contact is registered", async () => {
  delete process.env.EMERGENCY_CONTACT_WEBHOOK_URL;
  let fetchCalled = false;
  global.fetch = async () => {
    fetchCalled = true;
  };

  const result = await notifyEmergencyContact(makeEmergency(""));

  assert.deepEqual(result, { status: "not_provided", error: "" });
  assert.equal(fetchCalled, false);
});

test("reports an unconfigured notification endpoint instead of claiming delivery", async () => {
  delete process.env.EMERGENCY_CONTACT_WEBHOOK_URL;

  const result = await notifyEmergencyContact(makeEmergency());

  assert.deepEqual(result, { status: "not_configured", error: "" });
});

test("rejects notification endpoints that do not use HTTPS", async () => {
  process.env.EMERGENCY_CONTACT_WEBHOOK_URL = "http://notifications.example.test/sos";
  let fetchCalled = false;
  global.fetch = async () => {
    fetchCalled = true;
  };

  const result = await notifyEmergencyContact(makeEmergency());

  assert.equal(result.status, "failed");
  assert.match(result.error, /HTTPS/);
  assert.equal(fetchCalled, false);
});

test("submits contact notification with the pending hospital state", async () => {
  process.env.EMERGENCY_CONTACT_WEBHOOK_URL = "https://notifications.example.test/sos";
  let submittedPayload;
  global.fetch = async (_url, options) => {
    submittedPayload = JSON.parse(options.body);
    return { ok: true, status: 202 };
  };

  const result = await notifyEmergencyContact(makeEmergency());

  assert.deepEqual(result, { status: "submitted", error: "" });
  assert.equal(submittedPayload.event, "emergency.contact_notification");
  assert.equal(submittedPayload.recipient, "+1 555 123 4567");
  assert.equal(submittedPayload.emergency.hospital.status, "awaiting_response");
});

test("reports a rejected webhook response as failed", async () => {
  process.env.EMERGENCY_CONTACT_WEBHOOK_URL = "https://notifications.example.test/sos";
  global.fetch = async () => ({ ok: false, status: 503 });

  const result = await notifyEmergencyContact(makeEmergency());

  assert.equal(result.status, "failed");
  assert.match(result.error, /HTTP 503/);
});
