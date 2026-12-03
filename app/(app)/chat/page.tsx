"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowUp, History, Loader2, MessageCirclePlus, Pin, PinOff, Search, Sparkles, Square, Trash2, WifiOff } from "lucide-react";
import { ChatMessage, type ChatMeta } from "@/components/chat/chat-message";
import { PageHeader } from "@/components/page-header";
import { Sheet } from "@/components/sheet";
import { useToast } from "@/components/toast";
import { aiStatus, buildContext, deleteThread, listThreads, loadThread, restoreThread, undoActions, updateThread, type AiStatus, type Thread } from "@/lib/ai/client";
import { useSession } from "@/lib/auth/session-provider";
import { listPantry } from "@/lib/pantry/client";
import { inStock } from "@/lib/pantry/engine";
import { getSupabase } from "@/lib/supabase/client";
import { useSync } from "@/lib/sync/provider";
import { cn } from "@/lib/utils";
import { cookingRecipe } from "@/lib/cooking/store";

type Msg = UIMessage<ChatMeta>;

/** "{"error":"..."}" from our route, or the stream's own message. */
function errorText(e: Error | undefined): string | null {
  if (!e) return null;
  try {
    return (JSON.parse(e.message) as { error?: string }).error ?? e.message;
  } catch {
    return e.message || "Something went wrong";
  }
}

