import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { getSupabaseClient } from "../services/supabase.js";

const router = express.Router();

const buildDefaultGamification = (userId) => ({
  user_id: userId,
  points: 0,
  level: 1,
  streak: 0,
  badges: [],
});

router.get("/gamification", requireAuth, async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.jwt);
    const { data, error } = await supabase
      .from("gamification")
      .select("*")
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (error) {
      return res.status(500).json({ error: "Falha ao carregar gamificacao" });
    }

    if (data) {
      return res.json({ gamification: data });
    }

    const payload = buildDefaultGamification(req.user.id);
    const { data: created, error: createErr } = await supabase
      .from("gamification")
      .insert(payload)
      .select("*")
      .single();

    if (createErr || !created) {
      return res.status(500).json({
        error: "Falha ao inicializar gamificacao",
        details: createErr?.message,
      });
    }

    return res.json({ gamification: created });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

export default router;
