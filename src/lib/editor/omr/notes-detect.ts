// ─────────────────────────────────────────────────────────────────────────────
// Stage 3: deterministic note recognition inside the selected staff systems.
//
// Pipeline per working image (all pure pixel math):
//   1. Staff line removal      — keep line pixels only where ink crosses
//                                vertically (stems/heads survive, the bare
//                                line disappears).
//   2. Global morphology       — box closing (fills hollow noteheads) then
//                                box erosion (kills stems/beams/thin glyphs):
//                                what survives is a blob where each NOTEHEAD
//                                sits. Wide blobs (two heads bridged by a
//                                slur) are split at their thinnest column.
//   3. Candidate filters       — size/aspect gates, lyric-text row clustering
//                                (letters are narrow and tightly packed — real
//                                noteheads never are), clef/key/time zone cut.
//   4. Classification          — filled vs hollow (core fill ratio), stem
//                                (contiguous vertical run touching the head),
//                                beams (thick horizontal bars at stem ends),
//                                flags (extra ink at the free stem end),
//                                augmentation dot (small isolated blob right
//                                of the head at the same height).
//   5. Pitch                   — head y vs staff line geometry: every half
//                                staff space is one diatonic step. EXACT math,
//                                given the user's clef + key signature.
//   6. Duration                — note value from the classification
//                                (whole/half/quarter/eighth/sixteenth, dotted).
//
// Known v1 limits (documented in the dialog): rests are not recognized (the
// timing chains through notes), per-note accidentals are not recognized
// (key signature is user-selected), polyphony is reduced to the top note.
// ─────────────────────────────────────────────────────────────────────────────

import type {
  BinaryBitmap,
  ClefKind,
  OmrNote,
  RecognizeOptions,
  RecognizeResult,
  StaffSystem,
} from './types';

// ─── Morphology (separable box filter, rolling-window prefix sums) ──────────

/** Box dilate (window 2k+1, border-clamped) — horizontal + vertical pass. */
function dilateBox(src: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const tmp = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    let win = 0;
    for (let i = 0; i <= k && i < w; i++) win += src[off + i];
    tmp[off] = win > 0 ? 1 : 0;
    for (let x = 1; x < w; x++) {
      if (x + k < w) win += src[off + x + k];
      if (x - k - 1 >= 0) win -= src[off + x - k - 1];
      tmp[off + x] = win > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(src.length);
  for (let x = 0; x < w; x++) {
    let win = 0;
    for (let i = 0; i <= k && i < h; i++) win += tmp[i * w + x];
    out[x] = win > 0 ? 1 : 0;
    for (let y = 1; y < h; y++) {
      if (y + k < h) win += tmp[(y + k) * w + x];
      if (y - k - 1 >= 0) win -= tmp[(y - k - 1) * w + x];
      out[y * w + x] = win > 0 ? 1 : 0;
    }
  }
  return out;
}

/** Box erode — a pixel survives only when its whole window is ink. */
function erodeBox(src: Uint8Array, w: number, h: number, k: number): Uint8Array {
  return erodeBoxAniso(src, w, h, k, k);
}

/**
 * ANISOTROPIC box erode (window (2kH+1) x (2kV+1)) — the head detector's
 * workhorse. Noteheads are wide-ish blobs; stems are narrow, beams are flat.
 * A window wider than a stem and TALLER than a beam kills both while the
 * (rotated-ellipse) notehead still fits a comfortable core: the largest
 * axis-aligned square inscribed in a 1.3s x 1s rotated head is only ~0.55s,
 * so an ISOTROPIC window big enough to kill beams would kill heads too.
 */
function erodeBoxAniso(src: Uint8Array, w: number, h: number, kH: number, kV: number): Uint8Array {
  const tmp = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    let win = 0;
    let cnt = 0;
    for (let i = 0; i <= kH && i < w; i++) {
      win += src[off + i];
      cnt++;
    }
    tmp[off] = win === cnt ? 1 : 0;
    for (let x = 1; x < w; x++) {
      if (x + kH < w) {
        win += src[off + x + kH];
        cnt++;
      }
      if (x - kH - 1 >= 0) {
        win -= src[off + x - kH - 1];
        cnt--;
      }
      tmp[off + x] = win === cnt ? 1 : 0;
    }
  }
  const out = new Uint8Array(src.length);
  for (let x = 0; x < w; x++) {
    let win = 0;
    let cnt = 0;
    for (let i = 0; i <= kV && i < h; i++) {
      win += tmp[i * w + x];
      cnt++;
    }
    out[x] = win === cnt ? 1 : 0;
    for (let y = 1; y < h; y++) {
      if (y + kV < h) {
        win += tmp[(y + kV) * w + x];
        cnt++;
      }
      if (y - kV - 1 >= 0) {
        win -= tmp[(y - kV - 1) * w + x];
        cnt--;
      }
      out[y * w + x] = win === cnt ? 1 : 0;
    }
  }
  return out;
}

