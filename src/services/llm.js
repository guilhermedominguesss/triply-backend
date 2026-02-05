import OpenAI from "openai";

let client = null;
const getClient = () => {
  if (client) return client;
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY nao definida no backend");
  }
  client = new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: "https://api.groq.com/openai/v1",
  });
  return client;
};

const LANGUAGE_LABELS = {
  "pt-BR": "Portuguese (pt-BR)",
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
};

const formatCuratedPlaces = (curated) => {
  if (!Array.isArray(curated) || curated.length === 0) return "";

  const lines = curated.slice(0, 20).map((place) => {
    const status = place.status ? place.status.toUpperCase() : "UNKNOWN";
    const notes = place.notes ? ` - ${place.notes}` : "";
    return `- ${place.name} [${status}]${notes}`;
  });

  return `
Curated places (use if relevant, do not invent):
${lines.join("\n")}
Rules:
- Do not include BLOCKED places.
- Prefer APPROVED places when they fit the plan.
`.trim();
};

const formatRagContext = (chunks) => {
  if (!Array.isArray(chunks) || chunks.length === 0) return "";

  const lines = chunks.slice(0, 8).map((chunk) => {
    const source = chunk.source ? ` (${chunk.source})` : "";
    return `- ${chunk.content}${source}`;
  });

  return `
Reference facts (use when relevant, do not invent):
${lines.join("\n")}
`.trim();
};

export async function generateItineraryLLM(trip, options = {}) {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const lang = options.lang || "pt-BR";
  const languageLabel = LANGUAGE_LABELS[lang] || `Language (${lang})`;
  const curatedSection = formatCuratedPlaces(options.curatedPlaces);
  const ragSection = formatRagContext(options.contextChunks);
  const budgetNote =
    trip?.budget_level === "low"
      ? "Budget is low: prefer free/low-cost places, avoid expensive restaurants and paid tours."
      : trip?.budget_level === "mid"
        ? "Budget is mid: balance paid attractions with free options."
        : trip?.budget_level === "high"
          ? "Budget is high: premium experiences are ok when relevant."
          : "";

  const system = `
You are Roamly, a premium travel planner.
Return ONLY valid JSON. No markdown. No extra text.
Create realistic day-by-day plans with balanced pacing and sustainable suggestions.
Use specific, named places whenever possible (restaurants, museums, viewpoints).
If you are not confident about a specific place name, prefix the title with "Sugestao:" and keep it plausible.
Do not invent exact addresses. If you don't know exact addresses or lat/lng, use null for lat/lng.
`.trim();

  const user = `
Create a travel itinerary in ${languageLabel} for:
Destination: ${trip.destination}
Days: ${trip.days}
Budget: ${trip.budget_level}
Style: ${trip.travel_style}
Companions: ${trip.companions}
Preferences JSON: ${JSON.stringify(trip.preferences || {})}
${curatedSection ? `\n${curatedSection}\n` : ""}
${ragSection ? `\n${ragSection}\n` : ""}
${budgetNote ? `\n${budgetNote}\n` : ""}

Return JSON strictly in this schema:
{
  "title": "string",
  "summary": "string",
  "days": [
    {
      "day": 1,
      "theme": "string",
      "schedule": [
        {
          "time": "HH:MM",
          "title": "string",
          "type": "attraction|food|nature|culture|shopping|nightlife|transit|rest",
          "duration_min": 30,
          "notes": "string",
          "eco_hint": "string|null",
          "lat": null,
          "lng": null
        }
      ]
    }
  ],
  "checklist": ["string"],
  "safety_tips": ["string"],
  "local_etiquette": ["string"],
  "faqs": [
    {
      "question": "string",
      "answer": "string"
    }
  ],
  "eco_score": 0,
  "eco_tips": ["string"]
}

Rules:
- Provide 5 to 8 schedule items per day.
- Keep times realistic. Include transit/rest when needed.
- Include at least 1 eco_hint per day.
- eco_score must be 0-100 and eco_tips must justify it.
- Every schedule item must have a descriptive, human note (2-4 sentences) with at least one curiosity or key detail.
- For food items, suggest a specific restaurant name aligned with budget/style.
- Use curated places when provided. If none fit, provide a reasonable suggestion as "Sugestao: <Name>".
- eco_tips must be specific to the destination and match the itinerary style.
- checklist must be practical and destination-aware (weather, transport, tickets).
- faqs must be destination-specific and helpful (3 to 5 items).
`.trim();

  const resp = await getClient().chat.completions.create({
    model,
    temperature: 0.7,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  const content = resp.choices?.[0]?.message?.content;
  if (!content) throw new Error("Groq returned empty content");

  // As vezes pode vir com ```json ... ```
  const clean = content.replace(/```json/g, "").replace(/```/g, "").trim();

  return JSON.parse(clean);
}

export async function generateTripSuggestionsLLM(input) {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const lang = input?.lang || "pt-BR";
  const system = `
You are Roamly, a premium travel planner.
Return ONLY valid JSON. No markdown. No extra text.
Generate exactly 3 destination suggestions.
`.trim();

  const user = `
Language: ${lang}
User preferences:
${JSON.stringify(input)}

Return JSON strictly in this schema:
{
  "suggestions": [
    {
      "destination": "string",
      "why": "2-3 short sentences",
      "estimated_budget_tier": "low|mid|high",
      "best_time": "string"
    }
  ]
}
`.trim();

  const resp = await getClient().chat.completions.create({
    model,
    temperature: 0.7,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  const content = resp.choices?.[0]?.message?.content;
  if (!content) throw new Error("Groq returned empty content");
  const clean = content.replace(/```json/g, "").replace(/```/g, "").trim();
  return JSON.parse(clean);
}
