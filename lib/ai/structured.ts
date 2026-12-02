import "server-only";
import { generateText, NoOutputGeneratedError, Output, type ModelMessage } from "ai";
import type { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { AllProvidersBusyError, fallbackModel, type ChainLink } from "./fallback";
import { chatChain, visionChain } from "./providers";

// One-shot structured extraction (labels, fridge photos, recipes, plan drafts) over the free-tier chain.
// The `task` tag starts the system prompt so the dev mock knows what to answer.

export type AiTask = "label" | "fridge" | "recipe" | "split" | "plan";

export const RESTING = "AI is resting. The rest of the app works normally.";

export async function aiObject<S extends z.ZodType>(opts: {
  task: AiTask;
  schema: S;
  system: string;
  messages: ModelMessage[];
  vision?: boolean;
  /** use this chain instead (e.g. Gemini alone for YouTube) */
  chain?: ChainLink[];
}): Promise<{ output: z.infer<S>; provider: string }> {
  const chain = opts.chain ?? (opts.vision ? visionChain() : chatChain());
  if (!chain.length) throw new HttpError(503, opts.vision ? "Reading photos needs a free GEMINI_API_KEY (Google AI Studio, no card) in the server's environment." : "This needs a free GEMINI_API_KEY (Google AI Studio, no card) in the server's environment.");
  let served = chain[0].label;
  try {
    const { output } = await generateText({
      model: fallbackModel(chain, (l) => (served = l.label)),
      system: `TASK:${opts.task}\n${opts.system}`,
      messages: opts.messages,
      output: Output.object({ schema: opts.schema }),
      maxRetries: 0,
      temperature: 0.2,
    });
    return { output: output as z.infer<S>, provider: served };
  } catch (e) {
    if (e instanceof AllProvidersBusyError) throw new HttpError(503, RESTING);
    if (NoOutputGeneratedError.isInstance(e)) throw new HttpError(422, "The AI couldn't make sense of that. Try a clearer photo or paste the text.");
    throw e;
  }
}

/** A data URL from the app ("data:image/webp;base64,…") → bytes and media type, capped at ~4 MB. */
export function imagePart(dataUrl: string): { type: "image"; image: Buffer; mediaType: string } {
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|heic|heif|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpError(400, "Send the photo as a JPEG, PNG or WebP");
  const image = Buffer.from(m[2], "base64");
  if (image.byteLength > 4_000_000) throw new HttpError(413, "That photo is too large");
  return { type: "image", image, mediaType: m[1] };
}
