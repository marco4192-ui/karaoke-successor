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
// Known v1 limits (documented in the dialog): rests are not part of the
// timing chain (they are DROPPED as non-note glyphs), per-note accidentals
// are not applied to the pitch (key signature is user-selected — accidental
// glyphs are dropped as non-notes), polyphony is reduced to the top note.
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
    // split at the thinnest column in the middle 60 % — but ONLY when there
    // IS a neck. A real bridge is CLEARLY thinner than the two fat head
    // columns; a UNIFORM bar (merged double beams, a thick single beam, a
    // welded text row) has no neck at all, and splitting it anywhere just
    // emits bar fragments that pass every head filter and surface as
    // phantom notes high above the staff. Uniform bars are dropped whole.
    if (bw > 1.15 * s && bw <= 5.5 * s && bh <= 0.8 * s) {
      const bwInt = c.x1 - c.x0 + 1;
      const colInk = new Int32Array(bwInt);
      let maxCol = 0;
      for (let i = 0; i < bwInt; i++) {
        let ink = 0;
        for (let y = c.y0; y <= c.y1; y++) ink += core[y * w + (c.x0 + i)];
        colInk[i] = ink;
        if (ink > maxCol) maxCol = ink;
      }
      const iMid0 = Math.max(0, Math.floor(bw * 0.2));
      const iMid1 = Math.min(bwInt - 1, Math.max(iMid0, Math.ceil(bw * 0.8)));
      let minCol = Number.POSITIVE_INFINITY;
      let bestI = iMid0;
      for (let i = iMid0; i <= iMid1; i++) {
        if (colInk[i] < minCol) {
          minCol = colInk[i];
          bestI = i;
        }
      }
      const bestX = c.x0 + bestI;
      // Neck test: the thinnest middle column must be clearly thinner than
      // the fat columns — a uniform bar is not a head pair, drop it whole.
      if (maxCol >= 3 && minCol < 0.75 * maxCol && bestX > c.x0 && bestX < c.x1) {
        for (const half of [
          { hx0: c.x0, hx1: bestX - 1 },
          { hx0: bestX + 1, hx1: c.x1 },
        ]) {
          const stats = blobStats(core, w, half.hx0, c.y0, half.hx1, c.y1);
          if (stats.area < 0.05 * s * s) continue;
          // Half-shape test: a NOTEHEAD half has fat columns nearly as tall
          // as it is wide. A flat sliver (the arc strip of a thick tie or
          // slur that survived the closing) is far wider than tall — all its
          // columns are thin, so its "fat extent" spans the whole half and
          // the aspect test rejects it.
          const h0 = half.hx0 - c.x0;
          const h1 = half.hx1 - c.x0;
          let hMax = 0;
          for (let i = h0; i <= h1; i++) if (colInk[i] > hMax) hMax = colInk[i];
          let fat = 0;
          if (hMax > 0) {
            for (let i = h0; i <= h1; i++) if (colInk[i] >= 0.5 * hMax) fat++;
          }
          if (fat <= 0 || bh < 0.4 * fat) continue;
          out.push({ x: stats.cx, y: stats.cy, w: Math.max(1, fat), h: bh, fromSplit: true });
        }
      }
      continue;
    }
    // Stacked heads (chord, second interval) or a head welded to foreign
    // verticals (ledger lines above/below the staff, stacked stems) survived
    // as ONE TALL blob. Split position: first the thinnest CORE row (a
    // surviving connector); when the core is a SOLID block (the closing
    // welded everything shut), fall back to the thinnest CLEAN row — the
    // gap between a head and its ledger line is empty paper, the waist
    // between two stacked head arcs is clearly thinner than any head row,
    // while a uniform solid column (a barline strip, a merged bar) has NO
    // waist at all and is dropped. The floor is 0.74 s — just above the
    // normal head gate (0.75 s) — so ledger-welded heads (weld-inflated to
    // 0.8–1.1 s) reach this split instead of falling through every gate and
    // vanishing (user report: notes above the staff were not imported).
    if (bh > 0.74 * s && bh <= 5.5 * s && bw <= 2.2 * s) {
      const midY0 = Math.round(c.y0 + bh * 0.2);
      const midY1 = Math.round(c.y1 - bh * 0.2);
      let coreThinY = -1;
      let bestRowInk = Number.POSITIVE_INFINITY;
      for (let y = midY0; y <= midY1; y++) {
        let ink = 0;
        for (let x = c.x0; x <= c.x1; x++) ink += core[y * w + x];
        if (ink < bestRowInk) {
          bestRowInk = ink;
          coreThinY = y;
        }
      }
      // Split row choice. A thin CORE row inside the blob IS the neck
      // between two head cores — but a thin row AT the band's edge is just
      // the core's taper, not a neck; those (and fully solid cores, where
      // the closing welded the parts shut) fall through to the CLEAN
      // profile analysis, which keeps the true geometry:
      //   1) VALLEY — two stacked heads still overlap horizontally (a
      //      second interval shares arcs, cleanMin ≈ 0.6–0.75 × cleanMax);
      //      a uniform solid column is ≈ 1.0. Dropping real second-interval
      //      chords entirely was the old 0.55 bug (chord vanished: no
      //      note, no shadow).
      //   2) HUMPS — a VERY tight second-interval chord has no thin row at
      //      all, but its clean profile still peaks at the two equators
      //      and tapers to thin arcs at the extremes, while a solid bar
      //      (barline strip, merged bar) is uniform top to bottom.
      // A blob with neither is not a stack — dropped whole.
      let bestY = -1;
      if (
        coreThinY > c.y0 + 1 &&
        coreThinY < c.y1 - 1 &&
        bestRowInk <= bw * 0.75
      ) {
        bestY = coreThinY;
      }
      if (bestY < 0) {
        const rowInkAt = (yy: number): number => {
          let ink = 0;
          for (let x = c.x0; x <= c.x1; x++) ink += clean[yy * w + x] ? 1 : 0;
          return ink;
        };
        // Full-blob profile (not the 20 % trimmed band): the neck between a
        // head and its ledger line sits in the OUTER fifth of the weld and
        // the trimmed band missed it, splitting heads at their own bottom
        // edge instead (duplicate shadow at s=16).
        let cleanMin = Number.POSITIVE_INFINITY;
        let cleanMax = 0;
        for (let y = c.y0 + 1; y <= c.y1 - 1; y++) {
          const ink = rowInkAt(y);
          if (ink < cleanMin) cleanMin = ink;
          if (ink > cleanMax) cleanMax = ink;
        }
        let splitY = -1;
        if (cleanMax > 0 && cleanMin <= cleanMax * 0.8) {
          let minInk = Number.POSITIVE_INFINITY;
          for (let y = c.y0 + 1; y <= c.y1 - 1; y++) {
            const ink = rowInkAt(y);
            if (ink < minInk) {
              minInk = ink;
              splitY = y;
            }
          }
          // A valley that sits AT the band's edge is not a waist between
          // two heads — e.g. a chord whose lower head rides a staff line
          // (the surviving line inflates its rows and the "thinnest" row
          // ends up being the upper equator itself). Fall through to the
          // hump analysis instead of splitting a head in half.
          if (splitY <= c.y0 + 1 || splitY >= c.y1 - 1) splitY = -1;
        }
        // 2) Humps: the clean profile still peaks at the two equators and
        //    tapers to thin arcs at the extremes, while a solid bar is
        //    uniform top to bottom.
        if (splitY < 0) {
          const topInk = rowInkAt(c.y0);
          const botInk = rowInkAt(c.y1);
          if (topInk <= cleanMax * 0.85 && botInk <= cleanMax * 0.85) {
            // Narrow bands (30 % of the blob): with wide bands both bands
            // reach the weld row in the middle and BOTH "peaks" land there
            // (distance 0) — the split must find the two EQUATORS, which sit
            // inside the outer thirds.
            const band = Math.max(1, Math.round(bh * 0.3));
            let peakUp = -1;
            let peakUpInk = -1;
            for (let y = c.y0; y <= Math.min(c.y1, c.y0 + band); y++) {
              const ink = rowInkAt(y);
              if (ink > peakUpInk) {
                peakUpInk = ink;
                peakUp = y;
              }
            }
            let peakDn = -1;
            let peakDnInk = -1;
            for (let y = Math.max(c.y0, c.y1 - band); y <= c.y1; y++) {
              const ink = rowInkAt(y);
              if (ink > peakDnInk) {
                peakDnInk = ink;
                peakDn = y;
              }
            }
            if (peakDn - peakUp >= 0.3 * s && peakUpInk >= cleanMax * 0.5 && peakDnInk >= cleanMax * 0.5) {
              splitY = Math.round((peakUp + peakDn) / 2);
            }
          }
        }
        bestY = splitY;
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
          // Part validation: a real head's equator carries a WIDE clean row
          // above or below it (the arcs at ±0.35 s span 5+ px); a flat strip
          // — a ledger line remnant welded below a high head — has empty
          // rows there except a stray 2–3 px stem slice, which is why the
          // check is on the WIDER side, not the sum. It is not a head and
          // must not become a phantom chord shadow.
          const probeUp = Math.max(0, Math.round(headY - 0.35 * s));
          const probeDn = Math.min(h - 1, Math.round(headY + 0.35 * s));
          let sideUp = 0;
          let sideDn = 0;
          for (let x = anchorX0; x <= anchorX1; x++) {
            sideUp += clean[probeUp * w + x];
            sideDn += clean[probeDn * w + x];
          }
          if (Math.max(sideUp, sideDn) < Math.max(4, 0.3 * s)) continue;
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
  // The box is EXACTLY innerW × innerH pixels (anchored at a rounded corner)
  // and the ratio divides by that same area — floor/ceil edges inflated the
  // box to 5×5 px at small scales (bigger than some holes) and imported
  // half and whole notes as filled quarters.
  const innerW = Math.max(2, Math.round(0.4 * s));
  const innerH = Math.max(2, Math.round(0.3 * s));
  const ibx0 = Math.max(0, Math.round(hx) - Math.floor(innerW / 2));
  const iby0 = Math.max(0, Math.round(hy) - Math.floor(innerH / 2));
  const ibx1 = Math.min(w - 1, ibx0 + innerW - 1);
  const iby1 = Math.min(h - 1, iby0 + innerH - 1);
  let innerInk = 0;
  // Row-wise minimum, not the box average: the staff line under a hollow
  // head is NOT removed (the ring bands ±2 px around the hole re-trigger
  // the line-removal keep rule), so the box average picks up 2 line rows
  // and every half/whole head read as "filled". A HOLLOW head has at least
  // one fully empty row inside the box; a FILLED head is solid in every
  // row. A stray pixel on one hole row still stays under the hollow floor.
  let innerSolid = 1;
  for (let y = iby0; y <= iby1; y++) {
    const off = y * w;
    let rowInk = 0;
    for (let x = ibx0; x <= ibx1; x++) rowInk += clean[off + x];
    innerInk += rowInk;
    const rowSolid = rowInk / Math.max(1, ibx1 - ibx0 + 1);
    if (rowSolid < innerSolid) innerSolid = rowSolid;
  }
  if (innerInk === 0) innerSolid = 0;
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
            // Levels: a single beam is one level regardless of how THICK the
            // font prints it (a bold 0.7 s beam is still ONE beam and was
            // misread as two). Only clearly-merged beam stacks (thickness
            // ≥ 1.15 s = two 0.5 s beams welded at the row-merge gap) count
            // by thickness; spaced beams arrive as separate segments and
            // are counted by the per-note beam match below.
            const lv = thick >= 1.15 * s ? Math.round(thick / (0.5 * s)) : 1;
            segs.push({
              y,
              x0: runStart,
              x1: x - 1,
              levels: Math.max(1, Math.min(3, lv)),
            });
          }
        }
        runStart = -1;
      }
    }
  }

  // Merge segments that belong to the same beam: overlapping x-range and
  // ADJACENT rows. Several beams share the same rows, so the sorted list
  // INTERLEAVES them; the merge therefore looks back over all recent
  // segments and compares the ORIGINAL row — a running mean y drifts as
  // rows merge, which made the lookback break too early and split every
  // beam into two segments, doubling the per-note beam count.
  const merged: BeamSegment[] = [];
  const lastRow: number[] = [];
  const rowSum: number[] = [];
  const rowCount: number[] = [];
  for (const seg of segs.sort((a, b) => a.y - b.y)) {
    let target = -1;
    for (let i = merged.length - 1; i >= 0; i--) {
      if (seg.y - lastRow[i] > 2) break; // rows sorted — older ones lie further
      if (seg.x0 <= merged[i].x1 + 2 && seg.x1 >= merged[i].x0 - 2) {
        target = i;
        break;
      }
    }
    if (target >= 0) {
      const m = merged[target];
      m.x0 = Math.min(m.x0, seg.x0);
      m.x1 = Math.max(m.x1, seg.x1);
      rowSum[target] += seg.y;
      rowCount[target]++;
      m.y = rowSum[target] / rowCount[target];
      lastRow[target] = Math.max(lastRow[target], seg.y);
    } else {
      merged.push({ ...seg });
      lastRow.push(seg.y);
      rowSum.push(seg.y);
      rowCount.push(1);
    }
  }
  return merged;
}

