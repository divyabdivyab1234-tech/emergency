const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const EmergencyAssignment = require("../models/EmergencyAssignment");
const PoliceNotification = require("../models/PoliceNotification");
const User = require("../models/User");
const { getJwtSecret } = require("../middleware/authMiddleware");
const { validateLatLng } = require("../utils/geospatial");
const { analyzeEmergencyAssessment } = require("../services/severityAssessmentService");
const { recordAuditLog } = require("../services/auditLogService");
const { findNearbyPoliceStations } = require("../services/policeStationService");
const {
  sanitizeAmbulanceRequestForWitness
} = require("../utils/sanitizeAmbulanceRequestForWitness");
const notificationService = require("../services/emergencyNotificationService");
const coordinationService = require("../services/coordinationService");
const policeResponseService = require("../services/policeResponseService");
const Hospital = require("../models/Hospital");

const normalizePoliceStationSnapshot = (station) => {
  if (!station) return null;
  const source =
    station.source ||
    (station.osmId ? "openstreetmap" : "registered_database");
  const id =
    station.sourceId ||
    station.stationId ||
    station.osmId ||
    station.id ||
    null;
  const latitude = Number(station.latitude);
  const longitude = Number(station.longitude);
  return {
    id: id == null ? null : String(id),
    name: station.name?.trim() || "Name unavailable",
    address: station.address?.trim() || "Address information unavailable",
    latitude:
      Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
        ? latitude
        : null,
    longitude:
      Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
        ? longitude
        : null,
    distanceKm:
      Number.isFinite(Number(station.distanceKm)) && Number(station.distanceKm) >= 0
        ? Number(station.distanceKm)
        : null,
    source,
    isDemoData: Boolean(station.isDemoData || source === "demo_simulation"),
    contact: station.contact || {
      phone: station.isVerifiedContact ? station.phone || null : null,
      email: null,
      website: null
    }
  };
};

const serializeRegisteredPoliceStation = (station) => {
  if (!station) return null;
  const normalized = normalizePoliceStationSnapshot({
    ...station,
    id: station._id,
    latitude: station.location?.lat ?? station.location?.latitude,
    longitude: station.location?.lng ?? station.location?.longitude,
    source: station.isDemoData ? "demo_simulation" : "registered_database"
  });
  return {
    ...normalized,
    phone: station.isVerifiedContact ? station.phone || null : null
  };
};

const extractOptionalUser = async (req) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return null;
  }

  if (!authHeader.startsWith("Bearer ")) {
    const error = new Error("Invalid authorization header.");
    error.status = 401;
    throw error;
  }

  const token = authHeader.split(" ")[1];
  const decoded = jwt.verify(token, getJwtSecret());
  const user = await User.findById(decoded.id).select("-password");
  if (!user) {
    const error = new Error("The authenticated account was not found.");
    error.status = 401;
    throw error;
  }
  return user;
};

const startNotificationDispatch = async (emergency, io) => {
  if (mongoose.connection.readyState === 1) {
    try {
      await coordinationService.startAutomaticHospitalAllocation(emergency, io);
    } catch (error) {
      console.error("Could not start automatic hospital allocation:", error);
    }
  }
  notificationService.dispatchEmergencyNotifications(emergency, io).catch((error) => {
    console.error("Could not start emergency notifications:", error);
  });
};

