const OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];

const queryOverpass = async (query, { baseTimeoutMs = 15000, stepTimeoutMs = 5000, context = "overpass" } = {}) => {
  for (let index = 0; index < OVERPASS_ENDPOINTS.length; index += 1) {
    const endpoint = OVERPASS_ENDPOINTS[index];
    const controller = new AbortController();
    const timeoutMs = baseTimeoutMs + index * stepTimeoutMs;
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SmartEmergencyResponse/1.0"
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller.signal
      });

      if (!response.ok) {
        console.error(
          `Overpass ${context} search failed: endpoint=${endpoint} status=${response.status}`
        );
        continue;
      }

      const data = await response.json();
      return Array.isArray(data.elements) ? data.elements : [];
    } catch (error) {
      console.error(
        `Overpass ${context} search failed: endpoint=${endpoint} error=${
          error.name === "AbortError" ? "timeout" : error.message
        }`
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return null;
};

module.exports = {
  OVERPASS_ENDPOINTS,
  queryOverpass
};
