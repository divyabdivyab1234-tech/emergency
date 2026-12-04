const test = require("node:test");
const assert = require("node:assert/strict");
const { findNearbyPoliceStations } = require("../services/policeStationService");

test("police discovery sorts, deduplicates, caches and preserves missing OSM data", async (t) => {
  const originalFetch = global.fetch;
  let requestCount = 0;
  global.fetch = async (_url, options) => {
    requestCount += 1;
    const query = new URLSearchParams(options.body).get("data");
    assert.match(query, /amenity"="police/);
    assert.match(query, /police"="station/);
    assert.match(query, /around:2000,12\.9716,77\.5946/);
    return {
      ok: true,
      json: async () => ({
        elements: [
          {
            type: "way",
            id: 101,
            center: { lat: 12.98, lon: 77.5946 },
            tags: { amenity: "police", name: "Farther Station" }
          },
          {
            type: "node",
            id: 102,
            lat: 12.9716,
            lon: 77.5946,
            tags: { amenity: "police", name: "Nearest Station" }
          },
          {
            type: "relation",
            id: 103,
            center: { lat: 12.9716, lon: 77.5946 },
            tags: { police: "station", name: "Duplicate Station", phone: "555-0100" }
          },
          {
            type: "node",
            id: 104,
            lat: 13.1,
            lon: 77.5946,
            tags: { amenity: "police", name: "Outside Search Radius" }
          }
        ]
      })
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const result = await findNearbyPoliceStations(12.9716, 77.5946, 2);
  assert.equal(result.available, true);
  assert.deepEqual(
    result.stations.map((station) => station.name),
    ["Nearest Station", "Farther Station"]
  );
  assert.equal(result.stations[0].contact.phone, null);
  assert.equal(result.stations[0].address, "Address information unavailable");

  const cachedResult = await findNearbyPoliceStations(12.9716, 77.5946, 2);
  assert.equal(cachedResult.cached, true);
  assert.equal(requestCount, 1);
});

test("police discovery reports provider failure without fabricating stations", async (t) => {
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  let requestCount = 0;
  global.fetch = async () => {
    requestCount += 1;
    return { ok: false, status: 503 };
  };
  console.error = () => {};
  t.after(() => {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  });

  const result = await findNearbyPoliceStations(11.11111, 77.22222, 3);
  assert.equal(result.available, false);
  assert.deepEqual(result.stations, []);
  assert.equal(requestCount, 3);
});
