// Development-only scripted model (AI_MOCK=1, never in production). It follows the three example prompts
// from the brief with real tool calls, so the chat UI, tools, Undo and preview cards can be tested without
// an API key. It is not an AI: anything else gets a canned reply.

import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { heuristicRecipe, heuristicSplit } from "../import/extract";

type Prompt = LanguageModelV3CallOptions["prompt"];

const usage = { inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 0, text: 0, reasoning: undefined } };

function lastUserText(prompt: Prompt): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role === "user") return m.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
  }
  return "";
}

/** Tool results since the last user message, by tool name. */
function resultsSinceUser(prompt: Prompt): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role === "user") break;
    if (m.role === "tool")
      for (const c of m.content) if (c.type === "tool-result") out.set(c.toolName, c.output.type === "json" ? c.output.value : c.output.type === "text" ? c.output.value : null);
  }
  return out;
}

const toolCall = (toolName: string, input: unknown): LanguageModelV3StreamPart[] => [
  { type: "tool-call", toolCallId: `mock-${toolName}-${Date.now()}`, toolName, input: JSON.stringify(input) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
];

const text = (t: string): LanguageModelV3StreamPart[] => {
  const words = t.split(/(?<= )/);
  return [
    { type: "text-start", id: "t" },
    ...words.map((w) => ({ type: "text-delta" as const, id: "t", delta: w })),
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
  ];
};

function outOfItems(msg: string): string[] {
  const m = msg.match(/(?:out of|low on|ran out of|run out of)\s+([^.!?—–;-]+?)(?:\s*(?:[—–-]|\.|;|!|\?|\bdo\b|\badd\b|\band give\b|\band add\b|$))/i);
  if (!m) return [];
  return m[1]
    .split(/,|\band\b/)
    .map((s) => s.replace(/\b(any|some|my)\b/gi, "").trim())
    .filter(Boolean);
}

function script(prompt: Prompt): LanguageModelV3StreamPart[] {
  const msg = lastUserText(prompt);
  const lower = msg.toLowerCase();
  const done = resultsSinceUser(prompt);

  // 2. "I'm out of cashews and kasuri methi — add them to my grocery list and give me a substitute"
  const out = outOfItems(msg);
  if (out.length) {
    if (!done.has("mark_out_of_stock")) return toolCall("mark_out_of_stock", { items: out, add_to_grocery: true });
    const subs: string[] = [];
    if (out.some((o) => /cashew|kaju/i.test(o))) subs.push("**Cashews →** 2 tbsp (≈30 g) thick Greek yogurt + 10 g ground almonds or melon seeds, blended into the gravy. Same creamy body, more protein.");
    if (out.some((o) => /methi|fenugreek/i.test(o))) subs.push("**Kasuri methi →** ¼ tsp fenugreek seeds dry-roasted and crushed, or a pinch of celery leaves + 1 tsp dried mint. Add right at the end.");
    if (!subs.length) subs.push(`For ${out.join(" and ")}, tell me what you're cooking and I'll suggest a swap.`);
    return text(`Done: ${(done.get("mark_out_of_stock") as { summary?: string })?.summary ?? ""}\n\nFor tonight:\n- ${subs.join("\n- ")}`);
  }

  // 3. "Save the recipe we just tweaked into my recipe book with macros calculated"
  if (/\bsave\b/.test(lower) && /recipe/.test(lower)) {
    if (!done.has("propose_recipe"))
      return toolCall("propose_recipe", {
        title: "Chicken Changezi (lighter)",
        description: "Creamy Changezi gravy with yogurt and almonds instead of cream and cashews.",
        servings: 2,
        effort: "chef",
        cuisine: "Indian",
        protein_source: "Chicken",
        prep_min: 20,
        cook_min: 35,
        equipment: ["kadhai"],
        ingredients: [
          { name: "Chicken thigh, boneless skinless", grams: 500 },
          { name: "Greek yogurt, plain, non-fat", grams: 150 },
          { name: "Onion", grams: 150 },
          { name: "Ghee", grams: 10 },
          { name: "Almonds", grams: 15 },
          { name: "Ginger garlic paste", grams: 20 },
          { name: "Kashmiri red chili powder", grams: 4 },
          { name: "Garam masala", grams: 3 },
          { name: "Kasuri methi", grams: 2, optional: true },
        ],
        steps: [
          "Marinate the chicken with half the yogurt, chili and salt for 20 min.",
          "Fry the onion in ghee until golden, add ginger garlic paste, then the chicken. Sear 6–8 min.",
          "Blend the rest of the yogurt with almonds, stir in on low heat, simmer 15 min.",
          "Finish with garam masala and crushed kasuri methi.",
        ],
      });
    return text("Here it is with macros from your foods database. Check the card and tap **Save** to add it to your recipe book. Anything flagged as unmatched won't count toward the macros until you link it to a food.");
  }

  // 1. "I'm feeling lazy, I have 450g chicken breast and 750 kcal / 65g protein left — what should I make?"
  if (/lazy|what should i (make|cook|eat)|left today|what can i make/.test(lower)) {
    const grams = Number(lower.match(/(\d{2,4})\s*g\s*(?:of\s+)?chicken/)?.[1] ?? 300);
    const kcal = Number(lower.match(/(\d{3,4})\s*kcal/)?.[1] ?? 0);
    const chicken = Math.min(grams, 250);
    if (!done.has("get_pantry")) return toolCall("get_pantry", {});
    if (!done.has("compute_macros"))
      return toolCall("compute_macros", {
        ingredients: [
          { name: "Chicken breast, boneless skinless, raw", grams: chicken },
          { name: "Greek yogurt, plain, non-fat", grams: 60 },
          { name: "Basmati rice", grams: 60 },
          { name: "Vegetable oil", grams: 5 },
        ],
        servings: 1,
      });
    const m = done.get("compute_macros") as { perServing?: { kcal: number; protein_g: number } } | undefined;
    const p = m?.perServing;
    return text(
      `**Air-fryer tikka bowl** (about 20 min, one tray, one pot):\n- ${chicken} g chicken breast, cubed, tossed with 60 g Greek yogurt, 1 tsp each chili, garam masala, salt\n- Air-fry 200 °C for 12 min, shaking once\n- 60 g basmati (raw) in the rice cooker meanwhile, 5 g oil\n\n` +
        (p ? `That lands at **${Math.round(p.kcal)} kcal and ${Math.round(p.protein_g)} g protein**${kcal ? `, leaving about ${Math.max(0, kcal - Math.round(p.kcal))} kcal` : ""}. ` : "") +
        `Keep the other ${grams - chicken} g of chicken for tomorrow's lunch.`,
    );
  }

  if (/remember/.test(lower)) {
    const fact = msg.replace(/^.*?remember( that)?/i, "").trim() || msg;
    if (!done.has("remember")) return toolCall("remember", { fact });
    return text("Got it, I'll keep that in mind.");
  }

  return text("I'm the development mock (AI_MOCK=1), not a real model. Add a free GEMINI_API_KEY to .env.local for real answers. I can act out the three example prompts: being lazy with chicken, running out of an ingredient, and saving a tweaked recipe.");
}

// ── Structured tasks (labels, fridge, import, plan drafts) ──

function systemText(prompt: Prompt): string {
  return prompt.map((m) => (m.role === "system" ? m.content : "")).join("\n");
}

/** Canned or rule-based JSON for each task, shaped like the real schemas. */
function structured(prompt: Prompt): unknown {
  const task = systemText(prompt).match(/TASK:(\w+)/)?.[1];
  const msg = lastUserText(prompt);
  const body = msg.includes("TEXT:\n") ? msg.slice(msg.indexOf("TEXT:\n") + 6) : msg;
  const hasImage = prompt.some((m) => m.role === "user" && m.content.some((c) => c.type === "file"));

  if (task === "label")
    return { name: "Greek yogurt 0% (mock)", brand: null, basis: "serving", serving_g: 170, kcal: 90, protein_g: 18, carbs_g: 5, fat_g: 0, fiber_g: 0, sugar_g: 5, sodium_mg: 65, confidence: "high" };

  if (task === "fridge")
    return {
      items: [
        { name: "chicken breast", count: null, grams: 900, location: "fridge", low: false },
        { name: "eggs", count: 10, grams: null, location: "fridge", low: false },
        { name: "paneer", count: null, grams: 200, location: "fridge", low: false },
        { name: "spinach", count: null, grams: 150, location: "fridge", low: true },
        { name: "greek yogurt", count: null, grams: 500, location: "fridge", low: false },
        { name: "mystery leftovers", count: null, grams: null, location: "fridge", low: false },
      ],
    };

  if (task === "recipe") {
    if (hasImage)
      return { title: "Masala omelette (mock)", description: "Read from a screenshot by the dev mock.", servings: 1, prep_min: 5, cook_min: 5, cuisine: "Indian", ingredients: ["3 eggs", "1 small onion, chopped", "1 green chilli", "5 g ghee", "Salt to taste"], steps: ["Beat the eggs with the onion, chilli and salt.", "Cook in ghee until set."] };
    const r = heuristicRecipe(body);
    return { title: r.title, description: null, servings: r.servings ?? null, prep_min: null, cook_min: null, cuisine: null, ingredients: r.ingredients, steps: r.steps };
  }

  if (task === "split") {
    // lines arrive numbered ("12: text"); split the un-numbered text and map titles back to line numbers
    const lines = body.split("\n").map((l) => l.replace(/^\d+: /, ""));
    const chunks = heuristicSplit(lines.join("\n"));
    return { recipes: chunks.map((c) => ({ title: c.title, start_line: Math.max(1, lines.findIndex((l) => l.trim() === c.text.split("\n")[0].trim()) + 1) })) };
  }

  if (task === "plan") {
    const p = JSON.parse(msg.slice(msg.indexOf("{"))) as { open_slots: string[]; recipes: string[] };
    const menu = p.recipes.map((r) => ({ id: r.split(" | ")[0], protein: Number(r.match(/(\d+(?:\.\d+)?) g protein/)?.[1] ?? 0) })).sort((a, b) => b.protein - a.protein);
    const entries = p.open_slots
      .filter((k) => !k.endsWith("|snack") && !k.endsWith("|breakfast"))
      .map((k, i) => {
        const [date, slot] = k.split("|");
        const r = menu[Math.floor(i / 2) % menu.length];
        return { date, slot, recipe_id: r.id, servings_per_person: 1, why: i % 2 ? "batch-cooked, eaten twice" : "high protein" };
      });
    return { entries, summary: "Dev mock draft: your highest-protein recipes, each cooked once and eaten twice." };
  }

  return {};
}

export function mockModel(): LanguageModelV3 {
  return {
    specificationVersion: "v3",
    provider: "mock",
    modelId: "macrokitchen-dev-mock",
    supportedUrls: {},
    async doGenerate(options) {
      return { content: [{ type: "text", text: JSON.stringify(structured(options.prompt)) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    },
    async doStream(options) {
      const parts = script(options.prompt);
      const stream = new ReadableStream<LanguageModelV3StreamPart>({
        async start(c) {
          c.enqueue({ type: "stream-start", warnings: [] });
          for (const p of parts) {
            c.enqueue(p);
            if (p.type === "text-delta") await new Promise((r) => setTimeout(r, 12));
          }
          c.close();
        },
      });
      return { stream };
    },
  };
}
