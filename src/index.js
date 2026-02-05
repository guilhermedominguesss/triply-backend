import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import { requireAuth } from "./middleware/auth.js";
import { TripCreateSchema } from "./validators.js";
import { generateItineraryLLM } from "./services/llm.js";
import { resolveLanguage } from "./services/language.js";
import { getCachedPlaces, getCuratedPlaces } from "./services/places.js";
import {
  applyCacheEnrichment,
  applyCuratedRules,
  sanitizeItinerary,
} from "./services/itinerary.js";
import { getRagContext } from "./services/knowledge.js";
import { getSupabaseClient } from "./services/supabase.js";
import {
  applyUserMessage,
  buildSummary,
  getPromptForStep,
  getUiForStep,
  resetStateAfterStep,
  STEPS,
  validateState,
} from "./services/chatFlow.js";
import { extractPreferencesLLM } from "./services/chatLlm.js";
import {
  createSession,
  getSession,
  insertMessage,
  listMessages,
  updateSession,
} from "./services/chatRepo.js";
import {
  ChatMessageSchema,
  ChatStartSchema,
} from "./validators.js";
import orsRoutes from "./routes/ors.routes.js";
import itineraryRoutes from "./routes/itinerary.routes.js";
import suggestionsRoutes from "./routes/suggestions.routes.js";
import gamificationRoutes from "./routes/gamification.routes.js";

const app = express();
const allowedOrigins = [
  "https://3000-edb1d701-a303-45e5-9b76-e118e8b2118c.orchids.cloud",
  "http://localhost:3000",
  "http://localhost:3002",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3002",
];
const extraAllowedOrigins = (process.env.FRONTEND_URLS || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const vercelDomainRegex = /^https?:\/\/([a-z0-9-]+)\.vercel\.app$/i;
app.use(
  cors({
    origin: function (origin, callback) {
      // permite requests sem origin (Thunder/servidor)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      if (extraAllowedOrigins.includes(origin)) return callback(null, true);
      if (vercelDomainRegex.test(origin)) return callback(null, true);
      return callback(new Error("Not allowed by CORS: " + origin));
    },
    credentials: true,
  })
);
app.use(express.json());
app.use((req, res, next) => {
  const queryLang = typeof req.query.lang === "string" ? req.query.lang : undefined;
  const bodyLang =
    req.body && typeof req.body.lang === "string" ? req.body.lang : undefined;
  const headerLang =
    typeof req.headers["x-lang"] === "string" ? req.headers["x-lang"] : undefined;

  req.lang = resolveLanguage({
    requested: queryLang || bodyLang || headerLang,
    acceptLanguage: req.headers["accept-language"],
  });
  next();
});

const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );

const logError = (label, err) => {
  console.error(`[${label}]`, err);
};

const badRequest = (res, message) => res.status(400).json({ error: message });
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS) || 24;
const rateLimiter = new Map();

const getUserKey = (req) => req.userId || req.jwt || "anon";
const isRateLimited = (req, limit = 30, windowMs = 60 * 1000) => {
  const key = getUserKey(req);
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

const port = process.env.PORT || 3001;
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  app.listen(port, () => console.log(`API on http://localhost:${port}`));
}

app.get("/health", (req, res) => {
  res.json({ ok: true, name: "roamly-api" });
});

// Webhook para sinalizar inicio de chat no frontend
app.post("/api/webhooks/chat-start", (req, res) => {
  try {
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Falha no webhook" });
  }
});

app.use("/api", orsRoutes);
app.use("/api", itineraryRoutes);
app.use("/api", suggestionsRoutes);
app.use("/api", gamificationRoutes);

