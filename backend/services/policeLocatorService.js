const PoliceStation = require("../models/PoliceStation");

const OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];

const NON_STATION_KEYWORDS = ["police box", "booth", "kiosk", "checkpoint", "traffic signal"];

const toRadians = (deg) => (deg * Math.PI) / 180;

const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
};

const isValidCoords = (lat, lng) =>
  Number.isFinite(lat) &&
  lat >= -90 &&
  lat <= 90 &&
  Number.isFinite(lng) &&
  lng >= -180 &&
  lng <= 180;

const geocodeAddress = async (locationText) => {
  const query = String(locationText || "").trim();
  if (!query) {
    throw new Error("Location text is required for geocoding.");
  }

  const googleKey = process.env.GOOGLE_MAPS_API_KEY;
  if (googleKey) {
    try {
      const url =
        "https://maps.googleapis.com/maps/api/geocode/json?" +
        new URLSearchParams({ address: query, key: googleKey }).toString();
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const first = data.results?.[0];
        const lat = Number(first?.geometry?.location?.lat);
        const lng = Number(first?.geometry?.location?.lng);
        if (data.status === "OK" && isValidCoords(lat, lng)) {
          return {
            latitude: lat,
            longitude: lng,
            displayName: first.formatted_address || query,
            provider: "google_maps"
          };
        }
      }
    } catch (err) {
      console.warn("Google Geocoding fallback triggered:", err.message);
    }
  }

  try {
    const nominatimUrl =
      "https://nominatim.openstreetmap.org/search?" +
      new URLSearchParams({ q: query, format: "json", limit: "1" }).toString();
    const res = await fetch(nominatimUrl, {
      headers: { "User-Agent": "SmartRescuePoliceAlert/1.0" }
    });
    if (res.ok) {
      const results = await res.json();
      const first = results?.[0];
      const lat = Number(first?.lat);
      const lng = Number(first?.lon);
      if (isValidCoords(lat, lng)) {
        return {
          latitude: lat,
          longitude: lng,
          displayName: first.display_name || query,
          provider: "nominatim"
        };
      }
    }
  } catch (err) {
    console.warn("Nominatim geocoding failed:", err.message);
  }

  const photonUrl =
    "https://photon.komoot.io/api?" +
    new URLSearchParams({ q: query, limit: "1" }).toString();
  const photonRes = await fetch(photonUrl);
  if (!photonRes.ok) {
    throw new Error("Geocoding service unavailable.");
  }
  const photonData = await photonRes.json();
  const feature = photonData.features?.[0];
  if (!feature) {
    return null;
  }

  const lng = Number(feature.geometry?.coordinates?.[0]);
  const lat = Number(feature.geometry?.coordinates?.[1]);
  if (!isValidCoords(lat, lng)) {
    return null;
  }

  const displayName = [
    feature.properties?.name,
    feature.properties?.street,
    feature.properties?.city,
    feature.properties?.state,
    feature.properties?.country
  ]
    .filter(Boolean)
    .join(", ");

  return {
    latitude: lat,
    longitude: lng,
    displayName: displayName || query,
    provider: "photon"
  };
};

