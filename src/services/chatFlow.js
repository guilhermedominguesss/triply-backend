const STEPS = [
  "destination",
  "days",
  "budget_level",
  "travel_style",
  "companions",
  "preferences",
  "confirm",
];

const normalize = (value) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();

const normalizeDestination = (value) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ");

const extractNumber = (text) => {
  const match = text.match(/\d+/);
  if (match) return Number(match[0]);

  const units = {
    um: 1,
    uma: 1,
    dois: 2,
    duas: 2,
    tres: 3,
    quatro: 4,
    cinco: 5,
    seis: 6,
    sete: 7,
    oito: 8,
    nove: 9,
  };

  const teens = {
    dez: 10,
    onze: 11,
    doze: 12,
    treze: 13,
    catorze: 14,
    quatorze: 14,
    quinze: 15,
    dezesseis: 16,
    dezessete: 17,
    dezoito: 18,
    dezenove: 19,
  };

  const tens = {
    vinte: 20,
    trinta: 30,
    quarenta: 40,
    cinquenta: 50,
    sessenta: 60,
  };

  const tokens = normalize(text)
    .split(/\s+/)
    .filter((token) => token && token !== "e" && token !== "dia" && token !== "dias");

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (teens[token]) return teens[token];
    if (tens[token]) {
      const next = tokens[i + 1];
      if (next && units[next]) return tens[token] + units[next];
      return tens[token];
    }
    if (units[token]) return units[token];
  }

  return null;
};

const mapByKeywords = (text, groups) => {
  for (const [value, keywords] of Object.entries(groups)) {
    if (keywords.some((keyword) => text.includes(keyword))) {
      return value;
    }
  }
  return null;
};

const parseBudget = (text) =>
  mapByKeywords(text, {
    low: ["economico", "barato", "baixo", "low"],
    mid: ["medio", "mediano", "mid"],
    high: ["premium", "luxo", "alto", "high"],
  });

const parseStyle = (text) =>
  mapByKeywords(text, {
    culture: ["cultura", "museu", "museus", "culture"],
    adventure: ["aventura", "trilha", "adventure"],
    foodie: ["comida", "gastronomia", "restaurante", "foodie"],
    relax: ["relax", "praia", "descanso"],
    mix: ["misto", "mix", "variado"],
  });

const parseCompanions = (text) =>
  mapByKeywords(text, {
    solo: ["sozinho", "solo"],
    couple: ["casal", "couple"],
    family: ["familia", "family"],
    friends: ["amigos", "friends"],
  });

const parseConfirm = (text) =>
  mapByKeywords(text, {
    yes: ["sim", "pode", "ok", "claro"],
    no: ["nao", "agora nao"],
  });

const buildPreferences = (message) => {
  const text = normalize(message);
  const raw = String(message || "").trim();
  const RAW_LIMIT = 500;
  const prefs = {
    raw: raw.length > RAW_LIMIT ? raw.slice(0, RAW_LIMIT) : raw,
  };
  if (raw.length > RAW_LIMIT) prefs.raw_truncated = true;

  if (text.includes("cafe")) prefs.cafes = true;
  if (text.includes("museu")) prefs.museums = true;
  if (text.includes("caminh")) prefs.walking = true;
  if (text.includes("veg")) prefs.vegan = true;
  if (text.includes("sustent")) prefs.eco = true;

  return prefs;
};

const mergePreferences = (current, extra) => {
  const next = { ...(current || {}) };
  for (const [key, value] of Object.entries(extra || {})) {
    next[key] = value;
  }
  return next;
};

const getQuestion = (step) => {
  if (step === "destination") return "Qual destino voce quer explorar?";
  if (step === "days") return "Quantos dias voce pretende ficar?";
  if (step === "budget_level")
    return "Qual faixa de orcamento voce prefere? (economico, medio, premium)";
  if (step === "travel_style")
    return "Qual estilo combina mais com voce? (relax, cultura, aventura, comida, mix)";
  if (step === "companions")
    return "Com quem voce vai viajar? (sozinho, casal, familia, amigos)";
  if (step === "preferences")
    return "Conte suas preferencias: gostos, interesses e o que deseja evitar.";
  return "Posso gerar seu roteiro agora?";
};

const getErrorPrompt = (step) => {
  if (step === "destination") {
    return "Nao consegui identificar o destino. Pode informar com mais detalhes?";
  }
  if (step === "days") {
    return "Nao consegui identificar o numero de dias. Pode informar de 1 a 60?";
  }
  if (step === "budget_level") {
    return "Nao consegui identificar o orcamento. Prefere economico, medio ou premium?";
  }
  if (step === "travel_style") {
    return "Nao consegui identificar o estilo. Prefere relax, cultura, aventura, comida ou mix?";
  }
  if (step === "companions") {
    return "Nao consegui identificar a companhia. Voce viaja sozinho, em casal, com familia ou amigos?";
  }
  if (step === "preferences") {
    return "Nao consegui identificar suas preferencias. Pode listar o que gosta e o que evita?";
  }
  return "Nao consegui identificar sua resposta. Posso gerar seu roteiro?";
};

