import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Node < 22 has no global WebSocket; supabase-js constructs a realtime client eagerly.
const realtime = { transport: WebSocket as unknown as typeof globalThis.WebSocket };
const auth = { persistSession: false, autoRefreshToken: false };

let admin: SupabaseClient | null = null;

/** Service-role client: bypasses RLS. Only for writing the global food cache. */
export function adminClient(): SupabaseClient {
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  admin ??= createClient(url, serviceKey, { auth, realtime });
  return admin;
}

/** Client that acts as the signed-in user (RLS applies). */
export function userClient(jwt: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth,
    realtime,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}
