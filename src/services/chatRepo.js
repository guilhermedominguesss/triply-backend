import { getSupabaseClient } from "./supabase.js";

const unwrapSingle = (result, message) => {
  const { data, error } = result;
  if (error) {
    return { data: null, error: new Error(`${message}: ${error.message}`) };
  }
  return { data: data || null, error: null };
};

const unwrapList = (result, message) => {
  const { data, error } = result;
  if (error) {
    return { data: [], error: new Error(`${message}: ${error.message}`) };
  }
  return { data: data || [], error: null };
};

export const createSession = async ({ jwt, userId, locale }) => {
  const supabase = getSupabaseClient(jwt);
  const payload = {
    user_id: userId,
    step: "destination",
    state: locale ? { locale } : {},
    status: "active",
  };

  const result = await supabase
    .from("chat_sessions")
    .insert(payload)
    .select("*")
    .single();

  return unwrapSingle(result, "Falha ao criar sessao");
};

export const getSession = async ({ jwt, sessionId }) => {
  const supabase = getSupabaseClient(jwt);
  const result = await supabase
    .from("chat_sessions")
    .select("*")
    .eq("id", sessionId)
    .single();

  return unwrapSingle(result, "Sessao nao encontrada");
};

export const updateSession = async ({ jwt, sessionId, patch }) => {
  const supabase = getSupabaseClient(jwt);
  const result = await supabase
    .from("chat_sessions")
    .update(patch)
    .eq("id", sessionId)
    .select("*")
    .single();

  return unwrapSingle(result, "Falha ao atualizar sessao");
};

export const insertMessage = async ({
  jwt,
  sessionId,
  userId,
  role,
  content,
  meta = {},
}) => {
  const supabase = getSupabaseClient(jwt);
  const payload = {
    session_id: sessionId,
    user_id: userId,
    role,
    content,
    meta,
  };

  const result = await supabase
    .from("chat_messages")
    .insert(payload)
    .select("*")
    .single();

  return unwrapSingle(result, "Falha ao inserir mensagem");
};

export const listMessages = async ({ jwt, sessionId, limit = 50, offset = 0 }) => {
  const supabase = getSupabaseClient(jwt);
  const result = await supabase
    .from("chat_messages")
    .select("id, role, content, meta, created_at")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true })
    .range(offset, offset + limit - 1);

  const { data, error } = unwrapList(result, "Falha ao listar mensagens");
  return { data, error };
};
