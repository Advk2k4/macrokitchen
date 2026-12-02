import "server-only";
import { parseOffProduct, type OffProduct } from "@/lib/foods/off";
import type { FoodCandidate } from "@/lib/foods/types";

const FIELDS = [
  "code", "product_name", "product_name_en", "brands", "serving_size", "serving_quantity", "serving_quantity_unit",
  "quantity", "product_quantity", "product_quantity_unit", "categories_tags", "nutriments",
].join(",");

/** Open Food Facts asks for an identifying User-Agent. Kept generic (no personal contact details). */
const UA = process.env.OFF_USER_AGENT || "MacroKitchen/0.1 (personal meal planner)";

export async function getOffProduct(code: string): Promise<FoodCandidate | null> {
  const digits = code.replace(/\D/g, "");
  if (digits.length < 8) return null;
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${digits}.json?fields=${FIELDS}`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { status?: number; product?: OffProduct };
    if (data.status !== 1 || !data.product) return null;
    return parseOffProduct({ ...data.product, code: data.product.code || digits });
  } catch {
    // OFF is volunteer-run and sometimes slow/down: the caller falls back to USDA
    return null;
  }
}
