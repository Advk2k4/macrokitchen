import { fmtG, fmtKcal, type Macros } from "@/lib/foods/units";
import { cn } from "@/lib/utils";

/** Compact "540 kcal · 101g P · 0g C · 12g F" line. */
export function MacroLine({ m, className }: { m: Pick<Macros, "kcal" | "protein_g" | "carbs_g" | "fat_g">; className?: string }) {
  return (
    <span className={cn("tabular-nums", className)}>
      <span className="font-semibold text-foreground">{fmtKcal(m.kcal)}</span> kcal
      <span className="mx-1 text-muted/50">·</span>
      <span className="text-protein">{fmtG(m.protein_g)} P</span>
      <span className="mx-1 text-muted/50">·</span>
      <span className="text-carbs">{fmtG(m.carbs_g)} C</span>
      <span className="mx-1 text-muted/50">·</span>
      <span className="text-fat">{fmtG(m.fat_g)} F</span>
    </span>
  );
}

export function MacroGrid({ m }: { m: Pick<Macros, "kcal" | "protein_g" | "carbs_g" | "fat_g"> }) {
  const cells = [
    { label: "kcal", value: fmtKcal(m.kcal), cls: "text-brand" },
    { label: "protein", value: fmtG(m.protein_g), cls: "text-protein" },
    { label: "carbs", value: fmtG(m.carbs_g), cls: "text-carbs" },
    { label: "fat", value: fmtG(m.fat_g), cls: "text-fat" },
  ];
  return (
    <dl className="grid grid-cols-4 gap-2 text-center">
      {cells.map((c) => (
        <div key={c.label} className="rounded-xl bg-foreground/[0.04] px-1 py-2.5">
          <dd className={cn("text-lg font-bold tabular-nums", c.cls)}>{c.value}</dd>
          <dt className="text-[11px] uppercase tracking-wide text-muted">{c.label}</dt>
        </div>
      ))}
    </dl>
  );
}
