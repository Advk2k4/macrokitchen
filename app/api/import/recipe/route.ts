import { z } from "zod";
import { requireCtx } from "@/lib/ai/context";
import { importImage, importText, importUrl } from "@/lib/import/server";
import { errorResponse, HttpError } from "@/lib/server/auth";

export const maxDuration = 60;

const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: z.string().min(4).max(2000) }),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(30000) }),
  z.object({ kind: z.literal("image"), image: z.string().max(6_000_000) }),
]);

/** POST /api/import/recipe: a link (site or YouTube), pasted text or a screenshot → a recipe draft for the editor. */
export async function POST(req: Request) {
  try {
    const ctx = await requireCtx(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    const b = parsed.data;
    const result = b.kind === "url" ? await importUrl(ctx, b.url) : b.kind === "text" ? await importText(ctx, b.text) : await importImage(ctx, b.image);
    return Response.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
