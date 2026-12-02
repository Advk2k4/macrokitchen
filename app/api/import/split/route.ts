import { z } from "zod";
import { requireUser, errorResponse, HttpError } from "@/lib/server/auth";
import { splitNotes } from "@/lib/import/server";

export const maxDuration = 60;

/** POST /api/import/split: pasted notes → one chunk of text per recipe, for the review queue. */
export async function POST(req: Request) {
  try {
    await requireUser(req);
    const parsed = z.object({ text: z.string().min(1).max(60000) }).safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Paste some recipes first");
    return Response.json(await splitNotes(parsed.data.text));
  } catch (e) {
    return errorResponse(e);
  }
}
