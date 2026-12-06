const { haversineDistanceKm, estimateTravelMinutes, validateLatLng } = require("../utils/geospatial");

const ROUTE_CACHE_TTL_MS = 2 * 60 * 1000;
const routeCache = new Map();

const buildCacheKey = (fromLat, fromLng, toLat, toLng) =>
  `${fromLat.toFixed(4)},${fromLng.toFixed(4)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;

const getRouteWithEta = async (fromLatRaw, fromLngRaw, toLatRaw, toLngRaw) => {
  const origin = validateLatLng(fromLatRaw, fromLngRaw);
  const destination = validateLatLng(toLatRaw, toLngRaw);

  if (!origin.valid || !destination.valid) {
    throw new Error("Valid origin and destination coordinates are required for routing.");
  }

  const fromLat = origin.latitude;
  const fromLng = origin.longitude;
  const toLat = destination.latitude;
  const toLng = destination.longitude;

  const cacheKey = buildCacheKey(fromLat, fromLng, toLat, toLng);
  const cached = routeCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < ROUTE_CACHE_TTL_MS) {
    return { ...cached.route, cached: true };
  }

  const straightLineKm =
    Math.round(haversineDistanceKm(fromLat, fromLng, toLat, toLng) * 10) / 10;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const response = await fetch(osrmUrl, {
      headers: { "User-Agent": "SmartEmergencyResponse/1.0" },
      signal: controller.signal
    });

    if (response.ok) {
      const data = await response.json();
      const route = data?.routes?.[0];
      if (route && Array.isArray(route.geometry?.coordinates)) {
        const result = {
          available: true,
          provider: "osrm",
          isApproximate: false,
          distanceKm: Math.round((route.distance / 1000) * 10) / 10,
          durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          coordinates: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
          notice: "Road route calculated via OSRM"
        };
        if (routeCache.size > 200) routeCache.clear();
        routeCache.set(cacheKey, { createdAt: Date.now(), route: result });
        return result;
      }
    }
  } catch (error) {
    console.warn("OSRM routing unavailable, using approximate fallback:", error.message);
  } finally {
    clearTimeout(timeoutId);
  }

  return {
    available: false,
    provider: "haversine_fallback",
    isApproximate: true,
    distanceKm: straightLineKm,
    durationMinutes: estimateTravelMinutes(straightLineKm, 35),
    coordinates: [
      [fromLat, fromLng],
      [toLat, toLng]
    ],
    notice: "Road routing service unavailable; showing approximate straight-line estimate."
  };
};

module.exports = {
  getRouteWithEta
};
