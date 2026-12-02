import { z } from "zod";
import { errorResponse, HttpError, requireUser } from "@/lib/server/auth";

const Body = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) });
const SKIP = new Set(["id", "created_at", "updated_at"]);
const UNDOABLE = new Set(["pantry_items", "grocery_items", "food_logs", "ai_memories"]);

/**
 * POST /api/ai/undo { ids }: reverts AI actions from action_log, newest first. An insert is soft-deleted;
 * an update is put back to its `before` values. Runs as the user (RLS applies). The app's sync picks it up.
 */
export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    const { data: actions, error } = await db.from("action_log").select("*").in("id", parsed.data.ids).eq("user_id", user.id).is("undone_at", null).order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    let undone = 0;
    for (const a of actions ?? []) {
      if (!UNDOABLE.has(a.table_name) || !a.row_id) continue;
      const res = a.before
        ? await db
            .from(a.table_name)
            .update(Object.fromEntries(Object.entries(a.before as Record<string, unknown>).filter(([k]) => !SKIP.has(k))))
            .eq("id", a.row_id)
        : await db.from(a.table_name).update({ deleted_at: new Date().toISOString() }).eq("id", a.row_id);
      if (res.error) throw new Error(res.error.message);
      await db.from("action_log").update({ undone_at: new Date().toISOString() }).eq("id", a.id);
      undone++;
    }
    return Response.json({ undone });
  } catch (err) {
    return errorResponse(err);
  }
}
