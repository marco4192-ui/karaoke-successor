import { PITCH_DRAG_HYSTERESIS, PITCH_DRAG_HOME_ROWS } from './timeline-types';

/**
 * R14: map a continuous vertical mouse offset (in pitch rows, positive = up)
 * to a semitone delta with hysteresis + a sticky home band.
 *
 * - Level 0 (original pitch) is double-sticky: it takes ±PITCH_DRAG_HOME_ROWS
 *   rows to LEAVE it, but coming back it is caught at ±(HOME − 0.5) rows —
 *   which makes returning to the original pitch easy and reliable (user
 *   request 1: the note used to "jump over" its original position).
 * - Non-zero levels step at k±0.5 rows ± hysteresis, so the pitch never
 *   flickers between two adjacent semitones at a boundary.
 * - Large jumps (fast drags, coalesced mousemove events) land on the
 *   nearest step instead of inching from the last one.
 */
export function pitchDeltaWithHysteresis(rows: number, last: number): number {
  const H = PITCH_DRAG_HYSTERESIS;
  const HOME = PITCH_DRAG_HOME_ROWS;

  if (last === 0) {
    // Leaving the original pitch requires a deliberate full-row move.
    if (rows > HOME) {
      let d = 1;
      while (rows > d + 0.5 + H) d += 1;
      return d;
    }
    if (rows < -HOME) {
      let d = -1;
      while (rows < d - 0.5 - H) d -= 1;
      return d;
    }
    return 0;
  }

  // Stepping between levels (hysteresis at every boundary).
  let delta = last;
  while (rows > delta + 0.5 + H) delta += 1;
  while (rows < delta - 0.5 - H) delta -= 1;

  // Sticky home: descending back toward the start always catches 0 early.
  if (delta > 0 && rows < HOME - 0.5) delta = 0;
  if (delta < 0 && rows > -(HOME - 0.5)) delta = 0;

  return delta;
}

/** Parses a number input safely — null for empty/invalid (skip the update). */
export function parseNum(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

// ── R141: Notenlinien (staff-style note lines) ──────────────────────────────
// The note view's old per-semitone lattice was replaced by sheet-music style
// note lines: every NATURAL pitch (white key) gets a horizontal line running
// through the CENTER of its row — note blocks sit ON their line like noteheads
// on staff lines, black keys sit BETWEEN two lines as subtle darker bands.
// E–F / B–C half steps read as tightly adjacent line pairs, whole steps have
// a black-key band in the gap. These helpers are shared by the grid
// (timeline-grid.tsx) and the pitch-label gutter (timeline.tsx) so line and
// label positions can never drift apart.

/** Pitch classes of the black keys (C#, D#, F#, G#, A#). */
export const BLACK_KEY_PITCH_CLASSES: ReadonlySet<number> = new Set([1, 3, 6, 8, 10]);

/** True when the MIDI pitch is a black key (C#, D#, F#, G#, A#). */
export function isBlackKeyPitch(pitch: number): boolean {
  return BLACK_KEY_PITCH_CLASSES.has(((pitch % 12) + 12) % 12);
}

/** Letter names for the natural pitch classes (black keys → null). */
const NATURAL_LETTER_BY_CLASS: Record<number, string> = {
  0: 'C', 2: 'D', 4: 'E', 5: 'F', 7: 'G', 9: 'A', 11: 'B',
};

/** "C4"-style label for a natural MIDI pitch (C4 = MIDI 60). Null for black keys. */
export function naturalNoteLabel(pitch: number): string | null {
  const pc = ((pitch % 12) + 12) % 12;
  const letter = NATURAL_LETTER_BY_CLASS[pc];
  return letter ? `${letter}${Math.floor(pitch / 12) - 1}` : null;
}

/**
 * Y position (px) of the note line of `pitch`: the CENTER of its row
 * (`maxPitch` may be fractional — pass the exact lane bound the grid uses,
 * so labels and grid lines stay pixel-identical).
 */
export function pitchLineCenterY(maxPitch: number, pitch: number, pitchHeight: number): number {
  return (maxPitch - pitch) * pitchHeight + pitchHeight / 2;
}
