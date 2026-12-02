import { timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/server/supabase";

/**
 * GET /api/cron/keepalive: a daily Vercel Cron ping (see vercel.json) that runs one tiny query, so the free
 * Supabase project never sits idle for the 7 days that pause it (say, while you're travelling).
 * Vercel sends `Authorization: Bearer $CRON_SECRET`; anything else gets a 401.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { error, count } = await adminClient().from("households").select("id", { count: "exact", head: true });
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  return Response.json({ ok: true, households: count, at: new Date().toISOString() });
}
