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

/** A link that didn't start answering in time (overloaded models often hang instead of returning 503). */
export class LinkTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`${label} didn't start answering within ${Math.round(ms / 1000)} s`);
    this.name = "LinkTimeoutError";
  }
}

// Chunks a provider sends before the model has actually produced anything.
const PREAMBLE = new Set(["stream-start", "response-metadata", "raw"]);

/**
 * Wraps a chain into one model. `onServed` reports which link answered (per call, so per step of a
 * multi-step tool loop). A link that fails, or (when streaming) doesn't produce its first output within
 * `startTimeoutMs`, stays skipped for the rest of this request.
 */
export function fallbackModel(chain: ChainLink[], onServed?: (link: ChainLink) => void, opts: { startTimeoutMs?: number } = {}): LanguageModelV3 {
  if (!chain.length) throw new Error("No AI providers configured");
  const limit = opts.startTimeoutMs ?? 20_000;
  const dead = new Set<number>();
  const failures: { label: string; message: string }[] = [];

  /** Runs `call` with an abort signal that fires on the caller's abort or after `limit` ms (unless `settle` clears it). */
  async function timed<T>(link: ChainLink, options: LanguageModelV3CallOptions, ms: number, call: (o: LanguageModelV3CallOptions, settle: () => void) => Promise<T>): Promise<T> {
    const ctrl = new AbortController();
    const parent = options.abortSignal;
    const onParent = () => ctrl.abort(parent?.reason);
    if (parent?.aborted) ctrl.abort(parent.reason);
    else parent?.addEventListener("abort", onParent, { once: true });
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      if (!Number.isFinite(ms)) return;
      timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
        reject(new LinkTimeoutError(link.label, ms));
      }, ms);
    });
    const settle = () => clearTimeout(timer);
    try {
      return await Promise.race([call({ ...options, abortSignal: ctrl.signal }, settle), expired]);
    } catch (err) {
      if (timedOut && !parent?.aborted) throw new LinkTimeoutError(link.label, ms);
      throw err;
    } finally {
      settle();
    }
  }

  async function attempt<T>(options: LanguageModelV3CallOptions, ms: number, call: (m: LanguageModelV3, o: LanguageModelV3CallOptions, settle: () => void) => Promise<T>): Promise<T> {
    for (let i = 0; i < chain.length; i++) {
      if (dead.has(i)) continue;
      try {
        const out = await timed(chain[i], options, ms, (o, settle) => call(chain[i].model, o, settle));
        onServed?.(chain[i]);
        return out;
      } catch (err) {
        if (options.abortSignal?.aborted) throw err;
        if (!(err instanceof LinkTimeoutError) && !shouldFallback(err)) throw err;
        dead.add(i);
        failures.push({ label: chain[i].label, message: err instanceof Error ? err.message : String(err) });
      }
    }
    throw new AllProvidersBusyError(failures);
  }

  /** Waits for the first real chunk (inside the timeout), then hands back a stream that replays it. */
  async function streamWithFirstChunk(m: LanguageModelV3, o: LanguageModelV3CallOptions, settle: () => void) {
    const res = await m.doStream(o);
    const reader = res.stream.getReader();
    const head: unknown[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      head.push(value);
      if (!PREAMBLE.has((value as { type?: string })?.type ?? "")) break;
    }
    settle();
    const stream = new ReadableStream({
      start(c) {
        for (const v of head) c.enqueue(v);
      },
      async pull(c) {
        const { done, value } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return { ...res, stream: stream as typeof res.stream };
  }

  const first = chain[0].model;
  return {
    specificationVersion: "v3",
    provider: "macrokitchen-fallback",
    modelId: chain.map((c) => c.model.modelId).join(" → "),
    supportedUrls: first.supportedUrls,
    doGenerate: (options: LanguageModelV3CallOptions) => attempt(options, Infinity, (m, o) => Promise.resolve(m.doGenerate(o))),
    doStream: (options: LanguageModelV3CallOptions) => attempt(options, limit, streamWithFirstChunk),
  };
}