export default function ChatPage() {
  const { profile } = useSession();
  const { syncNow } = useSync();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [online, setOnline] = useState(true);
  const { flash, node: toastNode } = useToast();
  const bottom = useRef<HTMLDivElement>(null);
  const rollover = profile?.day_rollover_hour ?? 3;

  const transport = useMemo(
    () =>
      new DefaultChatTransport<Msg>({
        api: "/api/ai/chat",
        headers: async (): Promise<Record<string, string>> => {
          const { data } = await getSupabase().auth.getSession();
          return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
        },
        body: async () => ({ context: await buildContext(rollover, cookingRecipe()).catch(() => null) }),
      }),
    [rollover],
  );

  const { messages, setMessages, sendMessage, status: chatStatus, error, stop, clearError } = useChat<Msg>({
    transport,
    onFinish: ({ message }) => {
      if (message.metadata?.threadId) setThreadId(message.metadata.threadId);
      // the sous-chef may have changed the pantry / list / log on the server: pull it in now
      if (message.parts.some((p) => p.type.startsWith("tool-") && !/get_|search_|compute_|propose_/.test(p.type))) syncNow();
    },
  });

  const busy = chatStatus === "submitted" || chatStatus === "streaming";

  useEffect(() => {
    aiStatus().then(setStatus).catch(() => setStatus(null));
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, chatStatus]);

  // a new chat's thread id arrives in the reply's metadata (first chunk), before onFinish
  const currentThread = threadId ?? messages.findLast((m) => m.metadata?.threadId)?.metadata?.threadId ?? null;

  const configured = !status || status.mock || status.providers.some((p) => p.configured);
  const suggestions = useLiveQuery(async () => {
    const [ctx, pantry] = await Promise.all([buildContext(rollover).catch(() => null), listPantry()]);
    const protein = pantry.filter((p) => inStock(p) && (p.qty_g ?? 0) >= 150 && /chicken|paneer|egg|fish|prawn|mutton|beef|tofu/i.test(p.name)).sort((a, b) => (b.qty_g ?? 0) - (a.qty_g ?? 0))[0];
    const left = ctx?.left && ctx.left.kcal > 0 ? `${Math.round(ctx.left.kcal)} kcal / ${Math.max(0, Math.round(ctx.left.protein_g))} g protein` : "750 kcal / 65 g protein";
    return [
      `I'm feeling lazy, I have ${protein ? `${Math.round(protein.qty_g ?? 0)} g ${protein.name.split(",")[0].toLowerCase()}` : "450 g chicken breast"} and ${left} left today. What should I make?`,
      "I'm making Chicken Changezi right now and realised I'm out of cashews and kasuri methi. Add them to my grocery list and give me a substitute for tonight.",
      ctx?.expiring.length ? `What can I cook with ${ctx.expiring.slice(0, 2).map((e) => e.name.toLowerCase()).join(" and ")} before they go off?` : "What's a high-protein Indo-Chinese dinner I can make in the air fryer?",
    ];
  }, [rollover]);

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    clearError();
    setInput("");
    await sendMessage({ text: t }, { body: { threadId: currentThread } });
  }

  async function openThread(t: Thread | null) {
    setHistoryOpen(false);
    if (busy) await stop();
    clearError();
    setThreadId(t?.id ?? null);
    setMessages(t ? ((await loadThread(t.id)) as Msg[]) : []);
  }

  const err = errorText(error);

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-col md:min-h-[calc(100dvh-6rem)]">
      <PageHeader
        title="Sous-chef"
        subtitle={status?.mock && !status.providers.some((p) => p.configured) ? "Dev mock (AI_MOCK=1), no real AI" : "Knows your pantry, recipes and macros"}
        action={
          <div className="flex gap-2">
            <button className="btn-secondary size-11 p-0" aria-label="Chat history" onClick={() => setHistoryOpen(true)}>
              <History className="size-5" />
            </button>
            <button className="btn-secondary size-11 p-0" aria-label="New chat" disabled={!messages.length} onClick={() => openThread(null)}>
              <MessageCirclePlus className="size-5" />
            </button>
          </div>
        }
      />

      {!configured && (
        <div className="card mb-4 space-y-2 p-4 text-sm">
          <p className="font-semibold">Set up the free AI</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>Create a Gemini API key at Google AI Studio (free, no card).</li>
            <li>
              Add <code className="rounded bg-foreground/10 px-1">GEMINI_API_KEY=…</code> to the server&apos;s environment (.env.local locally, Vercel env vars when deployed) and restart.
            </li>
            <li>Optional fallbacks: GROQ_API_KEY and OPENROUTER_API_KEY (also free).</li>
          </ol>
          <p className="text-xs text-muted">Everything else in the app works without it.</p>
        </div>
      )}

      <div className="flex-1 space-y-5 pb-4">
        {messages.length === 0 && configured && (
          <div className="space-y-3 pt-2">
            <p className="flex items-center gap-2 text-sm text-muted">
              <Sparkles className="size-4 text-brand" /> Ask about tonight&apos;s dinner, your macros or what&apos;s in the fridge. It can update your pantry and grocery list (with Undo) and draft recipes for you to save.
            </p>
            <div className="grid gap-2">
              {(suggestions ?? []).map((s) => (
                <button key={s} className="card p-3 text-left text-sm active:scale-[0.99]" disabled={!online} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <ChatMessage
            key={m.id}
            message={m}
            onUndo={async (ids) => {
              const r = await undoActions(ids);
              syncNow();
              const skipped = r.skipped ?? 0;
              flash(
                skipped && r.undone
                  ? `Undone, except ${skipped === 1 ? "1 change" : `${skipped} changes`} you've edited since`
                  : skipped
                    ? "Not undone: you've changed it since"
                    : r.undone
                      ? "Undone"
                      : "Already undone",
              );
              return r;
            }}
          />
        ))}
        {chatStatus === "submitted" && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Thinking…
          </p>
        )}
        {err && (
          <div className="rounded-2xl bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
            {err}
            {configured && (
              <button className="ml-2 font-semibold underline" onClick={() => { const lastUser = messages.findLast((m) => m.role === "user"); if (lastUser) { setMessages(messages.slice(0, messages.lastIndexOf(lastUser))); void send(lastUser.parts.map((p) => (p.type === "text" ? p.text : "")).join("")); } }}>
                Try again
              </button>
            )}
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form
        className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 md:bottom-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        {!online && (
          <p className="mb-2 flex items-center justify-center gap-1.5 text-xs text-muted">
            <WifiOff className="size-3.5" /> The sous-chef needs a connection. Everything else works offline.
          </p>
        )}
        <div className="flex items-end gap-2 rounded-3xl border border-border bg-surface p-1.5 shadow-lg">
          <textarea
            className="max-h-40 min-h-11 flex-1 resize-none [field-sizing:content] bg-transparent px-3 py-2.5 text-[15px] outline-none placeholder:text-muted"
            rows={1}
            placeholder={online ? "Ask the sous-chef…" : "Offline"}
            value={input}
            disabled={!online || !configured}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
            aria-label="Message"
          />
          {busy ? (
            <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-foreground text-background" onClick={() => stop()} aria-label="Stop">
              <Square className="size-4" fill="currentColor" />
            </button>
          ) : (
            <button className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-white disabled:opacity-40" disabled={!input.trim() || !online || !configured} aria-label="Send">
              <ArrowUp className="size-5" />
            </button>
          )}
        </div>
      </form>

      <HistorySheet
        open={historyOpen}
        current={currentThread}
        onClose={() => setHistoryOpen(false)}
        onOpen={openThread}
        onDeleted={(t) => {
          if (t.id === currentThread) void openThread(null);
          flash("Chat deleted", () => restoreThread(t.id));
        }}
      />
      {toastNode}
    </div>
  );
}

function HistorySheet({ open, current, onClose, onOpen, onDeleted }: { open: boolean; current: string | null; onClose: () => void; onOpen: (t: Thread | null) => void; onDeleted: (t: Thread) => void }) {
  const [q, setQ] = useState("");
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const t = setTimeout(
      () =>
        listThreads(q)
          .then((r) => !cancelled && (setThreads(r), setError(null)))
          .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Couldn't load chats")),
      q ? 250 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, q, tick]);

  return (
    <Sheet open={open} onClose={onClose} title="Chats">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input className="input pl-10" placeholder="Search your chats" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search chats" />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {threads === null ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Loading
          </p>
        ) : threads.length === 0 ? (
          <p className="text-sm text-muted">{q ? "No chats match." : "No chats yet."}</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {threads.map((t) => (
              <li key={t.id} className={cn("flex items-center gap-1 pr-1", t.id === current && "bg-brand/5")}>
                <button className="min-h-12 min-w-0 flex-1 px-4 py-2 text-left" onClick={() => onOpen(t)}>
                  <span className="block truncate text-sm font-medium">{t.title || "Chat"}</span>
                  <span className="text-[11px] text-muted">{new Date(t.last_message_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                </button>
                <button
                  className="flex size-10 items-center justify-center rounded-full text-muted"
                  aria-label={t.pinned ? "Unpin" : "Pin"}
                  onClick={async () => {
                    await updateThread(t.id, { pinned: !t.pinned });
                    setTick((x) => x + 1);
                  }}
                >
                  {t.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                </button>
                <button
                  className="flex size-10 items-center justify-center rounded-full text-muted"
                  aria-label="Delete chat"
                  onClick={async () => {
                    await deleteThread(t.id);
                    setTick((x) => x + 1);
                    onDeleted(t);
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
