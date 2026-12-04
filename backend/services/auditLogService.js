const mongoose = require("mongoose");
const AuditLog = require("../models/AuditLog");

const recordAuditLog = async ({
  action,
  actorId = null,
  actorRole = "anonymous",
  targetType = "",
  targetId = "",
  emergencyId = null,
  details = {},
  ipAddress = ""
}) => {
  if (!action || mongoose.connection.readyState !== 1) {
    return null;
  }

  try {
    return await AuditLog.create({
      action,
      actorId: mongoose.Types.ObjectId.isValid(actorId) ? actorId : null,
      actorRole: actorRole || "anonymous",
      targetType,
      targetId: targetId ? String(targetId) : "",
      emergencyId: mongoose.Types.ObjectId.isValid(emergencyId) ? emergencyId : null,
      details,
      ipAddress: ipAddress ? String(ipAddress).slice(0, 64) : ""
    });
  } catch (error) {
    console.error(`Audit log write skipped (${action}):`, error.message);
    return null;
  }
};

module.exports = { recordAuditLog };
