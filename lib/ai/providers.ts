import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ChainLink } from "./fallback";
import { mockModel } from "./mock-model";

// All free tiers, no card: Gemini (Google AI Studio) → Gemini Flash-Lite on the same key (its own capacity pool, so
// it usually answers when Flash is "experiencing high demand") → Groq → OpenRouter ":free" models.
// Model ids live in env vars because free-tier model names change often.

export interface ProviderStatus {
  label: string;
  configured: boolean;
  model: string;
  env: string;
}

function env(name: string) {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export function providerStatus(): ProviderStatus[] {
  return [
    { label: "Gemini", configured: !!env("GEMINI_API_KEY"), model: env("AI_PRIMARY_MODEL") ?? "gemini-flash-latest", env: "GEMINI_API_KEY" },
    { label: "Gemini Lite", configured: !!env("GEMINI_API_KEY"), model: env("AI_FALLBACK_MODEL") ?? "gemini-flash-lite-latest", env: "GEMINI_API_KEY" },
    { label: "Groq", configured: !!env("GROQ_API_KEY"), model: env("GROQ_MODEL") ?? "openai/gpt-oss-120b", env: "GROQ_API_KEY" },
    { label: "OpenRouter", configured: !!env("OPENROUTER_API_KEY"), model: env("OPENROUTER_MODEL") ?? "nvidia/nemotron-3-ultra-550b-a55b:free", env: "OPENROUTER_API_KEY" },
  ];
}

/** Dev-only scripted model so the chat UI and tools can be exercised without any key. */
export const mockEnabled = () => process.env.NODE_ENV !== "production" && env("AI_MOCK") === "1";

/** The chat chain, in order. Empty when nothing is configured. */
export function chatChain(): ChainLink[] {
  const [gemini, lite, groq, openrouter] = providerStatus();
  const chain: ChainLink[] = [];
  if (gemini.configured) chain.push({ label: gemini.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(gemini.model) });
  if (lite.configured && lite.model !== gemini.model) chain.push({ label: lite.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(lite.model) });
  if (groq.configured) chain.push({ label: groq.label, model: createOpenAICompatible({ name: "groq", baseURL: "https://api.groq.com/openai/v1", apiKey: env("GROQ_API_KEY") })(groq.model) });
  if (openrouter.configured)
    chain.push({
      label: openrouter.label,
      model: createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: env("OPENROUTER_API_KEY"), headers: { "X-Title": "MacroKitchen" } })(openrouter.model),
    });
  if (!chain.length && mockEnabled()) chain.push({ label: "Mock (dev)", model: mockModel() });
  return chain;
}

/**
 * Models that can read photos (labels, fridge shots, recipe screenshots), in order. Gemini Flash reads images on
 * the free tier, then Flash-Lite. Groq and OpenRouter only join when a vision model is named (GROQ_VISION_MODEL /
 * OPENROUTER_VISION_MODEL).
 */
export function visionChain(): ChainLink[] {
  const [gemini, lite, groq, openrouter] = providerStatus();
  const chain: ChainLink[] = [];
  const visionModel = env("AI_VISION_MODEL") ?? gemini.model;
  if (gemini.configured) chain.push({ label: gemini.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(visionModel) });
  // Flash-Lite reads images too
  if (lite.configured && lite.model !== visionModel) chain.push({ label: lite.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(lite.model) });
  // Groq's open vision models are previews that come and go, so it only reads photos when one is named
  const groqVision = env("GROQ_VISION_MODEL");
  if (groq.configured && groqVision)
    chain.push({ label: groq.label, model: createOpenAICompatible({ name: "groq", baseURL: "https://api.groq.com/openai/v1", apiKey: env("GROQ_API_KEY") })(groqVision) });
  const orVision = env("OPENROUTER_VISION_MODEL");
  if (openrouter.configured && orVision)
    chain.push({ label: openrouter.label, model: createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: env("OPENROUTER_API_KEY"), headers: { "X-Title": "MacroKitchen" } })(orVision) });
  if (!chain.length && mockEnabled()) chain.push({ label: "Mock (dev)", model: mockModel() });
  return chain;
}

/** The Gemini model alone, for reading a YouTube video by URL (only Gemini can). */
export function geminiVideoModel(): ChainLink | null {
  const [gemini] = providerStatus();
  return gemini.configured ? { label: gemini.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(gemini.model) } : null;
}