const getUi = (step) => {
  if (step === "budget_level") {
    return {
      buttons: [
        { label: "Economico", value: "low" },
        { label: "Medio", value: "mid" },
        { label: "Premium", value: "high" },
      ],
    };
  }
  if (step === "travel_style") {
    return {
      buttons: [
        { label: "Relax", value: "relax" },
        { label: "Cultura", value: "culture" },
        { label: "Aventura", value: "adventure" },
        { label: "Comida", value: "foodie" },
        { label: "Mix", value: "mix" },
      ],
    };
  }
  if (step === "companions") {
    return {
      buttons: [
        { label: "Sozinho", value: "solo" },
        { label: "Casal", value: "couple" },
        { label: "Familia", value: "family" },
        { label: "Amigos", value: "friends" },
      ],
    };
  }
  return {};
};

export const getUiForStep = (step) => getUi(step);

export const getPromptForStep = (step) => getQuestion(step);

const isObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

export const buildSummary = (state) => {
  if (!isObject(state)) return "";
  const parts = [];
  if (state.destination) parts.push(`Destino: ${state.destination}`);
  if (state.days) parts.push(`Dias: ${state.days}`);
  if (state.budget_level) parts.push(`Orcamento: ${state.budget_level}`);
  if (state.travel_style) parts.push(`Estilo: ${state.travel_style}`);
  if (state.companions) parts.push(`Companhia: ${state.companions}`);
  if (state.preferences?.raw) parts.push(`Preferencias: ${state.preferences.raw}`);
  return parts.join(" | ");
};

export const validateState = (state) => {
  if (!isObject(state)) return {};

  const next = {};
  if (typeof state.locale === "string") next.locale = state.locale;
  if (typeof state.destination === "string" && state.destination.trim().length >= 2) {
    next.destination = normalizeDestination(state.destination);
  }
  if (Number.isInteger(state.days) && state.days >= 1 && state.days <= 60) {
    next.days = state.days;
  }
  if (typeof state.budget_level === "string") next.budget_level = state.budget_level;
  if (typeof state.travel_style === "string") next.travel_style = state.travel_style;
  if (typeof state.companions === "string") next.companions = state.companions;
  if (isObject(state.preferences)) next.preferences = state.preferences;
  if (isObject(state.metrics)) next.metrics = state.metrics;
  if (typeof state.summary === "string") next.summary = state.summary;

  return next;
};

export const resetStateAfterStep = (state, step) => {
  const next = { ...(state || {}) };
  const keep = new Set(["locale"]);
  const index = STEPS.indexOf(step);
  if (index >= 0) {
    const order = STEPS.slice(0, index);
    for (const item of order) {
      if (item === "destination") keep.add("destination");
      if (item === "days") keep.add("days");
      if (item === "budget_level") keep.add("budget_level");
      if (item === "travel_style") keep.add("travel_style");
      if (item === "companions") keep.add("companions");
      if (item === "preferences") keep.add("preferences");
    }
  }

  for (const key of Object.keys(next)) {
    if (!keep.has(key)) delete next[key];
  }
  return next;
};

export const applyUserMessage = async (step, message, state = {}, options = {}) => {
  const normalized = normalize(message);
  const nextState = validateState(state);
  let nextStep = step;
  let progressed = false;
  let confirmed = false;

  if (step === "destination") {
    if (message && message.trim().length >= 2) {
      nextState.destination = normalizeDestination(message);
      nextStep = "days";
      progressed = true;
    }
  } else if (step === "days") {
    const days = extractNumber(normalized);
    if (Number.isInteger(days) && days >= 1 && days <= 60) {
      nextState.days = days;
      nextStep = "budget_level";
      progressed = true;
    }
  } else if (step === "budget_level") {
    const budget = parseBudget(normalized);
    if (budget) {
      nextState.budget_level = budget;
      nextStep = "travel_style";
      progressed = true;
    }
  } else if (step === "travel_style") {
    const style = parseStyle(normalized);
    if (style) {
      nextState.travel_style = style;
      nextStep = "companions";
      progressed = true;
    }
  } else if (step === "companions") {
    const companions = parseCompanions(normalized);
    if (companions) {
      nextState.companions = companions;
      nextStep = "preferences";
      progressed = true;
    }
  } else if (step === "preferences") {
    let prefs = buildPreferences(message || "");
    if (typeof options.extractPreferences === "function") {
      const extra = await options.extractPreferences(message || "");
      prefs = mergePreferences(prefs, extra);
    }
    nextState.preferences = prefs;
    nextStep = "confirm";
    progressed = true;
  } else if (step === "confirm") {
    const confirmation = parseConfirm(normalized);
    if (confirmation === "no") {
      nextStep = "destination";
      const resetState = resetStateAfterStep(nextState, nextStep);
      for (const key of Object.keys(nextState)) {
        delete nextState[key];
      }
      Object.assign(nextState, resetState);
      progressed = true;
    } else if (confirmation === "yes") {
      nextState.confirmed = true;
      confirmed = true;
      progressed = true;
    }
  }

  const summary =
    nextStep === "confirm"
      ? `Resumo: destino ${nextState.destination}, dias ${nextState.days}, ` +
        `orcamento ${nextState.budget_level}, estilo ${nextState.travel_style}, ` +
        `companhia ${nextState.companions}. Posso gerar seu roteiro?`
      : null;

  let assistantText = summary || getQuestion(nextStep);
  if (!progressed) {
    assistantText = `${getErrorPrompt(step)} ${getQuestion(step)}`;
  }
  if (confirmed) {
    assistantText = "Perfeito, vou gerar seu roteiro agora.";
  }

  return {
    nextStep,
    newState: nextState,
    assistantText,
    ui: getUi(nextStep),
  };
};

export { STEPS };
