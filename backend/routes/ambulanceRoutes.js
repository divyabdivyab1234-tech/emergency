const express = require("express");
const mongoose = require("mongoose");
const AmbulanceRequest = require("../models/ambulanceRequest");
const Ambulance = require("../models/Ambulance");
const Emergency = require("../models/Emergency");
const User = require("../models/User");
const coordinationService = require("../services/coordinationService");
const {
  sanitizeAmbulanceRequestForWitness
} = require("../utils/sanitizeAmbulanceRequestForWitness");
const {
  verifyToken,
  requireRole
} = require("../middleware/authMiddleware");
const { isCoordinate } = require("../utils/geospatial");

const router = express.Router();

const getAssignedUser = (userId) => User.findById(userId)
  .select("assignedHospital assignedAmbulance role");

const notFound = (res) => res.status(404).json({
  success: false,
  message: "Ambulance tracking request not found."
});

router.get(
  "/requests",
  verifyToken,
  requireRole("hospital", "ambulance", "admin"),
  async (req, res) => {
    try {
      const filter = {};
      if (req.query.status) filter.status = req.query.status;
      if (req.user.role !== "admin") {
        const user = await getAssignedUser(req.user.id);
        if (req.user.role === "hospital") {
          if (!user?.assignedHospital) {
            return res.status(403).json({ success: false, message: "No hospital is assigned to this account." });
          }
          filter.hospitalId = String(user.assignedHospital);
        } else {
          if (!user?.assignedAmbulance) {
            return res.status(403).json({ success: false, message: "No ambulance is assigned to this account." });
          }
          filter.assignedAmbulanceDocId = user.assignedAmbulance;
        }
      }

      const requests = await AmbulanceRequest.find(filter)
        .sort({ createdAt: -1 })
        .limit(40)
        .lean();
      return res.json({ success: true, count: requests.length, requests });
    } catch (error) {
      console.error("Failed to load ambulance requests:", error);
      return res.status(500).json({ success: false, message: "Failed to load ambulance requests." });
    }
  }
);

router.post(
  "/requests",
  verifyToken,
  requireRole("witness", "admin"),
  async (req, res) => {
    const reportId = typeof req.body?.reportId === "string" ? req.body.reportId.trim() : "";
    if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
      return res.status(400).json({ success: false, message: "A valid emergency report ID is required." });
    }

    try {
      const emergency = await Emergency.findOne({ reportId });
      if (!emergency) return notFound(res);
      if (
        req.user?.role === "witness" &&
        emergency.reportedBy &&
        String(emergency.reportedBy) !== String(req.user.id)
      ) {
        return notFound(res);
      }
      if (req.user?.role === "witness" && !emergency.reportedBy) {
        emergency.reportedBy = req.user.id;
        await emergency.save();
      }

      const result = await coordinationService.requestAndAssignAmbulance({
        emergencyIdOrReportId: emergency._id,
        user: req.user ? { id: req.user.id, role: req.user.role } : { id: null, role: "witness" },
        io: req.io
      });
      const sanitizedRequest =
        req.user?.role === "witness"
          ? sanitizeAmbulanceRequestForWitness(result.request)
          : result.request;
      return res.status(result.duplicate ? 200 : 201).json({
        success: true,
        duplicate: Boolean(result.duplicate),
        request: sanitizedRequest,
        emergency: result.emergency,
        ambulance:
          req.user?.role === "witness" && !sanitizedRequest?.vehicleNumber
            ? null
            : result.ambulance
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        success: false,
        message: error.message || "Failed to request an ambulance."
      });
    }
  }
);

router.patch(
  "/requests/:requestId/accept",
  verifyToken,
  requireRole("ambulance", "admin"),
  async (req, res) => {
    try {
      const request = await AmbulanceRequest.findOne({ requestId: req.params.requestId });
      if (!request) return notFound(res);
      if (!request.emergencyId) {
        return res.status(409).json({
          success: false,
          message: "This request is not linked to a registered emergency."
        });
      }

      let ambulanceId = req.body?.ambulanceId;
      if (req.user.role === "ambulance") {
        const user = await getAssignedUser(req.user.id);
        if (!user?.assignedAmbulance) {
          return res.status(403).json({ success: false, message: "No ambulance is assigned to this account." });
        }
        ambulanceId = user.assignedAmbulance;
      } else if (!mongoose.Types.ObjectId.isValid(ambulanceId)) {
        return res.status(400).json({ success: false, message: "A registered ambulance ID is required." });
      }

      const result = await coordinationService.acceptAmbulanceDispatch({
        ambulanceId,
        emergencyIdOrReportId: request.emergencyId,
        user: { id: req.user.id, role: req.user.role },
        io: req.io
      });
      return res.json({ success: true, request: result.request, ambulance: result.ambulance });
    } catch (error) {
      return res.status(error.status || 500).json({
        success: false,
        message: error.message || "Failed to accept ambulance dispatch."
      });
    }
  }
);

