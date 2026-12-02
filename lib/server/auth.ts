import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { userClient } from "./supabase";
import { UsdaError } from "./usda-client";

export interface AuthedRequest {
  user: User;
  db: SupabaseClient;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Verifies the bearer token from the app and returns a user-scoped client. */
export async function requireUser(req: Request): Promise<AuthedRequest> {
  const header = req.headers.get("authorization") ?? "";
  const jwt = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!jwt) throw new HttpError(401, "Not signed in");
  const db = userClient(jwt);
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "Session expired, sign in again");
  return { user: data.user, db };
}

export function errorResponse(err: unknown): Response {
  // Let Next.js internal control-flow errors (prerender bail-out, redirects) pass through
  unstable_rethrow(err);
  if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
  if (err instanceof UsdaError) return Response.json({ error: err.message }, { status: 503 });
  console.error(err);
  return Response.json({ error: "Something went wrong" }, { status: 500 });
}
