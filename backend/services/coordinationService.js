const crypto = require("crypto");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const Hospital = require("../models/Hospital");
const Ambulance = require("../models/Ambulance");
const AmbulanceRequest = require("../models/ambulanceRequest");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const EmergencyNotification = require("../models/EmergencyNotification");
const User = require("../models/User");
const TrackingLocation = require("../models/TrackingLocation");
const { haversineDistanceKm, estimateTravelMinutes, isCoordinate } = require("../utils/geospatial");
const { recordAuditLog } = require("./auditLogService");
const { getRouteWithEta } = require("./routingService");
const { isSimulationModeEnabled } = require("../utils/demoWorkflow");
const {
  rankEligibleHospitals,
  getHospitalCoords,
  getHospitalAssignmentFilter
} = require("./hospitalRankingService");

const pendingHospitalTimers = new Map();
const pendingAmbulanceTimers = new Map();

const getHospitalTimeoutMs = () => {
  const parsed = Number(process.env.HOSPITAL_ACCEPT_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 45000;
};

const getAmbulanceTimeoutMs = () => {
  const parsed = Number(process.env.AMBULANCE_DISPATCH_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 45000;
};

const clearHospitalTimer = (emergencyId) => {
  const key = String(emergencyId);
  const timer = pendingHospitalTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingHospitalTimers.delete(key);
  }
};

const clearAmbulanceTimer = (emergencyId) => {
  const key = String(emergencyId);
  const timer = pendingAmbulanceTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingAmbulanceTimers.delete(key);
  }
};

const emitToEmergencyRooms = (io, emergency, eventName, payload) => {
  if (!io || !emergency) return;
  if (emergency._id) {
    io.to(`emergency_${emergency._id}`).emit(eventName, payload);
  }
  if (emergency.reportId) {
    io.to(`report_${emergency.reportId}`).emit(eventName, payload);
  }
  io.to("admin_room").emit(eventName, payload);
};

const buildHospitalAlert = (emergency, hospitalId, notificationId, requestedBedType) => ({
  _id: String(emergency._id),
  id: String(emergency._id),
  reportId: emergency.reportId,
  incidentType: emergency.incidentType,
  severity: emergency.severity,
  status: emergency.status,
  description: emergency.description,
  location: emergency.location,
  createdAt: emergency.createdAt,
  timestamp: emergency.createdAt,
  notificationId: String(notificationId),
  targetHospitalId: String(hospitalId),
  requestedBedType,
  coordinationStatus: "Pending"
});


const reserveHospitalBedAtomically = async (hospitalId, bedType = "icu") => {
  const useIcu = bedType === "icu";
  const filter = {
    _id: hospitalId,
    status: "Online",
    ...(isSimulationModeEnabled()
      ? { availabilityMode: { $in: ["verified", "demo"] } }
      : { availabilityMode: "verified", isDemoData: { $ne: true } }),
    ...(useIcu ? { "icuBeds.available": { $gt: 0 } } : { "generalBeds.available": { $gt: 0 } })
  };
  const incUpdate = useIcu
    ? { "icuBeds.available": -1, "availability.icuBeds": -1 }
    : { "generalBeds.available": -1, "availability.traumaBeds": -1 };

  const executeAtomicUpdate = async (session = null) => {
    const options = { returnDocument: "after", ...(session ? { session } : {}) };
    const updated = await Hospital.findOneAndUpdate(filter, { $inc: incUpdate }, options);
    if (!updated) return null;

    const remainingTotal =
      Math.max(0, updated.icuBeds?.available ?? 0) +
      Math.max(0, updated.generalBeds?.available ?? 0);
    if (remainingTotal === 0 && updated.status !== "Full") {
      updated.status = "Full";
      updated.isAvailable = false;
      await updated.save(session ? { session } : undefined);
    }
    return updated;
  };

  if (mongoose.connection.readyState === 1 && typeof mongoose.startSession === "function") {
    let session = null;
    try {
      session = await mongoose.startSession();
      let txResult = null;
      await session.withTransaction(async () => {
        txResult = await executeAtomicUpdate(session);
      });
      return txResult;
    } catch (error) {
      // Standalone MongoDB instances do not support multi-document transactions; fall back to single-doc atomic findOneAndUpdate
      const msg = String(error?.message || "");
      if (
        !msg.includes("Transaction numbers are only allowed on a replica set") &&
        !msg.includes("sessions are not supported") &&
        !msg.includes("does not support transactions") &&
        !msg.includes("retryable writes")
      ) {
        throw error;
      }
    } finally {
      if (session) {
        await session.endSession().catch(() => {});
      }
    }
  }

  return executeAtomicUpdate(null);
};