const ensureInitialAssignmentRecord = async (emergency) => {
  if (!emergency?._id || mongoose.connection.readyState !== 1) return null;
  try {
    return await EmergencyAssignment.findOneAndUpdate(
      { emergencyId: emergency._id },
      {
        $setOnInsert: {
          emergencyId: emergency._id,
          reportId: emergency.reportId,
          hospitalStatus: "Searching",
          ambulanceStatus: "Pending",
          activityLog: [
            {
              stage: "sos_created",
              message: "Emergency registered; hospital and police coordination initialized.",
              actorRole: "system"
            }
          ]
        }
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
  } catch (error) {
    console.error("Could not initialize emergency assignment record:", error.message);
    return null;
  }
};

const getEmergencyRetryPayload = (emergency) => ({
  _id: emergency._id,
  id: emergency._id,
  reportId: emergency.reportId,
  incidentType: emergency.incidentType,
  severity: emergency.severity,
  severityAssessment: emergency.severityAssessment,
  status: emergency.status,
  coordination: emergency.coordination,
  medicalProfileAvailable: Boolean(emergency.medicalProfileAvailable),
  location: emergency.location,
  createdAt: emergency.createdAt
});

// @desc    Rule-based preliminary triage assessment for emergency description
// @route   POST /api/emergencies/assess
exports.assessEmergency = async (req, res) => {
  try {
    const {
      description = "",
      incidentType = "",
      symptoms = [],
      imageProvided = false
    } = req.body || {};
    if (!String(description).trim() && (!Array.isArray(symptoms) || symptoms.length === 0)) {
      return res.status(400).json({
        success: false,
        message: "Please provide an emergency description or symptoms to assess."
      });
    }

    const user = await extractOptionalUser(req).catch(() => null);
    const medicalContext =
      user && user.medicalConsent?.shareDuringEmergency !== false ? user : null;

    const assessment = analyzeEmergencyAssessment({
      description: String(description),
      incidentType: String(incidentType),
      symptoms,
      medicalContext,
      imageProvided: Boolean(imageProvided)
    });
    return res.status(200).json({
      success: true,
      assessment
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to assess emergency.",
      error: error.message
    });
  }
};

// @desc    Create and broadcast a new emergency / SOS report
// @route   POST /api/emergencies
exports.createEmergency = async (req, res) => {
  try {
    const body = req.body || {};
    const { valid, latitude: lat, longitude: lng } = validateLatLng(
      body.latitude ?? body.location?.lat ?? body.location?.latitude,
      body.longitude ?? body.location?.lng ?? body.location?.longitude
    );

    if (!valid) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude coordinates are required."
      });
    }

    const suppliedReportId =
      typeof body.reportId === "string" ? body.reportId.trim() : "";
    if (suppliedReportId.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Report ID must be 80 characters or fewer."
      });
    }

    const user = await extractOptionalUser(req);
    if (suppliedReportId) {
      const existingEmergency = await Emergency.findOne({ reportId: suppliedReportId });
      if (existingEmergency) {
        const isOwner =
          user && String(existingEmergency.reportedBy || "") === String(user._id);
        const isResponder =
          user && ["admin", "hospital", "ambulance"].includes(user.role);
        if (existingEmergency.reportedBy && !isOwner && !isResponder) {
          return res.status(403).json({
            success: false,
            message: "You are not authorized to access this emergency report."
          });
        }

        startNotificationDispatch(existingEmergency, req.io);
        return res.status(200).json({
          success: true,
          message: "This emergency report was already registered.",
          emergency: getEmergencyRetryPayload(existingEmergency),
          reportId: existingEmergency.reportId,
          duplicate: true
        });
      }
    }

    const reportId =
      suppliedReportId || `ER${crypto.randomBytes(16).toString("hex").toUpperCase()}`;

    const address =
      body.locationText ||
      body.location?.address ||
      `GPS coordinates: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;

    const allowedIncidents = Emergency.schema.path("incidentType").enumValues;
    const rawIncident = body.incidentType || "Emergency SOS";
    const incidentType = allowedIncidents.includes(rawIncident) ? rawIncident : "Other";

    const description =
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim().slice(0, 2000)
        : "Immediate emergency assistance requested";
    const symptoms = Array.isArray(body.symptoms)
      ? body.symptoms.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : typeof body.symptoms === "string"
        ? body.symptoms.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20)
        : [];

    const canRetrieveMedicalProfile =
      Boolean(user) && user.medicalConsent?.shareDuringEmergency !== false;
    const hasProfileDetails = Boolean(
      canRetrieveMedicalProfile &&
        ((user.bloodGroup && user.bloodGroup !== "Unknown") ||
          (user.allergies && user.allergies !== "None reported") ||
          user.medicalConditions ||
          user.currentMedications ||
          user.medicalHistory ||
          user.familyPhone)
    );

    const severityAssessment = analyzeEmergencyAssessment({
      description,
      incidentType,
      symptoms,
      medicalContext: canRetrieveMedicalProfile ? user : null,
      imageProvided: Boolean(body.photoUrl)
    });
    const allowedSeverities = Emergency.schema.path("severity").enumValues;
    const requestedSeverity = body.severity;
    const severity =
      incidentType !== "Emergency SOS" &&
      allowedSeverities.includes(requestedSeverity)
        ? requestedSeverity
        : severityAssessment.severity;

    const victimProfile = canRetrieveMedicalProfile
      ? {
          fullName: user.name || "",
          bloodGroup: user.bloodGroup || "Unknown",
          allergies: user.allergies || "None reported",
          medicalConditions: user.medicalConditions || "",
          currentMedications: user.currentMedications || "",
          medicalHistory: user.medicalHistory || "",
          familyPhone: user.familyPhone || ""
        }
      : {
          fullName: "",
          bloodGroup: "Unknown",
          allergies: "None reported",
          medicalConditions: "",
          currentMedications: "",
          medicalHistory: "",
          familyPhone: ""
        };

    const emergency = await Emergency.create({
      reportId,
      reportedBy: user?._id || null,
      witnessName: body.witnessName || user?.name || "Anonymous Witness",
      witnessPhone: user?.phone || body.witnessPhone || "",
      incidentType,
      location: {
        address,
        lat,
        lng
      },
      idempotencyKey: reportId,
      photoUrl: body.photoUrl || "",
      description,
      symptoms,
      severity,
      severityAssessment,
      status: "pending",
      coordination: {
        hospitalStatus: "Searching",
        policeStatus: "Searching",
        ambulanceStatus: "Pending",
        overallStatus: "Coordinating"
      },
      medicalProfileAvailable: hasProfileDetails,
      medicalProfileSharedWithHospital: hasProfileDetails,
      victimProfile
    });

    await ensureInitialAssignmentRecord(emergency);
    if (hasProfileDetails) {
      await recordAuditLog({
        action: "MEDICAL_PROFILE_SHARED",
        actorId: user._id,
        actorRole: user.role,
        targetType: "Emergency",
        targetId: emergency.reportId,
        emergencyId: emergency._id,
        details: {
          sharedWith: "authorized_hospital_coordination",
          fieldsIncluded: ["bloodGroup", "allergies", "medicalConditions", "currentMedications"]
        },
        ipAddress: req.ip
      });
    }

    await startNotificationDispatch(emergency, req.io);
    const refreshedEmergency =
      mongoose.connection.readyState === 1
        ? (await Emergency.findById(emergency._id)
            .populate("assignedHospital", "name phone address city location icuBeds generalBeds facilities availability availabilityMode isDemoData status")) || emergency
        : emergency;

    return res.status(201).json({
      success: true,
      message: "Emergency report saved. Application notifications are pending dashboard confirmation.",
      emergency: refreshedEmergency,
      reportId: emergency.reportId,
      assessment: severityAssessment
    });
  } catch (error) {
    if (error.code === 11000 && req.body?.reportId) {
      const existingEmergency = await Emergency.findOne({
        $or: [
          { reportId: String(req.body.reportId).trim() },
          { idempotencyKey: String(req.body.reportId).trim() }
        ]
      });
      if (existingEmergency) {
        startNotificationDispatch(existingEmergency, req.io);
        return res.status(200).json({
          success: true,
          message: "This emergency report was already registered.",
          emergency: getEmergencyRetryPayload(existingEmergency),
          reportId: existingEmergency.reportId,
          duplicate: true
        });
      }
    }

    if (
      error.status === 401 ||
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token."
      });
    }

    console.error("Create emergency error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create emergency report.",
      error: error.message
    });
  }
};

// @desc    Find nearby police stations using OpenStreetMap
// @route   GET /api/emergencies/police-stations/nearby
exports.getNearbyPoliceStations = async (req, res) => {
  const { valid, latitude, longitude } = validateLatLng(req.query.lat, req.query.lng);
  const radiusKm = req.query.radius === undefined ? 10 : Number(req.query.radius);

  if (!valid) {
    return res.status(400).json({
      success: false,
      message: "Valid latitude and longitude coordinates are required."
    });
  }

  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100) {
    return res.status(400).json({
      success: false,
      message: "Radius must be greater than 0 and no greater than 100 km."
    });
  }

  try {
    const result = await findNearbyPoliceStations(latitude, longitude, radiusKm);
    if (!result.available) {
      return res.status(502).json({
        success: false,
        message: "Police station discovery is temporarily unavailable.",
        available: false,
        stations: [],
        radiusKm
      });
    }

    return res.status(200).json({
      success: true,
      ...result,
      count: result.stations.length
    });
  } catch (error) {
    console.error("Police station discovery error:", error);
    return res.status(502).json({
      success: false,
      message: "Police station discovery is temporarily unavailable.",
      available: false,
      stations: [],
      radiusKm
    });
  }
};

// @desc    Get recent emergencies
// @route   GET /api/emergencies
exports.getEmergencies = async (req, res) => {
  try {
    const filter = {};
    if (req.query.reportId) filter.reportId = req.query.reportId;
    if (req.user.role === "witness") filter.reportedBy = req.user.id;
    const emergencyQuery = Emergency.find(filter);
    if (req.user.role === "police") {
      emergencyQuery.select("-victimProfile -witnessPhone -medicalProfileAvailable -medicalProfileSharedWithHospital");
    } else if (req.user.role === "ambulance") {
      emergencyQuery.select("-victimProfile.familyPhone -victimProfile.medicalHistory -witnessPhone");
    }
    const emergencies = await emergencyQuery
      .populate("assignedHospital", "name phone location")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status")
      .sort({ createdAt: -1 })
      .limit(50);

    return res.status(200).json({
      success: true,
      count: emergencies.length,
      emergencies
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch emergencies.",
      error: error.message
    });
  }
};

// @desc    Get emergency by MongoDB _id or reportId
// @route   GET /api/emergencies/:id
exports.getEmergencyById = async (req, res) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { $or: [{ _id: id }, { reportId: id }] }
      : { reportId: id };

    if (req.user.role === "witness") {
      query.reportedBy = req.user.id;
    }

    const emergency = await Emergency.findOne(query)
      .populate("assignedHospital", "name phone location icuBeds generalBeds")
      .populate("assignedAmbulance", "vehicleNumber driverName driverPhone currentLocation status");

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency not found."
      });
    }

    if (req.user.role === "police") {
      const emergencyData = emergency.toObject();
      delete emergencyData.victimProfile;
      delete emergencyData.witnessPhone;
      return res.status(200).json({
        success: true,
        emergency: emergencyData
      });
    }
    if (req.user.role === "ambulance") {
      const emergencyData = emergency.toObject();
      if (emergencyData.victimProfile) {
        delete emergencyData.victimProfile.familyPhone;
        delete emergencyData.victimProfile.medicalHistory;
      }
      delete emergencyData.witnessPhone;
      return res.status(200).json({
        success: true,
        emergency: emergencyData
      });
    }

    if (
      (req.user.role === "hospital" || req.user.role === "admin") &&
      emergency.medicalProfileAvailable
    ) {
      await recordAuditLog({
        action: "MEDICAL_PROFILE_VIEWED",
        actorId: req.user.id,
        actorRole: req.user.role,
        targetType: "Emergency",
        targetId: emergency.reportId,
        emergencyId: emergency._id,
        ipAddress: req.ip
      });
    }

    return res.status(200).json({
      success: true,
      emergency
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to fetch emergency.",
      error: error.message
    });
  }
};

// @desc    Capability-protected coordination progress snapshot for citizen dashboard
// @route   GET /api/emergencies/coordination/:reportId
exports.getEmergencyCoordinationStatus = async (req, res) => {
  const { reportId } = req.params;
  if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
    return res.status(400).json({
      success: false,
      message: "A valid emergency report ID is required."
    });
  }

  try {
    const emergency = await Emergency.findOne({ reportId })
      .select(
        "_id reportId incidentType severity description location status coordination assignedHospital assignedAmbulance createdAt updatedAt"
      )
      .populate(
        "assignedHospital",
        "name phone address city location icuBeds generalBeds facilities availability availabilityMode isDemoData status"
      )
      .populate(
        "assignedAmbulance",
        "vehicleNumber currentLocation status lastLocationUpdate isSimulated"
      );

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency report not found."
      });
    }

    const EmergencyNotification = require("../models/EmergencyNotification");
    const AmbulanceRequest = require("../models/ambulanceRequest");

    const [assignment, notifications, rawPoliceNotif, ambulanceReq] = await Promise.all([
      EmergencyAssignment.findOne({ emergencyId: emergency._id }).lean(),
      EmergencyNotification.find({ emergencyId: emergency._id })
        .select("recipientType status stationDiscoveryStatus alertStatus stations deliveryConfirmedAt acknowledgedAt statusUpdatedAt failureReason updatedAt")
        .lean(),
      PoliceNotification.findOne({ emergencyId: emergency._id })
        .populate("policeStationId", "name address location phone isVerifiedContact")
        .populate(
          "assignedUnitId",
          "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated"
        )
        .lean(),
      AmbulanceRequest.findOne({ emergencyId: emergency._id })
        .sort({ createdAt: -1 })
        .lean()
    ]);

    const policeNotif = rawPoliceNotif
      ? await policeResponseService.retryPoliceStationDiscoveryIfNeeded(
          rawPoliceNotif,
          emergency,
          req.io
        )
      : null;

    const candidateHospitalIds = (assignment?.hospitalCandidates || [])
      .map((c) => c.hospitalId)
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    const candidateHospitals = candidateHospitalIds.length
      ? await Hospital.find({ _id: { $in: candidateHospitalIds } })
          .select("name address city phone location icuBeds generalBeds facilities availability availabilityMode isDemoData status ambulanceAvailable traumaCenter emergencyDepartment")
          .lean()
      : [];
    const candidateHospitalById = new Map(
      candidateHospitals.map((h) => [String(h._id), h])
    );
    const enrichedHospitalCandidates = (assignment?.hospitalCandidates || []).map((cand) => {
      const hDoc = candidateHospitalById.get(String(cand.hospitalId));
      return {
        ...cand,
        hospital: hDoc
          ? {
              _id: hDoc._id,
              name: hDoc.name,
              address: hDoc.address || hDoc.location?.address || "",
              city: hDoc.city || hDoc.location?.city || "",
              phone: hDoc.phone || "",
              location: hDoc.location || null,
              icuBeds: hDoc.icuBeds || null,
              generalBeds: hDoc.generalBeds || null,
              facilities: {
                ...(hDoc.facilities || {}),
                emergency: Boolean(hDoc.emergencyDepartment || hDoc.facilities?.emergency || hDoc.availability?.emergency),
                icu: Boolean(hDoc.facilities?.icu || (hDoc.icuBeds?.total ?? 0) > 0 || (hDoc.icuBeds?.available ?? 0) > 0),
                traumaCare: Boolean(hDoc.traumaCenter || hDoc.facilities?.traumaCare),
                ambulance: Boolean(hDoc.ambulanceAvailable)
              },
              availability: hDoc.availability || {},
              availabilityMode: hDoc.availabilityMode || "unverified",
              isDemoData: Boolean(hDoc.isDemoData || hDoc.availabilityMode === "demo"),
              status: hDoc.status || ""
            }
          : null
      };
    });

    const byType = new Map(notifications.map((n) => [n.recipientType, n]));
    const hospitalNotif = byType.get("hospital");
    const legacyPoliceNotif = byType.get("police");

    const activeHospitalCandidate = (assignment?.hospitalCandidates || []).find(
      (candidate) =>
        ["Awaiting Acceptance", "Accepted"].includes(candidate.status) ||
        String(candidate.hospitalId) === String(emergency.assignedHospital?._id || emergency.assignedHospital || "")
    );
    const selectedHospital = emergency.assignedHospital
      ? {
          _id: emergency.assignedHospital._id || emergency.assignedHospital,
          name: emergency.assignedHospital.name || activeHospitalCandidate?.hospitalName || "",
          address:
            emergency.assignedHospital.address ||
            emergency.assignedHospital.location?.address ||
            "",
          city: emergency.assignedHospital.city || "",
          location: emergency.assignedHospital.location || null,
          distanceKm:
            activeHospitalCandidate?.distanceKm ??
            emergency.coordination?.selectedHospitalDistanceKm ??
            null,
          facilities: emergency.assignedHospital.facilities || {},
          availability: emergency.assignedHospital.availability || {},
          availabilityMode: emergency.assignedHospital.availabilityMode || "unverified",
          isDemoData: Boolean(
            emergency.assignedHospital.isDemoData ||
            emergency.assignedHospital.availabilityMode === "demo"
          ),
          icuBeds: emergency.assignedHospital.icuBeds || null,
          generalBeds: emergency.assignedHospital.generalBeds || null,
          status: emergency.assignedHospital.status || ""
        }
      : null;
    const hospitalResponseStatus =
      hospitalNotif?.alertStatus ||
      (assignment?.hospitalStatus === "Accepted"
        ? "Bed Confirmed"
        : assignment?.hospitalStatus === "Awaiting Acceptance"
          ? "Request Sent"
          : assignment?.hospitalStatus === "Rejected"
            ? "Rejected"
            : assignment?.hospitalStatus === "Failed"
              ? "Unavailable"
              : "New");

    return res.status(200).json({
      success: true,
      emergency,
      selectedHospital,
      hospitalSelection: activeHospitalCandidate
        ? {
            status: activeHospitalCandidate.status,
            distanceKm: activeHospitalCandidate.distanceKm,
            emergencyScore: activeHospitalCandidate.emergencyScore,
            requestedBedType: activeHospitalCandidate.requestedBedType,
            reason: activeHospitalCandidate.reason,
            availabilityMode:
              emergency.assignedHospital?.availabilityMode ||
              "unverified"
          }
        : null,
      hospitalResponse: {
        status: hospitalResponseStatus,
        confirmed: Boolean(emergency.coordination?.hospitalConfirmed),
        bedReserved: Boolean(assignment?.bedReserved),
        reservedBedType: assignment?.reservedBedType || "",
        bedReservedAt: emergency.coordination?.bedReservedAt || null,
        acceptedAt: emergency.coordination?.hospitalAcceptedAt || null,
        rejectedReason: hospitalNotif?.failureReason || "",
        updatedAt:
          hospitalNotif?.statusUpdatedAt ||
          hospitalNotif?.updatedAt ||
          emergency.updatedAt
      },
      assignment: assignment
        ? {
            ...assignment,
            hospitalCandidates: enrichedHospitalCandidates
          }
        : null,
      ambulanceRequest: sanitizeAmbulanceRequestForWitness(ambulanceReq),
      police: policeNotif
        ? {
            id: policeNotif._id,
            notificationStatus: policeNotif.notificationStatus,
            deliveryStatus: policeNotif.deliveryStatus,
            stationDiscoveryStatus: policeNotif.stationDiscoveryStatus,
            acknowledgedAt: policeNotif.acknowledgedAt,
            acceptedAt: policeNotif.acceptedAt,
            completedAt: policeNotif.completedAt,
            rejectedReason: policeNotif.rejectedReason || "",
            station: serializeRegisteredPoliceStation(policeNotif.policeStationId),
            nearbyStations: (policeNotif.nearbyStations || [])
              .map(normalizePoliceStationSnapshot)
              .filter(Boolean),
            assignedUnit: policeNotif.assignedUnitId
              ? {
                  unitId: policeNotif.assignedUnitId.unitId,
                  availability: policeNotif.assignedUnitId.availability
                }
              : null,
            unitLocation: policeNotif.lastLocation || null,
            statusHistory: policeNotif.statusHistory || [],
            updatedAt: policeNotif.updatedAt
          }
        : legacyPoliceNotif
          ? {
              notificationStatus:
                legacyPoliceNotif.alertStatus === "Acknowledged"
                  ? "ACKNOWLEDGED"
                  : legacyPoliceNotif.alertStatus === "En Route"
                    ? "RESPONDING"
                    : legacyPoliceNotif.alertStatus === "On Scene"
                      ? "ARRIVED"
                      : legacyPoliceNotif.alertStatus === "Resolved"
                        ? "COMPLETED"
                        : legacyPoliceNotif.status === "Sent"
                          ? "NOTIFICATION_SENT"
                          : "ALERT_CREATED",
              deliveryStatus: legacyPoliceNotif.status,
              stationDiscoveryStatus: legacyPoliceNotif.stationDiscoveryStatus,
              nearbyStations: (legacyPoliceNotif.stations || [])
                .map(normalizePoliceStationSnapshot)
                .filter(Boolean),
              assignedUnit: null,
              statusHistory: [],
              updatedAt: legacyPoliceNotif.updatedAt
            }
          : null,
      notifications: {
        hospital: {
          deliveryStatus: hospitalNotif?.status || "Pending",
          confirmedAt: hospitalNotif?.deliveryConfirmedAt || null,
          updatedAt: hospitalNotif?.updatedAt || null
        },
        police: {
          deliveryStatus: policeNotif?.deliveryStatus || legacyPoliceNotif?.status || "Pending",
          notificationStatus: policeNotif?.notificationStatus || "ALERT_CREATED",
          stationDiscoveryStatus:
            policeNotif?.stationDiscoveryStatus || legacyPoliceNotif?.stationDiscoveryStatus || "Pending",
          updatedAt: policeNotif?.updatedAt || legacyPoliceNotif?.updatedAt || null
        }
      }
    });
  } catch (error) {
    console.error("Failed to fetch emergency coordination status:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load emergency coordination status."
    });
  }
};

// @desc    Citizen-owned police tracking snapshot
// @route   GET /api/emergencies/police-tracking/:reportId
exports.getCitizenPoliceTracking = async (req, res) => {
  const { reportId } = req.params;
  if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
    return res.status(400).json({
      success: false,
      message: "A valid emergency report ID is required."
    });
  }

  try {
    const emergency = await Emergency.findOne({ reportId }).select(
      "_id reportId reportedBy incidentType severity status location createdAt updatedAt"
    );
    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency report not found."
      });
    }

    if (
      req.user.role === "witness" &&
      emergency.reportedBy &&
      String(emergency.reportedBy) !== String(req.user.id)
    ) {
      return res.status(404).json({
        success: false,
        message: "Police tracking is not available."
      });
    }

    const PoliceNotification = require("../models/PoliceNotification");
    let notification = await PoliceNotification.findOne({ emergencyId: emergency._id })
      .populate("policeStationId", "name address location phone isVerifiedContact isDemoData")
      .populate(
        "assignedUnitId",
        "unitId availability currentLatitude currentLongitude lastLocationUpdate isSimulated isDemoData"
      )
      .lean();
    if (notification) {
      notification = await policeResponseService.retryPoliceStationDiscoveryIfNeeded(
        notification,
        emergency,
        req.io
      );
    }

    if (!notification) {
      return res.status(200).json({
        success: true,
        emergency,
        police: {
          notificationStatus: "ALERT_CREATED",
          stationDiscoveryStatus: "Pending",
          nearbyStations: [],
          station: null,
          assignedUnit: null,
          unitLocation: null,
          statusHistory: [],
          updatedAt: emergency.updatedAt
        },
        policeTrackingUnavailable: false
      });
    }

    const station = serializeRegisteredPoliceStation(notification.policeStationId);

    const nearbyStations = (notification.nearbyStations || []).map((item) => ({
      ...normalizePoliceStationSnapshot(item),
      phone: item.isVerifiedContact ? item.phone || null : null
    })).filter(Boolean);

    const unitLocation =
      notification.lastLocation?.latitude != null &&
      notification.lastLocation?.longitude != null
        ? {
            latitude: notification.lastLocation.latitude,
            longitude: notification.lastLocation.longitude,
            updatedAt: notification.lastLocation.updatedAt,
            isSimulated: notification.lastLocation.isSimulated
          }
        : null;

    return res.status(200).json({
      success: true,
      emergency,
      police: {
        notificationStatus: notification.notificationStatus,
        deliveryStatus: notification.deliveryStatus,
        stationDiscoveryStatus: notification.stationDiscoveryStatus,
        nearbyStations,
        station,
        assignedUnit: notification.assignedUnitId
          ? {
              unitId: notification.assignedUnitId.unitId,
              availability: notification.assignedUnitId.availability,
              isSimulated: Boolean(notification.assignedUnitId.isSimulated),
              isDemoData: Boolean(notification.assignedUnitId.isDemoData)
            }
          : null,
        unitLocation,
        statusHistory: notification.statusHistory || [],
        acknowledgedAt: notification.acknowledgedAt,
        acceptedAt: notification.acceptedAt,
        respondingAt: notification.respondingAt,
        arrivedAt: notification.arrivedAt,
        rejectedReason: notification.rejectedReason || "",
        updatedAt: notification.updatedAt
      },
      policeTrackingUnavailable: false
    });
  } catch (error) {
    console.error("Failed to load citizen police tracking:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load police tracking."
    });
  }
};

// @desc    Bystander Action 2: Request ambulance for an active SOS emergency
// @route   POST /api/emergencies/:reportId/request-ambulance
exports.requestEmergencyAmbulance = async (req, res) => {
  const { reportId } = req.params;
  if (!/^ER[A-F0-9]{32}$/.test(reportId)) {
    return res.status(400).json({
      success: false,
      message: "A valid emergency report ID is required."
    });
  }

  try {
    const user = await extractOptionalUser(req).catch(() => null);
    const emergency = await Emergency.findOne({ reportId });
    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: "Emergency report not found."
      });
    }

    if (
      user?.role === "witness" &&
      emergency.reportedBy &&
      String(emergency.reportedBy) !== String(user._id)
    ) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to request an ambulance for this emergency."
      });
    }
    if (user?.role === "witness" && !emergency.reportedBy) {
      emergency.reportedBy = user._id;
      await emergency.save();
    }

    const result = await coordinationService.requestAndAssignAmbulance({
      emergencyIdOrReportId: emergency._id,
      user: user ? { id: user._id, role: user.role } : { id: null, role: "witness" },
      io: req.io
    });

    const sanitizedRequest =
      user?.role === "witness"
        ? sanitizeAmbulanceRequestForWitness(result.request)
        : result.request;

    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      duplicate: Boolean(result.duplicate),
      message: result.request
        ? result.duplicate
          ? "Retrieved your existing ambulance dispatch request."
          : "Ambulance dispatch request sent. Waiting for an authorized unit to confirm."
        : "No registered ambulances are currently available. Please retry shortly or call 112.",
      emergency: result.emergency,
      ambulance:
        user?.role === "witness" && !sanitizedRequest?.vehicleNumber
          ? null
          : result.ambulance,
      request: sanitizedRequest,
      assignment: result.assignment
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Failed to request ambulance."
    });
  }
};
