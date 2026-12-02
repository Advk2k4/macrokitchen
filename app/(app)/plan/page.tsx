"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  Package,
  Plus,
  ShoppingCart,
  Sparkles,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AddMealSheet, type MealBase } from "@/components/plan/add-meal-sheet";
import { EntrySheet } from "@/components/plan/entry-sheet";
import { DraftWeekSheet } from "@/components/plan/draft-week-sheet";
import { CookSheet } from "@/components/recipes/cook-sheet";
import { useToast } from "@/components/toast";
import { useSession } from "@/lib/auth/session-provider";
import { addDays, isoDate, logicalDate, parseIso, WEEKDAYS } from "@/lib/dates";
import { generateFromPlan } from "@/lib/grocery/client";
import {
  getSchedule,
  getTargets,
  listActiveBatches,
  type Batch,
} from "@/lib/log/client";
import {
  addDraft,
  addMeals,
  linkBatch,
  listRange,
  removeEntries,
  repeatWeek,
  restoreEntries,
  updateEntry,
} from "@/lib/plan/client";
import {
  batchPerServing,
  byDateSlot,
  cookFactor,
  eaters,
  groupPos,
  groupsOf,
  PLAN_SLOTS,
  plannedFor,
  weekDays,
  weekLabel,
  weekStart,
  type Per,
  type PlanEntry,
} from "@/lib/plan/engine";
import { divideMacros, recipeTotals } from "@/lib/recipes/engine";
import { listRecipes } from "@/lib/recipes/client";
import type { RecipeWithIngredients } from "@/lib/recipes/types";
import { getDB } from "@/lib/sync/schema";
import type { DayType, NutritionTarget } from "@/lib/types";
import { cn } from "@/lib/utils";

const GROUP_COLORS = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
];
const groupColor = (id: string) =>
  GROUP_COLORS[
    [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) %
      GROUP_COLORS.length
  ];

type Drag = { kind: "recipe" | "entry"; id: string };
const DND = "application/x-macrokitchen";

