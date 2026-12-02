import type { LucideIcon } from "lucide-react";

export function ComingSoon({ icon: Icon, milestone, items }: { icon: LucideIcon; milestone: string; items: string[] }) {
  return (
    <div className="card flex flex-col items-center px-6 py-10 text-center">
      <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-brand/10 text-brand">
        <Icon className="size-6" />
      </span>
      <p className="text-xs font-semibold uppercase tracking-wider text-brand">Arriving in {milestone}</p>
      <ul className="mt-3 space-y-1 text-sm text-muted">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
