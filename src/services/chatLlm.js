import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

const LANGUAGE_LABELS = {
  "pt-BR": "Portuguese (pt-BR)",
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
};

export const generateChatReply = async ({ step, state, userMessage, locale }) => {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const languageLabel = LANGUAGE_LABELS[locale] || `Language (${locale})`;

  const system = `
You are a friendly travel assistant.
Keep replies short and natural.
Do NOT decide the chat flow logic. The backend controls the steps.
`.trim();

  const user = `
Language: ${languageLabel}
Step: ${step}
State: ${JSON.stringify(state || {})}
User message: ${userMessage}

Reply with one short sentence.
`.trim();

  const resp = await client.chat.completions.create({
    model,
    temperature: 0.5,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  const content = resp.choices?.[0]?.message?.content?.trim();
  return content || "";
};

const trimHistory = (messages, limit = 6) => {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-limit);
};

const formatHistory = (messages) =>
  messages
    .map((msg) => `${msg.role}: ${msg.content}`)
    .join("\n");

export const extractPreferencesLLM = async (
  message,
  locale = "pt-BR",
  history = []
) => {
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const languageLabel = LANGUAGE_LABELS[locale] || `Language (${locale})`;
  const recent = trimHistory(history, 6);
  const historyBlock = recent.length
    ? `Recent chat:\n${formatHistory(recent)}\n`
    : "";

  const system = `
You extract travel preferences from user text.
Return ONLY valid JSON. No markdown. No extra text.
`.trim();

  const user = `
${historyBlock}Extract preferences in ${languageLabel} from this message:
${message}

Return JSON like:
{
  "cafes": true,
  "museums": true,
  "walking": true,
  "eco": true,
  "avoid": ["traffic"]
}
Use simple booleans or arrays. Do not invent places.
`.trim();

  const resp = await client.chat.completions.create({
    model,
    temperature: 0.2,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });

  const content = resp.choices?.[0]?.message?.content;
  if (!content) return {};

  const clean = content.replace(/```json/g, "").replace(/```/g, "").trim();
  try {
    const parsed = JSON.parse(clean);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    return {};
  }
  return {};
};
