import { z } from "zod";

export const TripCreateSchema = z.object({
  destination: z.string().min(2),
  days: z.coerce.number().int().min(1).max(60), // <- converte "4" em 4
  budget_level: z.enum(["low", "mid", "high"]),
  travel_style: z.enum(["relax", "culture", "adventure", "foodie", "mix"]),
  companions: z.enum(["solo", "couple", "family", "friends"]),
  preferences: z.record(z.string(), z.any()).optional().default({}),
});

export const ChatStartSchema = z.object({
  locale: z.string().optional().default("pt-BR"),
});

export const ChatMessageSchema = z.object({
  message: z.string().min(1).max(2000),
});

export const BudgetEnum = z.enum(["low", "mid", "high"]);
export const StyleEnum = z.enum(["relax", "culture", "adventure", "foodie", "mix"]);
export const CompanionsEnum = z.enum(["solo", "couple", "family", "friends"]);

export const PreferencesSchema = z.record(z.any());

export const PaceEnum = z.enum(["slow", "balanced", "fast"]);
export const SeasonEnum = z.enum([
  "summer",
  "autumn",
  "winter",
  "spring",
  "any",
]);

export const ItineraryGenerateSchema = z.object({
  destination: z.string().min(2),
  days: z.coerce.number().int().min(1).max(60),
  budget_level: BudgetEnum.optional().default("mid"),
  travel_style: StyleEnum.optional().default("mix"),
  pace: PaceEnum.optional().default("balanced"),
  companions: CompanionsEnum.optional().default("solo"),
  season: z.string().optional().default(""),
  preferences: z.array(z.string()).optional().default([]),
});
