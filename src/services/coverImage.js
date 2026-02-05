const cache = new Map();
const CACHE_TTL_MS = Number(process.env.IMAGE_CACHE_TTL_MS) || 24 * 60 * 60 * 1000;

const rateLimiter = new Map();
const RATE_LIMIT = Number(process.env.IMAGE_RATE_LIMIT) || 30;
const RATE_WINDOW_MS = Number(process.env.IMAGE_RATE_WINDOW_MS) || 60 * 1000;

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

const provider = (process.env.IMAGE_PROVIDER || "unsplash").toLowerCase();

async function fetchUnsplash(query) {
  const accessKey = process.env.UNSPLASH_ACCESS_KEY;
  if (!accessKey) return null;

  const url = new URL("https://api.unsplash.com/search/photos");
  url.searchParams.set("query", query);
  url.searchParams.set("per_page", "1");
  url.searchParams.set("orientation", "landscape");

  const r = await fetch(url.toString(), {
    headers: {
      Authorization: `Client-ID ${accessKey}`,
    },
  });

  if (!r.ok) return null;
  const data = await r.json();
  const photo = data?.results?.[0];
  return photo?.urls?.regular || null;
}

async function fetchPexels(query) {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) return null;

  const url = new URL("https://api.pexels.com/v1/search");
  url.searchParams.set("query", query);
  url.searchParams.set("per_page", "1");
  url.searchParams.set("orientation", "landscape");

  const r = await fetch(url.toString(), {
    headers: {
      Authorization: apiKey,
    },
  });

  if (!r.ok) return null;
  const data = await r.json();
  const photo = data?.photos?.[0];
  return photo?.src?.large || null;
}

export async function getCoverImage(query, options = {}) {
  const safeQuery = String(query || "").trim();
  if (!safeQuery) return null;

  const cacheKey = safeQuery.toLowerCase();
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const rateKey = options.rateKey || "global";
  if (isRateLimited(rateKey)) {
    throw new Error("Image provider rate limit local excedido");
  }

  let url = null;
  if (provider === "pexels") {
    url = await fetchPexels(safeQuery);
  } else {
    url = await fetchUnsplash(safeQuery);
  }

  if (!url) return null;
  setCache(cacheKey, url);
  return url;
}
