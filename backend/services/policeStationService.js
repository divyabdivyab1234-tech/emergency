const mongoose = require("mongoose");
const PoliceStation = require("../models/PoliceStation");
const { haversineDistanceKm, isCoordinate } = require("../utils/geospatial");
const { queryOverpass } = require("./overpassService");
const { isSimulationModeEnabled } = require("../utils/demoWorkflow");

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const nearbySearchCache = new Map();

const createOverpassQuery = (latitude, longitude, radiusKm) => {
  const radiusMeters = radiusKm * 1000;
  const selectors = ["node", "way", "relation"];
  const queries = selectors.flatMap((selector) => [
    `${selector}["amenity"="police"](around:${radiusMeters},${latitude},${longitude});`,
    `${selector}["police"="station"](around:${radiusMeters},${latitude},${longitude});`
  ]);

  return `[out:json][timeout:10];(${queries.join("")});out center tags;`;
};

const fetchOverpassElements = async (latitude, longitude, radiusKm) => {
  const query = createOverpassQuery(latitude, longitude, radiusKm);
  return queryOverpass(query, {
    baseTimeoutMs: 6000,
    stepTimeoutMs: 2000,
    context: "police"
  });
};

const getStationCoordinates = (element) => {
  const latitude = Number.isFinite(element.lat)
    ? element.lat
    : Number(element.center?.lat);
  const longitude = Number.isFinite(element.lon)
    ? element.lon
    : Number(element.center?.lon);

  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return { latitude, longitude };
};

const normalizeStation = (element, originLatitude, originLongitude, radiusKm) => {
  const coordinates = getStationCoordinates(element);
  if (!coordinates) return null;

  const distanceKm = haversineDistanceKm(
    originLatitude,
    originLongitude,
    coordinates.latitude,
    coordinates.longitude
  );
  if (distanceKm > radiusKm) return null;

  const tags = element.tags || {};
  const addressParts = [
    tags["addr:housenumber"],
    tags["addr:street"],
    tags["addr:suburb"],
    tags["addr:city"],
    tags["addr:state"]
  ].filter(Boolean);

  return {
    id: `${element.type}/${element.id}`,
    name: tags.name || tags["name:en"] || "Name unavailable",
    address:
      tags["addr:full"] ||
      addressParts.join(", ") ||
      tags.address ||
      "Address information unavailable",
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    distanceKm: Math.round(distanceKm * 10) / 10,
    contact: {
      phone: tags.phone || tags["contact:phone"] || null,
      email: tags.email || tags["contact:email"] || null,
      website: tags.website || tags["contact:website"] || null
    },
    source: "openstreetmap"
  };
};

const cacheResult = (key, result) => {
  if (nearbySearchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = nearbySearchCache.keys().next().value;
    if (oldestKey) nearbySearchCache.delete(oldestKey);
  }

  nearbySearchCache.set(key, {
    createdAt: Date.now(),
    result
  });
};

const getRegisteredStations = async (latitude, longitude, radiusKm) => {
  if (mongoose.connection.readyState !== 1) return [];
  try {
    const filter = { status: { $ne: "Offline" } };
    if (!isSimulationModeEnabled()) {
      filter.isDemoData = { $ne: true };
    }
    const docs = await PoliceStation.find(filter).lean();
    return docs
      .map((doc) => {
        const lat = Number(doc.location?.lat);
        const lng = Number(doc.location?.lng);
        if (!isCoordinate(lat, -90, 90) || !isCoordinate(lng, -180, 180)) {
          return null;
        }
        const distanceKm = haversineDistanceKm(latitude, longitude, lat, lng);
        if (distanceKm > radiusKm) return null;
        return {
          id: `db/${doc._id}`,
          name: doc.name || "Name unavailable",
          address: doc.address || "Address information unavailable",
          latitude: lat,
          longitude: lng,
          distanceKm: Math.round(distanceKm * 10) / 10,
          contact: {
            phone: doc.isVerifiedContact && doc.phone ? doc.phone : null,
            email: doc.isVerifiedContact && doc.email ? doc.email : null,
            website: null
          },
          isDemoData: Boolean(doc.isDemoData),
          source: doc.isDemoData ? "demo_simulation" : "registered_database"
        };
      })
      .filter(Boolean);
  } catch (error) {
    console.error("Registered police station lookup failed:", error.message);
    return [];
  }
};

const findNearbyPoliceStations = async (latitude, longitude, radiusKm = 10) => {
  const simulationMode = isSimulationModeEnabled();
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)},${radiusKm},${simulationMode}`;
  const cached = nearbySearchCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return { ...cached.result, cached: true };
  }

  const [registeredStations, elements] = await Promise.all([
    getRegisteredStations(latitude, longitude, radiusKm),
    fetchOverpassElements(latitude, longitude, radiusKm)
  ]);

  if (elements === null && registeredStations.length === 0) {
    return {
      available: false,
      stations: [],
      radiusKm,
      cached: false
    };
  }

  const osmStations = (elements || [])
    .map((element) =>
      normalizeStation(element, latitude, longitude, radiusKm)
    )
    .filter(Boolean);

  const uniqueStations = [...registeredStations];
  for (const station of osmStations) {
    const duplicate = uniqueStations.some(
      (existing) =>
        haversineDistanceKm(
          existing.latitude,
          existing.longitude,
          station.latitude,
          station.longitude
        ) < 0.01 ||
        (station.name !== "Name unavailable" &&
          existing.name === station.name &&
          haversineDistanceKm(
            existing.latitude,
            existing.longitude,
            station.latitude,
            station.longitude
          ) < 0.05)
    );
    if (!duplicate) uniqueStations.push(station);
  }

  uniqueStations.sort((first, second) => first.distanceKm - second.distanceKm);
  const result = {
    available: true,
    stations: uniqueStations,
    radiusKm,
    cached: false
  };
  cacheResult(cacheKey, result);
  return result;
};

module.exports = {
  findNearbyPoliceStations,
  getRegisteredStations
};