const scheduleHospitalTimeout = (emergencyId, hospitalId, io) => {
  clearHospitalTimer(emergencyId);
  const timeoutMs = getHospitalTimeoutMs();
  const timer = setTimeout(() => {
    pendingHospitalTimers.delete(String(emergencyId));
    rejectEmergencyForHospital({
      hospitalId,
      emergencyIdOrReportId: emergencyId,
      reason: `Hospital did not respond within ${Math.round(timeoutMs / 1000)}s timeout`,
      user: { id: null, role: "system" },
      io,
      isTimeout: true
    }).catch((error) => {
      console.error("Hospital timeout failover error:", error.message);
    });
  }, timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  pendingHospitalTimers.set(String(emergencyId), timer);
};

const scheduleAmbulanceTimeout = (emergencyId, ambulanceId, io) => {
  clearAmbulanceTimer(emergencyId);
  const timeoutMs = getAmbulanceTimeoutMs();
  const timer = setTimeout(() => {
    pendingAmbulanceTimers.delete(String(emergencyId));
    rejectAmbulanceDispatch({
      ambulanceId,
      emergencyIdOrReportId: emergencyId,
      reason: `Ambulance did not acknowledge dispatch within ${Math.round(timeoutMs / 1000)}s`,
      user: { id: null, role: "system" },
      io,
      isTimeout: true
    }).catch((error) => {
      console.error("Ambulance timeout reassignment error:", error.message);
    });
  }, timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  pendingAmbulanceTimers.set(String(emergencyId), timer);
};

const findEmergencyByIdentifier = async (identifier) => {
  if (!identifier) return null;
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    return Emergency.findOne({ $or: [{ _id: identifier }, { reportId: identifier }] });
  }
  return Emergency.findOne({ reportId: String(identifier) });
};

const buildCoordinationSnapshot = (emergency, assignment) => ({
  emergencyId: emergency?._id?.toString() || null,
  reportId: emergency?.reportId || assignment?.reportId || null,
  status: emergency?.status || "pending",
  coordination: emergency?.coordination || {},
  assignedHospital: emergency?.assignedHospital || null,
  assignedAmbulance: emergency?.assignedAmbulance || null,
  hospitalStatus: assignment?.hospitalStatus || emergency?.coordination?.hospitalStatus,
  ambulanceStatus: assignment?.ambulanceStatus || emergency?.coordination?.ambulanceStatus,
  hospitalCandidates: assignment?.hospitalCandidates || [],
  ambulanceCandidates: assignment?.ambulanceCandidates || [],
  activityLog: assignment?.activityLog || []
});

const startAutomaticHospitalAllocation = async (emergency, io, { radiusKm = 50 } = {}) => {
  if (!emergency?._id) return null;

  const activeAssignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  if (
    activeAssignment &&
    ["Awaiting Acceptance", "Accepted"].includes(activeAssignment.hospitalStatus)
  ) {
    return buildCoordinationSnapshot(emergency, activeAssignment);
  }

  const hospitals = await Hospital.find(
    getHospitalAssignmentFilter(isSimulationModeEnabled())
  ).lean();
  const ranked = rankEligibleHospitals(emergency, hospitals, radiusKm);

  const assignment = await EmergencyAssignment.findOneAndUpdate(
    { emergencyId: emergency._id },
    {
      $setOnInsert: {
        emergencyId: emergency._id,
        reportId: emergency.reportId
      }
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  if (ranked.length === 0) {
    assignment.hospitalStatus = "Failed";
    assignment.currentHospitalId = null;
    assignment.hospitalCandidates = [];
    assignment.activityLog.push({
      stage: "hospital_allocation_failed",
      message: `No eligible hospital with required capacity found within ${radiusKm} km.`,
      actorRole: "system"
    });
    await assignment.save();

    const updatedEmergency = await Emergency.findByIdAndUpdate(
      emergency._id,
      {
        $set: {
          assignedHospital: null,
          "coordination.hospitalStatus": "Failed",
          "coordination.hospitalConfirmed": false,
          "coordination.overallStatus": "Escalation Required",
          "coordination.escalationReason":
            "No eligible registered hospital with required capacity could be allocated automatically."
        }
      },
      { returnDocument: "after" }
    );

    const payload = buildCoordinationSnapshot(updatedEmergency, assignment);
    emitToEmergencyRooms(io, updatedEmergency, "hospital:allocation-failed", payload);
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", payload);
    return payload;
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + getHospitalTimeoutMs());
  const firstCandidate = ranked[0];

  assignment.hospitalStatus = "Awaiting Acceptance";
  assignment.currentHospitalId = firstCandidate.hospitalId;
  assignment.reservedBedType = firstCandidate.requestedBedType;
  assignment.bedReserved = false;
  assignment.hospitalCandidates = ranked.map((entry, idx) => ({
    hospitalId: entry.hospitalId,
    hospitalName: entry.hospitalName,
    distanceKm: entry.distanceKm,
    emergencyScore: entry.emergencyScore,
    requestedBedType: entry.requestedBedType,
    status: idx === 0 ? "Awaiting Acceptance" : "Queued",
    notifiedAt: idx === 0 ? now : null,
    expiresAt: idx === 0 ? expiresAt : null,
    reason: entry.selectionReason
  }));
  assignment.activityLog.push({
    stage: "hospital_selected",
    message: `Auto-selected ${firstCandidate.hospitalName} (${firstCandidate.selectionReason}). Awaiting hospital confirmation.`,
    actorRole: "system"
  });
  await assignment.save();

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        assignedHospital: firstCandidate.hospitalId,
        "coordination.hospitalStatus": "Awaiting Acceptance",
        "coordination.hospitalConfirmed": false,
        "coordination.reservedBedType": firstCandidate.requestedBedType,
        "coordination.selectionReason": firstCandidate.selectionReason,
        "coordination.selectedHospitalDistanceKm": firstCandidate.distanceKm,
        "coordination.overallStatus": "Coordinating"
      }
    },
    { returnDocument: "after" }
  ).populate("assignedHospital", "name phone location icuBeds generalBeds status");

  scheduleHospitalTimeout(emergency._id, firstCandidate.hospitalId, io);

  const hospitalRequestNotification = await EmergencyNotification.findOneAndUpdate(
    { emergencyId: emergency._id, recipientType: "hospital" },
    {
      $set: {
        status: "Sent",
        alertStatus: "Request Sent",
        deliveryConfirmedAt: null,
        failureReason: ""
      },
      $push: {
        statusHistory: [{
          status: "Request Sent",
          changedBy: null,
          changedAt: now
        }]
      }
    },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  ).catch((error) => {
    console.error("Could not persist hospital request notification:", error.message);
  });

  const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
  if (io) {
    io.to(`hospital_${firstCandidate.hospitalId}`).emit("hospital:auto-assigned", {
      ...snapshot,
      targetHospitalId: String(firstCandidate.hospitalId),
      targetHospitalName: firstCandidate.hospitalName,
      requestedBedType: firstCandidate.requestedBedType,
      selectionReason: firstCandidate.selectionReason,
      distanceKm: firstCandidate.distanceKm
    });
    if (hospitalRequestNotification?._id) {
      io.to(`hospital_${firstCandidate.hospitalId}`).emit(
        "new_sos_alert",
        buildHospitalAlert(
          updatedEmergency,
          firstCandidate.hospitalId,
          hospitalRequestNotification._id,
          firstCandidate.requestedBedType
        )
      );
    }
    emitToEmergencyRooms(io, updatedEmergency, "hospital:auto-assigned", snapshot);
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
  }

  return snapshot;
};

const acceptEmergencyForHospital = async ({
  hospitalId,
  emergencyIdOrReportId,
  bedType,
  user,
  io,
  ambulanceId = null,
  autoDispatchAmbulance = false
}) => {
  const emergency = await findEmergencyByIdentifier(emergencyIdOrReportId);
  if (!emergency) {
    const err = new Error("Emergency not found.");
    err.status = 404;
    throw err;
  }

  let assignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  if (
    user?.role === "hospital" &&
    (!assignment?.currentHospitalId ||
      String(assignment.currentHospitalId) !== String(hospitalId))
  ) {
    const err = new Error("This hospital is not assigned to the emergency.");
    err.status = 403;
    throw err;
  }
  if (assignment?.bedReserved || emergency.coordination?.hospitalConfirmed) {
    const err = new Error("A hospital bed has already been confirmed for this emergency.");
    err.status = 409;
    throw err;
  }

  const chosenBedType =
    bedType ||
    assignment?.reservedBedType ||
    (emergency.severity === "Critical" || emergency.severity === "Severe" ? "icu" : "general");
  if (
    assignment?.reservedBedType &&
    assignment.reservedBedType !== chosenBedType
  ) {
    const err = new Error("The confirmed bed type must match the automatically selected requirement.");
    err.status = 409;
    throw err;
  }

  const updatedHospital = await reserveHospitalBedAtomically(hospitalId, chosenBedType);
  if (!updatedHospital) {
    const existingHospital = await Hospital.findById(hospitalId);
    const err = new Error(
      !existingHospital
        ? "Hospital not found."
        : `No ${chosenBedType === "icu" ? "ICU" : "general"} beds available at ${existingHospital.name}.`
    );
    err.status = !existingHospital ? 404 : 409;
    throw err;
  }

  clearHospitalTimer(emergency._id);
  const now = new Date();

  if (!assignment) {
    assignment = new EmergencyAssignment({
      emergencyId: emergency._id,
      reportId: emergency.reportId,
      hospitalCandidates: [
        {
          hospitalId: updatedHospital._id,
          hospitalName: updatedHospital.name,
          requestedBedType: chosenBedType,
          status: "Accepted",
          notifiedAt: now,
          respondedAt: now,
          respondedBy: user?.id || null
        }
      ]
    });
  } else {
    let matchedCandidate = false;
    assignment.hospitalCandidates = assignment.hospitalCandidates.map((cand) => {
      if (String(cand.hospitalId) === String(updatedHospital._id)) {
        matchedCandidate = true;
        return {
          ...cand.toObject(),
          status: "Accepted",
          requestedBedType: chosenBedType,
          respondedAt: now,
          respondedBy: user?.id || null
        };
      }
      return cand;
    });
    if (!matchedCandidate) {
      assignment.hospitalCandidates.push({
        hospitalId: updatedHospital._id,
        hospitalName: updatedHospital.name,
        requestedBedType: chosenBedType,
        status: "Accepted",
        notifiedAt: now,
        respondedAt: now,
        respondedBy: user?.id || null
      });
    }
  }

  assignment.hospitalStatus = "Accepted";
  assignment.currentHospitalId = updatedHospital._id;
  assignment.reservedBedType = chosenBedType;
  assignment.bedReserved = true;
  assignment.activityLog.push({
    stage: "hospital_accepted",
    message: `${updatedHospital.name} accepted the emergency and reserved a ${chosenBedType.toUpperCase()} bed.`,
    actorRole: user?.role || "hospital"
  });
  await assignment.save();

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        assignedHospital: updatedHospital._id,
        status: emergency.status === "pending" ? "assigned" : emergency.status,
        "coordination.hospitalStatus": "Accepted",
        "coordination.hospitalConfirmed": true,
        "coordination.reservedBedType": chosenBedType,
        "coordination.bedReservedAt": now,
        "coordination.hospitalAcceptedAt": now,
        "coordination.overallStatus":
          emergency.coordination?.ambulanceConfirmed ? "Ambulance Dispatched" : "Hospital Assigned"
      }
    },
    { returnDocument: "after" }
  )
    .populate("assignedHospital", "name phone location icuBeds generalBeds status")
    .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");

  const hospitalRequestNotification = await EmergencyNotification.findOneAndUpdate(
    { emergencyId: emergency._id, recipientType: "hospital" },
    {
      $set: {
        status: "Sent",
        alertStatus: "Bed Confirmed",
        acknowledgedBy: user?.id || null,
        acknowledgedAt: now,
        deliveryConfirmedBy: user?.id || null,
        deliveryConfirmedAt: now
      },
      $push: {
        statusHistory: [{
          status: "Bed Confirmed",
          changedBy: user?.id || null,
          changedAt: now
        }]
      }
    }
  ).catch(() => {});

  await recordAuditLog({
    action: "HOSPITAL_BED_RESERVED",
    actorId: user?.id || null,
    actorRole: user?.role || "hospital",
    targetType: "Hospital",
    targetId: String(updatedHospital._id),
    emergencyId: emergency._id,
    details: { bedType: chosenBedType, reportId: emergency.reportId }
  });

  let ambulanceDispatchResult = null;
  if (autoDispatchAmbulance || ambulanceId || updatedEmergency.coordination?.ambulanceRequested) {
    ambulanceDispatchResult = await requestAndAssignAmbulance({
      emergencyIdOrReportId: emergency._id,
      preferredAmbulanceId: ambulanceId,
      user,
      io,
      autoConfirmForLegacy: Boolean(ambulanceId && autoDispatchAmbulance)
    }).catch((err) => {
      console.warn("Ambulance dispatch after hospital acceptance:", err.message);
      return null;
    });
  }

  const finalEmergency = await Emergency.findById(emergency._id)
    .populate("assignedHospital", "name phone location icuBeds generalBeds status")
    .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");
  const finalAssignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  const snapshot = buildCoordinationSnapshot(finalEmergency, finalAssignment);

  if (io) {
    io.to(`hospital_${updatedHospital._id}`).emit("hospital_beds_updated", {
      hospitalId: updatedHospital._id,
      name: updatedHospital.name,
      icuBeds: updatedHospital.icuBeds,
      generalBeds: updatedHospital.generalBeds,
      availability: updatedHospital.availability,
      status: updatedHospital.status,
      updatedAt: now.toISOString()
    });
    io.to("admin_room").emit("hospital_beds_updated", {
      hospitalId: updatedHospital._id,
      name: updatedHospital.name,
      icuBeds: updatedHospital.icuBeds,
      generalBeds: updatedHospital.generalBeds,
      status: updatedHospital.status,
      updatedAt: now.toISOString()
    });

    io.to(`hospital_${updatedHospital._id}`).emit("hospital:accepted", snapshot);
    emitToEmergencyRooms(io, finalEmergency, "hospital:accepted", snapshot);
    emitToEmergencyRooms(io, finalEmergency, "emergency:updated", finalEmergency);
    emitToEmergencyRooms(io, finalEmergency, "coordination:updated", snapshot);
    emitToEmergencyRooms(io, finalEmergency, "emergency_status_updated", {
      emergencyId: finalEmergency._id.toString(),
      status: finalEmergency.status,
      hospitalId: updatedHospital._id,
      hospitalName: updatedHospital.name,
      bedReserved: chosenBedType.toUpperCase(),
      timestamp: now.toISOString()
    });
  }

  return {
    hospital: updatedHospital,
    emergency: finalEmergency,
    assignment: finalAssignment,
    ambulanceDispatch: ambulanceDispatchResult
  };
};

