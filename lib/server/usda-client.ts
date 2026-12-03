import "server-only";
import { parseUsdaFood, rankCandidates, sameBarcode, upcCandidates, type UsdaFood } from "@/lib/foods/usda";
import type { FoodCandidate } from "@/lib/foods/types";

const BASE = "https://api.nal.usda.gov/fdc/v1";

export class UsdaError extends Error {}
const key = () => process.env.USDA_API_KEY || "DEMO_KEY";

async function usdaFetch<T>(path: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, api_key: key() });
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}?${qs}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  } catch {
    throw new UsdaError("USDA didn't respond in time. Try again in a moment.");
  }
  if (res.status === 429) throw new UsdaError("USDA rate limit reached. Add your own free USDA_API_KEY (api.data.gov).");
  if (!res.ok) throw new UsdaError(`USDA search is unavailable right now (${res.status}).`);
  return res.json() as Promise<T>;
}

// Small per-instance cache so retyping the same query doesn't burn the rate limit
const cache = new Map<string, { at: number; value: FoodCandidate[] }>();
const TTL = 1000 * 60 * 30;

export async function searchUsda(query: string, opts: { branded?: boolean } = {}): Promise<FoodCandidate[]> {
  const dataType = opts.branded ? "Branded" : "Foundation,SR Legacy,Branded";
  const cacheKey = `${dataType}|${query.toLowerCase()}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.value;

  const data = await usdaFetch<{ foods?: UsdaFood[] }>("/foods/search", { query, dataType, pageSize: "25" });
  const parsed = (data.foods ?? []).map(parseUsdaFood).filter((f): f is FoodCandidate => f !== null);
  // Best name match first, lab data (Foundation / SR Legacy) boosted: better for whole foods like chicken, rice, dal
  const ranked = rankCandidates(query, parsed);
  cache.set(cacheKey, { at: Date.now(), value: ranked });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return ranked;
}

/** Full record (with household portions). Falls back to the cached search result if USDA is throttling us. */
export async function getUsdaFood(fdcId: string): Promise<FoodCandidate | null> {
  if (!/^\d+$/.test(fdcId)) return null;
  try {
    const data = await usdaFetch<UsdaFood>(`/food/${fdcId}`, {});
    return parseUsdaFood(data);
  } catch (err) {
    for (const { value } of cache.values()) {
      const hit = value.find((c) => c.source_ref === fdcId);
      if (hit) return hit;
    }
    throw new UsdaError(err instanceof Error ? err.message : "USDA is unavailable");
  }
}

export async function findUsdaByBarcode(code: string): Promise<FoodCandidate | null> {
  for (const form of upcCandidates(code)) {
    const results = await searchUsda(form, { branded: true });
    const match = results.find((r) => sameBarcode(r.barcode, code));
    if (match) return match;
  }
  return null;
}
