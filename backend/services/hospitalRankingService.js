const { haversineDistanceKm, isCoordinate } = require("../utils/geospatial");

const isHospitalAllowedForAutomaticAssignment = (
  hospital,
  simulationModeEnabled = false
) => {
  const isSimulatedHospital =
    hospital?.isDemoData === true || hospital?.availabilityMode === "demo";
  return simulationModeEnabled ? true : !isSimulatedHospital;
};

const getHospitalAssignmentFilter = (simulationModeEnabled = false) => ({
  status: { $ne: "Offline" },
  ...(simulationModeEnabled
    ? {}
    : {
        $and: [
          { isDemoData: { $ne: true } },
          { availabilityMode: { $ne: "demo" } }
        ]
      })
});

const getHospitalCoords = (hospital) => {
  const lat = Number(
    hospital?.location?.lat ??
    hospital?.location?.latitude ??
    hospital?.latitude
  );
  const lng = Number(
    hospital?.location?.lng ??
    hospital?.location?.longitude ??
    hospital?.longitude
  );
  if (!isCoordinate(lat, -90, 90) || !isCoordinate(lng, -180, 180)) {
    return null;
  }
  return { lat, lng };
};

const getHospitalFacilities = (hospital) => {
  const icuAvailable = Number(
    hospital.icuBeds?.available ??
    hospital.availability?.icuBeds ??
    0
  );
  const generalAvailable = Number(
    hospital.generalBeds?.available ??
    hospital.availability?.traumaBeds ??
    0
  );
  return {
    emergency: Boolean(
      hospital.emergencyDepartment ||
      hospital.facilities?.emergency ||
      hospital.availability?.emergency
    ),
    icu: Boolean(
      hospital.facilities?.icu ||
      (hospital.icuBeds?.total ?? 0) > 0 ||
      icuAvailable > 0
    ),
    traumaCare: Boolean(
      hospital.traumaCenter ||
      hospital.facilities?.traumaCare
    ),
    ambulance: Boolean(hospital.ambulanceAvailable),
    bloodBank: Boolean(
      hospital.bloodBank ||
      hospital.facilities?.bloodBank
    ),
    oxygen: Boolean(hospital.oxygenAvailable),
    ventilator: Boolean(
      hospital.facilities?.ventilator ||
      (hospital.availability?.ventilators ?? 0) > 0
    ),
    icuAvailable: Math.max(0, icuAvailable),
    generalAvailable: Math.max(0, generalAvailable)
  };
};

const rankEligibleHospitals = (emergency, hospitals, radiusKm = 50) => {
  const lat = Number(emergency?.location?.lat);
  const lng = Number(emergency?.location?.lng);
  if (!isCoordinate(lat, -90, 90) || !isCoordinate(lng, -180, 180)) {
    return [];
  }

  const requiredFacilities = emergency?.severityAssessment?.recommendedFacilities || [];
  const needsIcu =
    emergency?.severity === "Critical" ||
    emergency?.severity === "Severe" ||
    requiredFacilities.includes("ICU");
  const needsTrauma = requiredFacilities.includes("Trauma Care");
  const needsBlood = requiredFacilities.includes("Blood Bank");
  const needsOxygen = requiredFacilities.includes("Oxygen");
  const needsVentilator = requiredFacilities.includes("Ventilator");
  const ranked = [];

  for (const hospital of hospitals || []) {
    if (!hospital || hospital.status === "Offline" || hospital.status === "Full") {
      continue;
    }
    if (hospital.availabilityMode === "unverified" && hospital.isAvailable === false) {
      continue;
    }

    const coords = getHospitalCoords(hospital);
    if (!coords) continue;

    const distanceKm =
      Math.round(haversineDistanceKm(lat, lng, coords.lat, coords.lng) * 10) / 10;
    if (distanceKm > radiusKm) continue;

    const facilities = getHospitalFacilities(hospital);
    if (!facilities.emergency) continue;

    if (needsIcu) {
      if (!facilities.icu) continue;
      if (
        hospital.availabilityMode !== "unverified" &&
        facilities.icuAvailable <= 0
      ) continue;
    } else if (
      hospital.availabilityMode !== "unverified" &&
      facilities.generalAvailable <= 0 &&
      facilities.icuAvailable <= 0
    ) {
      continue;
    }

    const availabilityMode = hospital.availabilityMode || "unverified";
    const availabilityLabel =
      availabilityMode === "verified"
        ? "verified database availability"
        : availabilityMode === "demo"
          ? "simulation mode availability"
          : "unverified facility information";
    const requestedBedType = needsIcu
      ? "icu"
      : facilities.generalAvailable > 0
        ? "general"
        : "icu";

    const baseScore =
      25 +
      (facilities.traumaCare ? 30 : 0) +
      (facilities.icu ? 20 : 0) +
      (facilities.ambulance ? 15 : 0) +
      (hospital.status === "Online" ? 10 : 0) -
      Math.min(distanceKm * 0.5, 20);
    const matchBonus =
      (needsTrauma && facilities.traumaCare ? 12 : 0) +
      (needsBlood && facilities.bloodBank ? 8 : 0) +
      (needsOxygen && facilities.oxygen ? 8 : 0) +
      (needsVentilator && facilities.ventilator ? 10 : 0) +
      Math.min(
        10,
        Math.floor(
          (needsIcu ? facilities.icuAvailable : facilities.generalAvailable) / 2
        )
      );
    const emergencyScore = Math.max(0, Math.round(baseScore + matchBonus));
    const matchedCapabilities = [
      "Emergency department",
      facilities.traumaCare ? "Trauma care" : null,
      facilities.icu ? "ICU facility" : null,
      facilities.icuAvailable > 0
        ? `ICU bed data: ${facilities.icuAvailable}`
        : null,
      facilities.generalAvailable > 0
        ? `General bed data: ${facilities.generalAvailable}`
        : null,
      facilities.bloodBank && needsBlood ? "Blood bank" : null,
      facilities.ventilator && needsVentilator ? "Ventilator" : null
    ].filter(Boolean);

    ranked.push({
      hospital,
      hospitalId: hospital._id,
      hospitalName: hospital.name,
      distanceKm,
      emergencyScore,
      requestedBedType,
      facilities,
      availabilityMode,
      selectionReason:
        `Suitability score ${emergencyScore}: ${matchedCapabilities.join(", ")}; ` +
        `${distanceKm} km away; ${availabilityLabel}`
    });
  }

  ranked.sort(
    (a, b) => b.emergencyScore - a.emergencyScore || a.distanceKm - b.distanceKm
  );
  return ranked;
};

module.exports = {
  getHospitalCoords,
  getHospitalFacilities,
  isHospitalAllowedForAutomaticAssignment,
  getHospitalAssignmentFilter,
  rankEligibleHospitals
};
