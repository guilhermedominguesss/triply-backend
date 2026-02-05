import { embedText } from "./embeddings.js";

const buildQueryText = (trip, lang) =>
  [
    trip?.destination,
    trip?.travel_style,
    trip?.budget_level,
    trip?.companions,
    lang,
  ]
    .filter(Boolean)
    .join(" ");

export const getRagContext = async (supabase, trip, lang, options = {}) => {
  const queryText = options.queryText || buildQueryText(trip, lang);
  const embedding = await embedText(queryText);
  if (!embedding) return [];

  const matchCount = Number(options.matchCount) || 6;
  const matchThreshold = Number(options.matchThreshold) || 0.78;
  const filterArea = options.filterArea || trip?.destination || null;
  const filterLang = options.filterLang || lang || null;

  const { data, error } = await supabase.rpc("match_knowledge_chunks", {
    query_embedding: embedding,
    match_count: matchCount,
    match_threshold: matchThreshold,
    filter_area: filterArea,
    filter_lang: filterLang,
  });

  if (error || !Array.isArray(data)) return [];
  return data;
};
