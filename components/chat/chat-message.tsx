"use client";

import { useState } from "react";
import type { UIMessage } from "ai";
import { AlertTriangle, Check, Loader2, Undo2 } from "lucide-react";
import { Markdown } from "@/components/chat/markdown";
import { RecipeCard } from "@/components/chat/recipe-card";
import type { ProposalCard, WriteResult } from "@/lib/ai/tools";
import { cn } from "@/lib/utils";

type UndoResult = { undone: number; skipped: number };

export interface ChatMeta {
  threadId?: string;
  provider?: string;
  primary?: boolean;
}

/** What each tool is doing, in plain words. */
const LABELS: Record<string, [running: string, done: string]> = {
  get_today_summary: ["Checking today's log", "Checked today's log"],
  get_pantry: ["Checking your pantry", "Checked your pantry"],
  search_recipes: ["Looking through your recipes", "Looked through your recipes"],
  get_recipe: ["Opening the recipe", "Opened the recipe"],
  get_grocery_list: ["Reading the grocery list", "Read the grocery list"],
  get_week_plan: ["Checking the meal plan", "Checked the meal plan"],
  search_foods: ["Looking up foods", "Looked up foods"],
  compute_macros: ["Calculating macros", "Calculated macros from your foods"],
  mark_out_of_stock: ["Updating pantry and grocery list", "Updated"],
  add_grocery_items: ["Adding to the grocery list", "Updated"],
  check_grocery_item: ["Checking it off", "Updated"],
  update_pantry_item: ["Updating the pantry", "Updated"],
  log_food: ["Logging it", "Logged"],
  remember: ["Saving to memory", "Remembered"],
  propose_recipe: ["Writing up the recipe", "Recipe"],
  propose_recipe_edit: ["Writing up the changes", "Recipe"],
};

const WRITES = new Set(["mark_out_of_stock", "add_grocery_items", "check_grocery_item", "update_pantry_item", "log_food", "remember"]);

type ToolPart = { type: string; toolCallId: string; state: "input-streaming" | "input-available" | "output-available" | "output-error"; output?: unknown; errorText?: string };

export function ChatMessage({ message, onUndo }: { message: UIMessage<ChatMeta>; onUndo: (ids: string[]) => Promise<UndoResult | void> }) {
  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-brand px-4 py-2.5 text-[15px] text-white">{text}</div>
      </div>
    );
  }

  const meta = message.metadata;
  return (
    <div className="space-y-2.5 text-[15px]">
      {message.parts.map((p, i) => {
        if (p.type === "text") return p.text.trim() ? <Markdown key={i} text={p.text} /> : null;
        if (!p.type.startsWith("tool-")) return null;
        const part = p as unknown as ToolPart;
        const name = p.type.slice(5);
        const [running, done] = LABELS[name] ?? ["Working", "Done"];
        if (part.state === "output-error")
          return (
            <p key={i} className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
              <AlertTriangle className="size-3.5" /> {running} failed{part.errorText ? `: ${part.errorText}` : ""}
            </p>
          );
        if (part.state !== "output-available")
          return (
            <p key={i} className="flex items-center gap-1.5 text-xs text-muted">
              <Loader2 className="size-3.5 animate-spin" /> {running}…
            </p>
          );
        if (name === "propose_recipe" || name === "propose_recipe_edit") return <RecipeCard key={i} card={part.output as ProposalCard} callId={part.toolCallId} />;
        if (WRITES.has(name)) return <ActionChip key={i} result={part.output as WriteResult} callId={part.toolCallId} onUndo={onUndo} />;
        return (
          <p key={i} className="flex items-center gap-1.5 text-xs text-muted">
            <Check className="size-3.5" /> {done}
          </p>
        );
      })}
      {meta?.provider && meta.primary === false && <span className="inline-block rounded-full bg-foreground/5 px-2 py-0.5 text-[11px] text-muted">via {meta.provider}</span>}
    </div>
  );
}

const undoneKey = (id: string) => `mk-ai-undone-${id}`;

/** A change the sous-chef already made, with Undo. */
function ActionChip({ result, callId, onUndo }: { result: WriteResult; callId: string; onUndo: (ids: string[]) => Promise<UndoResult | void> }) {
  const [undone, setUndone] = useState(() => typeof window !== "undefined" && localStorage.getItem(undoneKey(callId)) === "1");
  const [busy, setBusy] = useState(false);
  const canUndo = result.ok && result.actionIds?.length > 0;
  return (
    <div className={cn("flex items-start gap-2.5 rounded-2xl border px-3 py-2.5 text-sm", result.ok ? "border-brand/30 bg-brand/5" : "border-border bg-foreground/5")}>
      {result.ok ? <Check className="mt-0.5 size-4 shrink-0 text-brand" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />}
      <span className={cn("min-w-0 flex-1", undone && "text-muted line-through")}>{result.summary}</span>
      {canUndo &&
        (undone ? (
          <span className="shrink-0 text-xs text-muted">Undone</span>
        ) : (
          <button
            className="flex shrink-0 items-center gap-1 text-xs font-semibold text-brand"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await onUndo(result.actionIds);
                // Everything skipped (edited since): keep the chip as it is rather than crossing it out.
                if (r && r.skipped && !r.undone) return;
                localStorage.setItem(undoneKey(callId), "1");
                setUndone(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />} Undo
          </button>
        ))}
    </div>
  );
}