/** Closing = dilate → erode (fills holes/gaps up to the element size). */
function closeBox(src: Uint8Array, w: number, h: number, k: number): Uint8Array {
  return erodeBox(dilateBox(src, w, h, k), w, h, k);
}

// ─── Connected components (8-connectivity, restricted to a rect) ────────────

interface Component {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  cx: number;
  cy: number;
}

function findComponents(
  data: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Component[] {
  const rx0 = Math.max(0, Math.min(w - 1, Math.floor(x0)));
  const ry0 = Math.max(0, Math.min(h - 1, Math.floor(y0)));
  const rx1 = Math.max(0, Math.min(w - 1, Math.ceil(x1)));
  const ry1 = Math.max(0, Math.min(h - 1, Math.ceil(y1)));
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  if (rw <= 0 || rh <= 0) return [];
  const seen = new Uint8Array(rw * rh);
  const stack: number[] = [];
  const comps: Component[] = [];

  for (let ly = 0; ly < rh; ly++) {
    for (let lx = 0; lx < rw; lx++) {
      const li = ly * rw + lx;
      if (seen[li]) continue;
      seen[li] = 1;
      if (!data[(ry0 + ly) * w + (rx0 + lx)]) continue;

      stack.length = 0;
      stack.push(li);
      let bx0 = lx;
      let bx1 = lx;
      let by0 = ly;
      let by1 = ly;
      let area = 0;
      let sx = 0;
      let sy = 0;
      while (stack.length > 0) {
        const cur = stack.pop() as number;
        const cy = Math.floor(cur / rw);
        const cx = cur % rw;
        area++;
        sx += cx;
        sy += cy;
        if (cx < bx0) bx0 = cx;
        if (cx > bx1) bx1 = cx;
        if (cy < by0) by0 = cy;
        if (cy > by1) by1 = cy;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= rh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= rw) continue;
            const ni = ny * rw + nx;
            if (seen[ni]) continue;
            if (!data[(ry0 + ny) * w + (rx0 + nx)]) continue;
            seen[ni] = 1;
            stack.push(ni);
          }
        }
      }
      comps.push({
        x0: rx0 + bx0,
        y0: ry0 + by0,
        x1: rx0 + bx1,
        y1: ry0 + by1,
        area,
        cx: rx0 + sx / area,
        cy: ry0 + sy / area,
      });
    }
  }
  return comps;
}

/** Ink pixel count inside a rect (clipped to the image). */
function inkInBox(
  data: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(w - 1, Math.ceil(x1));
  const ry1 = Math.min(h - 1, Math.ceil(y1));
  let ink = 0;
  for (let y = ry0; y <= ry1; y++) {
    const off = y * w;
    for (let x = rx0; x <= rx1; x++) ink += data[off + x];
  }
  return ink;
}

// ─── Staff line removal ──────────────────────────────────────────────────────

/**
 * Remove the staff lines from a COPY of the bitmap: a line pixel survives
 * only when ink continues directly above or below (a stem, a notehead arc, a
 * slur crossing the line) — the bare line between symbols disappears.
 */
function removeStaffLines(bmp: BinaryBitmap, systems: StaffSystem[]): Uint8Array {
  const { data, width, height } = bmp;
  const out = data.slice();
  for (const sys of systems) {
    const t = Math.max(1, Math.round(sys.lineThickness));
    for (const lineY of sys.lineYs) {
      const yTop = Math.max(0, Math.round(lineY - t / 2));
      const yBottom = Math.min(height - 1, yTop + t - 1);
      for (let x = 0; x < width; x++) {
        const above =
          (yTop - 1 >= 0 && out[(yTop - 1) * width + x] === 1) ||
          (yTop - 2 >= 0 && out[(yTop - 2) * width + x] === 1);
        const below =
          (yBottom + 1 < height && out[(yBottom + 1) * width + x] === 1) ||
          (yBottom + 2 < height && out[(yBottom + 2) * width + x] === 1);
        if (!above && !below) {
          for (let y = yTop; y <= yBottom; y++) out[y * width + x] = 0;
        }
      }
    }
  }
  return out;
}

// ─── Pitch math ──────────────────────────────────────────────────────────────

/** Semitone offset per diatonic letter C D E F G A B. */
const LETTER_SEMI = [0, 2, 4, 5, 7, 9, 11];
/** Letter indices in classic accidental order. */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

/** Top staff line → absolute diatonic index (letter + 7 × octave, C0 = 0). */
const TOP_LINE_DIATONIC: Record<ClefKind, number> = {
  treble: 3 + 7 * 5, // F5
  bass: 5 + 7 * 3, // A3
  alto: 4 + 7 * 4, // G4
  tenor: 2 + 7 * 4, // E4
};

