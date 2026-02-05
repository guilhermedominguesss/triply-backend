import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildStopsFromItinerary } from "../src/routes/itinerary.routes.js";
import { geocodePlace } from "../src/services/geocoding.js";
import { getCoverImage } from "../src/services/coverImage.js";

let originalFetch;

beforeEach(() => {
  originalFetch = global.fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

test("buildStopsFromItinerary flattens schedule into stops", () => {
  const itinerary = {
    days: [
      {
        day: 1,
        schedule: [
          { title: "A", lat: 1, lng: 2, time: "09:00", type: "culture" },
          { title: "B", lat: 3, lng: 4, time: "12:00", type: "food" },
        ],
      },
    ],
  };

  const stops = buildStopsFromItinerary(itinerary);
  assert.equal(stops.length, 2);
  assert.deepEqual(stops[0], {
    day: 1,
    position: 1,
    name: "A",
    lat: 1,
    lng: 2,
    time: "09:00",
    type: "culture",
    duration_min: null,
    notes: null,
    eco_hint: null,
  });
});

test("geocodePlace caches results", async () => {
  process.env.MAPTILER_API_KEY = "test-key";
  let calls = 0;

  global.fetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({
        features: [
          { geometry: { coordinates: [-49.27, -25.43] }, place_name: "Mock" },
        ],
      }),
    };
  };

  const a = await geocodePlace("Curitiba, Brasil");
  const b = await geocodePlace("Curitiba, Brasil");

  assert.equal(calls, 1);
  assert.deepEqual(a, b);
});

test("getCoverImage returns url when provider responds", async () => {
  process.env.UNSPLASH_ACCESS_KEY = "test-key";
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      results: [{ urls: { regular: "https://img.test/1.jpg" } }],
    }),
  });

  const url = await getCoverImage("Paris");
  assert.equal(url, "https://img.test/1.jpg");
});
