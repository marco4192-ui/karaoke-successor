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
