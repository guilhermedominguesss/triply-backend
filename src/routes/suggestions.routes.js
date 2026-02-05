import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { generateTripSuggestionsLLM } from "../services/llm.js";

const router = express.Router();

const buildHeuristicSuggestions = (input) => {
  const budget = input?.budget_level || "mid";
  const style = input?.travel_style || "mix";
  const season = input?.season || "any";

  const presets = [
    { destination: "Lisboa, Portugal", why: "Cidade historica com boa gastronomia e facil locomoção.", budget: "mid", best: "spring" },
    { destination: "Cusco, Peru", why: "Cultura forte e paisagens naturais marcantes.", budget: "mid", best: "autumn" },
    { destination: "Barcelona, Espanha", why: "Arquitetura unica, praia e vida cultural intensa.", budget: "mid", best: "summer" },
    { destination: "Buenos Aires, Argentina", why: "Cultura rica, culinaria excelente e boa relacao custo-beneficio.", budget: "low", best: "autumn" },
    { destination: "Quebec, Canada", why: "Experiencia europeia na America do Norte, ideal no inverno.", budget: "high", best: "winter" },
  ];

  const filtered = presets.filter((p) => (budget ? p.budget === budget || p.budget === "mid" : true));
  const picks = (filtered.length ? filtered : presets).slice(0, 3);

  return picks.map((p) => ({
    destination: p.destination,
    why: `${p.why} Perfeito para estilo ${style} e ritmo equilibrado.`,
    estimated_budget_tier: budget,
    best_time: season === "any" ? p.best : season,
  }));
};

router.post("/trip-suggestions", requireAuth, async (req, res) => {
  try {
    const input = req.body || {};
    const payload = {
      budget_level: input.budget_level || input.orcamento,
      travel_style: input.travel_style || input.estilo || input.motivacao,
      pace: input.pace || input.ritmo,
      companions: input.companions || input.companhia,
      season: input.season || input.epoca,
      preferences: input.preferences || input.preferencias,
      lang: req.lang || "pt-BR",
    };

    let suggestions = null;
    try {
      const llm = await generateTripSuggestionsLLM(payload);
      suggestions = llm?.suggestions;
    } catch (err) {
      console.warn("[trip-suggestions]", err?.message || err);
    }

    if (!Array.isArray(suggestions) || suggestions.length < 3) {
      suggestions = buildHeuristicSuggestions(payload);
    }

    return res.json({ suggestions });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

export default router;
