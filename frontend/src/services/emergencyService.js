const isValidCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

export const getCurrentLocation = () =>
  new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const error = new Error("Geolocation is not supported by this browser.");
      error.code = "UNSUPPORTED";
      reject(error);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (
          !isValidCoordinate(coords.latitude, -90, 90) ||
          !isValidCoordinate(coords.longitude, -180, 180)
        ) {
          reject(new Error("GPS returned invalid coordinates."));
          return;
        }

        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
      },
      reject,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  });

export const createEmergencyReport = ({
  latitude,
  longitude,
  incidentType,
  description = "",
  locationText,
  severity = "Severe",
}) => {
  if (
    !isValidCoordinate(latitude, -90, 90) ||
    !isValidCoordinate(longitude, -180, 180)
  ) {
    throw new Error("Emergency report requires valid GPS coordinates.");
  }

  return {
    reportId: `ER${Date.now().toString().slice(-8)}`,
    incidentType,
    description,
    severity,
    locationText: locationText || "Location captured from GPS",
    latitude,
    longitude,
    timestamp: new Date().toISOString(),
  };
};
