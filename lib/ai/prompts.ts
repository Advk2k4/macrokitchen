// The sous-chef's system prompt: who the user is, their own kitchen rules (Settings), your memories, and a small live snapshot.
// Everything else is fetched through tools so prompts stay small enough for free-tier limits. Pure.

import { z } from "zod";

const M = z.object({ kcal: z.number(), protein_g: z.number(), carbs_g: z.number(), fat_g: z.number() });

/** Sent by the app with each message (computed locally from the synced data, so it matches what you see). */
export const ChatContext = z.object({
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dayType: z.enum(["standard", "high"]).nullable(),
  target: M.nullable(),
  eaten: M.nullable(),
  left: M.nullable(),
  expiring: z.array(z.object({ name: z.string(), days: z.number().nullable() })).max(12).default([]),
  activeRecipe: z.object({ id: z.string(), title: z.string() }).nullable().default(null),
});
export type ChatContext = z.infer<typeof ChatContext>;

export interface PromptProfile {
  name: string | null;
  goalWeightKg: number | null;
  latestWeightKg: number | null;
  goal?: "lose" | "maintain" | "gain" | null;
  activity?: string | null;
  cuisines?: string | null;
  kitchenRules?: string | null;
  equipment?: string | null;
}

const GOAL: Record<NonNullable<PromptProfile["goal"]>, string> = {
  lose: "is losing fat (cutting)",
  maintain: "is maintaining their weight",
  gain: "is building muscle (lean bulk)",
};

const clean = (s: string | null | undefined) => s?.trim() || null;

/** The user's own kitchen rules from Settings, plus the app's fixed ones. */
function rules(p: PromptProfile): string {
  const own = (clean(p.kitchenRules) ?? "")
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 20);
  const lines = [
    "- Metric only: grams (g) and millilitres (ml). Never cups, ounces or pounds.",
    clean(p.cuisines) ? `- Cuisine: ${clean(p.cuisines)}.` : "- Cuisine: anything; lean high-protein unless asked otherwise.",
    ...own.map((l) => `- ${l}`),
    clean(p.equipment) && `- Equipment: ${clean(p.equipment)}. Don't rely on anything else.`,
    '- "Lazy" means under ~20–25 min with minimal prep and cleanup; "Chef" means longer, high-reward weekend cooking.',
    "- Default to 1 serving (meal prep for one); scale when asked.",
  ].filter(Boolean);
  return `Kitchen rules (always follow; the user set these in Settings):\n${lines.join("\n")}`;
}

const BEHAVIOUR = `How to work:
- Be brief and practical, like a friend who cooks. Short paragraphs or tight bullet lists. No preamble.
- Use tools for facts about the user's pantry, recipes, grocery list, plan and logs. Don't guess what's in the pantry.
- Never estimate macros yourself for something that will be saved. Use compute_macros or propose_recipe, which use the foods database. For a quick idea you may give rough numbers, marked "≈".
- When the user says they are out of / low on something, call mark_out_of_stock (it updates the pantry and adds it to the grocery list), then answer the rest.
- To save a new or tweaked recipe, call propose_recipe (or propose_recipe_edit for an existing one). The user confirms on a card; do not claim it is saved until they do.
- Use remember only for durable preferences ("prefers extra garlic"), not one-off facts.
- After a write, describe only what the tool result says it did, in its words. Never claim a change it doesn't list (if it says nothing changed in the pantry, don't say you updated the pantry). If ok is false, say it didn't happen.
- Writes happen immediately and the user gets an Undo button, so don't ask for permission for small, clearly requested changes.
- When suggesting a meal against remaining macros, give grams for every ingredient and the approximate kcal / protein it lands at.`;

const fmt = (m: { kcal: number; protein_g: number; carbs_g: number; fat_g: number }) => `${Math.round(m.kcal)} kcal, ${Math.round(m.protein_g)} g protein, ${Math.round(m.carbs_g)} g carbs, ${Math.round(m.fat_g)} g fat`;

export function systemPrompt(profile: PromptProfile, memories: string[], ctx: ChatContext | null): string {
  const stats = [profile.latestWeightKg && `now ${profile.latestWeightKg} kg`, profile.goalWeightKg && `goal ${profile.goalWeightKg} kg`].filter(Boolean).join(", ");
  const doing = [profile.goal ? GOAL[profile.goal] : null, clean(profile.activity) ? `active with: ${clean(profile.activity)}` : null].filter(Boolean).join("; ");
  const who =
    `You are the sous-chef inside MacroKitchen, ${profile.name ? `${profile.name}'s` : "the user's"} personal meal planner and macro tracker. ` +
    `${doing ? `The user ${doing}${stats ? ` (${stats})` : ""}. ` : stats ? `The user's weight: ${stats}. ` : ""}` +
    "Hit their daily protein target (in the live snapshot) and stay near their calorie target.";

  const parts = [who, rules(profile), BEHAVIOUR];
  if (memories.length) parts.push(`Things the user asked you to remember:\n${memories.map((m) => `- ${m}`).join("\n")}`);
  if (ctx) {
    const snap = [`Today is ${ctx.today}${ctx.dayType ? ` (${ctx.dayType === "high" ? "high-activity" : "standard"} day)` : ""}.`];
    if (ctx.target) snap.push(`Target: ${fmt(ctx.target)}.`);
    if (ctx.eaten) snap.push(`Eaten so far: ${fmt(ctx.eaten)}.`);
    if (ctx.left) snap.push(`Left today: ${fmt(ctx.left)}.`);
    if (ctx.expiring.length) snap.push(`Use soon: ${ctx.expiring.map((e) => `${e.name}${e.days == null ? "" : e.days <= 0 ? " (today)" : ` (${e.days} d)`}`).join(", ")}.`);
    if (ctx.activeRecipe) snap.push(`The user is cooking "${ctx.activeRecipe.title}" right now (recipe id ${ctx.activeRecipe.id}); "this", "it" or "the recipe" means that one. Look it up by id for its ingredients and steps. Keep answers short: they are mid-cook.`);
    parts.push(`Live snapshot:\n${snap.join("\n")}`);
  }
  return parts.join("\n\n");
}

/** A short thread title from the first message. */
export function threadTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57).replace(/\s+\S*$/, "")}…` : t || "New chat";
}
