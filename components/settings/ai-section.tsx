"use client";

import { useEffect, useState } from "react";
import { Brain, Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { addMemory, aiStatus, deleteMemory, listMemories, updateMemory, type AiStatus, type Memory } from "@/lib/ai/client";

/** Which free AI providers the server has keys for, and the facts the sous-chef remembers about you. */
export function AiSection() {
  const { session } = useSession();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fact, setFact] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    aiStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch(() => {});
    listMemories()
      .then((m) => !cancelled && (setMemories(m), setError(null)))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Memories need a connection"));
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const refresh = () => setTick((t) => t + 1);

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-medium text-muted">Providers, tried in order (all free tiers)</p>
        {status ? (
          <ul className="space-y-1.5 text-sm">
            {status.providers.map((p, i) => (
              <li key={p.label} className="flex items-center gap-2">
                <span className={`flex size-5 items-center justify-center rounded-full text-[10px] font-bold ${p.configured ? "bg-brand text-white" : "bg-foreground/10 text-muted"}`}>{p.configured ? <Check className="size-3" strokeWidth={3} /> : i + 1}</span>
                <span className={p.configured ? "font-medium" : "text-muted"}>{p.label}</span>
                <span className="truncate text-xs text-muted">{p.configured ? p.model : `add ${p.env}`}</span>
              </li>
            ))}
            {status.mock && <li className="text-xs text-amber-700 dark:text-amber-400">AI_MOCK=1: the dev mock answers when no provider is set (never in production).</li>}
          </ul>
        ) : (
          <p className="text-sm text-muted">Checking…</p>
        )}
        <p className="mt-2 text-xs text-muted">Keys live in the server environment, never in the app. If one provider is rate-limited the next one answers. Google&apos;s free tier may use prompts to improve its products, so keep chats free of anything sensitive.</p>
      </div>

      <div>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
          <Brain className="size-3.5" /> What the sous-chef remembers
        </p>
        {error && <p className="text-sm text-muted">{error}</p>}
        {memories === null && !error ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Loading
          </p>
        ) : (
          memories && (
            <ul className="space-y-2">
              {memories.length === 0 && <li className="text-sm text-muted">Nothing yet. Say &ldquo;remember that…&rdquo; in chat, or add one here.</li>}
              {memories.map((m) => (
                <MemoryRow key={m.id} memory={m} onChanged={refresh} />
              ))}
            </ul>
          )
        )}
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!session || fact.trim().length < 3) return;
            await addMemory(session.user.id, fact);
            setFact("");
            refresh();
          }}
        >
          <input className="input" placeholder="e.g. Prefers extra garlic in pasta" value={fact} onChange={(e) => setFact(e.target.value)} aria-label="New memory" maxLength={200} />
          <button className="btn-secondary shrink-0" disabled={fact.trim().length < 3}>
            <Plus className="size-4" /> Add
          </button>
        </form>
      </div>
    </div>
  );
}

function MemoryRow({ memory, onChanged }: { memory: Memory; onChanged: () => void }) {
  const [text, setText] = useState(memory.fact);
  const dirty = text.trim() && text.trim() !== memory.fact;
  return (
    <li className="flex items-center gap-2">
      <input className="input py-2 text-sm" value={text} onChange={(e) => setText(e.target.value)} aria-label="Memory" maxLength={200} />
      {dirty ? (
        <>
          <button className="btn-secondary w-11 shrink-0 px-0" aria-label="Save" onClick={async () => (await updateMemory(memory.id, text), onChanged())}>
            <Check className="size-4" />
          </button>
          <button className="btn-secondary w-11 shrink-0 px-0" aria-label="Cancel" onClick={() => setText(memory.fact)}>
            <X className="size-4" />
          </button>
        </>
      ) : (
        <button className="btn-secondary w-11 shrink-0 px-0 text-red-600" aria-label={`Forget: ${memory.fact}`} onClick={async () => (await deleteMemory(memory.id), onChanged())}>
          <Trash2 className="size-4" />
        </button>
      )}
    </li>
  );
}
