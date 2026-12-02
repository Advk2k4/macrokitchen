import type { Food } from "@/lib/foods/types";
import { cn } from "@/lib/utils";

const LABELS: Record<Food["source"], string> = {
  seed: "Starter",
  usda: "USDA",
  off: "Open Food Facts",
  custom: "Yours",
  ai_label: "Label scan",
};

export function SourceBadge({ food, className }: { food: Pick<Food, "source" | "verified" | "household_id">; className?: string }) {
  const label = food.household_id && food.source !== "ai_label" ? "Yours" : LABELS[food.source];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        food.household_id ? "bg-brand/12 text-brand" : food.verified ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-foreground/8 text-muted",
        className,
      )}
    >
      {label}
    </span>
  );
}
