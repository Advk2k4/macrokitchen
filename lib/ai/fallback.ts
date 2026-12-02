// A language model that tries a chain of free-tier models in order. On a rate limit (429), a server error (5xx)
// or a network failure it moves on to the next one; anything else (bad request, bad key) is a real error.
// Pure, no env access, so it is unit-tested with mock models (see fallback.test.ts).

import type { LanguageModelV3, LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { APICallError } from "ai";

export interface ChainLink {
  /** shown in the UI ("via Groq") */
  label: string;
  model: LanguageModelV3;
}

/** Thrown when every provider in the chain is unavailable. */
export class AllProvidersBusyError extends Error {
  constructor(public readonly failures: { label: string; message: string }[]) {
    super("AI is resting. The rest of the app works normally.");
    this.name = "AllProvidersBusyError";
  }
}

/** Should the next provider be tried for this error? */
export function shouldFallback(err: unknown): boolean {
  if (APICallError.isInstance(err)) {
    const s = err.statusCode;
    if (s == null) return true; // network / timeout
    return s === 408 || s === 429 || s >= 500 || err.isRetryable;
  }
  if (err instanceof Error && /fetch failed|ECONNRESET|ETIMEDOUT|network|quota|rate limit|overloaded/i.test(err.message)) return true;
  return false;
}

/**
 * Wraps a chain into one model. `onServed` reports which link answered (per call, so per step of a
 * multi-step tool loop). A link that fails stays skipped for the rest of this request.
 */
export function fallbackModel(chain: ChainLink[], onServed?: (link: ChainLink) => void): LanguageModelV3 {
  if (!chain.length) throw new Error("No AI providers configured");
  const dead = new Set<number>();
  const failures: { label: string; message: string }[] = [];

  async function attempt<T>(call: (m: LanguageModelV3) => PromiseLike<T>): Promise<T> {
    for (let i = 0; i < chain.length; i++) {
      if (dead.has(i)) continue;
      try {
        const out = await call(chain[i].model);
        onServed?.(chain[i]);
        return out;
      } catch (err) {
        if (!shouldFallback(err)) throw err;
        dead.add(i);
        failures.push({ label: chain[i].label, message: err instanceof Error ? err.message : String(err) });
      }
    }
    throw new AllProvidersBusyError(failures);
  }

  const first = chain[0].model;
  return {
    specificationVersion: "v3",
    provider: "macrokitchen-fallback",
    modelId: chain.map((c) => c.model.modelId).join(" → "),
    supportedUrls: first.supportedUrls,
    doGenerate: (options: LanguageModelV3CallOptions) => attempt((m) => m.doGenerate(options)),
    doStream: (options: LanguageModelV3CallOptions) => attempt((m) => m.doStream(options)),
  };
}
