import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { app } from "../src/index.js";

let originalFetch;

beforeEach(() => {
  process.env.NODE_ENV = "test";
  process.env.AUTH_BYPASS = "true";
  process.env.ORS_API_KEY = "test-key";
  process.env.ORS_BASE_URL = "https://example.com";
  process.env.ORS_RATE_LIMIT = "3";
  process.env.ORS_RATE_WINDOW_MS = "60000";
  app.set("trust proxy", true);

  originalFetch = global.fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

test("POST /api/route returns geojson + summary", async () => {
  let lastUrl = null;
  let lastBody = null;

  global.fetch = async (url, init) => {
    lastUrl = url;
    lastBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({
        features: [
          {
            properties: { summary: { distance: 1234, duration: 456 } },
          },
        ],
      }),
    };
  };

  const res = await request(app)
    .post("/api/route")
    .set("X-Forwarded-For", "1.1.1.1")
    .send({
      profile: "driving-car",
      stops: [
        { lat: -25.43, lng: -49.27 },
        { lat: -25.44, lng: -49.28 },
      ],
    });

  assert.equal(res.status, 200);
  assert.ok(res.body.geojson);
  assert.deepEqual(res.body.summary, { distance: 1234, duration: 456 });
  assert.equal(
    lastUrl,
    "https://example.com/v2/directions/driving-car/geojson"
  );
  assert.deepEqual(lastBody.coordinates, [
    [-49.27, -25.43],
    [-49.28, -25.44],
  ]);
});

test("POST /api/optimize returns orderedStops", async () => {
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      routes: [
        {
          steps: [
            { type: "job", job: 2 },
            { type: "job", job: 1 },
            { type: "job", job: 3 },
          ],
        },
      ],
    }),
  });

  const stops = [
    { id: "1", lat: -25.43, lng: -49.27 },
    { id: "2", lat: -25.44, lng: -49.28 },
    { id: "3", lat: -25.45, lng: -49.26 },
  ];

  const res = await request(app)
    .post("/api/optimize")
    .set("X-Forwarded-For", "2.2.2.2")
    .send({ profile: "driving-car", stops });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body.orderedStops, [stops[1], stops[0], stops[2]]);
});

test("POST /api/route validates minimum stops", async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({}) });
  const res = await request(app)
    .post("/api/route")
    .set("X-Forwarded-For", "3.3.3.3")
    .send({
      profile: "driving-car",
      stops: [{ lat: -25.43, lng: -49.27 }],
    });

  assert.equal(res.status, 400);
  assert.match(res.body.error, /pelo menos 2/);
});

test("POST /api/optimize rate limits", async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ routes: [] }) });

  const stops = [
    { lat: -25.43, lng: -49.27 },
    { lat: -25.44, lng: -49.28 },
    { lat: -25.45, lng: -49.26 },
  ];

  const req = () =>
    request(app)
      .post("/api/optimize")
      .set("X-Forwarded-For", "4.4.4.4")
      .send({ profile: "driving-car", stops });

  await req();
  await req();
  await req();
  const res = await req();

  assert.equal(res.status, 429);
});
