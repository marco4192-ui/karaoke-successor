import type React from 'react';
import type { Note, Song, NoteType } from '@/types/game';

/**
 * History mode for note updates:
 * - 'push'   → update state AND push a history entry (discrete actions)
 * - 'live'   → update state only, mark dirty (dragging, slider, typing)
 * - 'commit' → push a history entry from the current state (drag release, blur)
 * - 'replace' → push overwriting the top entry (tap-mode: create + duration = one step)
 */
export type NoteHistoryMode = 'push' | 'live' | 'commit' | 'replace';

// Visible pitch range per lane (2 octaves = 24 semitones).
// R9 (user request 1.1): was 3 octaves/36 semitones — the per-semitone lane
// rows were so flat that the note bars looked thin. Halving the visible
// range makes each row ~50% taller → note bars ≥50% thicker. The pitch
// ladder auto-centers on the notes' median and Shift+wheel scrolls, so
// notes outside the window stay reachable.
const VISIBLE_OCTAVES = 2;
export const VISIBLE_PITCH_RANGE = VISIBLE_OCTAVES * 12;
// Split-view lanes (duet) show 16 semitones each — ~50% thicker note bars
// than the old 24-semitave lanes; trio/quartet lanes show 10 semitones.
export const SPLIT_PITCH_RANGE = 16;
export const SPLIT_PITCH_RANGE_MULTI = 10;

export interface TimelineProps {
  song: Song;
  currentTime: number;
  isPlaying: boolean;
  selectedNoteId?: string;
  /** Multi-selection set (YASS-style Ctrl+Click) */
  selectedNoteIds?: Set<string>;
  /** Beat snapping enabled (magnet) */
  snapEnabled?: boolean;
  onToggleSnap?: () => void;
  playbackRate?: number;
  onPlaybackRateChange?: (_rate: number) => void;
  onTimeChange: (_time: number) => void;
  onPlayPause: () => void;
  onNoteSelect: (_noteId: string | undefined) => void;
  /** Ctrl+Click on a note — toggle it in the multi-selection */
  onNoteCtrlToggle: (_noteId: string) => void;
  onNoteUpdate: (_noteId: string, _updates: Partial<Note>, _mode?: NoteHistoryMode) => void;
  /** Batch move (group drag / move-all drag): absolute partial updates for MANY
   *  notes derived from the gesture's start snapshots. One history entry per
   *  gesture (live frames + commit on release). */
  onNotesBatchMove: (_updates: Record<string, Partial<Note>>, _mode?: NoteHistoryMode) => void;
  /** Lasso/rubber-band selection finished — ids of all notes intersecting the
   *  marquee rectangle. `additive` = union with the existing selection. */
  onMarqueeSelect: (_ids: string[], _additive: boolean) => void;
  /** Select ALL notes of the lyric line (verse/row) the note belongs to. */
  onSelectLineOfNote: (_noteId: string) => void;
  /** Push the accumulated live changes as one history entry (drag release etc.) */
  onCommitHistory: () => void;
  onNoteAdd: (_startTime: number, _pitch: number) => void;
  onLyricChange: (_noteId: string, _newLyric: string, _mode?: NoteHistoryMode) => void;
  /** Jump command from the lyrics panel (left sidebar): double-click on a
   *  word scrolls/centers the timeline on that note. `nonce` makes repeated
   *  jumps to the SAME note retrigger (new object identity alone is not
   *  enough when parents memoize the command). */
  noteJumpCommand?: { noteId: string; nonce: number } | null;
  /** MIDI/KAR comparison overlay (3.5): non-interactive reference notes drawn in
   *  the note lanes (beat grid of the CURRENT song — the song is never changed). */
  comparisonNotes?: Array<{ beat: number; lengthBeats: number; pitch: number }> | null;
  /** Remove the comparison reference entirely (✕ in the legend chip). */
  onClearComparison?: () => void;
}

// Left gutter width for the pitch labels (must match ml-8 / w-8 usage below)
export const LEFT_GUTTER = 32;
// Max time gap between two tap notes before a new lyric line starts
export const TAP_LINE_GAP_MS = 1400;

// ── Zoom: presets from 5% up to 1000% ──
// R14 (user request 3): 500% is the new 100% — basePixelsPerSecond was
// raised 100 → 500 so the DEFAULT zoom (1 = "100%") shows the detail level
// the old 500% had. MIN_ZOOM went 0.25 → 0.05 so the overview range (whole
// song visible) is preserved: 5% × 500px/s = 25px/s = exactly the old 25%.
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 10;
export const ZOOM_PRESETS = [0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];

// ── R14 note-drag feel (user requests 1 + 2) ──
/** Hysteresis margin (in pitch rows) for stepping between semitone levels
 *  during a vertical note drag. Prevents flicker right at a row boundary. */
export const PITCH_DRAG_HYSTERESIS = 0.25;
/** Half-width (in pitch rows) of the sticky "home" band around the note's
 *  ORIGINAL pitch: leaving it needs a deliberate full-row move, and any
 *  return drag catches it as soon as the mouse is within half a row of the
 *  grab point — so the original position can no longer be "jumped over". */
