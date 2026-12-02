import type { NextRequest } from "next/server";
import { errorResponse, HttpError, requireUser } from "@/lib/server/auth";
import { upcCandidates } from "@/lib/foods/usda";
import { getOffProduct } from "@/lib/server/off-client";
import { findUsdaByBarcode } from "@/lib/server/usda-client";
import { saveCandidate } from "@/lib/server/foods-store";

/**
 * GET /api/foods/barcode?code=…
 * 1. Your own / household foods and the shared cache  2. Open Food Facts  3. USDA Branded
 */
export async function GET(req: NextRequest) {
  try {
    const { db } = await requireUser(req);
    const code = (req.nextUrl.searchParams.get("code") ?? "").replace(/\D/g, "");
    if (code.length < 8 || code.length > 14) throw new HttpError(400, "That doesn't look like a barcode");

    // RLS limits this to global foods + your households' custom foods; household versions win
    const { data: known } = await db
      .from("foods")
      .select("*, food_units(*)")
      .in("barcode", upcCandidates(code))
      .is("deleted_at", null)
      .order("household_id", { ascending: false, nullsFirst: false })
      .limit(1);
    if (known?.length) return Response.json({ food: known[0], from: "saved" });

    const off = await getOffProduct(code);
    if (off) return Response.json({ food: await saveCandidate(off), from: "off" });

    const usda = await findUsdaByBarcode(code).catch(() => null);
    if (usda) return Response.json({ food: await saveCandidate(usda), from: "usda" });

    return Response.json({ food: null, code });
  } catch (err) {
    return errorResponse(err);
  }
}