export default function PlanPage() {
  const { session, household, members, profile } = useSession();
  const myId = session?.user.id ?? "";
  const today = isoDate(
    logicalDate(new Date(), profile?.day_rollover_hour ?? 3),
  );
  const [start, setStart] = useState(() => weekStart(today));
  const days = useMemo(() => weekDays(start), [start]);
  const end = days[6];

  // a week either side too, so prep groups that cross a week boundary are still whole
  const around =
    useLiveQuery(
      () => listRange(addDays(start, -7), addDays(end, 7)),
      [start, end],
    ) ?? null;
  const week = useMemo(
    () =>
      (around ?? [])
        .filter((e) => e.date >= start && e.date <= end)
        .sort(byDateSlot),
    [around, start, end],
  );
  const lastWeekCount = useMemo(
    () =>
      (around ?? []).filter(
        (e) =>
          e.date < start &&
          e.date >= addDays(start, -7) &&
          e.status !== "skipped" &&
          !(e.batch_id && !e.recipe_id),
      ).length,
    [around, start],
  );
  const groups = useMemo(() => groupsOf(around ?? []), [around]);
  const recipes = useLiveQuery(listRecipes, [], [] as RecipeWithIngredients[]);
  const active = useLiveQuery(listActiveBatches, [], [] as Batch[]);
  const batchIds = useMemo(
    () => [...new Set(week.map((e) => e.batch_id).filter(Boolean) as string[])],
    [week],
  );
  const batches = useLiveQuery(
    async () =>
      (await getDB().t("batches").bulkGet(batchIds)).filter(
        Boolean,
      ) as unknown as Batch[],
    [batchIds.join()],
    [] as Batch[],
  );
  const targetsByDay = useLiveQuery(
    async () => {
      const [targets, schedule, overrides] = await Promise.all([
        getTargets(),
        getSchedule(),
        getDB()
          .t("day_overrides")
          .where("date")
          .between(start, end, true, true)
          .toArray(),
      ]);
      const out: Record<string, NutritionTarget | undefined> = {};
      for (const d of days) {
        const type =
          (overrides.find((o) => o.date === d)?.day_type as
            DayType | undefined) ??
          schedule.find((s) => s.weekday === parseIso(d).getDay())?.day_type ??
          "standard";
        out[d] = targets.find((t) => t.day_type === type);
      }
      return out;
    },
    [start],
    {} as Record<string, NutritionTarget | undefined>,
  );

  const perServing = useMemo(
    () =>
      new Map(
        recipes.map((r) => [
          r.id,
          divideMacros(
            recipeTotals(r.recipe_ingredients).totals,
            r.base_servings,
          ) as Per,
        ]),
      ),
    [recipes],
  );
  const recipeById = useMemo(
    () => new Map(recipes.map((r) => [r.id, r])),
    [recipes],
  );
  const batchById = useMemo(
    () => new Map([...active, ...batches].map((b) => [b.id, b])),
    [active, batches],
  );
  const perEntry = (e: PlanEntry): Per | null =>
    e.recipe_id
      ? (perServing.get(e.recipe_id) ?? null)
      : e.batch_id && batchById.get(e.batch_id)
        ? batchPerServing(batchById.get(e.batch_id)!)
        : null;
  const titleOf = (e: PlanEntry) =>
    (e.recipe_id ? recipeById.get(e.recipe_id)?.title : null) ??
    e.title ??
    (e.batch_id ? batchById.get(e.batch_id)?.name : null) ??
    "Meal";

  const [adding, setAdding] = useState<{ date: string; slot: string } | null>(
    null,
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [cooking, setCooking] = useState<PlanEntry | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const { flash, node: toastNode } = useToast();
  const open = week.find((e) => e.id === openId) ?? null;
  const openGroup = open?.batch_group_id
    ? (groups.get(open.batch_group_id) ?? null)
    : null;
  const multi = members.length > 1;

  async function add(base: MealBase, meals: { date: string; slot: string }[]) {
    if (!household) return;
    const rows = await addMeals(household.id, base, meals);
    setAdding(null);
    flash(
      rows.length > 1
        ? `Planned ${rows.length} meals from one prep`
        : "Added to the plan",
      async () => void (await removeEntries(rows.map((r) => r.id))),
    );
  }

  async function remove(ids: string[], label: string) {
    setOpenId(null);
    const rows = await removeEntries(ids);
    flash(label, () => restoreEntries(rows));
  }

  async function onDrop(d: Drag, date: string, slot: string) {
    setDropAt(null);
    if (d.kind === "entry") {
      const e =
        week.find((x) => x.id === d.id) ?? around?.find((x) => x.id === d.id);
      if (e && (e.date !== date || e.slot !== slot))
        await updateEntry(e.id, { date, slot });
      return;
    }
    await add(
      {
        recipe_id: d.id,
        batch_id: null,
        title: null,
        servings: 1,
        for_user_ids: [myId],
      },
      [{ date, slot }],
    );
  }

  const dropProps = (date: string, slot: string) => ({
    onDragOver: (ev: React.DragEvent) => {
      if (!ev.dataTransfer.types.includes(DND)) return;
      ev.preventDefault();
      setDropAt(`${date}|${slot}`);
    },
    onDragLeave: () => setDropAt((k) => (k === `${date}|${slot}` ? null : k)),
    onDrop: (ev: React.DragEvent) => {
      const raw = ev.dataTransfer.getData(DND);
      if (!raw) return;
      ev.preventDefault();
      void onDrop(JSON.parse(raw) as Drag, date, slot);
    },
  });
  const dragProps = (d: Drag) => ({
    draggable: true,
    onDragStart: (ev: React.DragEvent) => {
      ev.dataTransfer.setData(DND, JSON.stringify(d));
      ev.dataTransfer.effectAllowed = d.kind === "entry" ? "move" : "copy";
    },
    onDragEnd: () => setDropAt(null),
  });

  return (
    <>
      <PageHeader
        title="Meal plan"
        subtitle={
          week.length
            ? `${week.length} meal${week.length === 1 ? "" : "s"} planned`
            : "Nothing planned yet"
        }
        action={
          <div className="flex gap-2">
          <button className="btn-secondary px-3.5" onClick={() => setDrafting(true)} disabled={!recipes.length} title="Draft the week with AI" aria-label="Draft the week with AI">
            <Sparkles className="size-5" /> <span className="hidden sm:inline">Draft</span>
          </button>
          <button
            className="btn-primary px-3.5"
            disabled={
              !week.some(
                (e) =>
                  e.recipe_id &&
                  !e.batch_id &&
                  e.status === "planned" &&
                  e.date >= today,
              ) || busy === "grocery"
            }
            onClick={async () => {
              if (!household) return;
              setBusy("grocery");
              try {
                const r = await generateFromPlan(
                  household.id,
                  start > today ? start : today,
                  end,
                );
                const parts = [
                  r.added && `${r.added} added`,
                  r.updated && `${r.updated} topped up`,
                ]
                  .filter(Boolean)
                  .join(", ");
                flash(
                  parts
                    ? `Grocery list: ${parts}`
                    : "You already have everything for this week",
                );
              } finally {
                setBusy(null);
              }
            }}
          >
            <ShoppingCart className="size-5" /> <span className="whitespace-nowrap">Grocery list</span>
          </button>
          </div>
        }
      />

      <div className="mb-4 flex items-center gap-2">
        <button
          className="btn-secondary size-11 shrink-0 p-0"
          aria-label="Previous week"
          onClick={() => setStart(addDays(start, -7))}
        >
          <ChevronLeft className="size-5" />
        </button>
        <div className="flex-1 text-center">
          <p className="font-semibold">{weekLabel(start)}</p>
          <button
            className={cn(
              "-my-2 inline-flex min-h-10 items-center text-xs",
              start === weekStart(today)
                ? "text-muted"
                : "font-medium text-brand",
            )}
            disabled={start === weekStart(today)}
            onClick={() => setStart(weekStart(today))}
          >
            {start === weekStart(today) ? "This week" : "Back to this week"}
          </button>
        </div>
        <button
          className="btn-secondary size-11 shrink-0 p-0"
          aria-label="Next week"
          onClick={() => setStart(addDays(start, 7))}
        >
          <ChevronRight className="size-5" />
        </button>
      </div>

      {around !== null && week.length === 0 && lastWeekCount > 0 && (
        <button
          className="card mb-4 flex w-full items-center gap-3 p-4 text-left"
          disabled={busy === "repeat"}
          onClick={async () => {
            if (!household) return;
            setBusy("repeat");
            try {
              const n = await repeatWeek(
                household.id,
                addDays(start, -7),
                start,
              );
              flash(`Copied ${n} meal${n === 1 ? "" : "s"} from last week`);
            } finally {
              setBusy(null);
            }
          }}
        >
          <Copy className="size-5 shrink-0 text-brand" />
          <span className="flex-1 text-sm">
            <span className="font-semibold">Repeat last week</span>
            <span className="block text-xs text-muted">
              Copy its {lastWeekCount} meal{lastWeekCount === 1 ? "" : "s"},
              prep groups included
            </span>
          </span>
        </button>
      )}

      {recipes.length > 0 && (
        <div className="mb-4 hidden md:block">
          <p className="mb-1.5 text-xs text-muted">
            Drag a recipe onto a day, or drag meals between days
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {recipes.map((r) => (
              <span
                key={r.id}
                {...dragProps({ kind: "recipe", id: r.id })}
                className="flex shrink-0 cursor-grab items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5 text-sm active:cursor-grabbing"
              >
                <GripVertical className="size-3.5 text-muted" /> {r.title}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-7 md:gap-2">
        {days.map((d) => {
          const mine = plannedFor(week, d, myId, perEntry);
          const target = targetsByDay[d];
          const dayEntries = week.filter((e) => e.date === d);
          const isToday = d === today;
          return (
            <section
              key={d}
              className={cn(
                "card flex flex-col p-3 md:row-span-5 md:grid md:grid-rows-subgrid md:gap-1 md:p-2",
                isToday && "ring-2 ring-brand/60",
                d < today && "opacity-80",
              )}
            >
              <div>
                <header className="mb-2 flex items-baseline justify-between gap-2 px-1 md:flex-col md:gap-0">
                  <h2 className="font-semibold">
                    <span className="md:hidden">
                      {WEEKDAYS[parseIso(d).getDay()]}
                    </span>
                    <span className="hidden md:inline">
                      {WEEKDAYS[parseIso(d).getDay()].slice(0, 3)}
                    </span>{" "}
                    <span className="text-muted">{parseIso(d).getDate()}</span>
                    {isToday && (
                      <span className="ml-1.5 rounded-full bg-brand px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-white">
                        Today
                      </span>
                    )}
                  </h2>
                  {mine.meals > 0 && (
                    <span
                      className="text-[11px] tabular-nums text-muted"
                      title="Your planned intake for the day"
                    >
                      {mine.kcal}
                      {target ? `/${target.kcal}` : ""} kcal · {mine.protein_g}
                      {target ? `/${target.protein_g}` : ""}g P
                    </span>
                  )}
                </header>
                {mine.meals > 0 && target && (
                  <div
                    className="mx-1 mb-2 h-1 overflow-hidden rounded-full bg-foreground/10"
                    aria-hidden
                  >
                    <div
                      className="h-full rounded-full bg-brand"
                      style={{
                        width: `${Math.min(100, (mine.protein_g / target.protein_g) * 100)}%`,
                      }}
                    />
                  </div>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1 md:contents">
                {PLAN_SLOTS.map((s) => {
                  const list = dayEntries.filter((e) => e.slot === s.id);
                  const key = `${d}|${s.id}`;
                  return (
                    <div
                      key={s.id}
                      {...dropProps(d, s.id)}
                      className={cn(
                        "rounded-xl transition-colors md:min-h-16",
                        !list.length && "hidden md:block",
                        dropAt === key &&
                          "bg-brand/10 outline outline-2 outline-dashed outline-brand/50",
                      )}
                    >
                      <div className="group flex items-center justify-between px-1 pt-0.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                          {s.label}
                        </span>
                        <button
                          className="flex size-7 items-center justify-center rounded-full text-muted hover:bg-foreground/5 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
                          aria-label={`Add ${s.label.toLowerCase()} on ${WEEKDAYS[parseIso(d).getDay()]}`}
                          onClick={() => setAdding({ date: d, slot: s.id })}
                        >
                          <Plus className="size-4" />
                        </button>
                      </div>
                      <ul className="space-y-1">
                        {list.map((e) => (
                          <EntryChip
                            key={e.id}
                            e={e}
                            title={titleOf(e)}
                            pos={groupPos(e, groups)}
                            multi={multi}
                            members={members}
                            myId={myId}
                            dragProps={dragProps({ kind: "entry", id: e.id })}
                            onOpen={() => setOpenId(e.id)}
                          />
                        ))}
                      </ul>
                    </div>
                  );
                })}
                <button
                  className="mt-1 flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-sm text-muted md:hidden"
                  onClick={() =>
                    setAdding({ date: d, slot: nextSlot(dayEntries) })
                  }
                >
                  <Plus className="size-4" /> Add a meal
                </button>
              </div>
            </section>
          );
        })}
      </div>

      {around !== null && week.length === 0 && lastWeekCount === 0 && (
        <p className="mt-4 flex items-start gap-2 text-sm text-muted">
          <CalendarDays className="mt-0.5 size-4 shrink-0" /> Tip: add a recipe
          and pick more days under &ldquo;Cook once, eat it again&rdquo; to
          spread one prep over several lunches.
        </p>
      )}

      <DraftWeekSheet
        open={drafting}
        onClose={() => setDrafting(false)}
        days={days}
        today={today}
        week={week}
        members={members}
        myId={myId}
        targets={targetsByDay}
        existing={(d) => plannedFor(week, d, myId, perEntry)}
        perServing={(id) => perServing.get(id) ?? null}
        onAccept={async (entries, forUserIds) => {
          if (!household) return;
          const rows = await addDraft(household.id, entries, forUserIds);
          setDrafting(false);
          flash(`Planned ${rows.length} meal${rows.length === 1 ? "" : "s"} from the draft`, async () => void (await removeEntries(rows.map((r) => r.id))));
        }}
      />
      <AddMealSheet
        target={adding}
        days={days}
        recipes={recipes}
        batches={active}
        perServing={perServing}
        members={members}
        myId={myId}
        onClose={() => setAdding(null)}
        onAdd={add}
      />
      <EntrySheet
        entry={open}
        title={open ? titleOf(open) : ""}
        recipe={
          open?.recipe_id ? (recipeById.get(open.recipe_id) ?? null) : null
        }
        batch={open?.batch_id ? (batchById.get(open.batch_id) ?? null) : null}
        group={openGroup}
        per={open ? perEntry(open) : null}
        members={members}
        myId={myId}
        onClose={() => setOpenId(null)}
        onCook={(e) => {
          setOpenId(null);
          setCooking(e);
        }}
        onStatus={async (e, status) => {
          await updateEntry(e.id, { status });
          setOpenId(null);
          flash(
            status === "cooked"
              ? `${titleOf(e)} done`
              : status === "skipped"
                ? `Skipped ${titleOf(e)}`
                : "Back on the plan",
            status === "planned"
              ? undefined
              : async () =>
                  void (await updateEntry(e.id, { status: e.status })),
          );
        }}
        onSave={async (e, patch) => {
          await updateEntry(e.id, patch);
          setOpenId(null);
        }}
        onRemove={(e, whole) => {
          const ids =
            whole && e.batch_group_id
              ? (groups.get(e.batch_group_id)?.ids ?? [e.id])
              : [e.id];
          return remove(
            ids,
            ids.length > 1
              ? `Removed ${ids.length} prep meals`
              : `Removed ${titleOf(e)}`,
          );
        }}
      />
      <CookSheet
        recipe={
          cooking?.recipe_id
            ? (recipeById.get(cooking.recipe_id) ?? null)
            : null
        }
        factor={
          cooking
            ? cookFactor(
                cooking,
                groups,
                recipeById.get(cooking.recipe_id ?? "")?.base_servings ?? 1,
              )
            : 1
        }
        onClose={() => setCooking(null)}
        onDone={async (b) => {
          const e = cooking;
          setCooking(null);
          if (!e) return;
          const ids = e.batch_group_id
            ? (groups.get(e.batch_group_id)?.ids ?? [e.id])
            : [e.id];
          await linkBatch(e, ids, b.id);
          flash(
            ids.length > 1
              ? `Prep cooked: the next ${ids.length - 1} meal${ids.length === 2 ? "" : "s"} eat from this batch`
              : "Cooked and logged on the plan",
          );
        }}
      />
      {toastNode}
    </>
  );
}

/** First empty main meal of the day (lunch, then dinner, breakfast, snack). */
function nextSlot(entries: PlanEntry[]) {
  for (const s of ["lunch", "dinner", "breakfast", "snack"])
    if (!entries.some((e) => e.slot === s)) return s;
  return "snack";
}

function EntryChip({
  e,
  title,
  pos,
  multi,
  members,
  myId,
  dragProps,
  onOpen,
}: {
  e: PlanEntry;
  title: string;
  pos: { n: number; of: number } | null;
  multi: boolean;
  members: { user_id: string; display_name: string | null }[];
  myId: string;
  dragProps: object;
  onOpen: () => void;
}) {
  const who =
    multi &&
    e.for_user_ids?.length &&
    !(e.for_user_ids.length === 1 && e.for_user_ids[0] === myId)
      ? e.for_user_ids
          .map((id) =>
            id === myId
              ? "Me"
              : (members
                  .find((m) => m.user_id === id)
                  ?.display_name?.split(" ")[0] ?? "?"),
          )
          .join(", ")
      : null;
  return (
    <li>
      <button
        {...dragProps}
        onClick={onOpen}
        className={cn(
          "flex min-h-11 w-full flex-col justify-center rounded-xl bg-foreground/5 px-2.5 py-1.5 text-left md:cursor-grab",
          e.status === "skipped" && "opacity-50",
          e.status === "cooked" && "bg-transparent ring-1 ring-border",
        )}
      >
        <span
          className={cn(
            "flex items-start gap-1 text-sm font-medium leading-tight md:text-[13px]",
            e.status === "skipped" && "line-through",
          )}
        >
          {e.status === "cooked" && (
            <Check
              className="mt-0.5 size-3.5 shrink-0 text-brand"
              strokeWidth={3}
            />
          )}
          {e.batch_id && !e.recipe_id && (
            <Package className="mt-0.5 size-3.5 shrink-0 text-muted" />
          )}
          <span className="line-clamp-2">{title}</span>
        </span>
        {(pos || Number(e.servings) !== eaters(e) || who) && (
          <span className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted">
            {pos && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px font-semibold",
                  groupColor(e.batch_group_id!),
                )}
              >
                {pos.n === 1 && !e.batch_id
                  ? "Cook"
                  : e.batch_id && pos.n > 1
                    ? "Leftovers"
                    : "Prep"}{" "}
                {pos.n}/{pos.of}
              </span>
            )}
            {Number(e.servings) !== eaters(e) && (
              <span className="tabular-nums">×{Number(e.servings)}</span>
            )}
            {who && <span className="truncate">{who}</span>}
          </span>
        )}
      </button>
    </li>
  );
}
