const Hospital = require("../models/Hospital");

const toRadians = (degrees) => (degrees * Math.PI) / 180;

const distanceKm = (lat1, lng1, lat2, lng2) => {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const value =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
};

const estimateTravelTimes = async (origin, hospitals) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (apiKey && hospitals.length > 0) {
    let timeoutId;
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/distancematrix/json");
      url.search = new URLSearchParams({
        origins: `${origin.lat},${origin.lng}`,
        destinations: hospitals
          .map((hospital) => `${hospital.location.lat},${hospital.location.lng}`)
          .join("|"),
        mode: "driving",
        departure_time: "now",
        traffic_model: "best_guess",
        key: apiKey
      }).toString();
      const controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!response.ok) throw new Error(`Google Distance Matrix HTTP ${response.status}`);
      const data = await response.json();
      const elements = data.rows?.[0]?.elements || [];
      if (data.status === "OK" && elements.length === hospitals.length) {
        return hospitals.map((hospital, index) => {
          const element = elements[index];
          const seconds =
            element.status === "OK"
              ? element.duration_in_traffic?.value ?? element.duration?.value
              : null;
          return {
            estimatedTravelMinutes:
              Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds / 60)) : Math.max(1, Math.ceil((hospital.distanceKm / 30) * 60)),
            travelTimeSource: Number.isFinite(seconds)
              ? element.duration_in_traffic?.value
                ? "google_maps_traffic"
                : "google_maps"
              : "distance_estimate"
          };
        });
      }
      throw new Error(`Google Distance Matrix status ${data.status || "unknown"}`);
    } catch (error) {
      if (timeoutId) clearTimeout(timeoutId);
      console.warn("Traffic-aware ETA unavailable; using labeled distance estimates:", error.message);
    }
  }

  return hospitals.map((hospital) => ({
    estimatedTravelMinutes: Math.max(1, Math.ceil((hospital.distanceKm / 30) * 60)),
    travelTimeSource: "distance_estimate"
  }));
};

const hospitalMeetsRequirements = (hospital, requirements, allowSample) => {
  const hasTrustedAvailability =
    hospital.availabilitySource === "staff_reported" ||
    (allowSample && hospital.availabilitySource === "sample");
  if (!hasTrustedAvailability || hospital.status !== "Online" || hospital.isAvailable === false) {
    return false;
  }

  const needsIcu = requirements.includes("ICU");
  const needsTrauma = requirements.includes("Trauma Care");
  const needsBloodBank = requirements.includes("Blood Bank");
  const hasEmergency = hospital.facilities?.emergency === true || hospital.emergencyDepartment === true;
  const hasIcu =
    (hospital.icuBeds?.available || 0) > 0 &&
    (hospital.facilities?.icu === true || hospital.icuBeds?.total > 0);
  const hasTrauma = hospital.facilities?.traumaCare === true || hospital.traumaCenter === true;
  const hasGeneralBed = (hospital.generalBeds?.available || 0) > 0;

  return (
    hasEmergency &&
    (needsIcu ? hasIcu : hasGeneralBed) &&
    (!needsTrauma || hasTrauma) &&
    (!needsBloodBank || hospital.facilities?.bloodBank === true || hospital.bloodBank === true) &&
    (!requirements.includes("Ventilator") || hospital.facilities?.ventilator === true)
  );
};