const rejectEmergencyForHospital = async ({
  hospitalId,
  emergencyIdOrReportId,
  reason = "Hospital capacity or specialist unavailable",
  user,
  io,
  isTimeout = false
}) => {
  const emergency = await findEmergencyByIdentifier(emergencyIdOrReportId);
  if (!emergency) {
    const err = new Error("Emergency not found.");
    err.status = 404;
    throw err;
  }

  const assignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  if (!assignment) {
    const err = new Error("Emergency assignment record not found.");
    err.status = 404;
    throw err;
  }

  if (assignment.bedReserved || emergency.coordination?.hospitalConfirmed) {
    const err = new Error("Cannot reject after a hospital bed reservation is confirmed.");
    err.status = 409;
    throw err;
  }

  clearHospitalTimer(emergency._id);
  const now = new Date();
  const hospitalRequestNotification = await EmergencyNotification.findOneAndUpdate(
    { emergencyId: emergency._id, recipientType: "hospital" },
    {
      $set: {
        status: "Sent",
        alertStatus: "Rejected",
        statusUpdatedBy: user?.id || null,
        statusUpdatedAt: now,
        failureReason: reason
      },
      $push: {
        statusHistory: [{
          status: "Rejected",
          changedBy: user?.id || null,
          changedAt: now
        }]
      }
    },
    { returnDocument: "after" }
  ).catch((error) => {
    console.error("Could not persist hospital rejection:", error.message);
  });
  const rejectedHospitalId = String(hospitalId || assignment.currentHospitalId || "");
  if (
    assignment.currentHospitalId &&
    rejectedHospitalId !== String(assignment.currentHospitalId)
  ) {
    const err = new Error("This hospital is not the active hospital candidate.");
    err.status = 409;
    throw err;
  }

  let rejectedHospitalName = "Selected hospital";
  assignment.hospitalCandidates = assignment.hospitalCandidates.map((cand) => {
    if (String(cand.hospitalId) === rejectedHospitalId) {
      rejectedHospitalName = cand.hospitalName || rejectedHospitalName;
      return {
        ...cand.toObject(),
        status: isTimeout ? "Timed Out" : "Rejected",
        respondedAt: now,
        respondedBy: user?.id || null,
        reason
      };
    }
    return cand;
  });

  assignment.activityLog.push({
    stage: isTimeout ? "hospital_timed_out" : "hospital_rejected",
    message: `${rejectedHospitalName} ${isTimeout ? "timed out" : "rejected"}: ${reason}`,
    actorRole: user?.role || "hospital"
  });

  await recordAuditLog({
    action: isTimeout ? "HOSPITAL_TIMED_OUT" : "HOSPITAL_REJECTED",
    actorId: user?.id || null,
    actorRole: user?.role || "hospital",
    targetType: "Hospital",
    targetId: rejectedHospitalId,
    emergencyId: emergency._id,
    details: { reason }
  });

  // Find next queued candidate whose hospital is still online and has required capacity
  let nextCandidate = null;
  for (const cand of assignment.hospitalCandidates) {
    if (cand.status !== "Queued") continue;
    const hospitalDoc = await Hospital.findById(cand.hospitalId).lean();
    if (!hospitalDoc || hospitalDoc.status === "Offline" || hospitalDoc.status === "Full") {
      cand.status = "Unavailable";
      cand.reason = "Hospital went offline or full before assignment";
      continue;
    }
    if (
      !isSimulationModeEnabled() &&
      (hospitalDoc.isDemoData || hospitalDoc.availabilityMode === "demo")
    ) {
      cand.status = "Unavailable";
      cand.reason = "Simulated hospital records are disabled outside Simulation Mode";
      continue;
    }
    const bedCount =
      cand.requestedBedType === "icu"
        ? hospitalDoc.icuBeds?.available ?? 0
        : hospitalDoc.generalBeds?.available ?? 0;
    if (
      hospitalDoc.availabilityMode === "verified" &&
      bedCount <= 0
    ) {
      cand.status = "Unavailable";
      cand.reason = "Required beds are no longer available";
      continue;
    }

    cand.status = "Awaiting Acceptance";
    cand.notifiedAt = now;
    cand.expiresAt = new Date(now.getTime() + getHospitalTimeoutMs());
    nextCandidate = cand;
    break;
  }

  if (nextCandidate) {
    assignment.hospitalStatus = "Awaiting Acceptance";
    assignment.currentHospitalId = nextCandidate.hospitalId;
    assignment.reservedBedType = nextCandidate.requestedBedType;
    assignment.activityLog.push({
      stage: "hospital_failover_selected",
      message: `Failover auto-selected ${nextCandidate.hospitalName} (${nextCandidate.reason || "Next ranked hospital"}).`,
      actorRole: "system"
    });
    await assignment.save();

    await EmergencyNotification.findOneAndUpdate(
      { emergencyId: emergency._id, recipientType: "hospital" },
      {
        $set: {
          status: "Sent",
          alertStatus: "Request Sent",
          statusUpdatedBy: null,
          statusUpdatedAt: now,
          failureReason: ""
        },
        $push: {
          statusHistory: [{
            status: "Request Sent",
            changedBy: null,
            changedAt: now
          }]
        }
      },
      { returnDocument: "after" }
    ).catch((error) => {
      console.error("Could not persist fallback hospital notification:", error.message);
    });

    const updatedEmergency = await Emergency.findByIdAndUpdate(
      emergency._id,
      {
        $set: {
          assignedHospital: nextCandidate.hospitalId,
          "coordination.hospitalStatus": "Awaiting Acceptance",
          "coordination.hospitalConfirmed": false,
          "coordination.reservedBedType": nextCandidate.requestedBedType,
          "coordination.selectionReason": nextCandidate.reason || "",
          "coordination.selectedHospitalDistanceKm": nextCandidate.distanceKm
        }
      },
      { returnDocument: "after" }
    ).populate("assignedHospital", "name phone location icuBeds generalBeds status");

    scheduleHospitalTimeout(emergency._id, nextCandidate.hospitalId, io);

    const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
    if (io) {
      io.to(`hospital_${rejectedHospitalId}`).emit("hospital:rejected", { ...snapshot, rejectedHospitalId, reason });
      io.to(`hospital_${nextCandidate.hospitalId}`).emit("hospital:auto-assigned", {
        ...snapshot,
        targetHospitalId: String(nextCandidate.hospitalId),
        targetHospitalName: nextCandidate.hospitalName,
        requestedBedType: nextCandidate.requestedBedType
      });
      if (hospitalRequestNotification?._id) {
        io.to(`hospital_${nextCandidate.hospitalId}`).emit(
          "new_sos_alert",
          buildHospitalAlert(
            updatedEmergency,
            nextCandidate.hospitalId,
            hospitalRequestNotification._id,
            nextCandidate.requestedBedType
          )
        );
      }
      emitToEmergencyRooms(io, updatedEmergency, "hospital:rejected", { ...snapshot, rejectedHospitalId, reason });
      emitToEmergencyRooms(io, updatedEmergency, "hospital:auto-assigned", snapshot);
      emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
    }

    return { emergency: updatedEmergency, assignment, nextHospital: nextCandidate };
  }

  // No remaining eligible hospitals
  assignment.hospitalStatus = "Failed";
  assignment.currentHospitalId = null;
  assignment.activityLog.push({
    stage: "hospital_allocation_failed",
    message: "All eligible hospitals rejected or timed out. Manual escalation required.",
    actorRole: "system"
  });
  await assignment.save();

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        assignedHospital: null,
        "coordination.hospitalStatus": "Failed",
        "coordination.hospitalConfirmed": false,
        "coordination.overallStatus": "Escalation Required",
        "coordination.escalationReason":
          "All eligible hospitals rejected or timed out. Please call 112 or review nearby facilities."
      }
    },
    { returnDocument: "after" }
  );

  const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
  if (io) {
    emitToEmergencyRooms(io, updatedEmergency, "hospital:allocation-failed", snapshot);
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
  }

  return { emergency: updatedEmergency, assignment, nextHospital: null };
};

