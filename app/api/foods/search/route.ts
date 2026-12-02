import type { NextRequest } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { errorResponse, requireUser } from "@/lib/server/auth";
import { searchUsda, UsdaError } from "@/lib/server/usda-client";

/** GET /api/foods/search?q=chicken+thigh → USDA candidates (not saved until imported). */
export async function GET(req: NextRequest) {
  try {
    await requireUser(req);
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) return Response.json({ results: [] });
    const results = await searchUsda(q.slice(0, 100));
    return Response.json({ results });
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof UsdaError) {
      return Response.json({ results: [], warning: err.message });
    }
    return errorResponse(err);
  }
}