// ─── Leading clef/key-signature zone (user request) ──────────────────────────
//
// The start of a staff row carries the clef, often followed by key-signature
// accidentals (♯/♭) and the time signature. Those accidentals were regularly
// marked as notes (user report: "Vorzeichen wurden immer als Noten markiert")
// because the old fixed cut (3.2 staff spaces) is shorter than a wide key
// signature. Accidentals hug the clef DENSELY — real notes never sit that
// close (two heads would already overlap) — so the whole leading ink cluster
// is measured per system and the recognition start cut is placed just behind
// it. Systems WITHOUT a leading cluster (no repeated clef) get no cut at all.

/**
 * X position where note recognition may start for a system: just behind the
 * leading clef/key/time cluster. NaN when no clef-like cluster sits at the
 * system's left edge (nothing is cut — first notes stay untouched).
 */
function leadingZoneCut(
  clean: Uint8Array,
  w: number,
  h: number,
  sys: StaffSystem,
): number {
  const s = sys.space;
  // Band with clef overhang (treble clef reaches ~2 spaces above the top
  // line, bass clef ~1.5 below the bottom) — but not so far down that lyric
  // text under the system leaks into the profile.
  const bandTop = Math.max(0, Math.round(sys.lineYs[0] - 2.2 * s));
  const bandBottom = Math.min(h - 1, Math.round(sys.lineYs[4] + 1.8 * s));
  const xFrom = Math.max(0, Math.round(sys.left - 0.2 * s));
  const xTo = Math.min(w - 1, Math.round(sys.right));
  if (xTo <= xFrom) return Number.NaN;

  const columnHasInk = (x: number): boolean => {
    for (let y = bandTop; y <= bandBottom; y++) {
      if (clean[y * w + x]) return true;
    }
    return false;
  };

  // Ink runs of the leading region, bounded to the first 45 % of the system —
  // a key zone never extends further (clef + 7 accidentals + time signature
  // ≈ 10 spaces out of a 60+ space row).
  const leadLimit = xFrom + Math.max(4, Math.round((xTo - xFrom) * 0.45));
  const runs: Array<{ start: number; end: number }> = [];
  let runStart = -1;
  for (let x = xFrom; x <= leadLimit; x++) {
    if (columnHasInk(x)) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      runs.push({ start: runStart, end: x - 1 });
      runStart = -1;
    }
  }
  if (runStart >= 0) runs.push({ start: runStart, end: leadLimit });
  if (runs.length === 0) return Number.NaN;

  // The FIRST run must be the clef: it has to start right at the left edge
  // and be clearly wider than any single notehead (~1.25 spaces) — a lone
  // barline or a note that begins immediately is never a clef.
  const first = runs[0];
  if (first.start > xFrom + Math.round(1.2 * s)) return Number.NaN;
  if (first.end - first.start + 1 < Math.round(1.4 * s)) return Number.NaN;

  // Extend the cluster across small whitespace gaps: clef → accidentals →
  // time signature are packed densely (gaps < ~0.6 spaces — "sie stehen
  // recht dicht an dem Schlüssel", user); the first real note follows with
  // a clearly larger gap ("Noten würden nicht so dicht stehen", user).
  const gapSep = Math.max(2, Math.round(0.6 * s));
  let clusterEnd = first.end;
  for (let i = 1; i < runs.length; i++) {
    if (runs[i].start - clusterEnd <= gapSep) clusterEnd = runs[i].end;
    else break;
  }

  // Sanity: the cluster must never swallow a large part of the row.
  if (clusterEnd - xFrom > (xTo - xFrom) * 0.45) return Number.NaN;
  return clusterEnd + 0.6 * s;
}

