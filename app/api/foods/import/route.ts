import { z } from "zod";
import { errorResponse, HttpError, requireUser } from "@/lib/server/auth";
import { getUsdaFood } from "@/lib/server/usda-client";
import { getOffProduct } from "@/lib/server/off-client";
import { saveCandidate } from "@/lib/server/foods-store";

const Body = z.object({ source: z.enum(["usda", "off"]), ref: z.string().min(1).max(32) });

/** POST /api/foods/import { source, ref } → saves the food (with portions) into the shared cache. */
export async function POST(req: Request) {
  try {
    await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    const { source, ref } = parsed.data;
    const candidate = source === "usda" ? await getUsdaFood(ref) : await getOffProduct(ref);
    if (!candidate) throw new HttpError(404, "Food not found");
    return Response.json({ food: await saveCandidate(candidate) });
  } catch (err) {
    return errorResponse(err);
  }
}
