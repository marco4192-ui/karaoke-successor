/**
 * Shared lyric timing helpers (R117).
 *
 * Used by SinglePlayerLyrics, LyricLineDisplay and their React.memo
 * comparators to decide — with a handful of integer compares — whether a
 * time change (prev → next) actually changes ANYTHING visual:
 *
 *  - Which line is current (active or upcoming-fly phase)
 *  - The per-note karaoke fill states inside that line
 *    (isSung = t >= note end, isActive = start <= t < end)
 *
 * WHY: every game loop throttles its React time state to 25 ms. The bottom
 * lyric card (card + flying pointer + full per-syllable span tree) used to
 * re-render at that tick rate for the WHOLE song — and the fly window
 * (preview phase before each line) layered pointer layout/paint churn on
 * top, which is exactly when the user perceived the note-flow stutter
 * ("Stocken kurz bevor die Noten die Gesangslinie treffen").
 *
 * With these helpers the components re-render ONLY when a visual boundary
 * is actually crossed (line change, fly-phase flip, syllable flip) — the
 * optimal cadence with zero quality loss — while the flying pointer itself
 * moved to a compositor-friendly direct-DOM rAF loop at full 60 fps
 * (smoother than the previous 25 ms-quantized React animation).
 */

import type { LyricLine } from '@/types/game';

/** Phase of the lyric display at a given song time. */
export interface LyricPhase {
  line: LyricLine | null;
  /** True while the line is the UPCOMING line inside the preview window
   *  (flying pointer phase, before its startTime is reached). */
  flying: boolean;
}

const NO_PHASE: LyricPhase = { line: null, flying: false };

/**
 * Find the lyric phase at time t: the active line, else the next upcoming
 * line inside the preview window (fly phase), else nothing. Mirrors the
 * original SinglePlayerLyrics lookup logic exactly.
 */
export function findLyricPhase(
  lines: readonly LyricLine[],
  t: number,
  previewTime: number,
): LyricPhase {
  // Active line (being sung)
  for (const line of lines) {
    if (t >= line.startTime && t <= line.endTime) return { line, flying: false };
  }
  // Upcoming line within the preview window (flying pointer phase)
  for (const line of lines) {
    if (t >= line.startTime - previewTime && t < line.startTime) return { line, flying: true };
  }
  return NO_PHASE;
}

/**
 * Compact visual-state signature of a line's notes at time t.
 *
 * The rendered per-note visuals (isSung / isActive drives every style in
 * LyricLineDisplay) are fully determined by:
 *  - k = number of notes with endTime <= t (the sung prefix count)
 *  - a = index of the active note (first note with start <= t < end), or -1
 *
 * Two times with the same signature paint the line IDENTICALLY → no
 * re-render needed. Encoded as a single number: k * 4096 + (a + 1).
 * (a + 1 ∈ [0, line length + 1); lines have far fewer than 4095 notes.)
 */
export function lineFillStateAt(
  notes: ReadonlyArray<{ startTime: number; duration: number }>,
  t: number,
): number {
  let k = 0;
  let a = -1;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (t >= n.startTime + n.duration) {
      k++;
    } else if (a === -1 && t >= n.startTime) {
      a = i;
    }
  }
  return k * 4096 + (a + 1);
}

/**
 * True when the time move from t1 to t2 crosses any visual boundary of the
 * line's notes (a syllable flips between upcoming/active/sung). Returns
 * false when both times paint the line identically.
 */
export function lyricFillStateChanged(
  notes: ReadonlyArray<{ startTime: number; duration: number }>,
  t1: number,
  t2: number,
): boolean {
  return lineFillStateAt(notes, t1) !== lineFillStateAt(notes, t2);
}

/** Ease-in-out quad — the original flying pointer easing (size/glow ramp). */
export function easeInOutQuad(p: number): number {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}
