// ─────────────────────────────────────────────────────────────────────────────
// Stage 2: staff line ("Notenlinien") detection via horizontal projection.
//
// Staff lines are the only rows dominated by ONE long horizontal ink run
// (text rows are many SHORT runs). Rows qualifying as "line rows" are grouped
// into line bands, and bands are grouped into 5-line staff systems by spacing
// analysis: the staff space is the dominant band-to-band gap, system breaks
// are much larger. Deterministic and robust for printed sheets/PDF renders;
// slight skew (< ~1°) smears the projection but the long-run test still
// matches because each row keeps a long run.
// ─────────────────────────────────────────────────────────────────────────────

import type { BinaryBitmap, SheetAnalysis, StaffSystem } from './types';

interface LineBand {
  yTop: number;
  yBottom: number;
  center: number;
  minX: number;
  maxX: number;
}

/** Rows whose LONGEST horizontal ink run covers ≥ 30% of the width. */
function findLineBands(bmp: BinaryBitmap): LineBand[] {
  const { data, width, height } = bmp;
  // Below ~170 px width the 30 % floor gets too small to be meaningful.
  const minRun = Math.max(50, Math.floor(width * 0.3));

  const rowIsLine = new Uint8Array(height);
  const rowMinX = new Int32Array(height);
  const rowMaxX = new Int32Array(height);

  for (let y = 0; y < height; y++) {
    const off = y * width;
    let runStart = -1;
    let bestLen = 0;
    let bestStart = -1;
    for (let x = 0; x <= width; x++) {
      const ink = x < width ? data[off + x] : 0;
      if (ink) {
        if (runStart < 0) runStart = x;
      } else if (runStart >= 0) {
        const len = x - runStart;
        if (len > bestLen) {
          bestLen = len;
          bestStart = runStart;
        }
        runStart = -1;
      }
    }
    if (bestLen >= minRun) {
      rowIsLine[y] = 1;
      rowMinX[y] = bestStart;
      rowMaxX[y] = bestStart + bestLen;
    }
  }

  // Group consecutive line rows into bands (1-row gaps tolerated: anti-
  // aliasing can split a 1-2 px line at higher render scales).
  const bands: LineBand[] = [];
  let y = 0;
  while (y < height) {
    if (!rowIsLine[y]) {
      y++;
      continue;
    }
    let end = y;
    let gap = 0;
    for (let yy = y + 1; yy < height; yy++) {
      if (rowIsLine[yy]) {
        end = yy;
        gap = 0;
      } else {
        gap++;
        if (gap > 1) break;
      }
    }
    let minX = width;
    let maxX = 0;
    let sumY = 0;
    let cnt = 0;
    for (let yy = y; yy <= end; yy++) {
      if (!rowIsLine[yy]) continue;
      if (rowMinX[yy] < minX) minX = rowMinX[yy];
      if (rowMaxX[yy] > maxX) maxX = rowMaxX[yy];
      sumY += yy;
      cnt++;
    }
    bands.push({ yTop: y, yBottom: end, center: sumY / cnt, minX, maxX });
    y = end + 1;
  }
  return bands;
}

/** Detect every 5-line staff system on the page (reading order). */
export function detectStaffSystems(bmp: BinaryBitmap): SheetAnalysis {
  const bands = findLineBands(bmp);
  const base = { width: bmp.width, height: bmp.height, systems: [] as StaffSystem[] };
  if (bands.length < 5) return base;

  // ── Estimate the staff space: the DOMINANT gap between adjacent bands ──
  const gaps: number[] = [];
  for (let i = 1; i < bands.length; i++) gaps.push(bands[i].center - bands[i - 1].center);
  const sorted = [...gaps].sort((a, b) => a - b);
  const medianGap = sorted[Math.floor(sorted.length / 2)] || 0;
  // Line-to-line gaps cluster tightly around the staff space; system breaks
  // are outliers. Refine with the gaps inside [0.45, 1.6] × median.
  const lineGaps = sorted.filter(g => g >= medianGap * 0.45 && g <= medianGap * 1.6);
  const space =
    lineGaps.length > 0
      ? lineGaps.reduce((s, g) => s + g, 0) / lineGaps.length
      : medianGap;
  // A staff space under 4 px cannot carry reliable note detection.
  if (space < 4) return base;

  // ── Greedy grouping: walk the bands top-down, collect runs of 5 ──
  const used = new Uint8Array(bands.length);
  const systems: StaffSystem[] = [];
  for (let i = 0; i < bands.length; i++) {
    if (used[i]) continue;
    const groupIdx: number[] = [i];
    let cursor = i;
    while (groupIdx.length < 5) {
      let found = -1;
      for (let j = cursor + 1; j < bands.length; j++) {
        if (used[j]) continue;
        const g = bands[j].center - bands[groupIdx[groupIdx.length - 1]].center;
        if (g >= space * 0.72 && g <= space * 1.35) {
          found = j;
          break;
        }
        if (g > space * 1.35) break; // bands are y-sorted — nothing follows
      }
      if (found < 0) break;
      groupIdx.push(found);
      cursor = found;
    }
    if (groupIdx.length !== 5) continue;
    groupIdx.forEach(j => (used[j] = 1));

    const lineYs = groupIdx.map(j => bands[j].center);
    const sysGaps: number[] = [];
    for (let k = 1; k < 5; k++) sysGaps.push(lineYs[k] - lineYs[k - 1]);
    sysGaps.sort((a, b) => a - b);
    const sysSpace = (sysGaps[1] + sysGaps[2]) / 2; // median of 4 gaps
    const thickness = Math.max(
      1,
      Math.round(groupIdx.reduce((s, j) => s + (bands[j].yBottom - bands[j].yTop + 1), 0) / 5),
    );
    const left = Math.min(...groupIdx.map(j => bands[j].minX));
    const right = Math.max(...groupIdx.map(j => bands[j].maxX));

    systems.push({
      index: systems.length + 1,
      lineYs,
      space: sysSpace,
      lineThickness: thickness,
      bandTop: lineYs[0] - sysSpace * 4.5,
      bandBottom: lineYs[4] + sysSpace * 4.5,
      left,
      right,
    });
  }

  return { width: bmp.width, height: bmp.height, systems };
}