app.get("/api/me", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);

    const { data, error } = await supabase.auth.getUser(req.jwt);

    if (error || !data?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }

    res.json({
      id: data.user.id,
      email: data.user.email,
      created_at: data.user.created_at,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/trips", requireAuth, async (req, res) => {
  try {
    const parsed = TripCreateSchema.parse(req.body);
    const supabase = getSupabaseClient(req.jwt);

    const { data: userData, error: userErr } = await supabase.auth.getUser(req.jwt);
    if (userErr || !userData?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }

    const userId = userData.user.id;

    const { data: trip, error } = await supabase
      .from("trips")
      .insert({
        user_id: userId,
        ...parsed,
      })
      .select("*")
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ trip });
  } catch (err) {
    if (err.name === "ZodError") {
      return res.status(400).json({ error: err.errors });
    }
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/trips/:tripId/generate", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);

    const { data: userData, error: userErr } = await supabase.auth.getUser(req.jwt);
    if (userErr || !userData?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }
    const userId = userData.user.id;

    const { tripId } = req.params;
    if (!isUuid(tripId)) return badRequest(res, "tripId invalido");

    // Carrega a trip (RLS garante que so o dono ve)
    const { data: trip, error: tripErr } = await supabase
      .from("trips")
      .select("*")
      .eq("id", tripId)
      .single();

    if (tripErr || !trip) {
      return res.status(404).json({ error: "Viagem nao encontrada" });
    }

    const curatedPlaces = await getCuratedPlaces(supabase, trip.destination);
    const cachedPlaces = await getCachedPlaces(supabase, trip.destination);
    const ragChunks = await getRagContext(supabase, trip, req.lang);
    const llmOut = await generateItineraryLLM(trip, {
      lang: req.lang,
      curatedPlaces,
      contextChunks: ragChunks,
    });
    const sanitized = sanitizeItinerary(llmOut);
    const enriched = applyCacheEnrichment(sanitized, cachedPlaces);
    const validated = applyCuratedRules(enriched, curatedPlaces);

    const { data: itinerary, error: itErr } = await supabase
      .from("itineraries")
      .insert({
        trip_id: tripId,
        user_id: userId,
        title: validated.title,
        summary: validated.summary,
        raw_plan: validated,
        eco_score: validated.eco_score ?? 0,
        eco_tips: validated.eco_tips ?? [],
      })
      .select("*")
      .single();

    if (itErr) return res.status(400).json({ error: itErr.message });

    res.json({ itinerary });
  } catch (err) {
    logError("POST /api/trips/:tripId/generate", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/trips", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);

    const { data: trips, error } = await supabase
      .from("trips")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) return res.status(400).json({ error: error.message });

    res.json({ trips });
  } catch (err) {
    logError("GET /api/trips", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/trips/:tripId", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { tripId } = req.params;
    if (!isUuid(tripId)) return badRequest(res, "tripId invalido");

    const { data: trip, error } = await supabase
      .from("trips")
      .select("*")
      .eq("id", tripId)
      .single();

    if (error || !trip) {
      return res.status(404).json({ error: "Viagem nao encontrada" });
    }

    res.json({ trip });
  } catch (err) {
    logError("GET /api/trips/:tripId", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/trips/:tripId/itineraries", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { tripId } = req.params;
    if (!isUuid(tripId)) return badRequest(res, "tripId invalido");

    const { data: tripCheck, error: tripCheckErr } = await supabase
      .from("trips")
      .select("id")
      .eq("id", tripId)
      .maybeSingle();

    if (tripCheckErr) {
      return res.status(400).json({ error: tripCheckErr.message });
    }
    if (!tripCheck) {
      return res.status(404).json({ error: "Viagem nao encontrada" });
    }

    const { data: itineraries, error } = await supabase
      .from("itineraries")
      .select("id, trip_id, title, summary, eco_score, created_at")
      .eq("trip_id", tripId)
      .order("created_at", { ascending: false });

    if (error) return res.status(400).json({ error: error.message });

    res.json({ itineraries });
  } catch (err) {
    logError("GET /api/trips/:tripId/itineraries", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/chat/start", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { data: userData, error: userErr } = await supabase.auth.getUser(req.jwt);
    if (userErr || !userData?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }

    const parsed = ChatStartSchema.parse(req.body || {});
    const locale = parsed.locale || req.lang || "pt-BR";

    const { data: session, error } = await createSession({
      jwt: req.jwt,
      userId: userData.user.id,
      locale,
    });
    if (error) return res.status(400).json({ error: error.message });

    const assistantText = getPromptForStep("destination");
    await insertMessage({
      jwt: req.jwt,
      sessionId: session.id,
      userId: userData.user.id,
      role: "assistant",
      content: assistantText,
      meta: {
        step: "destination",
        ui: getUiForStep("destination"),
        request_id: req.headers["x-request-id"] || null,
      },
    });

    res.json({ session, message: { role: "assistant", content: assistantText } });
  } catch (err) {
    logError("POST /api/chat/start", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/chat/:sessionId", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { sessionId } = req.params;
    if (!isUuid(sessionId)) return badRequest(res, "sessionId invalido");

    const { data: session, error: sessionErr } = await getSession({
      jwt: req.jwt,
      sessionId,
    });
    if (sessionErr || !session) {
      return res.status(404).json({ error: "Sessao nao encontrada" });
    }

    const limit = Number(req.query.limit) || 200;
    const offset = Number(req.query.offset) || 0;
    const { data: messages, error: msgErr } = await listMessages({
      jwt: req.jwt,
      sessionId,
      limit,
      offset,
    });
    if (msgErr) return res.status(400).json({ error: msgErr.message });

    res.json({ session, messages });
  } catch (err) {
    logError("GET /api/chat/:sessionId", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/chat/:sessionId/message", requireAuth, async (req, res) => {
  try {
    const startedAt = Date.now();
    const supabase = getSupabaseClient(req.jwt);
    const { sessionId } = req.params;
    if (!isUuid(sessionId)) return badRequest(res, "sessionId invalido");

    const { data: userData, error: userErr } = await supabase.auth.getUser(req.jwt);
    if (userErr || !userData?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }
    req.userId = userData.user.id;
    if (isRateLimited(req)) {
      return res.status(429).json({ error: "Muitas mensagens. Tente em instantes." });
    }

    const parsed = ChatMessageSchema.parse(req.body || {});
    const { data: session, error: sessionErr } = await getSession({
      jwt: req.jwt,
      sessionId,
    });
    if (sessionErr || !session) {
      return res.status(404).json({ error: "Sessao nao encontrada" });
    }
    if (session.status === "completed") {
      return res.status(400).json({ error: "Sessao ja finalizada" });
    }
    if (session.status === "cancelled") {
      return res.status(400).json({ error: "Sessao cancelada" });
    }

    const lastUpdate = session.updated_at
      ? new Date(session.updated_at).getTime()
      : null;
    const now = Date.now();
    const isExpired = lastUpdate && now - lastUpdate > SESSION_TTL_HOURS * 60 * 60 * 1000;
    if (isExpired) {
      await updateSession({
        jwt: req.jwt,
        sessionId,
        patch: { status: "cancelled", updated_at: new Date().toISOString() },
      });
      return res.status(400).json({ error: "Sessao expirada. Inicie outra." });
    }

    await insertMessage({
      jwt: req.jwt,
      sessionId,
      userId: userData.user.id,
      role: "user",
      content: parsed.message,
      meta: {
        step: session.step,
        request_id: req.headers["x-request-id"] || null,
      },
    });

    const usePrefsLLM = process.env.CHAT_PREFS_LLM === "true";
    const locale =
      session.state?.locale || session.locale || req.lang || "pt-BR";
    const historyLimit = Number(req.query.history_limit) || 6;
    let recentMessages = [];
    if (usePrefsLLM && session.step === "preferences") {
      const { data: history } = await listMessages({
        jwt: req.jwt,
        sessionId,
        limit: historyLimit,
      });
      recentMessages = history || [];
    }
    const { newState, nextStep, assistantText, ui } = await applyUserMessage(
      session.step,
      parsed.message,
      session.state || {},
      {
        locale,
        extractPreferences: usePrefsLLM
          ? (msg) => extractPreferencesLLM(msg, locale, recentMessages)
          : null,
      }
    );

    const shouldGenerate = newState.confirmed === true;

    let itinerary = null;
    let itineraryMs = null;
    if (shouldGenerate) {
      const tripPayload = {
        destination: newState.destination,
        days: newState.days,
        budget_level: newState.budget_level,
        travel_style: newState.travel_style,
        companions: newState.companions,
        preferences: newState.preferences || {},
      };

      const { data: trip, error: tripErr } = await supabase
        .from("trips")
        .insert({
          user_id: userData.user.id,
          ...tripPayload,
        })
        .select("*")
        .single();
      if (tripErr) return res.status(400).json({ error: tripErr.message });

      const curatedPlaces = await getCuratedPlaces(supabase, trip.destination);
      const cachedPlaces = await getCachedPlaces(supabase, trip.destination);
      const ragChunks = await getRagContext(supabase, trip, locale);
      const llmStart = Date.now();
      const llmOut = await generateItineraryLLM(trip, {
        lang: locale,
        curatedPlaces,
        contextChunks: ragChunks,
      });
      itineraryMs = Date.now() - llmStart;
      const sanitized = sanitizeItinerary(llmOut);
      const enriched = applyCacheEnrichment(sanitized, cachedPlaces);
      const validated = applyCuratedRules(enriched, curatedPlaces);

      const { data: itineraryData, error: itErr } = await supabase
        .from("itineraries")
        .insert({
          trip_id: trip.id,
          user_id: userData.user.id,
          title: validated.title,
          summary: validated.summary,
          raw_plan: validated,
          eco_score: validated.eco_score ?? 0,
          eco_tips: validated.eco_tips ?? [],
        })
        .select("*")
        .single();
      if (itErr) return res.status(400).json({ error: itErr.message });

      itinerary = itineraryData;
    }

    const status = shouldGenerate ? "completed" : "active";
    const cleanedState = validateState(newState);
    const summary = buildSummary(cleanedState);
    const { data: updatedSession, error: updateErr } = await updateSession({
      jwt: req.jwt,
      sessionId,
      patch: {
        step: shouldGenerate ? "confirm" : nextStep,
        state: {
          ...cleanedState,
          summary,
          metrics: {
            ...(cleanedState.metrics || {}),
            last_message_ms: Date.now() - startedAt,
            itinerary_ms: itineraryMs,
          },
        },
        status,
        updated_at: new Date().toISOString(),
      },
    });
    if (updateErr) return res.status(400).json({ error: updateErr.message });

    await insertMessage({
      jwt: req.jwt,
      sessionId,
      userId: userData.user.id,
      role: "assistant",
      content: assistantText,
      meta: {
        step: shouldGenerate ? "confirm" : nextStep,
        ui: ui || {},
        metrics: {
          message_ms: Date.now() - startedAt,
          itinerary_ms: itineraryMs,
        },
        request_id: req.headers["x-request-id"] || null,
      },
    });

    res.json({
      session: updatedSession,
      message: { role: "assistant", content: assistantText, ui },
      itinerary,
    });
  } catch (err) {
    logError("POST /api/chat/:sessionId/message", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/chat/:sessionId/messages", requireAuth, async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!isUuid(sessionId)) return badRequest(res, "sessionId invalido");

    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    const { data: messages, error } = await listMessages({
      jwt: req.jwt,
      sessionId,
      limit,
      offset,
    });
    if (error) return res.status(400).json({ error: error.message });

    res.json({ messages, limit, offset });
  } catch (err) {
    logError("GET /api/chat/:sessionId/messages", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/chat/:sessionId/step", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { sessionId } = req.params;
    if (!isUuid(sessionId)) return badRequest(res, "sessionId invalido");

    const { data: session, error: sessionErr } = await getSession({
      jwt: req.jwt,
      sessionId,
    });
    if (sessionErr || !session) {
      return res.status(404).json({ error: "Sessao nao encontrada" });
    }
    if (session.status !== "active") {
      return res.status(400).json({ error: "Sessao nao esta ativa" });
    }

    const requested = typeof req.body?.step === "string" ? req.body.step : "";
    if (!STEPS.includes(requested)) {
      return badRequest(res, "step invalido");
    }

    const currentIndex = STEPS.indexOf(session.step);
    const targetIndex = STEPS.indexOf(requested);
    if (targetIndex > currentIndex) {
      return badRequest(res, "step deve ser anterior ou igual ao atual");
    }

    const nextState = resetStateAfterStep(session.state || {}, requested);
    const { data: updatedSession, error: updateErr } = await updateSession({
      jwt: req.jwt,
      sessionId,
      patch: {
        step: requested,
        state: nextState,
        updated_at: new Date().toISOString(),
      },
    });
    if (updateErr) return res.status(400).json({ error: updateErr.message });

    const assistantText = getPromptForStep(requested);
    const ui = getUiForStep(requested);
    await insertMessage({
      jwt: req.jwt,
      sessionId,
      userId: session.user_id,
      role: "assistant",
      content: assistantText,
      meta: { step: requested, ui, request_id: req.headers["x-request-id"] || null },
    });

    res.json({
      session: updatedSession,
      message: { role: "assistant", content: assistantText, ui },
    });
  } catch (err) {
    logError("POST /api/chat/:sessionId/step", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/chat/:sessionId/cancel", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { sessionId } = req.params;
    if (!isUuid(sessionId)) return badRequest(res, "sessionId invalido");

    const { data: session, error: sessionErr } = await getSession({
      jwt: req.jwt,
      sessionId,
    });
    if (sessionErr || !session) {
      return res.status(404).json({ error: "Sessao nao encontrada" });
    }
    if (session.status === "cancelled") {
      return res.json({ session, message: "Sessao ja cancelada" });
    }

    const { data: updatedSession, error: updateErr } = await updateSession({
      jwt: req.jwt,
      sessionId,
      patch: { status: "cancelled", updated_at: new Date().toISOString() },
    });
    if (updateErr) return res.status(400).json({ error: updateErr.message });

    await insertMessage({
      jwt: req.jwt,
      sessionId,
      userId: session.user_id,
      role: "assistant",
      content: "Sessao encerrada. Quando quiser, iniciamos outra.",
      meta: { step: session.step, request_id: req.headers["x-request-id"] || null },
    });

    res.json({ session: updatedSession });
  } catch (err) {
    logError("POST /api/chat/:sessionId/cancel", err);
    res.status(500).json({ error: err.message });
  }
});

app.use((err, req, res, next) => {
  const status = err?.status || 500;
  const message = err?.message || "Erro interno";
  if (process.env.NODE_ENV === "production") {
    return res.status(status).json({ error: message });
  }
  return res.status(status).json({ error: message });
});

export { app };