/** Absolute diatonic index → MIDI (before key signature). */
function diatonicToMidi(index: number): number {
  const norm = ((index % 7) + 7) % 7;
  const octave = Math.floor(index / 7);
  return 12 * (octave + 1) + LETTER_SEMI[norm];
}

/** Key signature semitone adjustment for a letter. */
function keyAdjust(letter: number, keySignature: number): number {
  const norm = ((letter % 7) + 7) % 7;
  if (keySignature > 0) {
    return SHARP_ORDER.slice(0, Math.min(7, keySignature)).includes(norm) ? 1 : 0;
  }
  if (keySignature < 0) {
    return FLAT_ORDER.slice(0, Math.min(7, -keySignature)).includes(norm) ? -1 : 0;
  }
  return 0;
}

/**
 * Map a notehead y position (working-image px) inside a staff system to a MIDI
 * pitch — the EXACT same geometry math the recognition uses (half a staff
 * space = one diatonic step above the top line, plus the key adjustment).
 *
 * Used by the manual marker editing in the sheet-music dialog: points the
 * user adds (empty areas) or promotes (red chord-shadow circles) must land
 * on the pitch the recognition would have computed for that position.
 */
export function headYToMidi(
  sys: Pick<StaffSystem, 'lineYs' | 'space'>,
  headY: number,
  clef: ClefKind,
  keySignature: number,
): number {
  const s = Math.max(1, sys.space);
  const step = Math.round((sys.lineYs[0] - headY) / (s / 2));
  const diatonic = TOP_LINE_DIATONIC[clef] + step;
  const letter = ((diatonic % 7) + 7) % 7;
  return Math.max(0, Math.min(127, diatonicToMidi(diatonic) + keyAdjust(letter, keySignature)));
}

// ─── Head candidate detection ────────────────────────────────────────────────

interface HeadCandidate {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Came from a split wide blob (slur-bridged pair) — mark low confidence. */
  fromSplit: boolean;
}