const requestAndAssignAmbulance = async ({
  emergencyIdOrReportId,
  preferredAmbulanceId = null,
  user = null,
  io = null,
  autoConfirmForLegacy = false
}) => {
  const emergency = await findEmergencyByIdentifier(emergencyIdOrReportId);
  if (!emergency) {
    const err = new Error("Emergency not found.");
    err.status = 404;
    throw err;
  }
  if (!emergency.assignedHospital) {
    const err = new Error(
      "An ambulance can only be requested after a hospital has been selected automatically."
    );
    err.status = 409;
    throw err;
  }

  const activeRequest = await AmbulanceRequest.findOne({
    emergencyId: emergency._id,
    status: {
      $nin: ["COMPLETED", "REJECTED", "FAILED"]
    }
  }).sort({ createdAt: -1 });
  if (activeRequest) {
    const acceptedStatuses = new Set([
      "ASSIGNED",
      "EN_ROUTE",
      "ARRIVED_AT_INCIDENT",
      "PATIENT_PICKED_UP",
      "EN_ROUTE_TO_HOSPITAL",
      "ARRIVED_AT_HOSPITAL",
      "ARRIVED",
      "COMPLETED"
    ]);
    let publicRequest = activeRequest;
    if (user?.role === "witness") {
      publicRequest = activeRequest.toObject();
      if (!acceptedStatuses.has(activeRequest.status)) {
        delete publicRequest.ambulanceId;
        delete publicRequest.assignedAmbulanceDocId;
        delete publicRequest.vehicleNumber;
        delete publicRequest.ambulanceType;
        delete publicRequest.driverName;
        delete publicRequest.driverPhone;
        delete publicRequest.currentLatitude;
        delete publicRequest.currentLongitude;
        delete publicRequest.lastUpdated;
      }
    }
    const assignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id }).lean();
    return {
      duplicate: true,
      emergency,
      assignment,
      request: publicRequest,
      ambulance:
        acceptedStatuses.has(activeRequest.status) && emergency.assignedAmbulance
          ? await Ambulance.findById(emergency.assignedAmbulance)
          : null
    };
  }

  const assignment = await EmergencyAssignment.findOneAndUpdate(
    { emergencyId: emergency._id },
    {
      $setOnInsert: {
        emergencyId: emergency._id,
        reportId: emergency.reportId
      }
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  // Prevent duplicate active ambulance assignment
  if (
    emergency.assignedAmbulance &&
    ["Dispatch Requested", "Assigned", "En Route", "Arrived at Incident", "Patient Picked Up", "En Route to Hospital", "Arrived at Hospital"].includes(
      assignment.ambulanceStatus
    )
  ) {
    const existingReq = await AmbulanceRequest.findOne({
      emergencyId: emergency._id,
      status: { $nin: ["REJECTED", "FAILED", "COMPLETED"] }
    }).sort({ createdAt: -1 });
    return {
      duplicate: true,
      emergency,
      assignment,
      request: existingReq,
      ambulance: await Ambulance.findById(emergency.assignedAmbulance)
    };
  }

  const emergencyLat = Number(emergency.location?.lat);
  const emergencyLng = Number(emergency.location?.lng);

  const foundUnits = await Ambulance.find({
    status: "Available",
    ...(isSimulationModeEnabled()
      ? {}
      : { isDemoData: { $ne: true }, isSimulated: { $ne: true } }),
    $or: [{ currentEmergency: null }, { currentEmergency: { $exists: false } }]
  }).lean();

  const now = new Date();
  const rankedUnits = foundUnits
    .map((unit) => {
      const isSimulationUnit = unit.isSimulated === true || unit.isDemoData === true;
      if (!isSimulationModeEnabled() && isSimulationUnit) {
        return null;
      }
      const uLat = Number(unit.currentLocation?.lat);
      const uLng = Number(unit.currentLocation?.lng);
      const hasValidCoords =
        unit.currentLocation?.lat != null &&
        unit.currentLocation?.lng != null &&
        isCoordinate(uLat, -90, 90) &&
        isCoordinate(uLng, -180, 180);
      const distanceKm = hasValidCoords
        ? Math.round(haversineDistanceKm(emergencyLat, emergencyLng, uLat, uLng) * 10) / 10
        : null;
      if (hasValidCoords && distanceKm > 200) {
        return null;
      }
      const isPreferred =
        preferredAmbulanceId &&
        (String(unit._id) === String(preferredAmbulanceId) ||
          unit.vehicleNumber === String(preferredAmbulanceId));
      return {
        unit,
        hasValidCoords,
        distanceKm,
        isPreferred: Boolean(isPreferred),
        estimatedArrivalMinutes: distanceKm != null ? estimateTravelMinutes(distanceKm, 38) : null
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (Number(b.isPreferred) !== Number(a.isPreferred)) {
        return Number(b.isPreferred) - Number(a.isPreferred);
      }
      if (a.hasValidCoords !== b.hasValidCoords) {
        return a.hasValidCoords ? -1 : 1;
      }
      return (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY);
    });

  let claimedAmbulance = null;
  let claimedEntry = null;

  for (const entry of rankedUnits) {
    const claimed = await Ambulance.findOneAndUpdate(
      {
        _id: entry.unit._id,
        status: "Available",
        ...(isSimulationModeEnabled()
          ? {}
          : { isDemoData: { $ne: true }, isSimulated: { $ne: true } }),
        $or: [{ currentEmergency: null }, { currentEmergency: { $exists: false } }]
      },
      {
        $set: {
          status: autoConfirmForLegacy ? "EnRoute" : "Dispatched",
          currentEmergency: emergency._id
        }
      },
      { returnDocument: "after" }
    );
    if (claimed) {
      claimedAmbulance = claimed;
      claimedEntry = entry;
      break;
    }
  }

  if (!claimedAmbulance) {
    assignment.ambulanceStatus = "Failed";
    assignment.currentAmbulanceId = null;
    assignment.activityLog.push({
      stage: "ambulance_unavailable",
      message: "No available registered ambulance could be assigned right now.",
      actorRole: user?.role || "system"
    });
    await assignment.save();

    const updatedEmergency = await Emergency.findByIdAndUpdate(
      emergency._id,
      {
        $set: {
          "coordination.ambulanceRequested": true,
          "coordination.ambulanceConfirmed": false,
          "coordination.ambulanceStatus": "Failed"
        }
      },
      { returnDocument: "after" }
    );

    const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
    return {
      emergency: updatedEmergency,
      assignment,
      ambulance: null,
      request: null
    };
  }

  const hospitalDoc = emergency.assignedHospital
    ? await Hospital.findById(emergency.assignedHospital).lean()
    : null;
  const hospitalCoords = hospitalDoc ? getHospitalCoords(hospitalDoc) : null;
  const ambulanceCoords = getHospitalCoords({
    location: {
      lat: claimedAmbulance.currentLocation?.lat,
      lng: claimedAmbulance.currentLocation?.lng
    }
  });
  const routeInfo = ambulanceCoords
    ? await getRouteWithEta(
        ambulanceCoords.lat,
        ambulanceCoords.lng,
        emergencyLat,
        emergencyLng
      ).catch(() => null)
    : null;

  const expiresAt = new Date(now.getTime() + getAmbulanceTimeoutMs());
  const nextStatus = autoConfirmForLegacy ? "Assigned" : "Dispatch Requested";

  assignment.ambulanceStatus = nextStatus;
  assignment.currentAmbulanceId = claimedAmbulance._id;
  assignment.ambulanceCandidates = rankedUnits.map((entry) => ({
    ambulanceId: entry.unit._id,
    vehicleNumber: entry.unit.vehicleNumber,
    distanceKm: entry.distanceKm,
    estimatedArrivalMinutes: entry.estimatedArrivalMinutes,
    status:
      String(entry.unit._id) === String(claimedAmbulance._id)
        ? autoConfirmForLegacy
          ? "Accepted"
          : "Dispatch Requested"
        : "Queued",
    requestedAt: String(entry.unit._id) === String(claimedAmbulance._id) ? now : null,
    expiresAt: String(entry.unit._id) === String(claimedAmbulance._id) ? expiresAt : null
  }));
  assignment.activityLog.push({
    stage: "ambulance_dispatch_requested",
    message: `Assigned nearest eligible ambulance ${claimedAmbulance.vehicleNumber} (${claimedEntry.distanceKm} km away).`,
    actorRole: user?.role || "system"
  });
  await assignment.save();

  const requestId = `AR${crypto.randomBytes(16).toString("hex").toUpperCase()}`;
  const reqDoc = await AmbulanceRequest.create({
    requestId,
    reportId: emergency.reportId,
    emergencyId: emergency._id,
    hospitalId: hospitalDoc ? String(hospitalDoc._id) : "pending_hospital",
    hospitalName: hospitalDoc?.name || "Awaiting hospital confirmation",
    hospitalAddress: hospitalDoc?.address || hospitalDoc?.location?.address || "",
    hospitalLatitude: hospitalCoords?.lat ?? null,
    hospitalLongitude: hospitalCoords?.lng ?? null,
    accidentLatitude: emergencyLat,
    accidentLongitude: emergencyLng,
    ambulanceId: claimedAmbulance.vehicleNumber,
    assignedAmbulanceDocId: claimedAmbulance._id,
    vehicleNumber: claimedAmbulance.vehicleNumber,
    ambulanceType: claimedAmbulance.ambulanceType || "Basic Life Support (BLS)",
    driverName: claimedAmbulance.driverName || "",
    driverPhone: claimedAmbulance.driverPhone || "",
    status: autoConfirmForLegacy ? "EN_ROUTE" : "DISPATCH_REQUESTED",
    currentLatitude: claimedAmbulance.currentLocation?.lat ?? null,
    currentLongitude: claimedAmbulance.currentLocation?.lng ?? null,
    isSimulatedLocation: Boolean(claimedAmbulance.isSimulated || claimedAmbulance.isDemoData),
    lastUpdated: claimedAmbulance.lastLocationUpdate || null,
    etaMinutes: routeInfo?.durationMinutes ?? claimedEntry.estimatedArrivalMinutes ?? null,
    distanceKm: routeInfo?.distanceKm ?? claimedEntry.distanceKm ?? null,
    isEtaApproximate: routeInfo?.isApproximate ?? true
  });

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        ...(autoConfirmForLegacy ? { assignedAmbulance: claimedAmbulance._id } : {}),
        status: autoConfirmForLegacy ? "en_route" : emergency.status,
        "coordination.ambulanceRequested": true,
        "coordination.ambulanceConfirmed": autoConfirmForLegacy,
        "coordination.ambulanceStatus": nextStatus,
        "coordination.overallStatus": "Ambulance Dispatched"
      }
    },
    { returnDocument: "after" }
  )
    .populate("assignedHospital", "name phone location icuBeds generalBeds status")
    .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status lastLocationUpdate");

  if (!autoConfirmForLegacy) {
    scheduleAmbulanceTimeout(emergency._id, claimedAmbulance._id, io);
  }

  await recordAuditLog({
    action: "AMBULANCE_DISPATCH_REQUESTED",
    actorId: user?.id || null,
    actorRole: user?.role || "system",
    targetType: "Ambulance",
    targetId: String(claimedAmbulance._id),
    emergencyId: emergency._id,
    details: { vehicleNumber: claimedAmbulance.vehicleNumber, distanceKm: claimedEntry.distanceKm }
  });

  const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
  if (io) {
    io.to(`ambulance_${claimedAmbulance._id}`).emit("ambulance:dispatch", {
      ...snapshot,
      request: reqDoc,
      targetAmbulanceId: String(claimedAmbulance._id),
      vehicleNumber: claimedAmbulance.vehicleNumber
    });
    io.to(`ambulance_${claimedAmbulance._id}`).emit("ambulance:request:created", reqDoc);
    if (hospitalDoc?._id) {
      io.to(`hospital_${hospitalDoc._id}`).emit("ambulance:request:created", reqDoc);
    }
    const citizenRequest = {
      requestId: reqDoc.requestId,
      reportId: reqDoc.reportId,
      status: reqDoc.status,
      accidentLatitude: reqDoc.accidentLatitude,
      accidentLongitude: reqDoc.accidentLongitude,
      hospitalName: reqDoc.hospitalName,
      hospitalAddress: reqDoc.hospitalAddress,
      hospitalLatitude: reqDoc.hospitalLatitude,
      hospitalLongitude: reqDoc.hospitalLongitude,
      distanceKm: reqDoc.distanceKm,
      etaMinutes: reqDoc.etaMinutes,
      isEtaApproximate: reqDoc.isEtaApproximate
    };
    emitToEmergencyRooms(io, updatedEmergency, "ambulance:dispatch", { ...snapshot, request: citizenRequest });
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
  }

  return {
    emergency: updatedEmergency,
    assignment,
    ambulance: claimedAmbulance,
    request: reqDoc
  };
};

