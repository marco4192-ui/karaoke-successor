/**
 * Client-side avatar processing (user report: "Profilbild blockiert das
 * ganze Spiel").
 *
 * Root cause of the freeze: profile pictures were stored as RAW base64
 * data URLs of the FULL-resolution photo (5–15 MB for phone pictures).
 * The avatar lives in the zustand store, which persists synchronously to
 * localStorage on EVERY store write — and during a karaoke match the store
 * updates constantly (currentTime, scores, combos…). Worse, every highscore
 * entry copies the avatar as `playerAvatar`, so one big photo multiplied
 * into 100 persisted entries → multi-hundred-MB JSON serializations and
 * failing localStorage writes on every single store update → the whole UI
 * froze (no save, no new match).
 *
 * Fix: resize + compress on upload. Avatars render at 40–64 px; a 256×256
 * JPEG (~20–60 KB) is visually identical for that purpose, keeps localStorage
 * writes in the low-KB range, and makes the whole pipeline non-blocking.
 *
 * All processing is ASYNC (FileReader + image decode are off the hot path),
 * and a progress callback powers the upload progress bar in the UI — the
 * game stays fully interactive while the picture is being processed, and
 * the save no longer has to wait for multi-MB string work.
 */

'use client';

/** Max edge length of the processed square avatar (px). */
const MAX_DIMENSION = 256;
/** JPEG quality for the encoded avatar (0–1). */
const JPEG_QUALITY = 0.85;
/** Avatars larger than this (data-URL chars) are considered oversized —
 *  existing ones get re-compressed by the startup migration. 300 KB as a
 *  data URL ≈ 220 KB binary, comfortably above anything we produce
 *  (~60 KB) but far below the freeze-inducing multi-MB photos. */
export const OVERSIZED_AVATAR_CHARS = 300_000;

export type AvatarProgressCallback = (ratio: number) => void;

class AvatarFormatError extends Error {
  constructor() {
    super('Unsupported image format');
    this.name = 'AvatarFormatError';
  }
}
export { AvatarFormatError };

/** Load a data URL into an HTMLImageElement (async decode). */
function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new AvatarFormatError());
    img.src = dataUrl;
  });
}

/**
 * Draw the source image onto a square canvas with a center "cover" crop
 * (like CSS object-fit: cover) and return the JPEG-encoded data URL.
 */
function encodeSquareAvatar(img: HTMLImageElement): string {
  const canvas = document.createElement('canvas');
  canvas.width = MAX_DIMENSION;
  canvas.height = MAX_DIMENSION;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new AvatarFormatError();
  // Center-crop the largest square that fits, scale it to MAX_DIMENSION.
  const crop = Math.min(w, h);
  const sx = (w - crop) / 2;
  const sy = (h - crop) / 2;
  ctx.drawImage(img, sx, sy, crop, crop, 0, 0, MAX_DIMENSION, MAX_DIMENSION);
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}

/**
 * Process a picked photo into a small, square, compressed avatar data URL.
 *
 * Progress: `onProgress` fires during the file read (0–0.9) and once the
 * encoding finished (1). The decode/encode steps themselves are fast
 * (<100 ms typical); the read dominates for big files.
 */
export async function processAvatarFile(
  file: File,
  onProgress?: AvatarProgressCallback,
): Promise<string> {
  // Phase 1: read the file asynchronously (progress 0 → 0.9).
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.min(0.9, (e.loaded / e.total) * 0.9));
    };
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the selected file'));
    reader.readAsDataURL(file);
  });

  // Phase 2: decode + resize + encode (fast, but still async — the await on
  // loadImage yields to the event loop, keeping the UI responsive).
  const img = await loadImage(dataUrl);
  const result = encodeSquareAvatar(img);
  onProgress?.(1);
  return result;
}

/** True when a stored avatar data URL is so large it should be re-compressed. */
export function isOversizedAvatar(avatar: string | undefined | null): avatar is string {
  if (!avatar) return false;
  // Only data URLs can be re-encoded; anything else (future URL refs) is fine.
  return avatar.startsWith('data:image/') && avatar.length > OVERSIZED_AVATAR_CHARS;
}

/**
 * Re-compress an existing (oversized) avatar data URL down to the same small
 * format the upload path produces. Returns the small data URL, or null when
 * the avatar cannot be decoded (caller should keep the original as-is).
 */
export async function compressAvatarDataUrl(avatar: string): Promise<string | null> {
  try {
    const img = await loadImage(avatar);
    return encodeSquareAvatar(img);
  } catch {
    return null;
  }
}
