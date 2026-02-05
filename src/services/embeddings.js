import OpenAI from "openai";
import crypto from "node:crypto";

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

const EMBEDDING_DIM = Number(process.env.EMBEDDING_DIM) || 1536;

const localEmbed = (text) => {
  const vector = new Array(EMBEDDING_DIM).fill(0);
  if (!text || typeof text !== "string") return vector;

  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}0-9\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    const hash = crypto.createHash("sha256").update(token).digest();
    const idx = hash.readUInt32BE(0) % EMBEDDING_DIM;
    const sign = (hash[4] % 2) === 0 ? 1 : -1;
    vector[idx] += sign;
  }

  // Normalize to unit length
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
};

export const embedText = async (text) => {
  if (!text || typeof text !== "string") return null;

  const mode = (process.env.EMBEDDING_MODE || "local").toLowerCase();
  if (mode !== "remote") {
    return localEmbed(text);
  }

  const model = process.env.GROQ_EMBEDDING_MODEL;
  if (!model) return null;

  const resp = await getClient().embeddings.create({
    model,
    input: text,
  });

  const vector = resp?.data?.[0]?.embedding;
  if (!Array.isArray(vector)) return null;
  return vector;
};