const rankHospitals = async (emergency, radiusKm = 50) => {
  const requirements = emergency.triage?.requiredFacilities || ["Emergency Department"];
  const allowSample = process.env.ALLOW_SAMPLE_HOSPITALS === "true";
  const candidates = await Hospital.find({
    status: "Online",
    isAvailable: true,
    "location.lat": { $gte: emergency.location.lat - 1, $lte: emergency.location.lat + 1 },
    "location.lng": { $gte: emergency.location.lng - 1, $lte: emergency.location.lng + 1 }
  }).lean();

  const nearby = candidates
    .map((hospital) => ({
      ...hospital,
      distanceKm: distanceKm(
        emergency.location.lat,
        emergency.location.lng,
        hospital.location.lat,
        hospital.location.lng
      )
    }))
    .filter((hospital) => hospital.distanceKm <= radiusKm)
    .filter((hospital) => hospitalMeetsRequirements(hospital, requirements, allowSample));

  const times = await estimateTravelTimes(emergency.location, nearby);
  return nearby
    .map((hospital, index) => {
      const hasIcu = (hospital.icuBeds?.available || 0) > 0;
      const bedCount = requirements.includes("ICU")
        ? hospital.icuBeds?.available || 0
        : hospital.generalBeds?.available || 0;
      const availabilityScore = Math.min(1, bedCount / 5) * 25;
      const distanceScore = Math.max(0, 20 * (1 - hospital.distanceKm / radiusKm));
      const timeScore = Math.max(0, 10 * (1 - times[index].estimatedTravelMinutes / 120));
      const score = Math.round(45 + availabilityScore + distanceScore + timeScore);

      return {
        hospitalId: hospital._id,
        hospitalName: hospital.name,
        rank: 0,
        score,
        distanceKm: Math.round(hospital.distanceKm * 100) / 100,
        estimatedTravelMinutes: times[index].estimatedTravelMinutes,
        travelTimeSource: times[index].travelTimeSource,
        availabilitySource: hospital.availabilitySource
      };
    })
    .sort((a, b) => b.score - a.score || a.estimatedTravelMinutes - b.estimatedTravelMinutes)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
};

const emitEmergencyUpdate = (io, emergency, extra = {}) => {
  if (!io) return;
  const candidate = emergency.hospitalCandidates?.[emergency.hospitalCandidateIndex] || null;
  const payload = {
    emergencyId: emergency._id.toString(),
    reportId: emergency.reportId,
    status: emergency.status,
    hospitalConfirmationStatus: emergency.hospitalConfirmationStatus,
    hospitalOffer: candidate,
    hospitalName: emergency.assignedHospital?.name || "",
    estimatedTravelMinutes: candidate?.estimatedTravelMinutes ?? null,
    ...extra,
    timestamp: new Date().toISOString()
  };
  io.emit("emergency_status_updated", payload);
  io.to(`emergency_${emergency._id}`).emit("emergency_status_updated", payload);
  io.to(`report_${emergency.reportId}`).emit("emergency_status_updated", payload);
  io.to("admin_room").emit("emergency_status_updated", payload);
  io.to("hospital_room").emit("emergency_status_updated", payload);
  io.to("ambulance_room").emit("emergency_status_updated", payload);
}

const selectNextHospital = async (emergency, io, currentStatus = "rejected") => {
  const currentIndex = emergency.hospitalCandidateIndex;
  if (currentIndex >= 0 && emergency.hospitalCandidates[currentIndex]) {
    emergency.hospitalCandidates[currentIndex].status = currentStatus;
  }
  const nextIndex = currentIndex + 1;
  if (nextIndex < emergency.hospitalCandidates.length) {
    emergency.hospitalCandidateIndex = nextIndex;
    emergency.hospitalCandidates[nextIndex].status = "requested";
    emergency.hospitalConfirmationStatus = "awaiting_response";
  } else {
    emergency.hospitalCandidateIndex = -1;
    emergency.hospitalConfirmationStatus = "rejected_all";
  }
  await emergency.save();
  emitEmergencyUpdate(io, emergency);
  return emergency;
};

const offerRankedHospital = async (emergency, io) => {
  const ranked = await rankHospitals(emergency);
  emergency.hospitalCandidates = ranked.map((candidate) => ({
    ...candidate,
    status: "pending"
  }));
  if (ranked.length === 0) {
    emergency.hospitalCandidateIndex = -1;
    emergency.hospitalConfirmationStatus = "no_suitable_hospital";
  } else {
    emergency.hospitalCandidateIndex = 0;
    emergency.hospitalCandidates[0].status = "requested";
    emergency.hospitalConfirmationStatus = "awaiting_response";
  }
  await emergency.save();
  emitEmergencyUpdate(io, emergency, {
    message: ranked.length
      ? `Admission request sent to ${ranked[0].hospitalName}.`
      : "No nearby hospital with verified availability meets the required facilities."
  });
  return ranked;
};

module.exports = {
  distanceKm,
  rankHospitals,
  emitEmergencyUpdate,
  selectNextHospital,
  offerRankedHospital
};
