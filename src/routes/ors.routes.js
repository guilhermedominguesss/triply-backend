import express from "express";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();
router.use(requireAuth);

const getOrsKey = () => process.env.ORS_API_KEY;
const getOrsBaseUrl = () =>
  process.env.ORS_BASE_URL || "https://api.openrouteservice.org";

const allowedProfiles = new Set([
  "driving-car",
  "driving-hgv",
  "foot-walking",
  "cycling-regular",
]);
const pickProfile = (profile) => (allowedProfiles.has(profile) ? profile : "driving-car");

const cache = new Map();
const getCacheTtlMs = () =>
  Number(process.env.ORS_CACHE_TTL_MS) || 5 * 60 * 1000;
const getRateLimit = () => Number(process.env.ORS_RATE_LIMIT) || 30;
const getRateWindowMs = () => Number(process.env.ORS_RATE_WINDOW_MS) || 60 * 1000;

const rateLimiter = new Map();
const isRateLimited = (
  req,
  limit = getRateLimit(),
  windowMs = getRateWindowMs()
) => {
  const key = req.user?.id || req.ip || "anon";
  const now = Date.now();
  const entry = rateLimiter.get(key) || { count: 0, start: now };
  if (now - entry.start > windowMs) {
    rateLimiter.set(key, { count: 1, start: now });
    return false;
  }
  entry.count += 1;
  rateLimiter.set(key, entry);
  return entry.count > limit;
};

const assertStops = (stops, minLen) => {
  if (!Array.isArray(stops) || stops.length < minLen) {
    const err = new Error(`stops precisa ter pelo menos ${minLen} pontos`);
    err.status = 400;
    throw err;
  }
  for (const s of stops) {
    if (typeof s?.lat !== "number" || typeof s?.lng !== "number") {
      const err = new Error("Cada stop precisa ter lat (number) e lng (number)");
      err.status = 400;
      throw err;
    }
    if (s.lat < -90 || s.lat > 90 || s.lng < -180 || s.lng > 180) {
      const err = new Error("Lat/Lng fora do range valido");
      err.status = 400;
      throw err;
    }
  }
};

const toORSCoords = (stops) => stops.map((s) => [s.lng, s.lat]);

const getCache = (key) => {
  const cached = cache.get(key);
  if (!cached) return null;
  if (cached.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return cached.value;
};

const setCache = (key, value, ttlMs = getCacheTtlMs()) => {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
};

router.post("/route", async (req, res) => {
  try {
    if (isRateLimited(req)) {
      return res.status(429).json({ error: "Muitas requisicoes. Tente em instantes." });
    }
    const orsKey = getOrsKey();
    if (!orsKey) {
      return res.status(500).json({ error: "ORS_API_KEY nao definida no backend" });
    }

    const { stops, profile } = req.body || {};
    assertStops(stops, 2);
    const safeProfile = pickProfile(profile);

    const cacheKey = `route:${safeProfile}:${JSON.stringify(stops)}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const body = {
      coordinates: toORSCoords(stops),
      instructions: false,
      preference: "shortest",
    };

    const r = await fetch(
      `${getOrsBaseUrl()}/v2/directions/${safeProfile}/geojson`,
      {
        method: "POST",
        headers: {
          Authorization: orsKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }
    );

    if (!r.ok) {
      const txt = await r.text();
      return res.status(r.status).json({ error: "ORS route error", details: txt });
    }

    const geojson = await r.json();
    const summary = geojson?.features?.[0]?.properties?.summary ?? null;

    const payload = { geojson, summary };
    setCache(cacheKey, payload);
    return res.json(payload);
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message || String(e) });
  }
});

router.post("/optimize", async (req, res) => {
  try {
    if (isRateLimited(req)) {
      return res.status(429).json({ error: "Muitas requisicoes. Tente em instantes." });
    }
    const orsKey = getOrsKey();
    if (!orsKey) {
      return res.status(500).json({ error: "ORS_API_KEY nao definida no backend" });
    }

    const { stops, profile } = req.body || {};
    assertStops(stops, 3);
    const safeProfile = pickProfile(profile);

    const cacheKey = `opt:${safeProfile}:${JSON.stringify(stops)}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);

    const jobs = stops.map((s, i) => ({
      id: i + 1,
      location: [s.lng, s.lat],
    }));

    const body = {
      jobs,
      vehicles: [
        {
          id: 1,
          profile: safeProfile,
          start: jobs[0].location,
          end: jobs[jobs.length - 1].location,
        },
      ],
    };

    const r = await fetch(`${getOrsBaseUrl()}/optimization`, {
      method: "POST",
      headers: {
        Authorization: orsKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!r.ok) {
      const txt = await r.text();
      return res.status(r.status).json({ error: "ORS optimize error", details: txt });
    }

    const data = await r.json();
    const steps = data?.routes?.[0]?.steps ?? [];
    const orderedIndexes = steps
      .filter((st) => st.type === "job")
      .map((st) => st.job - 1);

    const orderedStops = orderedIndexes.length
      ? orderedIndexes.map((i) => stops[i])
      : stops;

    const payload = { orderedStops };
    setCache(cacheKey, payload);
    return res.json(payload);
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message || String(e) });
  }
});

export default router;
