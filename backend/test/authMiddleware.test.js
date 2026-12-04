const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const {
  requireRoleIfAuthenticated,
  verifyOptionalToken,
  verifyToken
} = require("../middleware/authMiddleware");

const invoke = (middleware, req) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  let continued = false;
  middleware(req, res, () => {
    continued = true;
  });
  return { req, res, continued };
};

test("optional token permits anonymous requests but rejects invalid credentials", () => {
  const anonymous = invoke(verifyOptionalToken, { headers: {} });
  assert.equal(anonymous.continued, true);
  assert.equal(anonymous.req.user, undefined);

  const invalid = invoke(verifyOptionalToken, {
    headers: { authorization: "Bearer not-a-token" }
  });
  assert.equal(invalid.res.statusCode, 401);
  assert.equal(invalid.continued, false);
});

test("optional role check permits anonymous SOS but rejects authenticated wrong roles", () => {
  const anonymous = invoke(requireRoleIfAuthenticated("witness"), {
    headers: {}
  });
  assert.equal(anonymous.continued, true);

  const forbidden = invoke(
    requireRoleIfAuthenticated("hospital"),
    { headers: {}, user: { role: "police" } }
  );
  assert.equal(forbidden.res.statusCode, 403);
  assert.equal(forbidden.continued, false);
});

test("required authentication rejects missing tokens and verifies valid roles", () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-only-secret";
  try {
    const missing = invoke(verifyToken, { headers: {} });
    assert.equal(missing.res.statusCode, 401);

    const token = jwt.sign(
      { id: "staff-id", role: "police" },
      process.env.JWT_SECRET
    );
    const authenticated = invoke(verifyOptionalToken, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(authenticated.continued, true);
    assert.equal(authenticated.req.user.role, "police");
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
