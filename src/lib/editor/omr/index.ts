// ─────────────────────────────────────────────────────────────────────────────
// Deterministic sheet music recognition — public entry points.
//
//   loadImageToWorkingData(source, maxWidth) → { imageData, dataUrl }
//       Decodes an image URL (picked file or rendered PDF page), downscales
//       oversized photos to keep the pixel math fast, and returns the EXACT
//       image that must be displayed in the dialog — display coordinates and
//       analysis coordinates are always the same space.
//
//   analyzeSheet(imageData) → SheetAnalysis
//       Stage 1+2: binarize + staff system detection.
//
//   recognizeNotes(bitmap, options) → RecognizeResult
//       Stage 3: deterministic note recognition inside the selection.
//
// No AI, no network — the whole pipeline runs client-side in the browser.
// ─────────────────────────────────────────────────────────────────────────────

import { binarizeImageData } from './binarize';
import { detectStaffSystems } from './staff-detect';
import { recognizeNotes as recognizeNotesImpl } from './notes-detect';
import type { BinaryBitmap, RecognizeOptions, RecognizeResult, SheetAnalysis } from './types';

export type { BinaryBitmap, ClefKind, RecognizeOptions, RecognizeResult, SheetAnalysis, StaffSystem, OmrNote } from './types';
export { detectStaffSystems } from './staff-detect';
export { headYToMidi } from './notes-detect';

/** Working images wider than this are downscaled (speed + memory guard). */
export const MAX_WORKING_WIDTH = 2200;

export interface WorkingImage {
  /** The pixels the pipeline analyzes — ALSO the image to display. */
  imageData: ImageData;
  /** PNG data URL of the working image (for the <img> preview). */
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Decode an image URL into the working image. Oversized inputs are scaled
 * down proportionally (staff geometry is scale-independent: every constant
 * in the pipeline is relative to the detected staff space).
 */
export async function loadImageToWorkingData(
  sourceUrl: string,
  maxWidth = MAX_WORKING_WIDTH,
): Promise<WorkingImage> {
  const img = new Image();
  img.decoding = 'sync';
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('image decode failed'));
  });
  img.src = sourceUrl;
  await loaded;

  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('canvas context unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const imageData = ctx.getImageData(0, 0, w, h);
  const dataUrl = scale === 1 ? sourceUrl : canvas.toDataURL('image/png');
  return { imageData, dataUrl, width: w, height: h };
}

/** Stage 1+2: binarize + find every 5-line staff system on the page. */
export function analyzeSheet(imageData: ImageData): SheetAnalysis {
  return detectStaffSystems(binarizeImageData(imageData));
}

/** Binarize once, reuse for multiple recognition runs (clef/key changes). */
export function binarizeForRecognition(imageData: ImageData): BinaryBitmap {
  return binarizeImageData(imageData);
}

/** Stage 3: deterministic note recognition inside the selected systems. */
export function recognizeNotes(bitmap: BinaryBitmap, options: RecognizeOptions): RecognizeResult {
  return recognizeNotesImpl(bitmap, options);
}
