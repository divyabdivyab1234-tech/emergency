const express = require("express");
const Hospital = require("../models/Hospital");

const router = express.Router();

const toRadians = (value) => (value * Math.PI) / 180;

const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const earthRadiusKm = 6371;
  const latDistance = toRadians(lat2 - lat1);
  const lngDistance = toRadians(lng2 - lng1);

  const a =
    Math.sin(latDistance / 2) * Math.sin(latDistance / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(lngDistance / 2) *
      Math.sin(lngDistance / 2);

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getHospitalFacilities = (hospital) => ({
  emergency:
    hospital.emergencyDepartment ||
    hospital.facilities?.emergency ||
    hospital.availability?.emergency ||
    false,
  icu:
    hospital.facilities?.icu ||
    (hospital.icuBeds?.available ?? 0) > 0 ||
    (hospital.availability?.icuBeds ?? 0) > 0 ||
    false,
  traumaCare:
    hospital.traumaCenter ||
    hospital.facilities?.traumaCare ||
    false,
  ambulance:
    hospital.ambulanceAvailable || false,
  bloodBank:
    hospital.bloodBank ||
    hospital.facilities?.bloodBank ||
    false,
  oxygen: hospital.oxygenAvailable || false,
  ventilator:
    hospital.facilities?.ventilator ||
    (hospital.availability?.ventilators ?? 0) > 0 ||
    false
});

const normalizeHospitalDoc = (hospital) => {
  const document = typeof hospital.toObject === "function" ? hospital.toObject() : hospital;
  const lat = document.location?.latitude ?? document.location?.lat;
  const lng = document.location?.longitude ?? document.location?.lng;
  const address = document.address || document.location?.address || "";
  const city = document.city || document.location?.city || "Bengaluru";
  const facilities = getHospitalFacilities(document);
  const icuAvailable = document.icuBeds?.available ?? document.availability?.icuBeds ?? null;
  const generalAvailable = document.generalBeds?.available ?? document.availability?.traumaBeds ?? null;

  return {
    ...document,
    address,
    city,
    latitude: lat,
    longitude: lng,
    location: {
      ...(document.location || {}),
      address,
      city,
      lat,
      lng,
      latitude: lat,
      longitude: lng
    },
    icuBeds: {
      total: document.icuBeds?.total ?? null,
      available: icuAvailable
    },
    generalBeds: {
      total: document.generalBeds?.total ?? null,
      available: generalAvailable
    },
    facilities: {
      ...(document.facilities || {}),
      ...facilities
    },
    availability: {
      emergency: facilities.emergency,
      icuBeds: icuAvailable,
      ventilators: document.availability?.ventilators ?? null,
      traumaBeds: document.availability?.traumaBeds ?? generalAvailable
    },
    availabilitySource: document.availabilitySource || "unknown",
    isAvailable: document.status !== "Offline" && document.status !== "Full" && document.isAvailable !== false
  };
};

const OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];
const nearbySearchCache = new Map();