const acceptAmbulanceDispatch = async ({
  ambulanceId,
  emergencyIdOrReportId,
  user,
  io
}) => {
  const emergency = await findEmergencyByIdentifier(emergencyIdOrReportId);
  if (!emergency) {
    const err = new Error("Emergency not found.");
    err.status = 404;
    throw err;
  }

  const activeRequest = await AmbulanceRequest.findOne({
    emergencyId: emergency._id,
    status: { $nin: ["COMPLETED", "REJECTED", "FAILED"] }
  }).sort({ createdAt: -1 });
  if (!activeRequest) {
    const err = new Error("No active ambulance dispatch request exists for this emergency.");
    err.status = 409;
    throw err;
  }
  if (["ASSIGNED", "EN_ROUTE", "ARRIVED_AT_INCIDENT", "PATIENT_PICKED_UP", "EN_ROUTE_TO_HOSPITAL", "ARRIVED_AT_HOSPITAL", "ARRIVED", "COMPLETED"].includes(activeRequest.status)) {
    const err = new Error("This ambulance dispatch has already been accepted.");
    err.status = 409;
    throw err;
  }

  const assignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  const ambDoc = mongoose.Types.ObjectId.isValid(ambulanceId)
    ? await Ambulance.findById(ambulanceId)
    : await Ambulance.findOne({ vehicleNumber: ambulanceId });

  if (!ambDoc) {
    const err = new Error("Ambulance unit not found.");
    err.status = 404;
    throw err;
  }
  if (!isSimulationModeEnabled() && (ambDoc.isDemoData || ambDoc.isSimulated)) {
    const err = new Error("Simulated ambulance units are only available in Simulation Mode.");
    err.status = 403;
    throw err;
  }
  if (String(activeRequest.assignedAmbulanceDocId || "") !== String(ambDoc._id)) {
    const err = new Error("This ambulance is not the unit assigned to the active dispatch.");
    err.status = 403;
    throw err;
  }
  if (user?.role === "ambulance") {
    const assignedStaff = await User.exists({
      _id: user.id,
      role: "ambulance",
      assignedAmbulance: ambDoc._id
    });
    if (!assignedStaff) {
      const err = new Error("This ambulance is not assigned to your account.");
      err.status = 403;
      throw err;
    }
  }

  // Prevent conflicting assignment if ambulance is actively assigned to a different emergency
  if (
    ambDoc.currentEmergency &&
    String(ambDoc.currentEmergency) !== String(emergency._id) &&
    ambDoc.status !== "Available"
  ) {
    const err = new Error("This ambulance is already assigned to another active emergency.");
    err.status = 409;
    throw err;
  }

  clearAmbulanceTimer(emergency._id);
  const now = new Date();

  ambDoc.status = "Dispatched";
  ambDoc.currentEmergency = emergency._id;
  await ambDoc.save();

  let routeInfo = null;
  if (
    isCoordinate(ambDoc.currentLocation?.lat, -90, 90) &&
    isCoordinate(ambDoc.currentLocation?.lng, -180, 180)
  ) {
    routeInfo = await getRouteWithEta(
      ambDoc.currentLocation.lat,
      ambDoc.currentLocation.lng,
      emergency.location.lat,
      emergency.location.lng
    ).catch(() => null);
  }

  const hospitalDoc = emergency.assignedHospital
    ? await Hospital.findById(emergency.assignedHospital).lean()
    : null;
  const hospitalCoords = hospitalDoc ? getHospitalCoords(hospitalDoc) : null;

  const reqDoc = await AmbulanceRequest.findOneAndUpdate(
    { emergencyId: emergency._id, status: { $nin: ["COMPLETED", "REJECTED"] } },
    {
      $set: {
        status: "ASSIGNED",
        ambulanceId: ambDoc.vehicleNumber,
        assignedAmbulanceDocId: ambDoc._id,
        vehicleNumber: ambDoc.vehicleNumber,
        ambulanceType: ambDoc.ambulanceType || "Basic Life Support (BLS)",
        driverName: ambDoc.driverName || "",
        driverPhone: ambDoc.driverPhone || "",
        ...(hospitalDoc
          ? {
              hospitalId: String(hospitalDoc._id),
              hospitalName: hospitalDoc.name || "",
              hospitalAddress: hospitalDoc.address || hospitalDoc.location?.address || "",
              hospitalLatitude: hospitalCoords?.lat ?? null,
              hospitalLongitude: hospitalCoords?.lng ?? null
            }
          : {}),
        currentLatitude: ambDoc.currentLocation?.lat ?? null,
        currentLongitude: ambDoc.currentLocation?.lng ?? null,
        lastUpdated: ambDoc.lastLocationUpdate || now,
        ...(routeInfo
          ? {
              distanceKm: routeInfo.distanceKm,
              etaMinutes: routeInfo.durationMinutes,
              isEtaApproximate: routeInfo.isApproximate
            }
          : {})
      }
    },
    { returnDocument: "after", sort: { createdAt: -1 } }
  );

  if (assignment) {
    assignment.ambulanceStatus = "Assigned";
    assignment.currentAmbulanceId = ambDoc._id;
    assignment.ambulanceCandidates = assignment.ambulanceCandidates.map((cand) =>
      String(cand.ambulanceId) === String(ambDoc._id)
        ? { ...cand.toObject(), status: "Accepted", respondedAt: now, respondedBy: user?.id || null }
        : cand
    );
    assignment.activityLog.push({
      stage: "ambulance_accepted",
      message: `Ambulance ${ambDoc.vehicleNumber} accepted dispatch and is assigned.`,
      actorRole: user?.role || "ambulance"
    });
    await assignment.save();
  }

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        assignedAmbulance: ambDoc._id,
        status: "assigned",
        "coordination.ambulanceConfirmed": true,
        "coordination.ambulanceStatus": "Assigned",
        "coordination.overallStatus": "Ambulance Dispatched"
      }
    },
    { returnDocument: "after" }
  )
    .populate("assignedHospital", "name phone location icuBeds generalBeds status")
    .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status lastLocationUpdate");

  const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
  if (io) {
    io.to(`ambulance_${ambDoc._id}`).emit("ambulance:assigned", { ...snapshot, request: reqDoc });
    if (reqDoc) {
      io.to(reqDoc.requestId).emit("ambulance:request:updated", reqDoc);
      io.to(`ambulance_${ambDoc._id}`).emit("ambulance:request:updated", reqDoc);
      if (mongoose.Types.ObjectId.isValid(reqDoc.hospitalId)) {
        io.to(`hospital_${reqDoc.hospitalId}`).emit("ambulance:request:updated", reqDoc);
      }
    }
    emitToEmergencyRooms(io, updatedEmergency, "ambulance:assigned", { ...snapshot, request: reqDoc });
    emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
  }

  return { emergency: updatedEmergency, assignment, ambulance: ambDoc, request: reqDoc };
};

