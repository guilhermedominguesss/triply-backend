const normalizeText = (value) => {
  if (!value || typeof value !== "string") return "";
  return value
    .toLowerCase()
    .replace(/[^\p{L}0-9\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
};

const getPlaceTokens = (place) => {
  const tokens = [];
  if (place?.name) tokens.push(place.name);
  if (Array.isArray(place?.aliases)) tokens.push(...place.aliases);
  return tokens.map(normalizeText).filter(Boolean);
};

const matchesPlace = (title, place) => {
  const normalizedTitle = normalizeText(title);
  if (!normalizedTitle) return false;

  const tokens = getPlaceTokens(place);
  return tokens.some((token) => token && normalizedTitle.includes(token));
};

export const sanitizeItinerary = (plan) => {
  if (!plan || typeof plan !== "object") return plan;

  if (!Array.isArray(plan.days)) plan.days = [];
  if (!Array.isArray(plan.checklist)) plan.checklist = [];
  if (!Array.isArray(plan.safety_tips)) plan.safety_tips = [];
  if (!Array.isArray(plan.local_etiquette)) plan.local_etiquette = [];
  if (!Array.isArray(plan.eco_tips)) plan.eco_tips = [];

  const ecoScore = Number(plan.eco_score);
  if (Number.isNaN(ecoScore)) {
    plan.eco_score = 0;
  } else {
    plan.eco_score = Math.max(0, Math.min(100, Math.round(ecoScore)));
  }

  for (const day of plan.days) {
    if (!day || typeof day !== "object") continue;
    if (!Array.isArray(day.schedule)) day.schedule = [];

    const seenTitles = new Set();
    day.schedule = day.schedule.filter((item) => {
      const title = normalizeText(item?.title);
      if (!title) return true;
      if (seenTitles.has(title)) return false;
      seenTitles.add(title);
      return true;
    });

    for (const item of day.schedule) {
      if (!item || typeof item !== "object") continue;

      const duration = Number(item.duration_min);
      if (Number.isNaN(duration) || duration <= 0) item.duration_min = 30;
      else item.duration_min = Math.round(duration);

      if (!/^\d{2}:\d{2}$/.test(item.time || "")) {
        item.time = "09:00";
      } else {
        const [hh, mm] = item.time.split(":").map((n) => Number(n));
        if (
          Number.isNaN(hh) ||
          Number.isNaN(mm) ||
          hh < 0 ||
          hh > 23 ||
          mm < 0 ||
          mm > 59
        ) {
          item.time = "09:00";
        }
      }

      if (typeof item.lat !== "number") item.lat = null;
      if (typeof item.lng !== "number") item.lng = null;

      if (item.eco_hint === "") item.eco_hint = null;
    }

    day.schedule.sort((a, b) => {
      const [ah, am] = String(a.time || "00:00").split(":").map(Number);
      const [bh, bm] = String(b.time || "00:00").split(":").map(Number);
      const aMin = ah * 60 + am;
      const bMin = bh * 60 + bm;
      return aMin - bMin;
    });
  }

  return plan;
};

export const applyCuratedRules = (plan, curated) => {
  if (!plan || !Array.isArray(plan.days)) return plan;
  if (!Array.isArray(curated) || curated.length === 0) return plan;

  const blocked = curated.filter((place) => place.status === "blocked");
  if (blocked.length === 0) return plan;

  for (const day of plan.days) {
    if (!Array.isArray(day.schedule)) continue;
    day.schedule = day.schedule.filter(
      (item) => !matchesPlace(item?.title, blocked)
    );
  }

  return plan;
};

export const applyCacheEnrichment = (plan, cached) => {
  if (!plan || !Array.isArray(plan.days)) return plan;
  if (!Array.isArray(cached) || cached.length === 0) return plan;

  for (const day of plan.days) {
    if (!Array.isArray(day.schedule)) continue;
    for (const item of day.schedule) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.lat === "number" && typeof item.lng === "number") continue;

      const match = cached.find((place) => matchesPlace(item?.title, place));
      if (match && typeof match.lat === "number" && typeof match.lng === "number") {
        item.lat = match.lat;
        item.lng = match.lng;
      }
    }
  }

  return plan;
};
