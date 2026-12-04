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

const isCoordinate = (value, minimum, maximum) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= minimum &&
  value <= maximum;

const validateLatLng = (rawLat, rawLng) => {
  if (
    rawLat === undefined ||
    rawLat === null ||
    rawLat === "" ||
    rawLng === undefined ||
    rawLng === null ||
    rawLng === ""
  ) {
    return { valid: false, latitude: null, longitude: null };
  }

  const latitude = Number(rawLat);
  const longitude = Number(rawLng);
  if (!isCoordinate(latitude, -90, 90) || !isCoordinate(longitude, -180, 180)) {
    return { valid: false, latitude: null, longitude: null };
  }

  return { valid: true, latitude, longitude };
};

// Straight-line Haversine travel time estimate (not road-network routing)
const estimateTravelMinutes = (distanceKm, averageSpeedKmh = 38) => {
  if (distanceKm === null || distanceKm === undefined || !Number.isFinite(Number(distanceKm))) {
    return null;
  }
  return Math.max(2, Math.round((Number(distanceKm) / averageSpeedKmh) * 60));
};

module.exports = {
  haversineDistanceKm,
  isCoordinate,
  validateLatLng,
  estimateTravelMinutes
};