const rejectAmbulanceDispatch = async ({
  ambulanceId,
  emergencyIdOrReportId,
  reason = "Ambulance unavailable",
  user,
  io,
  isTimeout = false
}) => {
  const emergency = await findEmergencyByIdentifier(emergencyIdOrReportId);
  if (!emergency) {
    const err = new Error("Emergency not found.");
    err.status = 404;
    throw err;
  }

  const assignment = await EmergencyAssignment.findOne({ emergencyId: emergency._id });
  clearAmbulanceTimer(emergency._id);
  const now = new Date();

  const rejectedAmb = ambulanceId
    ? mongoose.Types.ObjectId.isValid(ambulanceId)
      ? await Ambulance.findById(ambulanceId)
      : await Ambulance.findOne({ vehicleNumber: ambulanceId })
    : assignment?.currentAmbulanceId
      ? await Ambulance.findById(assignment.currentAmbulanceId)
      : null;

  if (rejectedAmb && user?.role === "ambulance") {
    const assignedStaff = await User.exists({
      _id: user.id,
      role: "ambulance",
      assignedAmbulance: rejectedAmb._id
    });
    if (!assignedStaff) {
      const err = new Error("This ambulance is not assigned to your account.");
      err.status = 403;
      throw err;
    }
  }

  if (rejectedAmb && String(rejectedAmb.currentEmergency || "") === String(emergency._id)) {
    rejectedAmb.status = "Available";
    rejectedAmb.currentEmergency = null;
    await rejectedAmb.save();
  }

  await AmbulanceRequest.updateMany(
    { emergencyId: emergency._id, status: "DISPATCH_REQUESTED" },
    { $set: { status: "REJECTED", rejectedReason: reason } }
  );

  if (assignment) {
    assignment.ambulanceCandidates = assignment.ambulanceCandidates.map((cand) =>
      rejectedAmb && String(cand.ambulanceId) === String(rejectedAmb._id)
        ? {
            ...cand.toObject(),
            status: isTimeout ? "Timed Out" : "Rejected",
            respondedAt: now,
            respondedBy: user?.id || null,
            reason
          }
        : cand
    );
    assignment.activityLog.push({
      stage: isTimeout ? "ambulance_timed_out" : "ambulance_rejected",
      message: `Ambulance ${rejectedAmb?.vehicleNumber || "unit"} ${
        isTimeout ? "timed out" : "rejected"
      }: ${reason}`,
      actorRole: user?.role || "ambulance"
    });

    // Try next queued available ambulance
    let nextAmb = null;
    let nextCand = null;
    for (const cand of assignment.ambulanceCandidates) {
      if (cand.status !== "Queued") continue;
      const claimed = await Ambulance.findOneAndUpdate(
        {
          _id: cand.ambulanceId,
          status: "Available",
          ...(isSimulationModeEnabled()
            ? {}
            : { isDemoData: { $ne: true }, isSimulated: { $ne: true } }),
          $or: [{ currentEmergency: null }, { currentEmergency: { $exists: false } }]
        },
        { $set: { status: "Dispatched", currentEmergency: emergency._id } },
        { returnDocument: "after" }
      );
      if (claimed) {
        nextAmb = claimed;
        nextCand = cand;
        cand.status = "Dispatch Requested";
        cand.requestedAt = now;
        cand.expiresAt = new Date(now.getTime() + getAmbulanceTimeoutMs());
        break;
      }
      cand.status = "Unavailable";
      cand.reason = "No longer available";
    }

    if (nextAmb) {
      assignment.ambulanceStatus = "Dispatch Requested";
      assignment.currentAmbulanceId = nextAmb._id;
      assignment.activityLog.push({
        stage: "ambulance_reassigned",
        message: `Reassigned dispatch request to ${nextAmb.vehicleNumber} (${nextCand.distanceKm} km away).`,
        actorRole: "system"
      });
      await assignment.save();

      const hospitalDoc = emergency.assignedHospital
        ? await Hospital.findById(emergency.assignedHospital).lean()
        : null;
      const hospitalCoords = hospitalDoc ? getHospitalCoords(hospitalDoc) : null;
      const newReq = await AmbulanceRequest.create({
        requestId: `AR${crypto.randomBytes(16).toString("hex").toUpperCase()}`,
        reportId: emergency.reportId,
        emergencyId: emergency._id,
        hospitalId: hospitalDoc ? String(hospitalDoc._id) : "pending_hospital",
        hospitalName: hospitalDoc?.name || "Awaiting hospital confirmation",
        hospitalLatitude: hospitalCoords?.lat ?? emergency.location.lat,
        hospitalLongitude: hospitalCoords?.lng ?? emergency.location.lng,
        accidentLatitude: emergency.location.lat,
        accidentLongitude: emergency.location.lng,
        ambulanceId: nextAmb.vehicleNumber,
        assignedAmbulanceDocId: nextAmb._id,
        vehicleNumber: nextAmb.vehicleNumber,
        status: "DISPATCH_REQUESTED",
        currentLatitude: nextAmb.currentLocation?.lat ?? null,
        currentLongitude: nextAmb.currentLocation?.lng ?? null,
        lastUpdated: nextAmb.lastLocationUpdate || now,
        distanceKm: nextCand.distanceKm,
        etaMinutes: nextCand.estimatedArrivalMinutes,
        isEtaApproximate: true
      });

      const updatedEmergency = await Emergency.findByIdAndUpdate(
        emergency._id,
        {
          $set: {
            assignedAmbulance: nextAmb._id,
            "coordination.ambulanceConfirmed": false,
            "coordination.ambulanceStatus": "Dispatch Requested"
          }
        },
        { returnDocument: "after" }
      ).populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");

      scheduleAmbulanceTimeout(emergency._id, nextAmb._id, io);
      const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
      if (io) {
        if (rejectedAmb) {
          io.to(`ambulance_${rejectedAmb._id}`).emit("ambulance:rejected", { ...snapshot, reason });
        }
        io.to(`ambulance_${nextAmb._id}`).emit("ambulance:dispatch", {
          ...snapshot,
          request: newReq,
          targetAmbulanceId: String(nextAmb._id),
          vehicleNumber: nextAmb.vehicleNumber
        });
        io.to(`ambulance_${nextAmb._id}`).emit("ambulance:request:created", newReq);
        if (hospitalDoc?._id) {
          io.to(`hospital_${hospitalDoc._id}`).emit("ambulance:request:created", newReq);
        }
        emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
      }
      return { emergency: updatedEmergency, assignment, nextAmbulance: nextAmb, request: newReq };
    }

    assignment.ambulanceStatus = "Failed";
    assignment.currentAmbulanceId = null;
    assignment.activityLog.push({
      stage: "ambulance_allocation_failed",
      message: "All available ambulances rejected or timed out.",
      actorRole: "system"
    });
    await assignment.save();
  }

  const updatedEmergency = await Emergency.findByIdAndUpdate(
    emergency._id,
    {
      $set: {
        assignedAmbulance: null,
        "coordination.ambulanceConfirmed": false,
        "coordination.ambulanceStatus": "Failed"
      }
    },
    { returnDocument: "after" }
  );

  const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
  emitToEmergencyRooms(io, updatedEmergency, "ambulance:rejected", { ...snapshot, reason });
  emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
  return { emergency: updatedEmergency, assignment, nextAmbulance: null };
};

