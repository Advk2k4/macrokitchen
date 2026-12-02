import { ChevronRight, Loader2, Star } from "lucide-react";

export function FoodRow({
  name,
  brand,
  badge,
  children,
  onClick,
  loading,
  starred,
  trailing,
}: {
  name: string;
  brand: string | null;
  badge: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  loading?: boolean;
  starred?: boolean;
  trailing?: React.ReactNode;
}) {
  return (
    <li>
      <button className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-foreground/5 disabled:opacity-60" onClick={onClick} disabled={loading}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-medium">
            <span className="truncate">{name}</span>
            {starred && <Star className="size-3.5 shrink-0 fill-brand text-brand" aria-label="In My Foods" />}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {badge}
            {brand && <span className="truncate">{brand}</span>}
            {children}
          </p>
        </div>
        {loading ? <Loader2 className="size-4 shrink-0 animate-spin text-muted" /> : (trailing ?? <ChevronRight className="size-4 shrink-0 text-muted" />)}
      </button>
    </li>
  );
}

export function UsdaBadge({ verified }: { verified: boolean }) {
  return (
    <span
      className={
        verified
          ? "rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-400"
          : "rounded-full bg-foreground/8 px-2 py-0.5 text-[10px] font-semibold uppercase text-muted"
      }
    >
      {verified ? "USDA lab" : "Branded"}
    </span>
  );
}

export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="card divide-y divide-border">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-16 items-center px-4">
          <div className="h-4 w-2/3 animate-pulse rounded bg-foreground/10" />
        </div>
      ))}
    </div>
  );
}
