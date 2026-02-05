import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { embedText } from "../src/services/embeddings.js";

const parseArgs = () => {
  const args = process.argv.slice(2);
  const opts = {};
  for (const arg of args) {
    const [key, value] = arg.split("=");
    if (!key) continue;
    const cleanKey = key.replace(/^--/, "");
    opts[cleanKey] = value ?? true;
  }
  return opts;
};

const toText = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
};

const buildCuratedContent = (place) => {
  const parts = [
    `Nome: ${place.name}`,
    `Status: ${place.status}`,
    place.notes ? `Notas: ${place.notes}` : "",
    Array.isArray(place.aliases) && place.aliases.length
      ? `Aliases: ${place.aliases.join(", ")}`
      : "",
    Array.isArray(place.tags) && place.tags.length
      ? `Tags: ${place.tags.join(", ")}`
      : "",
    place.lat && place.lng ? `Coordenadas: ${place.lat}, ${place.lng}` : "",
  ].filter(Boolean);

  return parts.join(" | ");
};

const buildCacheContent = (place) => {
  const parts = [
    `Nome: ${place.name}`,
    place.provider ? `Provider: ${place.provider}` : "",
    place.provider_id ? `Provider ID: ${place.provider_id}` : "",
    place.lat && place.lng ? `Coordenadas: ${place.lat}, ${place.lng}` : "",
    place.data ? `Dados: ${toText(place.data)}` : "",
  ].filter(Boolean);

  return parts.join(" | ");
};

const uniqueKey = (chunk) =>
  `${chunk.source}::${chunk.area || ""}::${chunk.lang || ""}`;

const main = async () => {
  const opts = parseArgs();
  const lang = opts.lang || "pt-BR";
  const areaFilter = opts.area || null;
  const replace = opts.replace === "true" || opts.replace === true;

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const supabaseKey = serviceKey || anonKey;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error("SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY nao definido");
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false },
  });

  const curatedQuery = supabase.from("places_curated").select("*");
  if (areaFilter) curatedQuery.ilike("area", `%${areaFilter}%`);
  const { data: curated, error: curatedError } = await curatedQuery;
  if (curatedError) throw curatedError;

  const cacheQuery = supabase.from("places_cache").select("*");
  if (areaFilter) cacheQuery.ilike("area", `%${areaFilter}%`);
  const { data: cached, error: cachedError } = await cacheQuery;
  if (cachedError) throw cachedError;

  const chunks = [];
  for (const place of curated || []) {
    const content = buildCuratedContent(place);
    if (!content) continue;
    chunks.push({
      area: place.area,
      lang,
      source: `places_curated:${place.id}`,
      content,
    });
  }

  for (const place of cached || []) {
    const content = buildCacheContent(place);
    if (!content) continue;
    chunks.push({
      area: place.area,
      lang,
      source: `places_cache:${place.provider || "unknown"}:${place.provider_id || place.id}`,
      content,
    });
  }

  const deduped = new Map();
  for (const chunk of chunks) {
    deduped.set(uniqueKey(chunk), chunk);
  }

  const finalChunks = Array.from(deduped.values());
  if (finalChunks.length === 0) {
    console.log("Nenhum conteudo encontrado para ingestao.");
    return;
  }

  if (replace) {
    const sources = finalChunks.map((chunk) => chunk.source);
    const { error: deleteError } = await supabase
      .from("knowledge_chunks")
      .delete()
      .in("source", sources);
    if (deleteError) throw deleteError;
  }

  const inserted = [];
  for (const chunk of finalChunks) {
    const embedding = await embedText(chunk.content);
    if (!embedding) continue;
    inserted.push({ ...chunk, embedding });
  }

  if (inserted.length === 0) {
    console.log("Nenhum embedding gerado. Verifique GROQ_EMBEDDING_MODEL.");
    return;
  }

  const { error: insertError } = await supabase
    .from("knowledge_chunks")
    .insert(inserted);
  if (insertError) throw insertError;

  console.log(`Inseridos ${inserted.length} chunks em knowledge_chunks.`);
};

main().catch((err) => {
  console.error("Falha na ingestao:", err.message);
  process.exitCode = 1;
});