const fetchGooglePlacesPolice = async (lat, lng, radiusKm) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return { configured: false, stations: [] };

  try {
    const nearbyUrl =
      "https://maps.googleapis.com/maps/api/place/nearbysearch/json?" +
      new URLSearchParams({
        location: `${lat},${lng}`,
        rankby: "distance",
        type: "police",
        key: apiKey
      }).toString();

    const response = await fetch(nearbyUrl);
    if (!response.ok) {
      throw new Error(`Google Places HTTP ${response.status}`);
    }
    const data = await response.json();
    if (data.status !== "OK" && data.status !== "ZERO_RESULTS") {
      throw new Error(`Google Places status ${data.status}`);
    }

    const candidates = (data.results || []).slice(0, 8);
    const enriched = [];

    for (const place of candidates) {
      const pLat = Number(place.geometry?.location?.lat);
      const pLng = Number(place.geometry?.location?.lng);
      if (!isValidCoords(pLat, pLng)) continue;

      const distanceKm = haversineDistanceKm(lat, lng, pLat, pLng);
      if (distanceKm > radiusKm) continue;

      let phone = "";
      let address = place.vicinity || "";
      if (enriched.length < 3 && place.place_id) {
        try {
          const detailsUrl =
            "https://maps.googleapis.com/maps/api/place/details/json?" +
            new URLSearchParams({
              place_id: place.place_id,
              fields: "formatted_phone_number,international_phone_number,formatted_address",
              key: apiKey
            }).toString();
          const detailsRes = await fetch(detailsUrl);
          if (detailsRes.ok) {
            const detailsData = await detailsRes.json();
            phone =
              detailsData.result?.international_phone_number ||
              detailsData.result?.formatted_phone_number ||
              "";
            address = detailsData.result?.formatted_address || address;
          }
        } catch {
          // Keep vicinity address if Place Details lookup fails
        }
      }

      enriched.push({
        stationKey: `gmaps_${place.place_id}`,
        placeId: place.place_id || "",
        name: place.name || "Police Station",
        address: address || "Address unavailable from location service",
        city: "",
        phone,
        location: { lat: pLat, lng: pLng },
        distanceKm,
        source: "google_places",
        status: place.business_status === "CLOSED_PERMANENTLY" ? "Offline" : "Online"
      });
    }

    return { configured: true, stations: enriched };
  } catch (error) {
    console.warn("Google Places police lookup failed:", error.message);
    return { configured: true, error: error.message, stations: [] };
  }
};

const fetchOverpassPolice = async (lat, lng, radiusKm) => {
  const radiusMeters = Math.round(Math.min(radiusKm, 50) * 1000);
  const query =
    `[out:json][timeout:12];(` +
    `node["amenity"="police"](around:${radiusMeters},${lat},${lng});` +
    `way["amenity"="police"](around:${radiusMeters},${lat},${lng});` +
    `relation["amenity"="police"](around:${radiusMeters},${lat},${lng});` +
    `);out center tags;`;

  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i += 1) {
    const endpoint = OVERPASS_ENDPOINTS[i];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 14000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SmartRescuePoliceAlert/1.0"
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) continue;

      const data = await response.json();
      const elements = Array.isArray(data.elements) ? data.elements : [];

      const stations = elements
        .map((el) => {
          const pLat = Number.isFinite(el.lat) ? el.lat : Number(el.center?.lat);
          const pLng = Number.isFinite(el.lon) ? el.lon : Number(el.center?.lon);
          if (!isValidCoords(pLat, pLng)) return null;

          const distanceKm = haversineDistanceKm(lat, lng, pLat, pLng);
          if (distanceKm > radiusKm) return null;

          const tags = el.tags || {};
          const name = tags.name || tags["name:en"] || "";
          const addressParts = [
            tags["addr:housenumber"],
            tags["addr:street"],
            tags["addr:suburb"],
            tags["addr:city"] || tags["addr:district"]
          ].filter(Boolean);

          return {
            stationKey: `osm_${el.type}_${el.id}`,
            placeId: "",
            name: name || "Local Police Station",
            hasExplicitName: Boolean(name),
            address:
              tags["addr:full"] ||
              addressParts.join(", ") ||
              tags.address ||
              `Near ${pLat.toFixed(4)}, ${pLng.toFixed(4)}`,
            city: tags["addr:city"] || tags["addr:district"] || "",
            phone: tags.phone || tags["contact:phone"] || "",
            location: { lat: pLat, lng: pLng },
            distanceKm,
            source: "openstreetmap",
            status: "Online"
          };
        })
        .filter(Boolean);

      return { available: true, stations };
    } catch {
      clearTimeout(timeoutId);
    }
  }

  return { available: false, stations: [] };
};

const isSuitableStation = (candidate) => {
  if (!candidate || candidate.status === "Offline") return false;
  const lower = (candidate.name || "").toLowerCase();
  return !NON_STATION_KEYWORDS.some((kw) => lower.includes(kw));
};

