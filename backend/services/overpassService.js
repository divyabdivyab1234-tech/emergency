const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

const successfulResultCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

const readJsonResponse = async (response) => {
  if (typeof response.text === "function") {
    const text = await response.text();
    if (!text.trim()) throw new Error("empty response");
    if (/^\s*</.test(text)) throw new Error("unexpected XML response");
    const data = JSON.parse(text);
    return Array.isArray(data.elements) ? data.elements : [];
  }
  if (typeof response.json === "function") {
    const data = await response.json();
    return Array.isArray(data.elements) ? data.elements : [];
  }
  throw new Error("response body unavailable");
};

const queryOverpass = async (query, { baseTimeoutMs = 10000, stepTimeoutMs = 4000, context = "overpass" } = {}) => {
  const cacheKey = `${context}:${query}`;
  const cached = successfulResultCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.elements;
  }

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

      const contentType =
        typeof response.headers?.get === "function"
          ? response.headers.get("content-type") || ""
          : "";
      if (contentType && !contentType.includes("json") && !contentType.includes("text")) {
        console.error(
          `Overpass ${context} search failed: endpoint=${endpoint} unexpected content-type=${contentType}`
        );
        continue;
      }

      const elements = await readJsonResponse(response);
      if (successfulResultCache.size >= MAX_CACHE_ENTRIES) {
        successfulResultCache.delete(successfulResultCache.keys().next().value);
      }
      successfulResultCache.set(cacheKey, { createdAt: Date.now(), elements });
      return elements;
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
