import "server-only";
import { HttpError, requireUser } from "@/lib/server/auth";
import type { ToolCtx } from "./db";

/** The signed-in user's tool context (user-scoped client + active household). */
export async function requireCtx(req: Request, today?: string | null): Promise<ToolCtx> {
  const { user, db } = await requireUser(req);
  const [{ data: profile }, { data: membership }] = await Promise.all([
    db.from("profiles").select("active_household_id").eq("user_id", user.id).maybeSingle(),
    db.from("household_members").select("household_id").eq("user_id", user.id).is("deleted_at", null).limit(1).maybeSingle(),
  ]);
  const householdId = (profile?.active_household_id ?? membership?.household_id) as string | undefined;
  if (!householdId) throw new HttpError(400, "Join or create a household first");
  return { db, userId: user.id, householdId, today: today && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().slice(0, 10) };
}
