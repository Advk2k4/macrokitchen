import { fmtG } from "@/lib/foods/units";
import { progress, type MacroSnap, type Target } from "@/lib/log/engine";
import { cn } from "@/lib/utils";

/** Calorie ring + protein/carbs/fat bars against today's target. */
export function MacroSummary({ eaten, target }: { eaten: MacroSnap; target: Target | null }) {
  const t = target ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const left = Math.round(t.kcal - eaten.kcal);
  const p = Math.min(progress(eaten.kcal, t.kcal), 1);
  const over = eaten.kcal > t.kcal && t.kcal > 0;
  const R = 52;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex items-center gap-5">
      <div className="relative size-32 shrink-0">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
          <circle cx="60" cy="60" r={R} fill="none" strokeWidth="11" className="stroke-foreground/[0.07]" />
          <circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            strokeWidth="11"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - p)}
            className={cn("transition-[stroke-dashoffset] duration-500", over ? "stroke-red-500" : "stroke-brand")}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className={cn("text-2xl font-bold tabular-nums leading-none", over && "text-red-600")}>{Math.abs(left).toLocaleString()}</span>
          <span className="mt-1 text-[11px] uppercase tracking-wide text-muted">{over ? "kcal over" : "kcal left"}</span>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <p className="text-xs text-muted tabular-nums">
          <span className="font-semibold text-foreground">{Math.round(eaten.kcal).toLocaleString()}</span> / {t.kcal.toLocaleString()} kcal
        </p>
        <Bar label="Protein" value={eaten.protein_g} target={t.protein_g} cls="bg-protein" emphasize />
        <Bar label="Carbs" value={eaten.carbs_g} target={t.carbs_g} cls="bg-carbs" />
        <Bar label="Fat" value={eaten.fat_g} target={t.fat_g} cls="bg-fat" />
      </div>
    </div>
  );
}

function Bar({ label, value, target, cls, emphasize }: { label: string; value: number; target: number; cls: string; emphasize?: boolean }) {
  const p = Math.min(progress(value, target), 1);
  const hit = target > 0 && value >= target;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs tabular-nums">
        <span className={cn(emphasize ? "font-semibold" : "text-muted")}>
          {label}
          {emphasize && hit && " ✓"}
        </span>
        <span className="text-muted">
          <span className="font-medium text-foreground">{fmtG(value)}</span> / {Math.round(target)}g
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-foreground/[0.07]">
        <div className={cn("h-full rounded-full transition-[width] duration-500", cls)} style={{ width: `${p * 100}%` }} />
      </div>
    </div>
  );
}