router.get(
  "/tracking/:requestId",
  verifyToken,
  requireRole("witness", "hospital", "ambulance", "admin"),
  async (req, res) => {
    try {
      const request = await AmbulanceRequest.findOne({ requestId: req.params.requestId }).lean();
      if (!request) return notFound(res);
      if (req.user?.role === "witness") {
        const emergencyDoc = await Emergency.findById(request.emergencyId).select("reportedBy");
        if (
          !emergencyDoc ||
          (emergencyDoc.reportedBy && String(emergencyDoc.reportedBy) !== String(req.user.id))
        ) {
          return notFound(res);
        }
      } else if (req.user?.role === "hospital") {
        const user = await getAssignedUser(req.user.id);
        if (!user?.assignedHospital || String(user.assignedHospital) !== String(request.hospitalId)) {
          return notFound(res);
        }
      } else if (req.user?.role === "ambulance") {
        const user = await getAssignedUser(req.user.id);
        if (!user?.assignedAmbulance || String(user.assignedAmbulance) !== String(request.assignedAmbulanceDocId)) {
          return notFound(res);
        }
      }
      return res.json({
        success: true,
        request:
          req.user?.role === "witness"
            ? sanitizeAmbulanceRequestForWitness(request)
            : request
      });
    } catch (error) {
      console.error("Failed to load ambulance tracking:", error);
      return res.status(500).json({ success: false, message: "Failed to load ambulance tracking." });
    }
  }
);

router.get(
  "/current",
  verifyToken,
  requireRole("witness", "hospital", "ambulance", "admin"),
  async (req, res) => {
    const reportId = typeof req.query.reportId === "string" ? req.query.reportId.trim() : "";
    if (!reportId) {
      return res.status(400).json({ success: false, message: "A report ID is required." });
    }
    try {
      const emergency = await Emergency.findOne({ reportId }).select("_id reportedBy assignedHospital");
      if (!emergency) return notFound(res);
      const filter = { emergencyId: emergency._id };
      if (
        req.user?.role === "witness" &&
        emergency.reportedBy &&
        String(emergency.reportedBy) !== String(req.user.id)
      ) {
        return notFound(res);
      }
      if (req.user?.role === "hospital") {
        const user = await getAssignedUser(req.user.id);
        if (!user?.assignedHospital || String(user.assignedHospital) !== String(emergency.assignedHospital || "")) {
          return notFound(res);
        }
      }
      if (req.user?.role === "ambulance") {
        const user = await getAssignedUser(req.user.id);
        if (!user?.assignedAmbulance) return notFound(res);
        filter.assignedAmbulanceDocId = user.assignedAmbulance;
      }
      const request = await AmbulanceRequest.findOne(filter).sort({ createdAt: -1 }).lean();
      if (!request) return notFound(res);
      return res.json({
        success: true,
        request:
          req.user?.role === "witness"
            ? sanitizeAmbulanceRequestForWitness(request)
            : request
      });
    } catch (error) {
      console.error("Failed to load current ambulance request:", error);
      return res.status(500).json({ success: false, message: "Failed to load current ambulance request." });
    }
  }
);

router.put(
  "/:ambulanceId/location",
  verifyToken,
  requireRole("ambulance", "admin"),
  async (req, res) => {
    const { latitude, longitude, requestId, isSimulated = false } = req.body || {};
    if (
      typeof requestId !== "string" ||
      !requestId.trim() ||
      !isCoordinate(latitude, -90, 90) ||
      !isCoordinate(longitude, -180, 180)
    ) {
      return res.status(400).json({
        success: false,
        message: "Request ID and valid numeric latitude/longitude are required."
      });
    }
    if (isSimulated && process.env.NODE_ENV === "production") {
      return res.status(403).json({ success: false, message: "Simulated GPS is disabled in production." });
    }

    try {
      const query = mongoose.Types.ObjectId.isValid(req.params.ambulanceId)
        ? { _id: req.params.ambulanceId }
        : { vehicleNumber: req.params.ambulanceId };
      const ambulance = await Ambulance.findOne(query);
      const request = await AmbulanceRequest.findOne({ requestId: requestId.trim() });
      if (!ambulance || !request || String(request.assignedAmbulanceDocId || "") !== String(ambulance._id)) {
        return notFound(res);
      }

      const result = await coordinationService.recordAmbulanceLocationAndStatus({
        ambulanceId: ambulance._id.toString(),
        emergencyIdOrReportId: request.emergencyId,
        latitude,
        longitude,
        isSimulated: Boolean(isSimulated),
        user: { id: req.user.id, role: req.user.role },
        io: req.io
      });
      return res.json({ success: true, request: result.request, ambulance: result.ambulance });
    } catch (error) {
      return res.status(error.status || 500).json({
        success: false,
        message: error.message || "Failed to update ambulance location."
      });
    }
  }
);

module.exports = router;