const upsertSelectedStation = async (station) => {
  if (!station) return null;

  const existing = await PoliceStation.findOne({ stationKey: station.stationKey });
  if (existing) {
    if (!existing.phone && station.phone) existing.phone = station.phone;
    if (
      (!existing.address || existing.address.startsWith("Near ")) &&
      station.address
    ) {
      existing.address = station.address;
    }
    await existing.save();
    return existing;
  }

  return PoliceStation.create({
    stationKey: station.stationKey,
    name: station.name,
    address: station.address,
    city: station.city || "",
    phone: station.phone || "",
    location: {
      lat: station.location.lat,
      lng: station.location.lng
    },
    source: station.source || "openstreetmap",
    placeId: station.placeId || "",
    status: station.status || "Online"
  });
};

const findNearestSuitablePoliceStation = async (lat, lng, options = {}) => {
  const radiusKm = Math.min(
    50,
    Math.max(1, Number(options.radiusKm || process.env.POLICE_SEARCH_RADIUS_KM || 25))
  );

  const candidates = [];
  const providersChecked = [];

  // 1. Google Maps Places API (if GOOGLE_MAPS_API_KEY is configured)
  const googleResult = await fetchGooglePlacesPolice(lat, lng, radiusKm);
  if (googleResult.configured) {
    providersChecked.push("google_places");
    candidates.push(...googleResult.stations);
  }

  // 2. OpenStreetMap Overpass API (if Google wasn't configured or returned none)
  if (candidates.length === 0) {
    const osmResult = await fetchOverpassPolice(lat, lng, radiusKm);
    providersChecked.push("openstreetmap");
    if (osmResult.available) {
      candidates.push(...osmResult.stations);
    }
  }

  // 3. MongoDB PoliceStation collection (registered / previously resolved stations)
  const dbStations = await PoliceStation.find({ status: { $ne: "Offline" } });
  providersChecked.push("mongodb");
  for (const doc of dbStations) {
    const dLat = Number(doc.location?.lat);
    const dLng = Number(doc.location?.lng);
    if (!isValidCoords(dLat, dLng)) continue;

    const distanceKm = haversineDistanceKm(lat, lng, dLat, dLng);
    if (distanceKm > radiusKm) continue;

    const alreadyPresent = candidates.some(
      (c) =>
        c.stationKey === doc.stationKey ||
        haversineDistanceKm(c.location.lat, c.location.lng, dLat, dLng) < 0.15
    );
    if (!alreadyPresent) {
      candidates.push({
        _id: doc._id,
        stationKey: doc.stationKey,
        placeId: doc.placeId || "",
        name: doc.name,
        hasExplicitName: true,
        address: doc.address,
        city: doc.city || "",
        phone: doc.phone || "",
        location: { lat: dLat, lng: dLng },
        distanceKm,
        source: doc.source || "registered",
        status: doc.status || "Online"
      });
    }
  }

  if (candidates.length === 0) {
    return {
      found: false,
      station: null,
      candidatesEvaluated: 0,
      providersChecked,
      reason: `No police stations found within ${radiusKm} km from configured location services.`
    };
  }

  const suitable = candidates.filter(isSuitableStation);
  const pool = suitable.length > 0 ? suitable : candidates.filter((c) => c.status !== "Offline");

  if (pool.length === 0) {
    return {
      found: false,
      station: null,
      candidatesEvaluated: candidates.length,
      providersChecked,
      reason: "Nearby police stations are currently marked Offline."
    };
  }

  pool.sort((a, b) => {
    const statusScoreA = a.status === "Online" ? 0 : 1;
    const statusScoreB = b.status === "Online" ? 0 : 1;
    if (statusScoreA !== statusScoreB) return statusScoreA - statusScoreB;

    const namedScoreA = a.hasExplicitName === false ? 1 : 0;
    const namedScoreB = b.hasExplicitName === false ? 1 : 0;
    if (namedScoreA !== namedScoreB && Math.abs(a.distanceKm - b.distanceKm) < 1.5) {
      return namedScoreA - namedScoreB;
    }

    return a.distanceKm - b.distanceKm;
  });

  const nearest = pool[0];
  const savedStation = await upsertSelectedStation(nearest);

  return {
    found: true,
    station: {
      ...nearest,
      _id: savedStation?._id || nearest._id
    },
    savedStation,
    candidatesEvaluated: candidates.length,
    providersChecked
  };
};

