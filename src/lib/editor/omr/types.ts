// ─────────────────────────────────────────────────────────────────────────────
// Deterministic (non-AI) sheet music recognition — shared types.
//
// The pipeline works on a BINARIZED bitmap (1 = ink) in three stages:
//   1. binarize.ts      — ImageData → binary bitmap (Otsu threshold)
//   2. staff-detect.ts  — horizontal projection → 5-line staff systems
//   3. notes-detect.ts  — staff line removal + morphological notehead
//                         detection + stems/flags/beams/dots → pitch + beats
//
// Everything is pure math on pixel data — no model, no network, no AI.
// The user drives the ambiguous decisions (which systems, start point,
// clef, key signature) in the sheet-music dialog wizard.
// ─────────────────────────────────────────────────────────────────────────────

/** Binary bitmap: 1 = ink (dark), 0 = paper. Row-major, index y*width+x. */
export interface BinaryBitmap {
  data: Uint8Array;
  width: number;
  height: number;
}

/** One detected 5-line staff system ("Notensystem"), top to bottom. */
export interface StaffSystem {
  /** 1-based index in reading order (top to bottom on the page). */
  index: number;
  /** Y centers of the 5 staff lines, top to bottom (px). */
  lineYs: number[];
  /** Staff space = distance between two lines (px). */
  space: number;
  /** Staff line thickness estimate (px) — used for line removal. */
  lineThickness: number;
  /** Clickable band with ledger room: a few spaces above/below the staff. */
  bandTop: number;
  bandBottom: number;
  /** Horizontal extent of the system (min/max x of the line ink). */
  left: number;
  right: number;
}

/** Clef the user picked for the selected staves. */
export type ClefKind = 'treble' | 'bass' | 'alto' | 'tenor';

/** One recognized note (deterministic OMR result). */
export interface OmrNote {
  /** MIDI pitch 0-127 (clamped). */
  midi: number;
  /** Duration in quarter-note beats (0.25 .. 6). */
  beats: number;
  /** Head center (px, working-image coordinates) — for the overlay dots. */
  x: number;
  y: number;
  /** 0-based index into RecognizeOptions.systems (reading order). */
  systemOffset: number;
  filled: boolean;
  hasStem: boolean;
  /** 0 = none, 1 = eighth (flag/beam), 2 = sixteenth (two flags/beams). */
  flagOrBeamCount: number;
  dotted: boolean;
  /** Heuristics were unsure — the user should double-check this note. */
  lowConfidence: boolean;
}

export interface RecognizeOptions {
  /** Selected staff systems in reading order (the ones to import). */
  systems: StaffSystem[];
  /** FIRST system: recognize only notes right of this x (null = all). */
  startX?: number | null;
  /** LAST system: recognize only notes left of this x (null = all). */
  endX?: number | null;
  /** Clef for the y-position → pitch mapping. */
  clef: ClefKind;
  /** Key signature: +1..+7 = sharps, -1..-7 = flats, 0 = C major / A minor. */
  keySignature: number;
}

export interface RecognizeResult {
  /** Recognized notes in reading order (chord shadows NOT included). */
  notes: OmrNote[];
  /** Heads skipped in chords (the lower voices of a chord). */
  chordShadows: Array<{ x: number; y: number }>;
  /** Heads dropped by filters (text rows, clef zone, fill rejection). */
  droppedCount: number;
  /** Median staff space of the selected systems (px). */
  space: number;
}

/** Sheet-level analysis: all staff systems found on the working image. */
export interface SheetAnalysis {
  width: number;
  height: number;
  systems: StaffSystem[];
}
