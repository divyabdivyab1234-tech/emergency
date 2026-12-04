const jwt = require("jsonwebtoken");

let warnedMissingJwtSecret = false;

const getJwtSecret = () => {
  if (process.env.JWT_SECRET) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable must be configured in production.");
  }
  if (!warnedMissingJwtSecret && process.env.NODE_ENV !== "test") {
    warnedMissingJwtSecret = true;
    console.warn(
      "⚠️  JWT_SECRET is not set in backend/.env. Using development fallback secret; configure JWT_SECRET before deployment."
    );
  }
  return "fallback_secret_key";
};

// Middleware to verify JWT token
const verifyToken = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided."
      });
    }

    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, getJwtSecret());

    req.user = decoded; // { id, role, email, name }
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token."
    });
  }
};

// Middleware to restrict access by role (e.g. 'admin', 'hospital')
const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden. This action requires one of the following roles: ${roles.join(", ")}`
      });
    }
    next();
  };
};

const verifyOptionalToken = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    next();
    return;
  }

  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Invalid authorization header."
    });
  }

  try {
    req.user = jwt.verify(authHeader.split(" ")[1], getJwtSecret());
    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token."
    });
  }
};

const requireRoleIfAuthenticated = (...roles) => (req, res, next) => {
  if (!req.user || roles.includes(req.user.role)) {
    next();
    return;
  }

  return res.status(403).json({
    success: false,
    message: `Forbidden. This action requires one of the following roles: ${roles.join(", ")}`
  });
};

module.exports = {
  getJwtSecret,
  verifyToken,
  verifyOptionalToken,
  requireRole,
  requireRoleIfAuthenticated,
  requireAdmin: requireRole("admin")
};
