import test from "node:test";
import assert from "node:assert/strict";
import { applyUserMessage } from "../src/services/chatFlow.js";

test("chatFlow avanca destino -> dias", async () => {
  const out = await applyUserMessage("destination", "Paris", {});
  assert.equal(out.nextStep, "days");
  assert.equal(out.newState.destination, "Paris");
});

test("chatFlow parseia dias por extenso", async () => {
  const out = await applyUserMessage("days", "vinte e um dias", {});
  assert.equal(out.nextStep, "budget_level");
  assert.equal(out.newState.days, 21);
});

test("chatFlow mapeia orcamento e estilo", async () => {
  const budget = await applyUserMessage("budget_level", "economico", {});
  assert.equal(budget.nextStep, "travel_style");
  assert.equal(budget.newState.budget_level, "low");

  const style = await applyUserMessage("travel_style", "cultura e museus", {});
  assert.equal(style.nextStep, "companions");
  assert.equal(style.newState.travel_style, "culture");
});

test("chatFlow mapeia companhia e preferencias", async () => {
  const companions = await applyUserMessage("companions", "familia", {});
  assert.equal(companions.nextStep, "preferences");
  assert.equal(companions.newState.companions, "family");

  const prefs = await applyUserMessage("preferences", "quero cafes e vegano", {});
  assert.equal(prefs.nextStep, "confirm");
  assert.equal(prefs.newState.preferences.cafes, true);
  assert.equal(prefs.newState.preferences.vegan, true);
});

test("chatFlow confirma e marca confirmed", async () => {
  const out = await applyUserMessage("confirm", "sim", {
    destination: "Paris",
    days: 3,
    budget_level: "mid",
    travel_style: "culture",
    companions: "couple",
  });
  assert.equal(out.nextStep, "confirm");
  assert.equal(out.newState.confirmed, true);
});