const buildEmergencyAlertMessage = ({
  reportId,
  incidentType,
  severity,
  lat,
  lng,
  description,
  timestamp,
  userContact,
  isSimulated
}) => {
  const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  const formattedTime = new Date(timestamp || Date.now()).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "medium"
  });
  const label = isSimulated ? " [DEMO/SAMPLE]" : "";
  const contactLine =
    userContact?.phone || userContact?.name
      ? `\nReporter Contact: ${[userContact.name, userContact.phone].filter(Boolean).join(" · ")}`
      : "";
  const descLine = description ? `\nDetails: ${description}` : "";

  const message =
    `EMERGENCY ALERT – SMART RESCUE${label}\n\n` +
    `A ${String(incidentType || "emergency").toLowerCase()} emergency has been reported.\n\n` +
    `Incident ID: ${reportId}\n` +
    `Emergency Type: ${incidentType || "Emergency SOS"}\n` +
    `Severity: ${severity || "Severe"}\n` +
    `Location: ${mapsUrl}\n` +
    `Coordinates: [${lat.toFixed(6)}, ${lng.toFixed(6)}]\n` +
    `Time: ${formattedTime}` +
    `${descLine}${contactLine}\n\n` +
    `Please respond to this emergency as soon as possible.`;

  return { message, mapsUrl };
};

const dispatchPoliceNotification = async ({ alert, station, simulateFailure = false }) => {
  const webhookUrl = process.env.POLICE_WEBHOOK_URL;
  const now = new Date();

  if (simulateFailure) {
    return {
      deliveryMode: webhookUrl ? "webhook" : "simulated_demo",
      isSimulated: !webhookUrl,
      deliveryStatus: "failed",
      deliveryError: "Simulated notification channel failure (retry available).",
      attemptedAt: now
    };
  }

  if (!station) {
    return {
      deliveryMode: "unavailable",
      isSimulated: true,
      deliveryStatus: "failed",
      deliveryError: "No suitable police station could be located.",
      attemptedAt: now
    };
  }

  if (webhookUrl) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.POLICE_WEBHOOK_TOKEN
            ? { Authorization: `Bearer ${process.env.POLICE_WEBHOOK_TOKEN}` }
            : {})
        },
        body: JSON.stringify({
          alertCode: alert.alertCode,
          reportId: alert.reportId,
          station: {
            stationKey: station.stationKey,
            name: station.name,
            address: station.address,
            phone: station.phone
          },
          message: alert.alertMessage,
          location: alert.location,
          severity: alert.severity,
          incidentType: alert.incidentType
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        return {
          deliveryMode: "webhook",
          isSimulated: false,
          deliveryStatus: "failed",
          deliveryError: `Police webhook returned HTTP ${response.status}`,
          attemptedAt: now
        };
      }

      return {
        deliveryMode: "webhook",
        isSimulated: false,
        deliveryStatus: "sent",
        deliveryError: "",
        attemptedAt: now
      };
    } catch (error) {
      clearTimeout(timeoutId);
      return {
        deliveryMode: "webhook",
        isSimulated: false,
        deliveryStatus: "failed",
        deliveryError: error.message || "Police dispatch webhook unreachable",
        attemptedAt: now
      };
    }
  }

  // College prototype fallback: clearly labeled simulated police notification
  return {
    deliveryMode: "simulated_demo",
    isSimulated: true,
    deliveryStatus: "sent",
    deliveryError: "",
    attemptedAt: now
  };
};

module.exports = {
  geocodeAddress,
  findNearestSuitablePoliceStation,
  buildEmergencyAlertMessage,
  dispatchPoliceNotification,
  haversineDistanceKm,
  isValidCoords
};
