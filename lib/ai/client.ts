"use client";

import type { UIMessage } from "ai";
import { api } from "@/lib/api";
import { isoDate, logicalDate, parseIso } from "@/lib/dates";
import { getLogs, getOverride, getSchedule, getTargets } from "@/lib/log/client";
import { remaining, sumSnaps } from "@/lib/log/engine";
import { listPantry } from "@/lib/pantry/client";
import { byExpiry, daysLeft, inStock } from "@/lib/pantry/engine";
import { getSupabase } from "@/lib/supabase/client";
import type { DayType } from "@/lib/types";
import type { ChatContext } from "./prompts";

// Chat threads, messages and memories are private and online-only (the chat needs a connection anyway),
// so they're read straight from Supabase rather than the offline mirror.

export interface Thread {
  id: string;
  title: string | null;
  pinned: boolean;
  last_message_at: string;
}

export interface Memory {
  id: string;
  fact: string;
  created_at: string;
}

const db = () => getSupabase();

export async function listThreads(search?: string): Promise<Thread[]> {
  const q = search?.trim();
  let ids: string[] | null = null;
  if (q) {
    const { data } = await db().from("chat_messages").select("thread_id").textSearch("tsv", q, { type: "websearch", config: "english" }).is("deleted_at", null).limit(200);
    ids = [...new Set((data ?? []).map((r) => r.thread_id as string))];
  }
  let query = db().from("chat_threads").select("id, title, pinned, last_message_at").is("deleted_at", null);
  if (q) query = query.or(`title.ilike.%${q.replace(/[%,()]/g, " ")}%${ids?.length ? `,id.in.(${ids.join(",")})` : ""}`);
  const { data, error } = await query.order("pinned", { ascending: false }).order("last_message_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as Thread[];
}

export async function loadThread(id: string): Promise<UIMessage[]> {
  const { data, error } = await db().from("chat_messages").select("parts").eq("thread_id", id).is("deleted_at", null).order("created_at").limit(400);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.parts as UIMessage).filter((m) => m && Array.isArray(m.parts));
}

export async function updateThread(id: string, patch: Partial<Pick<Thread, "title" | "pinned">>) {
  const { error } = await db().from("chat_threads").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteThread(id: string) {
  const { error } = await db().from("chat_threads").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function restoreThread(id: string) {
  await db().from("chat_threads").update({ deleted_at: null }).eq("id", id);
}

/** Revert AI writes (server-side, from action_log). */
export const undoActions = (ids: string[]) => api<{ undone: number; skipped: number }>("/api/ai/undo", { method: "POST", body: JSON.stringify({ ids }) });

export interface AiStatus {
  providers: { label: string; configured: boolean; model: string; env: string }[];
  mock: boolean;
}
export const aiStatus = () => api<AiStatus>("/api/ai/status");

// ── Memories ─────────────────────────────────────────────────

export async function listMemories(): Promise<Memory[]> {
  const { data, error } = await db().from("ai_memories").select("id, fact, created_at").is("deleted_at", null).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as Memory[];
}

export async function addMemory(userId: string, fact: string) {
  const { error } = await db().from("ai_memories").insert({ user_id: userId, fact: fact.trim() });
  if (error) throw new Error(error.message);
}

export async function updateMemory(id: string, fact: string) {
  const { error } = await db().from("ai_memories").update({ fact: fact.trim() }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteMemory(id: string) {
  const { error } = await db().from("ai_memories").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
}

// ── Live context ─────────────────────────────────────────────

/** Today's numbers and what to use up soon, from the local mirror (so it matches the screens). */
export async function buildContext(rolloverHour: number, activeRecipe: ChatContext["activeRecipe"] = null): Promise<ChatContext> {
  const today = isoDate(logicalDate(new Date(), rolloverHour));
  const [targets, schedule, override, logs, pantry] = await Promise.all([getTargets(), getSchedule(), getOverride(today), getLogs(today), listPantry()]);
  const dayType: DayType = override ?? schedule.find((s) => s.weekday === parseIso(today).getDay())?.day_type ?? "standard";
  const t = targets.find((x) => x.day_type === dayType);
  const target = t ? { kcal: Number(t.kcal), protein_g: Number(t.protein_g), carbs_g: Number(t.carbs_g), fat_g: Number(t.fat_g) } : null;
  const eaten = sumSnaps(logs);
  const expiring = pantry
    .filter((p) => inStock(p) && p.expires_on)
    .sort(byExpiry)
    .map((p) => ({ name: p.name.split(",")[0], days: daysLeft(p.expires_on, today) }))
    .filter((p) => p.days != null && p.days <= 5)
    .slice(0, 8);
  return { today, dayType, target, eaten, left: target ? remaining(target, eaten) : null, expiring, activeRecipe };
}
