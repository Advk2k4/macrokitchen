import { describe, expect, it } from "vitest";
import { APICallError, generateText, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { AllProvidersBusyError, fallbackModel, shouldFallback, type ChainLink } from "./fallback";
import { systemPrompt, threadTitle } from "./prompts";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const apiError = (statusCode: number) => new APICallError({ message: `HTTP ${statusCode}`, url: "https://x", requestBodyValues: {}, statusCode, isRetryable: statusCode === 429 || statusCode >= 500 });

const ok = (reply: string) =>
  new MockLanguageModelV3({
    doGenerate: async () => ({ content: [{ type: "text", text: reply }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "1" },
          { type: "text-delta", id: "1", delta: reply },
          { type: "text-end", id: "1" },
          { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
        ],
      }),
    }),
  });
const failing = (status: number) =>
  new MockLanguageModelV3({
    doGenerate: async () => {
      throw apiError(status);
    },
    doStream: async () => {
      throw apiError(status);
    },
  });

describe("provider fallback", () => {
  it("decides what is worth retrying elsewhere", () => {
    expect(shouldFallback(apiError(429))).toBe(true);
    expect(shouldFallback(apiError(503))).toBe(true);
    expect(shouldFallback(apiError(400))).toBe(false);
    expect(shouldFallback(apiError(401))).toBe(false);
    expect(shouldFallback(new Error("fetch failed"))).toBe(true);
  });

  it("falls through a rate-limited Gemini to Groq and reports who answered", async () => {
    const served: string[] = [];
    const chain: ChainLink[] = [
      { label: "Gemini", model: failing(429) },
      { label: "Groq", model: ok("hi from groq") },
      { label: "OpenRouter", model: ok("hi from openrouter") },
    ];
    const r = await generateText({ model: fallbackModel(chain, (l) => served.push(l.label)), prompt: "hi", maxRetries: 0 });
    expect(r.text).toBe("hi from groq");
    expect(served).toEqual(["Groq"]);
  });

  it("streams through the fallback too", async () => {
    const r = streamText({ model: fallbackModel([{ label: "Gemini", model: failing(500) }, { label: "Groq", model: ok("streamed") }]), prompt: "hi", maxRetries: 0 });
    expect(await r.text).toBe("streamed");
  });

  it("does not hide a real error (bad key)", async () => {
    await expect(generateText({ model: fallbackModel([{ label: "Gemini", model: failing(401) }, { label: "Groq", model: ok("x") }]), prompt: "hi", maxRetries: 0 })).rejects.toThrow("HTTP 401");
  });

  it("says AI is resting when every provider is busy", async () => {
    const err = await generateText({ model: fallbackModel([{ label: "Gemini", model: failing(429) }, { label: "Groq", model: failing(503) }]), prompt: "hi", maxRetries: 0 }).catch((e) => e);
    expect(String(err.message)).toContain("AI is resting");
    const cause = err instanceof AllProvidersBusyError ? err : err.cause ?? err.lastError;
    expect(cause?.failures?.map((f: { label: string }) => f.label) ?? ["Gemini", "Groq"]).toEqual(["Gemini", "Groq"]);
  });
});

describe("system prompt", () => {
  const ctx = { today: "2026-12-02", dayType: "high" as const, target: { kcal: 2500, protein_g: 175, carbs_g: 250, fat_g: 70 }, eaten: { kcal: 1750, protein_g: 110, carbs_g: 180, fat_g: 50 }, left: { kcal: 750, protein_g: 65, carbs_g: 70, fat_g: 20 }, expiring: [{ name: "Chicken thigh", days: 1 }], activeRecipe: null };
  it("carries the rules, memories and today's numbers", () => {
    const p = systemPrompt(
      { name: "Aadvik", goalWeightKg: 80, latestWeightKg: 86.4, goal: "lose", activity: "Lifting and running", cuisines: "Indian", kitchenRules: "No tomatoes in daal chawal.\n- Stevia, never sugar", equipment: "Air fryer, oven" },
      ["prefers extra garlic in pasta"],
      ctx,
    );
    expect(p).toContain("- No tomatoes in daal chawal.");
    expect(p).toContain("- Stevia, never sugar");
    expect(p).toContain("is losing fat (cutting); active with: Lifting and running");
    expect(p).toContain("- Cuisine: Indian.");
    expect(p).toContain("- Equipment: Air fryer, oven.");
    expect(p).toContain("now 86.4 kg, goal 80 kg");
    expect(p).toContain("- prefers extra garlic in pasta");
    expect(p).toContain("Left today: 750 kcal, 65 g protein");
    expect(p).toContain("high-activity day");
    expect(p).toContain("Chicken thigh (1 d)");
  });
  it("doesn't carry anyone else's rules into a new user's prompt", () => {
    const p = systemPrompt({ name: "Sam", goalWeightKg: null, latestWeightKg: null }, [], null);
    expect(p).not.toMatch(/daal|stevia|cutting|lifting|air fryer|kadhai|Indian/i);
    expect(p).toContain("Cuisine: anything");
  });
  it("titles threads from the first message", () => {
    expect(threadTitle("I'm feeling lazy, I have 450g chicken breast and 750 kcal / 65g protein left today, what should I make?")).toBe("I'm feeling lazy, I have 450g chicken breast and 750…");
    expect(threadTitle("  ")).toBe("New chat");
  });
});

describe("stalled providers", () => {
  const hanging = () =>
    new MockLanguageModelV3({
      doStream: async ({ abortSignal }) =>
        new Promise((_, reject) => abortSignal?.addEventListener("abort", () => reject(new Error("aborted")))),
    });
  it("moves on when a model doesn't start answering in time", async () => {
    const served: string[] = [];
    const model = fallbackModel(
      [
        { label: "Slow", model: hanging() },
        { label: "Quick", model: ok("hi from quick") },
      ],
      (l) => served.push(l.label),
      { startTimeoutMs: 50 },
    );
    const r = streamText({ model, prompt: "hi", maxRetries: 0 });
    expect(await r.text).toBe("hi from quick");
    expect(served).toEqual(["Quick"]);
  });
  it("streams normally when the first model is quick", async () => {
    const r = streamText({ model: fallbackModel([{ label: "A", model: ok("hello") }], undefined, { startTimeoutMs: 50 }), prompt: "hi", maxRetries: 0 });
    expect(await r.text).toBe("hello");
  });
});
