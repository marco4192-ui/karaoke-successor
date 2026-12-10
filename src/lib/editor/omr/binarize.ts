// ─────────────────────────────────────────────────────────────────────────────
// Stage 1: ImageData → binary bitmap.
//
// Grayscale (luma) + global Otsu threshold. Transparent PNGs are composited
// over white first so "paper" stays paper. A near-50% ink ratio is treated as
// a negative scan and inverted. Pure pixel math, runs in one pass.
// ─────────────────────────────────────────────────────────────────────────────

import type { BinaryBitmap } from './types';

export function binarizeImageData(image: ImageData): BinaryBitmap {
  const { width, height, data } = image;
  const n = width * height;
  const gray = new Uint8Array(n);
  const histogram = new Uint32Array(256);

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    // Integer luma ≈ 0.30 R + 0.59 G + 0.11 B
    let g = (data[p] * 77 + data[p + 1] * 151 + data[p + 2] * 28) >>> 8;
    const a = data[p + 3];
    if (a < 255) {
      // Composite over white (transparent areas must NOT become ink).
      g = (g * a + 255 * (255 - a)) / 255;
    }
    const v = g > 255 ? 255 : g < 0 ? 0 : Math.round(g);
    gray[i] = v;
    histogram[v]++;
  }

  // ── Otsu: maximize between-class variance over the threshold ──
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * histogram[v];
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let threshold = 128;
  for (let v = 0; v < 256; v++) {
    wB += histogram[v];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += v * histogram[v];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const diff = mB - mF;
    const between = wB * wF * diff * diff;
    if (between > best) {
      best = between;
      threshold = v;
    }
  }

  // Degenerate guards: an (almost) blank page must not turn fully black,
  // and a negative scan (dark paper, light ink) is inverted.
  let inkCount = 0;
  for (let v = 0; v < threshold && v < 256; v++) inkCount += histogram[v];
  let invert = false;
  if (inkCount > n * 0.5) {
    invert = true;
    inkCount = n - inkCount;
  }
  // > 85% ink even after inversion → garbage input, keep the raw mapping so
  // the caller can fail gracefully instead of analyzing noise.
  if (inkCount > n * 0.85) invert = false;

  const out = new Uint8Array(n);
  if (invert) {
    // Negative scan: ink = the LIGHT class (strictly above the threshold).
    for (let i = 0; i < n; i++) out[i] = gray[i] > threshold ? 1 : 0;
  } else {
    // Otsu's dark class is "gray ≤ threshold" — the threshold bin itself is
    // INK. Mapping with a strict "<" turned a pure black/white image (dark
    // class exactly at 0 → threshold 0) into a blank bitmap; one-bit scans
    // and monochrome PNG exports hit exactly that.
    for (let i = 0; i < n; i++) out[i] = gray[i] <= threshold ? 1 : 0;
  }
  return { data: out, width, height };
}
