import { z } from "zod";
import { requireCtx } from "@/lib/ai/context";
import { readFridge, readLabel } from "@/lib/ai/vision";
import { errorResponse, HttpError } from "@/lib/server/auth";

export const maxDuration = 60;

const Body = z.object({
  kind: z.enum(["label", "fridge"]),
  image: z.string().max(6_000_000),
  where: z.enum(["fridge", "freezer", "pantry"]).default("fridge"),
});

/** POST /api/ai/vision: a nutrition label or a fridge photo → values to check. Nothing is saved here. */
export async function POST(req: Request) {
  try {
    const ctx = await requireCtx(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    const { kind, image, where } = parsed.data;
    return Response.json(kind === "label" ? await readLabel(image) : await readFridge(ctx, image, where));
  } catch (e) {
    return errorResponse(e);
  }
}