const AMBULANCE_PROGRESS_STATES = {
  AVAILABLE: {
    ambStatus: "Available",
    coordStatus: "Pending",
    reqStatus: null,
    emgStatus: null,
    clearEmergency: true
  },
  DISPATCH_REQUESTED: {
    ambStatus: "Dispatched",
    coordStatus: "Dispatch Requested",
    reqStatus: "DISPATCH_REQUESTED",
    emgStatus: "assigned",
    clearEmergency: false
  },
  ASSIGNED: {
    ambStatus: "Dispatched",
    coordStatus: "Assigned",
    reqStatus: "ASSIGNED",
    emgStatus: "assigned",
    clearEmergency: false
  },
  EN_ROUTE: {
    ambStatus: "EnRoute",
    coordStatus: "En Route",
    reqStatus: "EN_ROUTE",
    emgStatus: "en_route",
    clearEmergency: false
  },
  "EN ROUTE": {
    ambStatus: "EnRoute",
    coordStatus: "En Route",
    reqStatus: "EN_ROUTE",
    emgStatus: "en_route",
    clearEmergency: false
  },
  ARRIVED_AT_INCIDENT: {
    ambStatus: "ArrivedAtIncident",
    coordStatus: "Arrived at Incident",
    reqStatus: "ARRIVED_AT_INCIDENT",
    emgStatus: "en_route",
    clearEmergency: false
  },
  "ARRIVED AT SCENE": {
    ambStatus: "ArrivedAtIncident",
    coordStatus: "Arrived at Incident",
    reqStatus: "ARRIVED_AT_INCIDENT",
    emgStatus: "en_route",
    clearEmergency: false
  },
  PATIENT_PICKED_UP: {
    ambStatus: "PatientPickedUp",
    coordStatus: "Patient Picked Up",
    reqStatus: "PATIENT_PICKED_UP",
    emgStatus: "en_route",
    clearEmergency: false
  },
  EN_ROUTE_TO_HOSPITAL: {
    ambStatus: "EnRouteToHospital",
    coordStatus: "En Route to Hospital",
    reqStatus: "EN_ROUTE_TO_HOSPITAL",
    emgStatus: "en_route",
    clearEmergency: false
  },
  ARRIVED_AT_HOSPITAL: {
    ambStatus: "ArrivedAtHospital",
    coordStatus: "Arrived at Hospital",
    reqStatus: "ARRIVED_AT_HOSPITAL",
    emgStatus: "hospital_admitted",
    clearEmergency: false
  },
  "PATIENT DELIVERED": {
    ambStatus: "Available",
    coordStatus: "Completed",
    reqStatus: "COMPLETED",
    emgStatus: "completed",
    clearEmergency: true
  },
  COMPLETED: {
    ambStatus: "Available",
    coordStatus: "Completed",
    reqStatus: "COMPLETED",
    emgStatus: "completed",
    clearEmergency: true
  }
};

