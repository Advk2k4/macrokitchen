import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ChainLink } from "./fallback";
import { mockModel } from "./mock-model";

// All free tiers, no card: Gemini (Google AI Studio) → Groq → OpenRouter ":free" models.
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
    { label: "Groq", configured: !!env("GROQ_API_KEY"), model: env("GROQ_MODEL") ?? "llama-3.3-70b-versatile", env: "GROQ_API_KEY" },
    { label: "OpenRouter", configured: !!env("OPENROUTER_API_KEY"), model: env("OPENROUTER_MODEL") ?? "meta-llama/llama-3.3-70b-instruct:free", env: "OPENROUTER_API_KEY" },
  ];
}

/** Dev-only scripted model so the chat UI and tools can be exercised without any key. */
export const mockEnabled = () => process.env.NODE_ENV !== "production" && env("AI_MOCK") === "1";

/** The chat chain, in order. Empty when nothing is configured. */
export function chatChain(): ChainLink[] {
  const [gemini, groq, openrouter] = providerStatus();
  const chain: ChainLink[] = [];
  if (gemini.configured) chain.push({ label: gemini.label, model: createGoogleGenerativeAI({ apiKey: env("GEMINI_API_KEY") })(gemini.model) });
  if (groq.configured) chain.push({ label: groq.label, model: createOpenAICompatible({ name: "groq", baseURL: "https://api.groq.com/openai/v1", apiKey: env("GROQ_API_KEY") })(groq.model) });
  if (openrouter.configured)
    chain.push({
      label: openrouter.label,
      model: createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: env("OPENROUTER_API_KEY"), headers: { "X-Title": "MacroKitchen" } })(openrouter.model),
    });
  if (!chain.length && mockEnabled()) chain.push({ label: "Mock (dev)", model: mockModel() });
  return chain;
}