/** Blob stats (bbox + centroid) of `src` inside a rect, single component assumed. */
function blobStats(
  src: Uint8Array,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { area: number; cx: number; cy: number } {
  let area = 0;
  let sx = 0;
  let sy = 0;
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(w - 1, Math.ceil(x1));
  const ry1 = Math.ceil(y1);
  for (let y = ry0; y <= ry1; y++) {
    const off = y * w;
    for (let x = rx0; x <= rx1; x++) {
      if (src[off + x]) {
        area++;
        sx += x;
        sy += y;
      }
    }
  }
  if (area === 0) return { area: 0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  return { area, cx: sx / area, cy: sy / area };
}

/** Convert core components into head candidates (size gates + splitting). */
function headCandidatesFromCore(
  core: Uint8Array,
  clean: Uint8Array,
  w: number,
  h: number,
  comps: Component[],
  s: number,
): HeadCandidate[] {
  const out: HeadCandidate[] = [];
  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1;
    const bh = c.y1 - c.y0 + 1;
    // Eroded notehead core: the head bbox (1.25s x 0.95s) shrunk by the
    // anisotropic window — expect ~0.4–0.9 s wide, ~0.2–0.4 s tall.
    if (bw >= 0.22 * s && bw <= 1.15 * s && bh >= 0.18 * s && bh <= 0.75 * s && c.area >= 0.06 * s * s) {
      out.push({ x: c.cx, y: c.cy, w: bw, h: bh, fromSplit: false });
      continue;
    }
    // Two heads bridged by a slur/tie survived the closing as ONE wide blob:
    // split at the thinnest column in the middle 60 %.
    if (bw > 1.15 * s && bw <= 5.5 * s && bh <= 0.8 * s) {
      const mid0 = c.x0 + bw * 0.2;
      const mid1 = c.x1 - bw * 0.2;
      let bestX = -1;
      let bestInk = Number.POSITIVE_INFINITY;
      for (let x = Math.ceil(mid0); x <= mid1; x++) {
        let colInk = 0;
        for (let y = c.y0; y <= c.y1; y++) colInk += core[y * w + x];
        if (colInk < bestInk) {
          bestInk = colInk;
          bestX = x;
        }
      }
      if (bestX > c.x0 && bestX < c.x1) {
        const left = blobStats(core, w, c.x0, c.y0, bestX - 1, c.y1);
        const right = blobStats(core, w, bestX + 1, c.y0, c.x1, c.y1);
        for (const half of [left, right]) {
          const hw = half.area > 0 ? Math.max(1, bw / 2) : 0;
          if (half.area >= 0.05 * s * s && hw > 0) {
            out.push({
              x: half.cx,
              y: half.cy,
              w: Math.abs(bestX - c.x0),
              h: bh,
              fromSplit: true,
            });
          }
        }
      }
      continue;
    }
    // Stacked heads (chord) or head+stem stacks that the closing fattened
    // into connectors survived as ONE TALL blob. Split position: first the
    // thinnest CORE row (surviving connector); when the core is a SOLID
    // block (a chord the closing welded shut), fall back to the thinnest
    // CLEAN row — the bare stems between the heads are far thinner than any
    // head row, even after the closing filled the gap.
    if (bh > 1.15 * s && bh <= 5.5 * s && bw <= 2.2 * s) {
      const midY0 = Math.round(c.y0 + bh * 0.2);
      const midY1 = Math.round(c.y1 - bh * 0.2);
      let bestY = -1;
      let bestRowInk = Number.POSITIVE_INFINITY;
      for (let y = midY0; y <= midY1; y++) {
        let ink = 0;
        for (let x = c.x0; x <= c.x1; x++) ink += core[y * w + x];
        if (ink < bestRowInk) {
          bestRowInk = ink;
          bestY = y;
        }
      }
      if (bestY > c.y0 + 1 && bestY < c.y1 - 1 && bestRowInk > bw * 0.75) {
        // Solid core — try the clean image's waist (bare stems).
        let cleanMin = Number.POSITIVE_INFINITY;
        let cleanMax = 0;
        for (let y = midY0; y <= midY1; y++) {
          let ink = 0;
          for (let x = c.x0; x <= c.x1; x++) ink += clean[y * w + x] ? 1 : 0;
          if (ink < cleanMin) cleanMin = ink;
          if (ink > cleanMax) cleanMax = ink;
        }
        if (cleanMax > 0 && cleanMin > cleanMax * 0.55) {
          bestY = -1; // no waist anywhere — not a stack, drop it
        } else {
          // Re-find the thinnest CLEAN row (the whole middle band, not just
          // where the core minimum happened to be).
          let minInk = Number.POSITIVE_INFINITY;
          for (let y = midY0; y <= midY1; y++) {
            let ink = 0;
            for (let x = c.x0; x <= c.x1; x++) ink += clean[y * w + x] ? 1 : 0;
            if (ink < minInk) {
              minInk = ink;
              bestY = y;
            }
          }
        }
      }
      if (bestY > c.y0 + 1 && bestY < c.y1 - 1) {
        for (const part of [
          { y0: c.y0, y1: bestY - 1 },
          { y0: bestY + 1, y1: c.y1 },
        ]) {
          const stats = blobStats(core, w, c.x0, part.y0, c.x1, part.y1);
          if (stats.area < 0.06 * s * s) continue;
          // Anchor on the CLEAN image: the head's EQUATOR is its widest
          // clean row. Search horizontally ±0.6 s beyond the core bbox (the
          // core is narrower than the head) and vertically only AWAY from
          // the split (padding across the waist would drag the anchor into
          // the neighbour head). The core block is uniform where the
          // closing welded heads together, but the clean image keeps the
          // true head geometry. (A stem-only part anchors on its thin stem
          // — the classifier's fill gate rejects it.)
          const padY = Math.round(0.3 * s);
          const padX = Math.round(0.6 * s);
          const isUpper = part.y1 < bestY;
          const anchorY0 = Math.max(0, isUpper ? Math.floor(part.y0 - padY) : part.y0);
          const anchorY1 = Math.min(h - 1, isUpper ? part.y1 : Math.ceil(part.y1 + padY));
          const anchorX0 = Math.max(0, c.x0 - padX);
          const anchorX1 = Math.min(w - 1, c.x1 + padX);
          let bestCleanInk = -1;
          let headY = stats.cy;
          let headX = stats.cx;
          let coreMax = 1;
          for (let y = anchorY0; y <= anchorY1; y++) {
            let ink = 0;
            let sx = 0;
            let cnt = 0;
            for (let x = anchorX0; x <= anchorX1; x++) {
              if (clean[y * w + x]) {
                ink++;
                sx += x;
                cnt++;
              }
            }
            if (ink > bestCleanInk) {
              bestCleanInk = ink;
              headY = y;
              headX = cnt > 0 ? sx / cnt : headX;
            }
          }
          for (let y = part.y0; y <= part.y1; y++) {
            let ink = 0;
            for (let x = c.x0; x <= c.x1; x++) ink += core[y * w + x];
            if (ink > coreMax) coreMax = ink;
          }
          out.push({ x: headX, y: headY, w: coreMax, h: part.y1 - part.y0 + 1, fromSplit: true });
        }
      }
    }
  }
  return out;
}

// ─── Per-head classification ────────────────────────────────────────────────

interface HeadClassification {
  ok: boolean;
  filled: boolean;
  fillRatio: number;
  /** Solidness of the head's CENTER box (0..1): a hollow head's center sits
   *  inside the hole (≈0), a filled head is solid (≈1). Sharper than any
   *  ring-area ratio, which hovers near the decision threshold. */
  innerSolid: number;
  hasStem: boolean;
  stemUp: boolean;
  stemLen: number;
  stemX: number;
  stemEndY: number;
}

/** Fill ratio of the head core box on the line-removed image. */
function headFillRatio(
  clean: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  s: number,
): number {
  const bw = Math.max(3, Math.round(s * 1.1));
  const bh = Math.max(3, Math.round(s * 0.85));
  const ink = inkInBox(clean, w, h, cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2);
  return ink / (bw * bh);
}

/**
 * Longest contiguous vertical ink run that starts near the head center and
 * extends away from it. Stems ATTACH to the head (right side = up, left side
 * = down); accidental stems don't touch and start further out — rejected by
 * the attachment window.
 */
function detectStem(
  clean: Uint8Array,
  w: number,
  h: number,
  hx: number,
  hy: number,
  s: number,
  up: boolean,
): { len: number; x: number; endY: number } {
  const xNear = up ? hx + 0.25 * s : hx - 0.25 * s;
  const xFar = up ? hx + 0.95 * s : hx - 0.95 * s;
  const xFrom = Math.round(Math.min(xNear, xFar));
  const xTo = Math.round(Math.max(xNear, xFar));
  // Attachment window: the run must START within this y band around the head.
  const attachNear = hy + (up ? 0.2 : -0.2) * s;
  const attachFar = hy + (up ? -0.6 : 0.6) * s;

  let bestLen = 0;
  let bestX = 0;
  let bestEnd = 0;
  for (let x = xFrom; x <= xTo; x++) {
    if (x < 0 || x >= w) continue;
    // Find the run start: the ink pixel closest to the head center inside the
    // attachment window.
    let yStart = -1;
    const a0 = Math.round(Math.min(attachNear, attachFar));
    const a1 = Math.round(Math.max(attachNear, attachFar));
    if (up) {
      for (let y = a1; y >= a0; y--) {
        if (y < 0 || y >= h) continue;
        if (clean[y * w + x]) {
          yStart = y;
          break;
        }
      }
    } else {
      for (let y = a0; y <= a1; y++) {
        if (y < 0 || y >= h) continue;
        if (clean[y * w + x]) {
          yStart = y;
          break;
        }
      }
    }
    if (yStart < 0) continue;
    // Extend away from the head (1 px gap tolerance: anti-aliasing nibbles).
    let y = yStart;
    let endY = yStart;
    let gaps = 0;
    while (y >= 0 && y < h) {
      if (clean[y * w + x]) {
        endY = y;
        gaps = 0;
      } else {
        gaps++;
        if (gaps > 1) break;
      }
      y += up ? -1 : 1;
    }
    const len = Math.abs(endY - yStart);
    if (len > bestLen) {
      bestLen = len;
      bestX = x;
      bestEnd = endY;
    }
  }
  return { len: bestLen, x: bestX, endY: bestEnd };
}

function classifyHead(
  clean: Uint8Array,
  w: number,
  h: number,
  hx: number,
  hy: number,
  s: number,
): HeadClassification {
  const fillRatio = headFillRatio(clean, w, h, hx, hy, s);
  // Filled vs hollow: solidness of a small center box. Stems attach at the
  // head's EDGE (≥ 0.7 s out) and staff lines inside the hole were already
  // removed by the line removal — so the center is clean either way.
  const innerW = Math.max(2, Math.round(0.4 * s));
  const innerH = Math.max(2, Math.round(0.3 * s));
  const innerInk = inkInBox(
    clean, w, h,
    hx - innerW / 2, hy - innerH / 2,
    hx + innerW / 2, hy + innerH / 2,
  );
  const innerSolid = innerInk / (innerW * innerH);
  const stemUpRun = detectStem(clean, w, h, hx, hy, s, true);
  const stemDownRun = detectStem(clean, w, h, hx, hy, s, false);
  const minStem = 1.45 * s;
  const hasUp = stemUpRun.len >= minStem;
  const hasDown = stemDownRun.len >= minStem;
  // Both sides plausible → ambiguous (e.g. accidental noise) → prefer none.
  const hasStem = hasUp !== hasDown;
  return {
    ok: fillRatio >= 0.16,
    filled: innerSolid > 0.5,
    fillRatio,
    innerSolid,
    hasStem,
    stemUp: hasStem && hasUp,
    stemLen: hasStem ? (hasUp ? stemUpRun.len : stemDownRun.len) : 0,
    stemX: hasStem ? (hasUp ? stemUpRun.x : stemDownRun.x) : 0,
    stemEndY: hasStem ? (hasUp ? stemUpRun.endY : stemDownRun.endY) : hy,
  };
}

// ─── Beams ───────────────────────────────────────────────────────────────────

interface BeamSegment {
  y: number;
  x0: number;
  x1: number;
  levels: number;
}

/**
 * Thick horizontal bars between stem ends. Scanned on the line-removed image;
 * runs overlapping a head core box are skipped (a wide filled notehead row is
 * not a beam). Beam count = thickness / (0.5 s), capped at 3.
 */
function detectBeams(
  clean: Uint8Array,
  w: number,
  h: number,
  s: number,
  xFrom: number,
  xTo: number,
  yFrom: number,
  yTo: number,
  headBoxes: Array<{ x: number; y: number }>,
): BeamSegment[] {
  const minRun = Math.max(4, Math.round(s * 1.05));
  const segs: BeamSegment[] = [];
  const overlapsHead = (x0: number, x1: number, y: number) =>
    headBoxes.some(
      hb => y > hb.y - s * 1.1 && y < hb.y + s * 1.1 && x1 > hb.x - s * 0.9 && x0 < hb.x + s * 0.9,
    );

  const rx0 = Math.max(0, Math.floor(xFrom));
  const rx1 = Math.min(w - 1, Math.ceil(xTo));
  const ry0 = Math.max(0, Math.floor(yFrom));
  const ry1 = Math.min(h - 1, Math.ceil(yTo));

  for (let y = ry0; y <= ry1; y++) {
    const off = y * w;
    let runStart = -1;
    for (let x = rx0; x <= rx1 + 1; x++) {
      const ink = x <= rx1 ? clean[off + x] : 0;
      if (ink && runStart < 0) runStart = x;
      else if (!ink && runStart >= 0) {
        const len = x - runStart;
        if (len >= minRun && !overlapsHead(runStart, x - 1, y)) {
          // Vertical thickness at 3 sample positions.
          const samples = [runStart + len * 0.15, runStart + len * 0.5, runStart + len * 0.85];
          const thicks: number[] = [];
          for (const sx of samples) {
            const xi = Math.round(sx);
            let t = 0;
            let yy = y;
            while (yy >= 0 && clean[yy * w + xi]) {
              t++;
              yy--;
            }
            yy = y + 1;
            while (yy < h && clean[yy * w + xi]) {
              t++;
              yy++;
            }
            thicks.push(t);
          }
          thicks.sort((a, b) => a - b);
          const thick = thicks[1];
          if (thick >= 0.3 * s && thick <= 1.9 * s) {
            segs.push({
              y,
              x0: runStart,
              x1: x - 1,
              levels: Math.max(1, Math.min(3, Math.round(thick / (0.5 * s)))),
            });
          }
        }
        runStart = -1;
      }
    }
  }

  // Merge segments that sit on adjacent rows (one beam is 2-4 rows thick).
  const merged: BeamSegment[] = [];
  for (const seg of segs.sort((a, b) => a.y - b.y)) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      seg.y - prev.y <= 2 &&
      seg.x0 <= prev.x1 + 2 &&
      seg.x1 >= prev.x0 - 2
    ) {
      prev.x0 = Math.min(prev.x0, seg.x0);
      prev.x1 = Math.max(prev.x1, seg.x1);
      prev.y = (prev.y + seg.y) / 2;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

// ─── Main entry ──────────────────────────────────────────────────────────────

/** Median helper for small arrays. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function recognizeNotes(
  bmp: BinaryBitmap,
  opts: RecognizeOptions,
): RecognizeResult {
  const { width: w, height: h } = bmp;
  const systems = opts.systems;
  if (systems.length === 0) {
    return { notes: [], chordShadows: [], droppedCount: 0, space: 0 };
  }
  const space = median(systems.map(sys => sys.space));

  // 1. Line removal (only the SELECTED systems — other staves stay untouched
  //    and their leftovers are filtered out by the per-system ROI anyway).
  const clean = removeStaffLines(bmp, systems);

  // 2. Global morphology: closing fills hollow heads, the ANISOTROPIC erosion
  //    kills the thin stuff (stems: narrower than the window width; beams:
  //    flatter than the window height) while each notehead keeps a solid
  //    core — an isotropic window big enough for beams would kill heads too.
  const kClose = Math.max(2, Math.round(space * 0.45));
  const kHeadH = Math.max(1, Math.round(space * 0.17));
  const kHeadV = Math.max(2, Math.round(space * 0.28));
  const closed = closeBox(clean, w, h, kClose);
  const core = erodeBoxAniso(closed, w, h, kHeadH, kHeadV);

  // Tiny closing on the line-removed image heals dot fragments that the line
  // removal split (a dot sitting ON a staff line) — dot detection only.
  const healed = closeBox(clean, w, h, 1);

  // Repeated-clef evidence: heavy ink right after the system's left edge in
  // the staff rows (clef + key signature). Songbooks repeat the clef on every
  // system — those zones must be cut for all of them.
  const leadingInk = systems.map(sys =>
    inkInBox(clean, w, h, sys.left, sys.lineYs[0], sys.left + 1.3 * sys.space, sys.lineYs[4]),
  );
  const withLeading = leadingInk.filter(ink => ink >= 0.8 * space * space).length;
  const repeatClefs = withLeading / systems.length >= 0.7;

  const notes: OmrNote[] = [];
  const chordShadows: Array<{ x: number; y: number }> = [];
  let droppedCount = 0;

  for (let si = 0; si < systems.length; si++) {
    const sys = systems[si];
    const s = sys.space;
    const isFirst = si === 0;
    const isLast = si === systems.length - 1;

    // ROI rows: generous ledger room, but CLAMPED to the mid-gap between
    // adjacent systems — notes and lyric text near a neighbour system belong
    // to exactly ONE system (no double detection, no text leakage).
    const prevSys = si > 0 ? systems[si - 1] : null;
    const nextSys = si < systems.length - 1 ? systems[si + 1] : null;
    const roiY0 = prevSys
      ? Math.max(sys.lineYs[0] - 4.6 * s, (prevSys.lineYs[4] + sys.lineYs[0]) / 2 + 0.25 * s)
      : sys.lineYs[0] - 4.6 * s;
    const roiY1 = nextSys
      ? Math.min(sys.lineYs[4] + 4.6 * s, (sys.lineYs[4] + nextSys.lineYs[0]) / 2 - 0.25 * s)
      : sys.lineYs[4] + 4.6 * s;
    const roiX0 = sys.left - 0.8 * s;
    const roiX1 = sys.right + 0.8 * s;

    // Start cut: user startX (first system only) or the auto clef zone cut
    // (first system always has a clef; repeated clefs cut on every system).
    let startCut = Number.NEGATIVE_INFINITY;
    if (isFirst) {
      const autoCut = sys.left + 3.2 * s;
      startCut = Math.max(autoCut, opts.startX ?? Number.NEGATIVE_INFINITY);
    } else if (repeatClefs) {
      startCut = sys.left + 3.2 * s;
    }
    const endCut = isLast ? (opts.endX ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY;

    // 3. Head candidates from the eroded core.
    const comps = findComponents(core, w, h, roiX0, roiY0, roiX1, roiY1);
    let candidates = headCandidatesFromCore(core, clean, w, h, comps, s);

    // Lyric/text row filter: letters are narrow AND packed tightly — real
    // noteheads are ≥ ~1.2 s apart center-to-center and survive erosion with
    // a wider core, so both signals are safe notehead discriminators.
    const inStaff = candidates.filter(c => c.y > sys.lineYs[0] - 1 * s && c.y < sys.lineYs[4] + 1 * s);
    const staffWidthMedian = median(inStaff.map(c => c.w)) || s * 0.65;
    const dropTextRows = (below: boolean) => {
      const zone = candidates.filter(c =>
        below ? c.y > sys.lineYs[4] + 1.0 * s : c.y < sys.lineYs[0] - 1.0 * s,
      );
      zone.sort((a, b) => a.y - b.y);
      let cluster: typeof zone = [];
      const flush = () => {
        if (cluster.length >= 4) {
          let gapsSum = 0;
          const sortedX = [...cluster].sort((a, b) => a.x - b.x);
          for (let i = 1; i < sortedX.length; i++) gapsSum += sortedX[i].x - sortedX[i - 1].x;
          const avgGap = gapsSum / Math.max(1, sortedX.length - 1);
          const widthMed = median(cluster.map(c => c.w));
          if (avgGap < 0.75 * s || widthMed < Math.min(0.5 * s, staffWidthMedian * 0.8)) {
            droppedCount += cluster.length;
            const drop = new Set(cluster);
            candidates = candidates.filter(c => !drop.has(c));
          }
        }
        cluster = [];
      };
      for (const c of zone) {
        if (cluster.length === 0 || Math.abs(c.y - cluster[cluster.length - 1].y) <= 0.7 * s) {
          cluster.push(c);
        } else {
          flush();
          cluster.push(c);
        }
      }
      flush();
    };
    dropTextRows(true);
    dropTextRows(false);

    // Start/end cut.
    const beforeCut = candidates.length;
    candidates = candidates.filter(c => c.x >= startCut && c.x <= endCut);
    droppedCount += beforeCut - candidates.length;

    // 4. Classification.
    const classified = candidates
      .map(c => ({ cand: c, cls: classifyHead(clean, w, h, c.x, c.y, s) }))
      .filter(entry => {
        if (!entry.cls.ok) {
          droppedCount++;
          return false;
        }
        // Stemless heads far outside the staff are almost always text/
        // ornament remnants — real whole notes live in or directly at the
        // staff (lyric lines sit 1.5+ spaces below the bottom line).
        if (
          !entry.cls.hasStem &&
          (entry.cand.y < sys.lineYs[0] - 1.2 * s || entry.cand.y > sys.lineYs[4] + 1.2 * s)
        ) {
          droppedCount++;
          return false;
        }
        return true;
      });

    // 5. Chord grouping: heads sharing an x position (within 0.55 s) — the
    //    topmost head (highest pitch) wins, the rest become shadows.
    const keepers: Array<{ cand: HeadCandidate; cls: HeadClassification }> = [];
    const pending = [...classified];
    while (pending.length > 0) {
      const group = [pending.shift() as { cand: HeadCandidate; cls: HeadClassification }];
      for (let i = pending.length - 1; i >= 0; i--) {
        if (Math.abs(pending[i].cand.x - group[0].cand.x) < 0.55 * s) {
          group.push(pending.splice(i, 1)[0]);
        }
      }
      group.sort((a, b) => a.cand.y - b.cand.y);
      keepers.push(group[0]);
      for (let i = 1; i < group.length; i++) chordShadows.push({ x: group[i].cand.x, y: group[i].cand.y });
    }
    keepers.sort((a, b) => a.cand.x - b.cand.x);

    // 6. Beams need the surviving head boxes (to skip head rows).
    const headBoxes = keepers.map(k => ({ x: k.cand.x, y: k.cand.y }));
    const beams = detectBeams(clean, w, h, s, roiX0, roiX1, roiY0, roiY1, headBoxes);

    // Dot components on the healed image (small isolated blobs).
    const dotComps = findComponents(healed, w, h, roiX0, roiY0, roiX1, roiY1).filter(
      c =>
        c.x1 - c.x0 + 1 >= 0.14 * s &&
        c.x1 - c.x0 + 1 <= 0.6 * s &&
        c.y1 - c.y0 + 1 >= 0.14 * s &&
        c.y1 - c.y0 + 1 <= 0.6 * s,
    );

    for (const { cand, cls } of keepers) {
      const low = cand.fromSplit;
      // ── beam match ──
      let beamLevels = 0;
      if (cls.hasStem) {
        const match = beams.find(
          b =>
            cls.stemX >= b.x0 - 2 &&
            cls.stemX <= b.x1 + 2 &&
            Math.abs(b.y - cls.stemEndY) <= 0.6 * s,
        );
        if (match) beamLevels = match.levels;
      }
      // ── flags (only unbeamed notes carry flags) ──
      // A real flag is a thin curved stroke: ≈ 0.3 s² of ink for one, ≈ 0.6 s²
      // for two. The stem itself contributes ≈ 0.1–0.15 s² inside the box.
      let flagCount = 0;
      if (cls.hasStem && beamLevels === 0 && cls.filled) {
        // Flag box at the free stem end, on the outer side of the stem.
        const fx0 = cls.stemUp ? cls.stemX : cls.stemX - 1.0 * s;
        const fy0 = cls.stemUp ? cls.stemEndY : cls.stemEndY - 1.3 * s;
        const ink = inkInBox(clean, w, h, fx0, fy0, fx0 + 1.0 * s, fy0 + 1.3 * s);
        const extra = ink - 0.15 * s * s;
        if (extra > 0.5 * s * s) flagCount = 2;
        else if (extra > 0.22 * s * s) flagCount = 1;
      }
      // ── augmentation dot ──
      const dot = dotComps.find(
        c =>
          c.x0 > cand.x + 0.45 * s &&
          c.x0 < cand.x + 2.1 * s &&
          Math.abs(c.cy - cand.y) <= 0.5 * s,
      );

      // ── duration ──
      let beats: number;
      let lowConf = low;
      if (beamLevels > 0) {
        beats = beamLevels >= 2 ? 0.25 : 0.5;
        if (beamLevels >= 3) lowConf = true;
      } else if (flagCount > 0) {
        beats = flagCount >= 2 ? 0.25 : 0.5;
        if (flagCount > 2) lowConf = true;
      } else if (cls.filled) {
        beats = 1;
        if (!cls.hasStem) lowConf = true;
      } else {
        beats = cls.hasStem ? 2 : 4;
      }
      if (dot) beats *= 1.5;
      beats = Math.max(0.25, Math.min(6, beats));

      // ── pitch: half a staff space = one diatonic step (positive = ABOVE
      //    the top line = higher pitch → larger diatonic index) ──
      const stepRaw = (sys.lineYs[0] - cand.y) / (s / 2);
      const step = Math.round(stepRaw);
      if (Math.abs(step) > 10) lowConf = true;
      if (Math.abs(stepRaw - step) > 0.33) lowConf = true;
      // Ambiguous filled/hollow (center neither solid nor clearly hollow) —
      // the duration depends on this call, so flag it for review.
      if (cls.innerSolid > 0.35 && cls.innerSolid < 0.65) lowConf = true;
      const diatonic = TOP_LINE_DIATONIC[opts.clef] + step;
      const letter = ((diatonic % 7) + 7) % 7;
      const midi = Math.max(0, Math.min(127, diatonicToMidi(diatonic) + keyAdjust(letter, opts.keySignature)));

      notes.push({
        midi,
        beats,
        x: cand.x,
        y: cand.y,
        systemOffset: si,
        filled: cls.filled,
        hasStem: cls.hasStem,
        flagOrBeamCount: Math.max(flagCount, beamLevels),
        dotted: !!dot,
        lowConfidence: lowConf,
      });
    }
  }

  return { notes, chordShadows, droppedCount, space };
}