export const PITCH_DRAG_HOME_ROWS = 1.0;
/** Mouse pixels before the drag axis is decided (dominant direction wins). */
export const DRAG_AXIS_DEADZONE_PX = 4;
/** A drag stays on its locked axis until the mouse moves this many pitch
 *  rows on the OTHER axis — then both axes unlock (legacy 2D behaviour). */
export const DRAG_AXIS_ESCAPE_ROWS = 2.5;

/** All five note types with their TXT chars, for the DropUp menu. */
export const NOTE_TYPE_OPTIONS: Array<{ value: NoteType; char: string; }> = [
  { value: 'normal', char: ':' },
  { value: 'golden', char: '*' },
  { value: 'freestyle', char: 'F' },
  { value: 'rap', char: 'R' },
  { value: 'rapGolden', char: 'G' },
];

/** Rubber-band (lasso) selection: mouse pixels before the marquee activates.
 *  Below this, a press+release counts as a plain click (deselect / add note). */
export const MARQUEE_THRESHOLD_PX = 4;

/** Shape of the marquee selection gesture (coordinates are content-space:
 *  x relative to the pitch gutter's right edge, y relative to the lanes area). */
export interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  /** Ctrl/Cmd held on mousedown → union with the existing selection. */
  additive: boolean;
  /** True once the threshold was exceeded (visible + selecting). */
  active: boolean;
}

/** One renderable pitch lane (combined mode = a single lane over all notes). */
export interface PitchLane {
  key: string;
  /** Badge label shown at the lane's left edge (split view: "P1"/"P2"). */
  badge?: string;
  badgeClass?: string;
  notes: Note[];
  /** Top offset of the lane INSIDE the notes area, in px. */
  topOffset: number;
  height: number;
  minPitch: number;
  maxPitch: number;
  pitchHeight: number;
}

/** Note-drag gesture state. `originals` captures immutable snapshots of every
 *  moved note at gesture start: 1 entry = single-note drag, N entries = group
 *  drag (multi-selection or whole lyric line), ALL notes = move-all drag
 *  (Alt+Drag, horizontal only). Each mousemove frame derives absolute updates
 *  from these snapshots, so the gesture is fully described and net-zero
 *  gestures create no phantom history entries. */
export interface NoteDragState {
  startX: number;
  startY: number;
  type: 'move' | 'resize-left' | 'resize-right';
  /** Dragged note (primary; also the pitch-axis reference lane owner). */
  primaryId: string;
  /** Immutable start snapshots of every note moved by this gesture. */
  originals: Map<string, Note>;
  /** Pitch height of the lane the gesture started in (vertical → semitones). */
  pitchHeight: number;
  moved: boolean;
  /** R14 axis intent — locks the drag to the dominant axis until a
   *  deliberate escape (see DRAG_AXIS_* in this module). */
  axis: 'undecided' | 'horizontal' | 'vertical' | 'free';
  /** Last applied pitch delta (semitones) — hysteresis anchor. */
  lastPitchDelta: number;
  /** Move-ALL drag (Alt+Drag): every note, horizontal only, uniform delta. */
  moveAll: boolean;
  /** Move-all anchor: earliest original startTime (uniform-shift reference). */
  anchorStart: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Leaf component prop contracts — the implementations live in the sibling
// modules (note-details.tsx, pitch-minimap.tsx, timeline-grid.tsx). The leaves
// are pure: everything their JSX and handlers use arrives via these props.
// ─────────────────────────────────────────────────────────────────────────────

/** Props of DetailChip (note-details.tsx) — one compact stat (label + value). */
export interface DetailChipProps {
  label: string;
  value: React.ReactNode;
  testId?: string;
  title?: string;
}

/** Props of NoteDetailsInputs (note-details.tsx) — the primary editing surface
 *  for the selected note in the details band. */
export interface NoteDetailsInputsProps {
  note: Note;
  beat: number;
  lineIndex: number;
  onNoteUpdate: (_noteId: string, _updates: Partial<Note>, _mode?: NoteHistoryMode) => void;
  onLyricChange: (_noteId: string, _newLyric: string, _mode?: NoteHistoryMode) => void;
  onCommitHistory: () => void;
}

export interface PitchMinimapProps {
  notes: Note[];
  totalDuration: number;
  width: number;
  height: number;
  pixelsPerSecond: number;
  scrollOffset: number;
  viewportWidth: number;
  currentTime: number;
  /** Seek + (optionally) center the timeline viewport on the position. */
  onScrub: (_timeMs: number, _centerViewport: boolean) => void;
}

/** Props of TimelineGrid (timeline-grid.tsx) — the background beat/pitch grid. */
export interface TimelineGridProps {
  viewportWidth: number;
  pixelsPerSecond: number;
  scrollOffset: number;
  bpm: number;
  gap: number;
  minPitch: number;
  maxPitch: number;
  pitchHeight: number;
}
