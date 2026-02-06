import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { ItineraryGenerateSchema, TripCreateSchema } from "../validators.js";
import { generateItineraryLLM } from "../services/llm.js";
import { resolveLanguage } from "../services/language.js";
import { getCachedPlaces, getCuratedPlaces } from "../services/places.js";
import { sanitizeItinerary, applyCacheEnrichment, applyCuratedRules } from "../services/itinerary.js";
import { getRagContext } from "../services/knowledge.js";
import { getSupabaseAdminClient, getSupabaseClient } from "../services/supabase.js";
import { geocodePlace, geocodePlaceCandidates } from "../services/geocoding.js";
import { getCoverImage } from "../services/coverImage.js";

const router = express.Router();

const rateLimiter = new Map();
const isRateLimited = (req, limit = 8, windowMs = 60 * 1000) => {
  const key = req.user?.id || req.jwt || req.ip || "anon";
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

const buildStopsFromItinerary = (itinerary) => {
  const stops = [];
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  for (const day of days) {
    const dayNumber = Number(day?.day) || 0;
    const schedule = Array.isArray(day?.schedule) ? day.schedule : [];
    schedule.forEach((item, index) => {
      stops.push({
        day: dayNumber,
        position: index + 1,
        name: item?.title || "Stop",
        lat: typeof item?.lat === "number" ? item.lat : null,
        lng: typeof item?.lng === "number" ? item.lng : null,
        time: item?.time || null,
        type: item?.type || null,
        duration_min: item?.duration_min || null,
        notes: item?.notes || null,
        eco_hint: item?.eco_hint || null,
      });
    });
  }
  return stops;
};

const distanceKm = (a, b) => {
  if (!a || !b) return null;
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sa =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) *
      Math.cos(toRad(b.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(sa), Math.sqrt(1 - sa));
  return R * c;
};

const centroid = (points) => {
  if (!points.length) return null;
  const sum = points.reduce(
    (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
    { lat: 0, lng: 0 }
  );
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
};

const enrichItineraryWithGeo = async (itinerary, destination, options = {}) => {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  const lang = options.lang || "pt-BR";
  let country = options.country;
  const rateKey = options.rateKey || "global";
  let destinationCenter = null;
  let destinationTypes = [];
  let destinationBbox = null;
  let destinationRaw = null;
  let destinationName = destination || "";
  const collected = [];

  try {
    const destResult = await geocodePlace(destination, {
      language: resolveLanguage({ requested: lang }),
      country,
      rateKey,
      types: "place,locality,region,country",
    });
    if (destResult?.lat && destResult?.lng) {
      destinationCenter = { lat: destResult.lat, lng: destResult.lng };
      destinationRaw = destResult.raw || null;
      destinationTypes = Array.isArray(destResult.raw?.place_type)
        ? destResult.raw.place_type
        : [];
      destinationBbox = Array.isArray(destResult.raw?.bbox) ? destResult.raw.bbox : null;
      destinationName = destResult.raw?.text || destResult.name || destinationName;
      const countryCode = destResult.raw?.properties?.country_code;
      if (!country && countryCode) country = countryCode.toUpperCase();
    }
  } catch {
    destinationCenter = null;
  }

  for (const day of days) {
    const schedule = Array.isArray(day?.schedule) ? day.schedule : [];
    for (const item of schedule) {
      if (typeof item?.lat === "number" && typeof item?.lng === "number") {
        continue;
      }
      if (!item?.title) continue;
      if (item?.type === "transit" || item?.type === "rest") continue;

      const queries = [
        `${item.title}, ${destination}`,
        `${item.title}, ${destinationName}`,
        `${item.title}`,
      ];

      const maxKm =
        destinationTypes.includes("country") ? 800 :
        destinationTypes.includes("region") ? 250 :
        destinationTypes.includes("place") || destinationTypes.includes("locality") ? 60 :
        destinationTypes.includes("address") || destinationTypes.includes("poi") ? 25 :
        80;

      let result = null;
      for (const query of queries) {
        let candidates = [];
        try {
          candidates = await geocodePlaceCandidates(query, {
            language: resolveLanguage({ requested: lang }),
            country,
            rateKey,
            proximity: destinationCenter
              ? `${destinationCenter.lng},${destinationCenter.lat}`
              : undefined,
            bbox: destinationBbox ? destinationBbox.join(",") : undefined,
            types: "poi,address,place,locality",
            limit: 5,
          });
        } catch {
          candidates = [];
        }
        if (!candidates.length) continue;

        const filtered = candidates.filter((candidate) => {
          if (!destinationCenter) return true;
          const km = distanceKm(destinationCenter, candidate);
          return !km || km <= maxKm;
        });

        if (filtered.length) {
          result = filtered[0];
          break;
        }
      }

      if (result?.lat && result?.lng) {
        item.lat = result.lat;
        item.lng = result.lng;
        collected.push({ lat: result.lat, lng: result.lng, ref: item });
      }
    }
  }

  if (!destinationCenter && collected.length > 2) {
    const center = centroid(collected);
    if (center) {
      for (const point of collected) {
        const km = distanceKm(center, point);
        if (km && km > 80) {
          point.ref.lat = null;
          point.ref.lng = null;
        }
      }
    }
  }

  return itinerary;
};

const buildCoverImage = async (destination, rateKey) => {
  try {
    return await getCoverImage(destination, { rateKey });
  } catch (err) {
    console.warn("[coverImage]", err?.message || err);
    return null;
  }
};

const buildItineraryPayload = (trip, llmOutput, coverImageUrl, summaryJson, checklist) => {
  const payload = {
    ...llmOutput,
    cover_image_url: coverImageUrl || null,
    checklist: checklist || llmOutput?.checklist || [],
    faqs: Array.isArray(llmOutput?.faqs) ? llmOutput.faqs : [],
  };

  return {
    title: payload.title,
    summary: payload.summary,
    destination: trip.destination,
    days: trip.days,
    cover_image_url: coverImageUrl || null,
    summary_json: summaryJson || {},
    raw_plan: payload,
    eco_score: payload.eco_score ?? 0,
    eco_tips: payload.eco_tips ?? [],
    trip_id: trip.id,
    user_id: trip.user_id,
    is_favorite: false,
  };
};

const normalizeGeneratePayload = (body) => {
  const input = body || {};
  return {
    destination: input.destination || input.destino,
    days: input.days || input.duration || input.duracao || input.duracao_dias,
    budget_level: input.budget_level || input.budget || input.orcamento,
    travel_style:
      input.travel_style || input.style || input.motivacao || input.estilo,
    pace: input.pace || input.ritmo,
    companions: input.companions || input.companhia,
    season: input.season || input.epoca,
    preferences: input.preferences || input.preferencias || [],
  };
};

const buildSummary = (payload, itinerary) => {
  const style = payload.travel_style || "mix";
  const pace = payload.pace || "balanced";
  const idealFor = payload.companions || "solo";
  const firstDay = itinerary?.days?.[0];
  const highlight =
    firstDay?.theme ||
    firstDay?.schedule?.[0]?.title ||
    itinerary?.title ||
    "Destaque do roteiro";

  return {
    style,
    pace,
    idealFor,
    highlight,
  };
};

const buildStopsByDay = (stops) => {
  const map = {};
  for (const stop of stops) {
    const key = String(stop.day || 0);
    if (!map[key]) map[key] = [];
    map[key].push(stop);
  }
  return Object.entries(map).map(([day, items]) => ({
    day: Number(day),
    stops: items,
  }));
};

const buildChecklist = (destination) => {
  const city = destination ? destination.split(",")[0].trim() : "o destino";
  return [
    `Confirmar voos e hospedagem em ${city}`,
    `Comprar ingressos antecipados para atracoes em ${city}`,
    "Planejar deslocamento com transporte publico ou a pe",
    "Checar previsao do tempo e ajustar a mala",
    "Separar documentos e seguro viagem",
    "Reservar restaurantes desejados",
  ];
};

const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );

const clampScore = (value) => {
  const num = Number(value);
  if (Number.isNaN(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
};

const classifySuggestion = (text = "") => {
  const t = text.toLowerCase();
  if (t.includes("transporte") || t.includes("ônibus") || t.includes("onibus") || t.includes("carro") || t.includes("bicic")) {
    return "transport";
  }
  if (t.includes("restaurante") || t.includes("gastronom") || t.includes("comida") || t.includes("alimenta")) {
    return "food";
  }
  if (t.includes("hotel") || t.includes("hosped") || t.includes("energia") || t.includes("ar-condicionado")) {
    return "stay";
  }
  if (t.includes("plástic") || t.includes("lixo") || t.includes("recicl")) {
    return "waste";
  }
  return "local";
};

const mockItinerary = (destination, days = 2) => ({
  title: `Roteiro em ${destination}`,
  summary: `Um roteiro rapido por ${destination}.`,
  days: Array.from({ length: days }).map((_, idx) => ({
    day: idx + 1,
    theme: "Exploracao",
    schedule: [
      {
        time: "09:00",
        title: "Centro historico",
        type: "culture",
        duration_min: 90,
        notes: "Passeio a pe.",
        eco_hint: "Caminhe sempre que possivel.",
        lat: null,
        lng: null,
      },
      {
        time: "12:30",
        title: "Almoco local",
        type: "food",
        duration_min: 75,
        notes: "Experimente pratos tipicos.",
        eco_hint: "Prefira restaurantes locais.",
        lat: null,
        lng: null,
      },
    ],
  })),
  checklist: ["Agua", "Protetor solar"],
  safety_tips: ["Fique atento aos pertences."],
  local_etiquette: ["Respeite horarios locais."],
  eco_score: 70,
  eco_tips: ["Use transporte publico."],
});

const handleGenerate = async (req, res) => {
  try {
    if (isRateLimited(req, Number(process.env.GENERATE_RATE_LIMIT) || 6)) {
      return res.status(429).json({ error: "Muitas requisicoes. Tente em instantes." });
    }

    const normalized = normalizeGeneratePayload(req.body);
    const parsed = ItineraryGenerateSchema.parse(normalized);
    const supabase = getSupabaseClient(req.jwt);

    const tripPayload = TripCreateSchema.parse({
      destination: parsed.destination,
      days: parsed.days,
      budget_level: parsed.budget_level,
      travel_style: parsed.travel_style,
      companions: parsed.companions,
      preferences: {
        pace: parsed.pace,
        season: parsed.season,
        final_preferences: parsed.preferences || [],
      },
    });

    const { data: trip, error: tripErr } = await supabase
      .from("trips")
      .insert({
        user_id: req.user.id,
        ...tripPayload,
      })
      .select("*")
      .single();
    if (tripErr) return res.status(400).json({ error: tripErr.message });

    const curatedPlaces = await getCuratedPlaces(supabase, trip.destination);
    const cachedPlaces = await getCachedPlaces(supabase, trip.destination);
    const ragChunks = await getRagContext(supabase, trip, req.lang);

    const llmOutput =
      process.env.LLM_MOCK === "true"
        ? mockItinerary(trip.destination, trip.days)
        : await generateItineraryLLM(trip, {
            lang: req.lang,
            curatedPlaces,
            contextChunks: ragChunks,
          });

    const sanitized = sanitizeItinerary(llmOutput);
    const enriched = applyCacheEnrichment(sanitized, cachedPlaces);
    const validated = applyCuratedRules(enriched, curatedPlaces);

    const geoEnriched = await enrichItineraryWithGeo(validated, trip.destination, {
      lang: req.lang,
      rateKey: req.user.id,
    });

    const coverImageUrl = await buildCoverImage(trip.destination, req.user.id);
    const summaryJson = buildSummary(parsed, geoEnriched);
    const checklist = buildChecklist(trip.destination);
    geoEnriched.checklist = checklist;

    const itineraryInsert = buildItineraryPayload(
      trip,
      geoEnriched,
      coverImageUrl,
      summaryJson,
      checklist
    );

    if (process.env.ITINERARY_SKIP_PERSIST !== "true") {
      const { data: itinerary, error: itErr } = await supabase
        .from("itineraries")
        .insert(itineraryInsert)
        .select("*")
        .single();
      if (itErr) return res.status(400).json({ error: itErr.message });

      const stops = buildStopsFromItinerary(geoEnriched).map((stop) => ({
        ...stop,
        itinerary_id: itinerary.id,
        user_id: req.user.id,
      }));

      if (stops.length) {
        const adminClient = getSupabaseAdminClient();
        const stopClient = adminClient || supabase;
        const { error: stopsErr } = await stopClient
          .from("itinerary_stops")
          .insert(stops);
        if (stopsErr) {
          return res.status(500).json({
            error: "Falha ao salvar stops. Verifique a tabela itinerary_stops.",
            details: stopsErr.message,
          });
        }
      }

      return res.json({
        itinerary_id: itinerary.id,
        summary: summaryJson,
        cover_image_url: coverImageUrl,
        days: geoEnriched.days || [],
        stops_by_day: buildStopsByDay(stops),
        tips: geoEnriched.eco_tips || [],
        checklist,
        faqs: geoEnriched.faqs || [],
      });
    }

    return res.json({
      itinerary_id: null,
      summary: summaryJson,
      cover_image_url: coverImageUrl,
      days: geoEnriched.days || [],
      stops_by_day: buildStopsByDay(buildStopsFromItinerary(geoEnriched)),
      tips: geoEnriched.eco_tips || [],
      checklist,
      faqs: geoEnriched.faqs || [],
    });
  } catch (err) {
    if (err.name === "ZodError") {
      return res.status(400).json({ error: err.errors });
    }
    return res.status(500).json({ error: err.message || String(err) });
  }
};

router.post("/itineraries/generate", requireAuth, handleGenerate);
router.post("/generate-itinerary", requireAuth, handleGenerate);

router.get("/itineraries", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Number(req.query.offset) || 0;

    const { data: itineraries, error } = await supabase
      .from("itineraries")
      .select("id, title, trip_id, destination, cover_image_url, summary_json, is_favorite, created_at, eco_score")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) return res.status(400).json({ error: error.message });

    const payload = (itineraries || []).map((it) => ({
      id: it.id,
      title: it.title,
      destination: it.destination || null,
      cover_image_url: it.cover_image_url || null,
      created_at: it.created_at,
      is_favorite: it.is_favorite || false,
      eco_score: typeof it.eco_score === "number" ? it.eco_score : null,
    }));

    res.json({ itineraries: payload, limit, offset });
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

router.get("/itineraries/:id", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: "id invalido" });

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .select("*")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();

    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    const { data: stopsData, error: stopsErr } = await supabase
      .from("itinerary_stops")
      .select("*")
      .eq("itinerary_id", id)
      .eq("user_id", req.user.id)
      .order("day", { ascending: true })
      .order("position", { ascending: true });

    const stops = !stopsErr && Array.isArray(stopsData) ? stopsData : [];

    return res.json({
      itinerary: {
        ...itinerary,
        cover_image_url: itinerary.cover_image_url || null,
        summary: itinerary.summary_json || {},
        stops,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

router.delete("/itineraries/:id", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: "id invalido" });

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .select("id")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();
    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    const adminClient = getSupabaseAdminClient() || supabase;
    await adminClient.from("itinerary_stops").delete().eq("itinerary_id", id);
    await supabase.from("itineraries").delete().eq("id", id).eq("user_id", req.user.id);

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

router.post("/itineraries/:id/favorite", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;
    const is_favorite = Boolean(req.body?.is_favorite);

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .update({ is_favorite })
      .eq("id", id)
      .eq("user_id", req.user.id)
      .select("id, is_favorite")
      .single();

    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    return res.json({ id: itinerary.id, is_favorite: itinerary.is_favorite });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

router.post("/itineraries/:id/duplicate", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .select("*")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();

    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    const newTitle = itinerary.title?.includes("Copia")
      ? itinerary.title
      : `Copia de ${itinerary.title}`;

    const { id: _id, created_at: _createdAt, ...itineraryData } = itinerary;
    const { data: newItinerary, error: newErr } = await supabase
      .from("itineraries")
      .insert({
        ...itineraryData,
        title: newTitle,
        is_favorite: false,
      })
      .select("*")
      .single();

    if (newErr || !newItinerary) {
      return res.status(400).json({ error: newErr?.message || "Falha ao duplicar" });
    }

    const { data: stopsData } = await supabase
      .from("itinerary_stops")
      .select("*")
      .eq("itinerary_id", id)
      .eq("user_id", req.user.id);

    if (Array.isArray(stopsData) && stopsData.length) {
      const adminClient = getSupabaseAdminClient() || supabase;
      const clonedStops = stopsData.map(({ id: _sid, created_at: _screated, ...rest }) => ({
        ...rest,
        itinerary_id: newItinerary.id,
      }));
      await adminClient.from("itinerary_stops").insert(clonedStops);
    }

    return res.json({
      new_itinerary_id: newItinerary.id,
      itinerary: {
        id: newItinerary.id,
        title: newItinerary.title,
        destination: newItinerary.destination || null,
        cover_image_url: newItinerary.cover_image_url || null,
        created_at: newItinerary.created_at,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

router.post("/itineraries/:id/feedback", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;
    const rating = req.body?.rating;
    if (rating !== "up" && rating !== "down") {
      return res.status(400).json({ error: "rating invalido" });
    }

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .select("id")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();
    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    const { error: fbErr } = await supabase.from("itinerary_feedback").upsert(
      {
        itinerary_id: id,
        user_id: req.user.id,
        rating,
      },
      { onConflict: "itinerary_id,user_id" }
    );
    if (fbErr) return res.status(400).json({ error: fbErr.message });

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

router.post("/itineraries/:id/eco-review", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { id } = req.params;
    if (!id || !isUuid(id)) {
      return res.status(400).json({ error: "id invalido" });
    }

    const { data: itinerary, error } = await supabase
      .from("itineraries")
      .select("id, user_id, destination, eco_score, eco_tips, raw_plan")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();

    if (error || !itinerary) {
      return res.status(404).json({ error: "Roteiro nao encontrado" });
    }

    const rawTips = Array.isArray(itinerary.eco_tips)
      ? itinerary.eco_tips
      : Array.isArray(itinerary.raw_plan?.eco_tips)
        ? itinerary.raw_plan.eco_tips
        : [];

    const fallbackTips = [
      "Priorize deslocamentos a pé ou bicicleta nos trechos curtos.",
      "Prefira restaurantes locais com ingredientes de origem regional.",
      "Leve garrafa reutilizável e evite plásticos descartáveis.",
    ];

    const tips = rawTips.length ? rawTips : fallbackTips;
    const suggestions = tips.slice(0, 5).map((text) => ({
      type: classifySuggestion(text),
      text,
    }));

    const currentScore = clampScore(itinerary.eco_score ?? itinerary.raw_plan?.eco_score);
    const newScore = suggestions.length ? Math.min(100, currentScore + 8) : currentScore;

    const { error: updateErr } = await supabase
      .from("itineraries")
      .update({ eco_score: newScore })
      .eq("id", itinerary.id)
      .eq("user_id", req.user.id);
    if (updateErr) {
      return res.status(500).json({ error: updateErr.message });
    }

    return res.json({
      itinerary_id: itinerary.id,
      eco_score: currentScore,
      new_eco_score: newScore,
      suggestions,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

export { buildStopsFromItinerary };
export default router;