const fetchOverpassHospitals = async (lat, lng, radius) => {
  const overpassQuery =
    `[out:json][timeout:12];(` +
    `node["amenity"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `way["amenity"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `relation["amenity"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `node["healthcare"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `way["healthcare"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `relation["healthcare"="hospital"](around:${radius * 1000},${lat},${lng});` +
    `);out center tags;`;

  for (let index = 0; index < OVERPASS_ENDPOINTS.length; index += 1) {
    const endpoint = OVERPASS_ENDPOINTS[index];
    const timeoutMs = 20000 + (index * 10000);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      console.log(`Overpass request: ${endpoint}`);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SmartEmergencyResponse/1.0"
        },
        body: new URLSearchParams({ data: overpassQuery }).toString(),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const body = await response.text();
        console.error(
          `Overpass request failed: endpoint=${endpoint} status=${response.status} body=${body.slice(0, 160)}`
        );
        continue;
      }

      const data = await response.json();
      const elements = Array.isArray(data.elements) ? data.elements : [];
      console.log(`Overpass returned ${elements.length} raw hospital elements`);
      return elements;
    } catch (error) {
      clearTimeout(timeoutId);
      console.error(
        `Overpass request failed: endpoint=${endpoint} error=${error.name === "AbortError" ? "timeout" : error.message}`
      );
    }
  }

  return null;
};

router.get("/geocode", async (req, res) => {
  const locationText = (req.query.location || "").trim();

  if (!locationText) {
    return res.status(400).json({
      success: false,
      message: "Location text is required"
    });
  }

  try {
    let latitude;
    let longitude;
    let displayName;

    try {
      const url =
        "https://nominatim.openstreetmap.org/search?" +
        new URLSearchParams({
          q: locationText,
          format: "json",
          limit: "1",
        }).toString();
      const nominatimResponse = await fetch(url, {
        headers: { "User-Agent": "SmartEmergencyResponse/1.0" }
      });

      if (nominatimResponse.ok) {
        const results = await nominatimResponse.json();
        if (results.length) {
          latitude = Number(results[0].lat);
          longitude = Number(results[0].lon);
          displayName = results[0].display_name;
        }
      } else {
        console.error(
          `Nominatim geocoding failed: status=${nominatimResponse.status}`
        );
      }
    } catch (error) {
      console.error(`Nominatim geocoding failed: ${error.message}`);
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      const photonUrl =
        "https://photon.komoot.io/api?" +
        new URLSearchParams({
          q: locationText,
          limit: "1",
        }).toString();
      const photonResponse = await fetch(photonUrl);

      if (!photonResponse.ok) {
        throw new Error(`Geocoding fallback returned ${photonResponse.status}`);
      }

      const photonData = await photonResponse.json();
      const feature = photonData.features?.[0];
      if (!feature) {
        return res.status(404).json({
          success: false,
          message: "Unable to determine accident location"
        });
      }

      longitude = Number(feature.geometry.coordinates[0]);
      latitude = Number(feature.geometry.coordinates[1]);
      displayName =
        [
          feature.properties.name,
          feature.properties.street,
          feature.properties.city,
          feature.properties.state,
          feature.properties.country
        ].filter(Boolean).join(", ");
    }

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(502).json({
        success: false,
        message: "Geocoding service returned invalid coordinates"
      });
    }

    res.json({
      success: true,
      latitude,
      longitude,
      displayName: displayName || locationText
    });
  } catch (error) {
    res.status(502).json({
      success: false,
      message: "Unable to determine accident location"
    });
  }
});


// FIND HOSPITALS NEAR COORDINATES
router.get("/nearby", async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radius = req.query.radius === undefined ? 25 : Number(req.query.radius);
  const requestedLimit = req.query.limit === undefined ? 50 : Number(req.query.limit);

  if (
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180
  ) {
    return res.status(400).json({
      success: false,
      message: "Valid latitude and longitude are required"
    });
  }

  if (!Number.isFinite(radius) || radius <= 0 || radius > 500) {
    return res.status(400).json({
      success: false,
      message: "Radius must be a positive value no greater than 500 km"
    });
  }

  if (!Number.isFinite(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    return res.status(400).json({
      success: false,
      message: "Limit must be between 1 and 100"
    });
  }

  const search = (req.query.q || "").trim().toLowerCase();
  const cacheKey = `${lat.toFixed(6)},${lng.toFixed(6)},${radius},${search},${requestedLimit}`;
  const cached = nearbySearchCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < 5 * 60 * 1000) {
    return res.json(cached.response);
  }

  try {
    const hospitals = await Hospital.find({});
    console.log(
      `Searching nearby hospitals: lat=${lat}, lng=${lng}, radius=${radius} km`
    );
    console.log(`MongoDB hospitals found: ${hospitals.length}`);

    let nearby = hospitals
      .map((hospital) => {
        const document = normalizeHospitalDoc(hospital);
        const hospitalLat = document.latitude;
        const hospitalLng = document.longitude;

        if (
          !Number.isFinite(hospitalLat) ||
          !Number.isFinite(hospitalLng)
        ) {
          return null;
        }

        const distanceKm =
          Math.round(
            haversineDistanceKm(lat, lng, hospitalLat, hospitalLng) * 10
          ) / 10;
        const facilities = getHospitalFacilities(document);
        const emergencyScore =
          (facilities.emergency ? 25 : 0) +
          (facilities.traumaCare ? 30 : 0) +
          (facilities.icu ? 20 : 0) +
          (facilities.ambulance ? 15 : 0) +
          (document.isAvailable !== false ? 10 : 0) -
          Math.min(distanceKm * 0.5, 20);

        return {
          ...document,
          source: "emergency_database",
          latitude: hospitalLat,
          longitude: hospitalLng,
          distanceKm,
          emergencyScore: Math.max(0, Math.round(emergencyScore)),
          emergencySuitable:
            facilities.emergency &&
            facilities.traumaCare &&
            facilities.icu &&
            document.isAvailable !== false,
          ...facilities
        };
      })
      .filter((hospital) => hospital && hospital.distanceKm <= radius);

    let osmAvailable = true;

    try {
      const osmElements = await fetchOverpassHospitals(lat, lng, radius);

      if (osmElements === null) {
        osmAvailable = false;
        console.error("Overpass request failed on all configured endpoints");
      }

      const osmHospitals = (osmElements || []).slice(0, 500)
        .map((element) => {
          const hospitalLat =
            Number.isFinite(element.lat)
              ? element.lat
              : Number(element.center?.lat);
          const hospitalLng =
            Number.isFinite(element.lon)
              ? element.lon
              : Number(element.center?.lon);

          if (
            !Number.isFinite(hospitalLat) ||
            !Number.isFinite(hospitalLng)
          ) {
            return null;
          }

          const distanceKm =
            Math.round(
              haversineDistanceKm(lat, lng, hospitalLat, hospitalLng) * 10
            ) / 10;

          if (distanceKm > radius) {
            return null;
          }

          const tags = element.tags || {};
          const emergencyTag =
            tags.emergency === "yes" ||
            tags["emergency:medical"] === "yes";
          const addressParts = [
            tags["addr:housenumber"],
            tags["addr:street"],
            tags["addr:suburb"],
            tags["addr:district"]
          ].filter(Boolean);
          return {
            _id: `osm-${element.type}-${element.id}`,
            name: tags.name || tags["name:en"] || "Nearby Hospital",
            address:
              tags["addr:full"] ||
              addressParts.join(", ") ||
              tags.address ||
              "Address information unavailable",
            city: tags["addr:city"] || "",
            phone: tags.phone || tags["contact:phone"] || "",
            website: tags.website || tags["contact:website"] || "",
            latitude: hospitalLat,
            longitude: hospitalLng,
            location: { latitude: hospitalLat, longitude: hospitalLng },
            distanceKm,
            source: "openstreetmap",
            emergency: emergencyTag ? true : null,
            icu: tags.icu === "yes" ? true : null,
            traumaCare:
              tags["emergency:trauma"] === "yes" ||
              tags.trauma === "yes"
                ? true
                : null,
            ambulance:
              tags.ambulance === "yes" ||
              tags["emergency_ambulance"] === "yes"
                ? true
                : null,
            bloodBank: tags.blood_bank === "yes" ? true : null,
            oxygen: null,
            ventilator: null,
            facilityInformation: "Emergency facility details unavailable",
            emergencyScore: 20 - Math.min(distanceKm * 0.5, 20),
            emergencySuitable: false
          };
        })
        .filter(Boolean);

      console.log(`OpenStreetMap hospitals found: ${osmHospitals.length}`);
      if (osmHospitals.length === 0) {
        console.log("Overpass returned 0 hospitals.");
      }
      let duplicatesRemoved = 0;

      const uniqueOsmHospitals = [];
      for (const osmHospital of osmHospitals) {
        const normalizedName = osmHospital.name
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        const duplicateOsm = uniqueOsmHospitals.find((existingHospital) => {
          const existingName = (existingHospital.name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const sameName =
            normalizedName &&
            existingName &&
            (normalizedName === existingName ||
              normalizedName.includes(existingName) ||
              existingName.includes(normalizedName));
          const close =
            haversineDistanceKm(
              existingHospital.latitude,
              existingHospital.longitude,
              osmHospital.latitude,
              osmHospital.longitude
            ) < 0.5;
          return sameName && close;
        });

        if (!duplicateOsm) {
          uniqueOsmHospitals.push(osmHospital);
        } else {
          duplicatesRemoved += 1;
        }
      }

      for (const osmHospital of uniqueOsmHospitals) {
        const normalizedName = osmHospital.name
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");
        const duplicate = nearby.find((databaseHospital) => {
          const databaseName = (databaseHospital.name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const nearbyCoordinates =
            haversineDistanceKm(
              databaseHospital.latitude,
              databaseHospital.longitude,
              osmHospital.latitude,
              osmHospital.longitude
            ) < 0.5;
          const normalizedMatch =
            normalizedName &&
            databaseName &&
            (normalizedName === databaseName ||
              normalizedName.includes(databaseName) ||
              databaseName.includes(normalizedName));

          return nearbyCoordinates && normalizedMatch;
        });

        if (!duplicate) {
          nearby.push(osmHospital);
        } else {
          duplicatesRemoved += 1;
        }
      }

      console.log(`Duplicates removed: ${duplicatesRemoved}`);
    } catch (osmError) {
      console.error("OpenStreetMap hospital discovery failed:", osmError);
      osmAvailable = false;
    }

    if (search) {
      nearby = nearby.filter((hospital) => {
        const facilityMatch =
          (search.includes("emergency") && hospital.emergency) ||
          (search.includes("icu") && hospital.icu) ||
          (search.includes("trauma") && hospital.traumaCare) ||
          (search.includes("blood") && hospital.bloodBank) ||
          (search.includes("oxygen") && hospital.oxygen) ||
          (search.includes("ambulance") && hospital.ambulance) ||
          (search.includes("ventilator") && hospital.ventilator);

        return (
          facilityMatch ||
          hospital.name?.toLowerCase().includes(search) ||
          hospital.city?.toLowerCase().includes(search) ||
          hospital.address?.toLowerCase().includes(search)
        );
      });
    }

    nearby.sort((a, b) =>
      (b.emergencyScore || 0) - (a.emergencyScore || 0) ||
      a.distanceKm - b.distanceKm
    );
    const allHospitalCount = nearby.length;
    const openStreetMapCount =
      nearby.filter((hospital) => hospital.source === "openstreetmap").length;
    nearby = nearby.slice(0, requestedLimit);
    console.log(`Final hospitals: ${allHospitalCount}, returned: ${nearby.length}`);

    const response = {
      success: true,
      count: nearby.length,
      totalAvailable: allHospitalCount,
      radiusKm: radius,
      searchLocation: { latitude: lat, longitude: lng },
      osmAvailable,
      mongoDbCount: hospitals.length,
      openStreetMapCount,
      hospitals: nearby
    };
    nearbySearchCache.set(cacheKey, {
      createdAt: Date.now(),
      response
    });
    res.json(response);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to search nearby hospitals",
      error: error.message
    });
  }
});


// GET ALL / SEARCH HOSPITALS
router.get("/", async (req, res) => {
  try {
    const search = (req.query.q || req.query.search || "").trim();
    let query = {};

    if (search) {
      const facilityTerms = search.toLowerCase();
      const regex = {
        $regex: search,
        $options: "i"
      };

      const conditions = [
        { name: regex },
        { address: regex },
        { city: regex },
        { "location.address": regex },
        { "location.city": regex }
      ];

      if (facilityTerms.includes("emergency")) {
        conditions.push(
          { "facilities.emergency": true },
          { emergencyDepartment: true }
        );
      }
      if (facilityTerms.includes("icu")) {
        conditions.push(
          { "facilities.icu": true },
          { "icuBeds.available": { $gt: 0 } }
        );
      }
      if (facilityTerms.includes("trauma")) {
        conditions.push(
          { "facilities.traumaCare": true },
          { traumaCenter: true }
        );
      }
      if (facilityTerms.includes("blood")) {
        conditions.push(
          { "facilities.bloodBank": true },
          { bloodBank: true }
        );
      }
      if (facilityTerms.includes("oxygen")) {
        conditions.push({ oxygenAvailable: true });
      }
      if (facilityTerms.includes("ambulance")) {
        conditions.push({ ambulanceAvailable: true });
      }
      if (facilityTerms.includes("ventilator")) {
        conditions.push({ "facilities.ventilator": true });
      }

      query = { $or: conditions };
    }

    const hospitals = await Hospital.find(query).sort({ rating: -1 });
    const normalizedHospitals = hospitals.map(normalizeHospitalDoc);

    res.json({
      success: true,
      count: normalizedHospitals.length,
      hospitals: normalizedHospitals
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch hospitals",
      error: error.message
    });
  }
});


// GET SINGLE HOSPITAL
router.get("/:id", async (req, res) => {
  try {
    const hospital = await Hospital.findById(req.params.id);

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found"
      });
    }

    res.json({
      success: true,
      hospital: normalizeHospitalDoc(hospital)
    });

  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid hospital ID"
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to fetch hospital",
      error: error.message
    });
  }
});


// CREATE HOSPITAL
router.post("/", async (req, res) => {
  try {
    const hospital = await Hospital.create(req.body);
    nearbySearchCache.clear();

    res.status(201).json({
      success: true,
      hospital: normalizeHospitalDoc(hospital)
    });

  } catch (error) {
    res.status(400).json({
      success: false,
      message: "Failed to create hospital",
      error: error.message
    });
  }
});


// UPDATE HOSPITAL AVAILABILITY
router.patch("/:id/availability", async (req, res) => {
  try {
    const hospital = await Hospital.findById(req.params.id);

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found"
      });
    }

    const incoming = req.body.availability || req.body || {};
    for (const key of ["emergency", "traumaCare"]) {
      if (incoming[key] !== undefined && typeof incoming[key] !== "boolean") {
        return res.status(400).json({
          success: false,
          message: `${key} availability must be a boolean`
        });
      }
    }
    if (incoming.emergency !== undefined) {
      hospital.availability.emergency = Boolean(incoming.emergency);
      hospital.emergencyDepartment = incoming.emergency;
      hospital.facilities.emergency = incoming.emergency;
    }
    if (incoming.traumaCare !== undefined) {
      hospital.traumaCenter = incoming.traumaCare;
      hospital.facilities.traumaCare = incoming.traumaCare;
    }
    if (incoming.icuBeds !== undefined) {
      hospital.availability.icuBeds = Math.max(0, Number(incoming.icuBeds) || 0);
    }
    if (incoming.ventilators !== undefined) {
      hospital.availability.ventilators = Math.max(0, Number(incoming.ventilators) || 0);
    }
    if (incoming.traumaBeds !== undefined) {
      hospital.availability.traumaBeds = Math.max(0, Number(incoming.traumaBeds) || 0);
    }
    if (
      incoming.emergency !== undefined ||
      incoming.traumaCare !== undefined ||
      incoming.icuBeds !== undefined ||
      incoming.traumaBeds !== undefined
    ) {
      hospital.availabilitySource = "staff_reported";
    }

    await hospital.save();
    nearbySearchCache.clear();

    if (req.io) {
      req.io.emit("hospital_beds_updated", {
        hospitalId: hospital._id,
        name: hospital.name,
        icuBeds: hospital.icuBeds,
        generalBeds: hospital.generalBeds,
        availability: hospital.availability,
        status: hospital.status,
        updatedAt: new Date().toISOString()
      });
    }

    res.json({
      success: true,
      hospital: normalizeHospitalDoc(hospital)
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update availability",
      error: error.message
    });
  }
});

router.clearNearbyCache = () => {
  nearbySearchCache.clear();
};

module.exports = router;