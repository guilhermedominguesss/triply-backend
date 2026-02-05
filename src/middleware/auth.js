import { getSupabaseAdminClient } from "../services/supabase.js";

export async function requireAuth(req, res, next) {
  if (process.env.NODE_ENV === "test" && process.env.AUTH_BYPASS === "true") {
    req.user = { id: "test-user", email: "test@example.com" };
    req.jwt = "test-token";
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: "Header Authorization ausente" });
  }

  const parts = authHeader.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer") {
    return res.status(401).json({ error: "Formato do Authorization invalido" });
  }

  const token = parts[1].trim();
  if (!token) {
    return res.status(401).json({ error: "Token vazio" });
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return res.status(500).json({ error: "SUPABASE_SERVICE_ROLE_KEY nao configurada" });
  }

  try {
    const { data, error } = await adminClient.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: "Token invalido" });
    }

    req.jwt = token;
    req.user = {
      id: data.user.id,
      email: data.user.email || null,
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: "Token invalido" });
  }
}