const recordAmbulanceLocationAndStatus = async ({
  ambulanceId,
  emergencyIdOrReportId,
  statusKey,
  latitude,
  longitude,
  speed = null,
  heading = null,
  isSimulated = false,
  user = null,
  io = null
}) => {
  const ambDoc = mongoose.Types.ObjectId.isValid(ambulanceId)
    ? await Ambulance.findById(ambulanceId)
    : await Ambulance.findOne({ vehicleNumber: ambulanceId });

  if (!ambDoc) {
    const err = new Error("Ambulance not found.");
    err.status = 404;
    throw err;
  }
  if (user?.role === "ambulance") {
    const assignedStaff = await User.exists({
      _id: user.id,
      role: "ambulance",
      assignedAmbulance: ambDoc._id
    });
    if (!assignedStaff) {
      const err = new Error("This ambulance is not assigned to your account.");
      err.status = 403;
      throw err;
    }
  }

  const normalizedKey = statusKey ? String(statusKey).trim().toUpperCase() : "";
  const transition = normalizedKey ? AMBULANCE_PROGRESS_STATES[normalizedKey] : null;
  if (normalizedKey && !transition) {
    const err = new Error("Unsupported ambulance status transition.");
    err.status = 400;
    throw err;
  }

  const targetEmergencyId =
    emergencyIdOrReportId ||
    (ambDoc.currentEmergency ? String(ambDoc.currentEmergency) : null);
  const emergency = targetEmergencyId
    ? await findEmergencyByIdentifier(targetEmergencyId)
    : null;
  if (user?.role === "ambulance" && targetEmergencyId) {
    if (!emergency || String(ambDoc.currentEmergency || "") !== String(emergency._id)) {
      const err = new Error("This ambulance is not assigned to the specified emergency.");
      err.status = 403;
      throw err;
    }
  }
  if (normalizedKey === "AVAILABLE" && ambDoc.currentEmergency) {
    const activeEmergency = await Emergency.findById(ambDoc.currentEmergency).select("status");
    if (activeEmergency && !["completed", "resolved"].includes(activeEmergency.status)) {
      const err = new Error("Complete the active emergency before marking this ambulance available.");
      err.status = 409;
      throw err;
    }
  }

  const now = new Date();
  const hasCoords = isCoordinate(Number(latitude), -90, 90) && isCoordinate(Number(longitude), -180, 180);
  if (hasCoords) {
    ambDoc.currentLocation = { lat: Number(latitude), lng: Number(longitude) };
    ambDoc.lastLocationUpdate = now;
    if (ambDoc.isDemoData) {
      ambDoc.isSimulated = true;
      isSimulated = true;
    } else {
      if (isSimulated) {
        const err = new Error("Simulated ambulance GPS is only available for simulated units in Simulation Mode.");
        err.status = 403;
        throw err;
      }
      ambDoc.isSimulated = false;
    }
  }

  if (transition) {
    ambDoc.status = transition.ambStatus;
    if (transition.clearEmergency) {
      ambDoc.currentEmergency = null;
    } else if (emergency?._id) {
      ambDoc.currentEmergency = emergency._id;
    }
  }
  await ambDoc.save();

  let routeInfo = null;
  if (hasCoords && emergency?.location) {
    const targetCoords =
      transition?.coordStatus === "Patient Picked Up" ||
      transition?.coordStatus === "En Route to Hospital"
        ? (await Hospital.findById(emergency.assignedHospital).lean())?.location || emergency.location
        : emergency.location;
    const targetLat = Number(targetCoords.lat ?? targetCoords.latitude);
    const targetLng = Number(targetCoords.lng ?? targetCoords.longitude);
    if (isCoordinate(targetLat, -90, 90) && isCoordinate(targetLng, -180, 180)) {
      routeInfo = await getRouteWithEta(
        Number(latitude),
        Number(longitude),
        targetLat,
        targetLng
      ).catch(() => null);
    }
  }

  if (hasCoords && emergency?._id) {
    await TrackingLocation.create({
      emergencyId: emergency._id,
      unitType: "ambulance",
      unitId: ambDoc.vehicleNumber,
      latitude: Number(latitude),
      longitude: Number(longitude),
      speed: Number.isFinite(Number(speed)) ? Number(speed) : null,
      heading: Number.isFinite(Number(heading)) ? Number(heading) : null,
      isSimulated: Boolean(isSimulated),
      recordedAt: now
    });
  }

  let updatedEmergency = emergency;
  let assignment = emergency?._id
    ? await EmergencyAssignment.findOne({ emergencyId: emergency._id })
    : null;

  if (emergency?._id && transition) {
    clearAmbulanceTimer(emergency._id);
    const emgPatch = {
      "coordination.ambulanceStatus": transition.coordStatus,
      ...(transition.emgStatus ? { status: transition.emgStatus } : {}),
      ...(transition.coordStatus === "Completed"
        ? {
            "coordination.overallStatus": "Completed",
            "coordination.completedAt": now
          }
        : transition.coordStatus !== "Pending"
          ? { "coordination.overallStatus": "In Progress", "coordination.ambulanceConfirmed": true }
          : {})
    };
    updatedEmergency = await Emergency.findByIdAndUpdate(
      emergency._id,
      { $set: emgPatch },
      { returnDocument: "after" }
    )
      .populate("assignedHospital", "name phone location icuBeds generalBeds status")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status lastLocationUpdate");

    if (assignment) {
      assignment.ambulanceStatus = transition.coordStatus;
      assignment.activityLog.push({
        stage: `ambulance_${transition.coordStatus.toLowerCase().replaceAll(" ", "_")}`,
        message: `Ambulance ${ambDoc.vehicleNumber} status updated to ${transition.coordStatus}.`,
        actorRole: user?.role || "ambulance"
      });
      await assignment.save();
    }
  }

  const reqQuery = {
    $or: [
      { assignedAmbulanceDocId: ambDoc._id },
      { ambulanceId: ambDoc.vehicleNumber },
      ...(emergency?._id ? [{ emergencyId: emergency._id }] : [])
    ],
    status: { $nin: ["COMPLETED", "REJECTED"] }
  };
  const activeReq = await AmbulanceRequest.findOne(reqQuery).sort({ createdAt: -1 });
  if (activeReq) {
    if (hasCoords) {
      activeReq.currentLatitude = Number(latitude);
      activeReq.currentLongitude = Number(longitude);
      activeReq.lastUpdated = now;
      activeReq.isSimulatedLocation = Boolean(isSimulated);
    }
    if (transition?.reqStatus) {
      activeReq.status = transition.reqStatus;
    }
    if (routeInfo) {
      activeReq.distanceKm = routeInfo.distanceKm;
      activeReq.etaMinutes = routeInfo.durationMinutes;
      activeReq.isEtaApproximate = routeInfo.isApproximate;
    }
    await activeReq.save();
  }

  if (io && updatedEmergency) {
    const snapshot = buildCoordinationSnapshot(updatedEmergency, assignment);
    if (hasCoords) {
      const locPayload = {
        emergencyId: updatedEmergency._id.toString(),
        reportId: updatedEmergency.reportId,
        ambulanceId: ambDoc._id.toString(),
        vehicleNumber: ambDoc.vehicleNumber,
        lat: Number(latitude),
        lng: Number(longitude),
        latitude: Number(latitude),
        longitude: Number(longitude),
        speed: speed ?? 0,
        heading: heading ?? 0,
        status: updatedEmergency.coordination?.ambulanceStatus || ambDoc.status,
        etaMinutes: routeInfo?.durationMinutes ?? activeReq?.etaMinutes ?? null,
        distanceKm: routeInfo?.distanceKm ?? activeReq?.distanceKm ?? null,
        isEtaApproximate: routeInfo?.isApproximate ?? true,
        isSimulated: Boolean(isSimulated),
        timestamp: now.toISOString()
      };
      emitToEmergencyRooms(io, updatedEmergency, "ambulance:location", locPayload);
      emitToEmergencyRooms(io, updatedEmergency, "ambulance_location_updated", locPayload);
      if (activeReq) {
        io.to(activeReq.requestId).emit("ambulance:location:update", {
          ...locPayload,
          requestId: activeReq.requestId,
          ambulanceId: ambDoc.vehicleNumber
        });
      }
    }

    if (transition) {
      emitToEmergencyRooms(io, updatedEmergency, "ambulance:status", snapshot);
      emitToEmergencyRooms(io, updatedEmergency, "coordination:updated", snapshot);
      emitToEmergencyRooms(io, updatedEmergency, "emergency:updated", updatedEmergency);
      if (activeReq) {
        io.to(activeReq.requestId).emit("ambulance:request:updated", activeReq);
      }
    }
  }

  return {
    ambulance: ambDoc,
    emergency: updatedEmergency,
    assignment,
    request: activeReq,
    route: routeInfo
  };
};

module.exports = {
  rankEligibleHospitals,
  reserveHospitalBedAtomically,
  startAutomaticHospitalAllocation,
  acceptEmergencyForHospital,
  rejectEmergencyForHospital,
  requestAndAssignAmbulance,
  acceptAmbulanceDispatch,
  rejectAmbulanceDispatch,
  recordAmbulanceLocationAndStatus,
  buildCoordinationSnapshot,
  clearHospitalTimer,
  clearAmbulanceTimer,
  emitToEmergencyRooms
};