// ─── Non-note glyph filter (rests, accidentals — user request) ───────────────
//
// Rests and accidental signs produce blobs that survive the morphology like
// small heads (user report: many rest signs were marked). Rests NEVER carry a
// stem, and a stemless glyph that is not shaped like a NOTEHEAD is clearly
// not a note:
//   - narrow glyphs — quarter/eighth/sixteenth rests, sharps, flats,
//     naturals: their widest ink near the candidate is far narrower than any
//     notehead (heads are ≈ 1.25 staff spaces wide — notes never sit so
//     densely that a narrower shape could be one);
//   - flat solid blocks — half/whole rests (and stray beam fragments): almost
//     head-wide but only ~0.3 spaces tall, while a whole note spans ~1 space.
// Only CLEAR cases are dropped — every threshold keeps a wide safety margin
// both ways. Must be called on the line-removed (`clean`) image.
function isClearlyNonNoteGlyph(
  clean: Uint8Array,
  w: number,
  h: number,
  cand: HeadCandidate,
  s: number,
): boolean {
  const y0 = Math.max(0, Math.round(cand.y - 0.95 * s));
  const y1 = Math.min(h - 1, Math.round(cand.y + 0.95 * s));
  const x0 = Math.max(0, Math.round(cand.x - 0.75 * s));
  const x1 = Math.min(w - 1, Math.round(cand.x + 0.75 * s));
  // Only runs that BELONG to the candidate's own zone count: they must
  // fully CROSS the zone or sit INSIDE it. A run that merely clips the
  // zone's edge belongs to a NEIGHBOURING glyph (a head next to a tie arc)
  // — counting it inflated the vertical extent of tie-arc fragments and
  // let them slip through as phantom notes (user report).
  const zoneL = cand.x - 0.4 * s;
  const zoneR = cand.x + 0.4 * s;

  let maxSpan = 0; // widest row span (leftmost..rightmost zone ink)
  let sumInk = 0; // ink of the zone-belonging runs (solidity of the block)
  let firstInkRow = -1;
  let lastInkRow = -1;
  for (let y = y0; y <= y1; y++) {
    const off = y * w;
    let spanLeft = -1;
    let spanRight = -1;
    let runStart = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      const ink = x <= x1 ? clean[off + x] : 0;
      if (ink) {
        if (runStart < 0) runStart = x;
      } else if (runStart >= 0) {
        const runEnd = x - 1;
        const crosses = runStart <= zoneL && runEnd >= zoneR;
        const inside = runStart >= zoneL && runEnd <= zoneR;
        if (crosses || inside) {
          sumInk += runEnd - runStart + 1;
          if (spanLeft < 0 || runStart < spanLeft) spanLeft = runStart;
          if (spanRight < 0 || runEnd > spanRight) spanRight = runEnd;
        }
        runStart = -1;
      }
    }
    if (spanLeft >= 0) {
      const span = spanRight - spanLeft + 1;
      if (span > maxSpan) maxSpan = span;
      if (firstInkRow < 0) firstInkRow = y;
      lastInkRow = y;
    }
  }
  if (maxSpan <= 0) return false; // no local ink — other gates decide

  // Narrow glyph: clearly slimmer than the narrowest possible notehead.
  if (maxSpan < 0.85 * s) return true;

  // Flat solid block: head-wide but far too flat for a whole note (~1 space
  // tall) — half/whole rests sit at ~0.3 spaces and are solid. Solidity 0.55
  // (was 0.7): the arc strip of a thick tie/slur that slipped past the split
  // gates is only ~0.5 solid and must still be caught (it was regularly
  // imported as a phantom note, user report). Real whole/half notes are
  // protected by the EXTENT gate (a head spans ~1 space vertically).
  const extent = lastInkRow - firstInkRow + 1;
  if (
    maxSpan >= 0.85 * s &&
    extent > 0 &&
    extent <= 0.62 * s &&
    sumInk / (maxSpan * extent) >= 0.55
  ) {
    return true;
  }
  return false;
}

