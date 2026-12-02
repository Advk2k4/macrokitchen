import { z } from "zod";
import { requireCtx } from "@/lib/ai/context";
import { draftPlan, PlanRequest } from "@/lib/ai/plan-draft";
import { errorResponse, HttpError } from "@/lib/server/auth";

export const maxDuration = 60;

/** POST /api/ai/plan: drafts the empty slots of a week from your recipes. The planner shows it for editing first. */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null);
    // sign-in first, so anonymous callers get 401 rather than learning the request shape from a 400
    const ctx = await requireCtx(req, typeof raw?.today === "string" ? raw.today : null);
    const parsed = PlanRequest.extend({ today: z.string().optional() }).safeParse(raw);
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    return Response.json(await draftPlan(ctx, parsed.data));
  } catch (e) {
    return errorResponse(e);
  }
}
