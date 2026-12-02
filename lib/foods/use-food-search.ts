"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cacheFood, searchSavedFoods } from "./client";
import type { FoodCandidate, FoodWithUnits } from "./types";

/** Debounced search: saved foods first (instant), then USDA (network, rate-limited). Shared by Foods and the recipe food picker. */
export function useFoodSearch(q: string) {
  const [debounced, setDebounced] = useState("");
  const [saved, setSaved] = useState<FoodWithUnits[]>([]);
  const [usda, setUsda] = useState<FoodCandidate[]>([]);
  const [usdaWarning, setUsdaWarning] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [usdaLoading, setUsdaLoading] = useState(false);
  const seqRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const live = () => seq === seqRef.current;
    if (debounced.length < 2) {
      Promise.resolve().then(() => {
        if (!live()) return;
        setSaved([]);
        setUsda([]);
        setUsdaWarning(null);
      });
      return;
    }
    Promise.resolve().then(() => {
      if (!live()) return;
      setSearching(true);
      setUsdaLoading(true);
    });
    searchSavedFoods(debounced)
      .then((r) => live() && setSaved(r))
      .catch(() => live() && setSaved([]))
      .finally(() => live() && setSearching(false));
    api<{ results: FoodCandidate[]; warning?: string }>(`/api/foods/search?q=${encodeURIComponent(debounced)}`)
      .then((r) => {
        if (!live()) return;
        setUsda(r.results);
        setUsdaWarning(r.warning ?? null);
      })
      .catch((e) => live() && setUsdaWarning(e instanceof Error ? e.message : "USDA search failed"))
      .finally(() => live() && setUsdaLoading(false));
  }, [debounced]);

  const importedRefs = useMemo(() => new Set(saved.filter((f) => f.source === "usda").map((f) => f.source_ref)), [saved]);
  const usdaFresh = useMemo(() => usda.filter((c) => !importedRefs.has(c.source_ref)), [usda, importedRefs]);

  return { debounced, saved, setSaved, usdaFresh, usdaWarning, searching, usdaLoading };
}

/** Save a USDA/OFF candidate to the shared food cache and return the stored food. */
export async function importCandidate(c: FoodCandidate): Promise<FoodWithUnits> {
  const { food } = await api<{ food: FoodWithUnits }>("/api/foods/import", {
    method: "POST",
    body: JSON.stringify({ source: c.source, ref: c.source_ref }),
  });
  await cacheFood(food);
  return food;
}