// ─── Head equator re-anchoring ────────────────────────────────────────────

/**
 * Re-anchor a head candidate's y on the head's EQUATOR — the row with the
 * most clean ink in a TIGHT column window centred on the candidate.
 *
 * The eroded core's CENTROID drifts when the closing welded foreign ink to
 * the head (a stem base, a slur/tie stub, a ledger line, the neighbour's
 * arc), and HALF A STAFF SPACE already decides the diatonic step — a drift
 * of 0.25 s is a wrong pitch. Measured identical notes were imported with
 * different pitches this way (user report: "obwohl die ersten Noten genau
 * gleich waren, wurde eine Note mit einem höheren Ton platziert").
 *
 * The head itself is a centrally symmetric ellipse: its widest row IS its
 * centre. Only the candidate's own columns count (±0.35 s — the stem sits
 * outside at ±0.5 s, neighbours beyond 1.1 s), so uniform vertical ink like
 * a stem shifts no argmax. Hollow heads peak FLAT across the hole (left
 * wall + right wall per row), so the first max row would sit at the
 * plateau's edge — the plateau MIDPOINT is the true equator. A ledger
 * line through the head adds its ink to exactly the equator row and
 * therefore reinforces it.
 */
function refineHeadY(
  clean: Uint8Array,
  w: number,
  h: number,
  cand: HeadCandidate,
  s: number,
): number {
  // ±0.45 s covers ~72 % of the head width — wide enough for the equator
  // row to dominate the profile at the smallest scales (±0.35 s clipped the
  // head to a flat 5 px profile where a slur's 2 px decided the argmax),
  // narrow enough to stay inside the stem (±0.5 s) and the nearest
  // neighbour head (≥ 0.68 s edge distance).
  const half = Math.max(2, Math.round(0.45 * s));
  const x0 = Math.max(0, Math.round(cand.x) - half);
  const x1 = Math.min(w - 1, Math.round(cand.x) + half);
  const y0 = Math.max(0, Math.round(cand.y - 0.6 * s));
  const y1 = Math.min(h - 1, Math.round(cand.y + 0.6 * s));
  if (x1 < x0 || y1 < y0) return cand.y;
  const rows = y1 - y0 + 1;
  const rowInk = new Int32Array(rows);
  let best = 0;
  for (let y = y0; y <= y1; y++) {
    const off = y * w;
    let ink = 0;
    for (let x = x0; x <= x1; x++) ink += clean[off + x];
    rowInk[y - y0] = ink;
    if (ink > best) best = ink;
  }
  if (best <= 0) return cand.y;
  // GLOBAL plateau span: a hollow head's profile is BIMODAL (both ring
  // walls above the hole's minimum) — the plateau between the wall rows
  // is symmetric around the true equator, while a band around the argmax
  // would sit on ONE wall and shift the pitch a half step.
  const thr = best * 0.85;
  let p0 = -1;
  let p1 = -1;
  for (let i = 0; i < rows; i++) {
    if (rowInk[i] >= thr) {
      if (p0 < 0) p0 = i;
      p1 = i;
    }
  }
  if (p0 < 0) return cand.y;
  return y0 + (p0 + p1) / 2;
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

  // Note: the former fixed 3.2-space clef cut and its 70 %-of-systems vote
  // were REPLACED by the per-system dynamic leadingZoneCut below — wide key
  // signatures reach past the fixed cut and their accidentals were marked as
  // notes (user report).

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

    // Start cut (user request: key-signature accidentals at the row start
    // must not be marked as notes). The dynamic cut sits just behind the
    // clef/key/time cluster; the user's startX (first system) still wins when
    // it lies further right. The first system ALWAYS gets at least the fixed
    // fallback cut (its clef is a given), even when the cluster scan fails.
    const autoCut = leadingZoneCut(clean, w, h, sys);
    let startCut = Number.NEGATIVE_INFINITY;
    if (isFirst) {
      const fallback = sys.left + 3.2 * s;
      const cut = Number.isNaN(autoCut) ? fallback : autoCut;
      startCut = Math.max(cut, opts.startX ?? Number.NEGATIVE_INFINITY);
    } else if (!Number.isNaN(autoCut)) {
      startCut = autoCut;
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
        // Rests and accidental signs (user request: "Wenn die Zeichen klar
        // als nicht-Noten erkannt werden, markiere sie nicht"): rests never
        // carry a stem — a stemless glyph that is clearly not shaped like a
        // notehead (too narrow, or a flat solid block) is dropped. Real
        // whole notes (hollow, ~1.25 spaces wide, ~1 space tall) survive both
        // checks with wide margins; beamed/stemmed notes are exempt anyway.
        if (
          !entry.cls.hasStem &&
          isClearlyNonNoteGlyph(clean, w, h, entry.cand, s)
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
      for (let i = 1; i < group.length; i++) {
        chordShadows.push({ x: group[i].cand.x, y: group[i].cand.y });
      }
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
      // ── head equator: the eroded-core centroid drifts when foreign ink
      //    welded to the head — re-anchor the pitch on the head's own
      //    widest row before any step math (see refineHeadY). ──
      const headY = refineHeadY(clean, w, h, cand, s);
      // ── beam match: ALL segments hanging on this stem ──
      // A 16th carries TWO beams: the stem END touches the outer one, the
      // second sits ~0.8 s further toward the head. Count every segment on
      // the stem's x between the free end and ~2 s toward the head (the
      // head arcs start ~2.7 s down the stem — outside the window); a
      // single clearly merged segment (thickness ≥ 1.15 s) counts its
      // merged levels.
      let beamLevels = 0;
      if (cls.hasStem) {
        const near = 0.6 * s;
        const span = 2.0 * s;
        const lo = cls.stemUp ? cls.stemEndY - near : cls.stemEndY - span;
        const hi = cls.stemUp ? cls.stemEndY + span : cls.stemEndY + near;
        let count = 0;
        let mergedLevels = 0;
        for (const b of beams) {
          if (cls.stemX >= b.x0 - 2 && cls.stemX <= b.x1 + 2 && b.y >= lo && b.y <= hi) {
            count++;
            if (b.levels > mergedLevels) mergedLevels = b.levels;
          }
        }
        if (count > 1) beamLevels = count;
        else if (count === 1) beamLevels = Math.max(1, mergedLevels);
        if (beamLevels > 3) {
          beamLevels = 3;
        }
      }
      // ── flags (only unbeamed notes carry flags) ──
      // The flag curls to the OUTER side of the stem, so the box EXCLUDES the
      // stem's own columns (0.3 s clearance — a 2 px stem edge sneaked under
      // a 0.2 s cut and its ink alone faked a flag at small staff scales)
      // and no stem ink is subtracted: a real flag carries ≈ 0.3 s² of ink
      // (one) / ≈ 0.6 s² (two) in the outer box.
      let flagCount = 0;
      if (cls.hasStem && beamLevels === 0 && cls.filled) {
        const flagX0 = cls.stemUp ? cls.stemX + 0.3 * s : cls.stemX - 1.15 * s;
        const flagX1 = flagX0 + 0.85 * s;
        const fy0 = cls.stemUp ? cls.stemEndY : cls.stemEndY - 1.3 * s;
        const ink = inkInBox(clean, w, h, flagX0, fy0, flagX1, fy0 + 1.3 * s);
        if (ink > 0.5 * s * s) flagCount = 2;
        else if (ink > 0.18 * s * s) flagCount = 1;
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
      //    the top line = higher pitch → larger diatonic index), measured
      //    at the re-anchored head equator ──
      const stepRaw = (sys.lineYs[0] - headY) / (s / 2);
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
        y: headY,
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
