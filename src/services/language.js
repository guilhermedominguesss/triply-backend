const DEFAULT_LANG = "pt-BR";
const SUPPORTED_LANGS = new Set(["pt-BR", "en", "es", "fr", "de"]);
const LANG_ALIASES = {
  pt: "pt-BR",
  "pt-br": "pt-BR",
  "pt-pt": "pt-BR",
  en: "en",
  "en-us": "en",
  "en-gb": "en",
  es: "es",
  "es-es": "es",
  "es-419": "es",
  fr: "fr",
  "fr-fr": "fr",
  de: "de",
  "de-de": "de",
};

const parseAcceptLanguage = (value) => {
  if (!value || typeof value !== "string") return [];

  return value
    .split(",")
    .map((part) => {
      const [tagPart, qPart] = part.trim().split(";q=");
      const q = qPart ? Number(qPart) : 1;
      return { tag: tagPart?.trim(), q: Number.isNaN(q) ? 0 : q };
    })
    .filter((item) => item.tag)
    .sort((a, b) => b.q - a.q)
    .map((item) => item.tag);
};

const normalizeLang = (value) => {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const mapped = LANG_ALIASES[lower];
  if (mapped && SUPPORTED_LANGS.has(mapped)) return mapped;

  if (SUPPORTED_LANGS.has(trimmed)) return trimmed;
  const base = lower.split("-")[0];
  if (SUPPORTED_LANGS.has(base)) return base;

  return null;
};

export const resolveLanguage = ({ requested, acceptLanguage }) => {
  const requestedLang = normalizeLang(requested);
  if (requestedLang) return requestedLang;

  const accepted = parseAcceptLanguage(acceptLanguage);
  for (const tag of accepted) {
    const normalized = normalizeLang(tag);
    if (normalized) return normalized;
  }

  return DEFAULT_LANG;
};

export { DEFAULT_LANG, SUPPORTED_LANGS };
