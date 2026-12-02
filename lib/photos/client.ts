"use client";

import { getSupabase } from "@/lib/supabase/client";
import { deleteRow, putLocal } from "@/lib/sync/mutate";
import { getDB, type Row } from "@/lib/sync/schema";
import type { Photo, PhotoKind } from "@/lib/recipes/types";
import { compressImage } from "./compress";

const BUCKET = "household-media";
const URL_TTL_S = 60 * 60 * 24 * 7;

// Signed URLs are cached so lists don't re-sign every render
const urlCache = new Map<string, { url: string; expires: number }>();

export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of new Set(paths)) {
    const hit = urlCache.get(p);
    if (hit && hit.expires > now + 60_000) out[p] = hit.url;
    else missing.push(p);
  }
  if (missing.length) {
    const { data, error } = await getSupabase().storage.from(BUCKET).createSignedUrls(missing, URL_TTL_S);
    if (error) throw error;
    for (const d of data ?? []) {
      if (!d.signedUrl || !d.path) continue;
      urlCache.set(d.path, { url: d.signedUrl, expires: now + URL_TTL_S * 1000 });
      out[d.path] = d.signedUrl;
    }
  }
  return out;
}

/** Photo rows from the local mirror (call inside useLiveQuery). The images themselves need a connection. */
export async function listPhotos(entityType: string, entityIds: string[]): Promise<Photo[]> {
  if (!entityIds.length) return [];
  const rows = (await getDB()
    .t("photos")
    .where("[entity_type+entity_id]")
    .anyOf(entityIds.map((id) => [entityType, id]))
    .toArray()) as unknown as Photo[];
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

const ext = (type: string) => (type === "image/webp" ? "webp" : "jpg");

/** Compress in the browser, upload full + thumbnail, then record the photo row. Needs a connection. */
export async function uploadPhoto(args: {
  file: File;
  householdId: string;
  userId: string;
  entityType: string;
  entityId: string;
  kind: PhotoKind;
}): Promise<Photo> {
  const { full, thumb } = await compressImage(args.file);
  const sb = getSupabase();
  const id = crypto.randomUUID();
  const base = `${args.householdId}/${args.entityType}/${args.entityId}/${id}`;
  const fullPath = `${base}.${ext(full.type)}`;
  const thumbPath = `${base}_t.${ext(thumb.type)}`;
  const up = async (path: string, blob: Blob, type: string) => {
    const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, cacheControl: "31536000", upsert: false });
    if (error) throw error;
  };
  await up(fullPath, full.blob, full.type);
  await up(thumbPath, thumb.blob, thumb.type);
  const { data, error } = await sb
    .from("photos")
    .insert({
      id,
      user_id: args.userId,
      household_id: args.householdId,
      storage_path: fullPath,
      thumb_path: thumbPath,
      kind: args.kind,
      entity_type: args.entityType,
      entity_id: args.entityId,
      width: full.width,
      height: full.height,
      bytes: full.blob.size + thumb.blob.size,
    })
    .select("*")
    .single();
  if (error) {
    await sb.storage.from(BUCKET).remove([fullPath, thumbPath]);
    throw error;
  }
  await putLocal("photos", [data as Row]);
  return data as Photo;
}

/** Removes the row (synced) and the files (best effort: offline leaves the files behind). */
export async function deletePhoto(p: Photo) {
  await deleteRow("photos", p.id, "Delete photo");
  await getSupabase()
    .storage.from(BUCKET)
    .remove([p.storage_path, ...(p.thumb_path ? [p.thumb_path] : [])])
    .catch(() => {});
  urlCache.delete(p.storage_path);
  if (p.thumb_path) urlCache.delete(p.thumb_path);
}
