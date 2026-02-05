const safeSelect = async (query) => {
  try {
    const { data, error } = await query;
    if (error) return { data: [], error };
    return { data: data || [], error: null };
  } catch (err) {
    return { data: [], error: err };
  }
};

export const getCuratedPlaces = async (supabase, area, limit = 20) => {
  if (!area) return [];

  const { data } = await safeSelect(
    supabase
      .from("places_curated")
      .select("name, status, aliases, notes, area, lat, lng")
      .ilike("area", `%${area}%`)
      .limit(limit)
  );

  return data;
};

export const getCachedPlaces = async (supabase, area, limit = 50) => {
  if (!area) return [];

  const { data } = await safeSelect(
    supabase
      .from("places_cache")
      .select("name, provider, provider_id, area, lat, lng, data, expires_at")
      .ilike("area", `%${area}%`)
      .limit(limit)
  );

  return data;
};
