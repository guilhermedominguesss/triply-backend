const cache = new Map();
const CACHE_TTL_MS = Number(process.env.MAPTILER_GEOCODE_TTL_MS) || 60 * 60 * 1000;

const rateLimiter = new Map();
const RATE_LIMIT = Number(process.env.MAPTILER_RATE_LIMIT) || 60;
const RATE_WINDOW_MS = Number(process.env.MAPTILER_RATE_WINDOW_MS) || 60 * 1000;

const getCache = (key) => {
  const cached = cache.get(key);
  if (!cached) return null;
  if (cached.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return cached.value;
};

const setCache = (key, value) => {
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
};

const isRateLimited = (key = "global") => {
  const now = Date.now();
  const entry = rateLimiter.get(key) || { count: 0, start: now };
  if (now - entry.start > RATE_WINDOW_MS) {
    rateLimiter.set(key, { count: 1, start: now });
    return false;
  }
  entry.count += 1;
  rateLimiter.set(key, entry);
  return entry.count > RATE_LIMIT;
};

const normalizeLanguage = (lang) => {
  if (!lang || typeof lang !== "string") return null;
  const short = lang.toLowerCase().slice(0, 2);
  const allowed = new Set([
    "en",
    "pt",
    "es",
    "fr",
    "de",
    "it",
    "nl",
    "ru",
    "ja",
    "ko",
    "zh",
    "ar",
  ]);
  return allowed.has(short) ? short : null;
};

const fetchGeocode = async (query, options = {}) => {
  const apiKey = process.env.MAPTILER_API_KEY;
  if (!apiKey) throw new Error("MAPTILER_API_KEY nao definida no backend");

  const safeQuery = String(query || "").trim();
  if (!safeQuery) return null;

  const cacheKey = [
    safeQuery.toLowerCase(),
    options.country || "",
    options.proximity || "",
    options.bbox || "",
    options.language || "",
    options.types || "",
    options.limit || "",
  ].join("|");
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const rateKey = options.rateKey || "global";
  if (isRateLimited(rateKey)) {
    throw new Error("MapTiler rate limit local excedido");
  }

  const url = new URL(`https://api.maptiler.com/geocoding/${encodeURIComponent(safeQuery)}.json`);
  url.searchParams.set("key", apiKey);
  url.searchParams.set("limit", String(options.limit || 1));
  const normalizedLang = normalizeLanguage(options.language);
  if (normalizedLang) url.searchParams.set("language", normalizedLang);
  if (options.proximity) url.searchParams.set("proximity", options.proximity);
  if (options.country) url.searchParams.set("country", options.country);
  if (options.bbox) url.searchParams.set("bbox", options.bbox);
  if (options.types) url.searchParams.set("types", options.types);

  const r = await fetch(url.toString());
  if (!r.ok) {
    const txt = await r.text();
    const err = new Error(`MapTiler geocoding error: ${txt}`);
    err.status = r.status;
    throw err;
  }

  const data = await r.json();
  const features = Array.isArray(data?.features) ? data.features : [];
  setCache(cacheKey, features);
  return features;
};

export async function geocodePlace(query, options = {}) {
  const features = await fetchGeocode(query, { ...options, limit: 1 });
  const feature = features?.[0];
  if (!feature?.geometry?.coordinates) {
    return null;
  }

  const [lng, lat] = feature.geometry.coordinates;
  return {
    lat,
    lng,
    name: feature.place_name || feature.text || String(query || "").trim(),
    raw: feature,
  };
}

export async function geocodePlaceCandidates(query, options = {}) {
  const features = await fetchGeocode(query, { ...options, limit: options.limit || 5 });
  return features
    .filter((feature) => feature?.geometry?.coordinates)
    .map((feature) => {
      const [lng, lat] = feature.geometry.coordinates;
      return {
        lat,
        lng,
        name: feature.place_name || feature.text || String(query || "").trim(),
        raw: feature,
      };
    });
}
