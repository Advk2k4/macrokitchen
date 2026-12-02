"use client";

// Client-side image compression keeps Supabase Free storage (1 GB) tiny:
// a 4 MB iPhone photo becomes ~150 KB full + ~15 KB thumbnail.

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
  type: string;
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) {
    try {
      // honours EXIF orientation so iPhone portrait shots aren't sideways
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* fall through (older Safari / HEIC edge cases) */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function render(src: ImageBitmap | HTMLImageElement, maxEdge: number, quality: number): Promise<CompressedImage> {
  const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
  const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
  const k = Math.min(1, maxEdge / Math.max(w0, h0));
  const width = Math.max(1, Math.round(w0 * k));
  const height = Math.max(1, Math.round(h0 * k));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not available");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, width, height);
  // Safari can't encode WebP and silently returns PNG, so check and fall back to JPEG
  let blob = await toBlob(canvas, "image/webp", quality);
  if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", quality);
  if (!blob) throw new Error("Couldn't encode image");
  return { blob, width, height, type: blob.type };
}

export async function compressImage(file: Blob, opts: { maxEdge?: number; thumbEdge?: number; quality?: number } = {}) {
  const src = await decode(file);
  try {
    const full = await render(src, opts.maxEdge ?? 1600, opts.quality ?? 0.8);
    const thumb = await render(src, opts.thumbEdge ?? 480, 0.72);
    return { full, thumb };
  } finally {
    if ("close" in src) src.close();
  }
}

/**
 * A photo for the AI: JPEG (every free vision model reads it), longest edge ~1024 px so free-tier
 * requests stay small, as a data URL for a JSON body.
 */
export async function aiImage(file: Blob, maxEdge = 1024): Promise<string> {
  const src = await decode(file);
  try {
    const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
    const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
    const k = Math.min(1, maxEdge / Math.max(w0, h0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w0 * k));
    canvas.height = Math.max(1, Math.round(h0 * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not available");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    if ("close" in src) src.close();
  }
}
