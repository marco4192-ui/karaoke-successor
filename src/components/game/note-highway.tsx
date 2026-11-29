'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { Note, LyricLine } from '@/types/game';
import { getNoteDisplayStyleClasses, getMultiPlayerNoteOverlay, PitchStats, NoteRenderMode } from '@/lib/game/note-utils';
import { useTranslation } from '@/lib/i18n/translations';
import { readGameClockTime } from '@/lib/game/game-clock';

// ===================== HELPERS =====================

/** Convert a hex color to an rgba string with the given alpha (0-1). */
function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ===================== TYPES =====================

/** Horizontal span (in % of the highway) a note can travel past the left
 *  border before being culled — mirrors NoteBlock's cull check. */
const NOTE_WIDTH_EXTRA = 20;

/** Registry callback: NoteBlock reports its mounted DOM element (or null on
 *  unmount) so NoteHighway's rAF loop can move it WITHOUT React re-renders. */
export type RegisterNoteEntry = (
  key: string,
  el: HTMLDivElement | null,
  note: NoteWithLine,
) => void;

export interface NoteWithLine extends Note {
  lineIndex: number;
  line: LyricLine;
}

/** One player lane for the multi-player strips rendering (Medley Contest). */
export interface NotePlayerStrip {
  id: string;
  /** The player's SINGLE base color — one color per player, no quality palette. */
  color: string;
  /** That player's per-note performance samples (noteKey → samples). */
  performance: Map<string, Array<{ time: number; accuracy: number; hit: boolean; sungPitch?: number | null }>>;
}

export interface NoteHighwayProps {
  visibleNotes: NoteWithLine[];
  currentTime: number;
  pitchStats: PitchStats;
  notePerformance?: Map<string, Array<{ time: number; accuracy: number; hit: boolean; sungPitch?: number | null; playerColor?: string }>>;
  singLinePosition?: number;
  noteWindow?: number;
  playerColor?: string;
  /** Optional per-singer note tint (Medley): pre-colors the unsung note track in the singer's color */
  noteTint?: string;
  /** Multi-player strips (Medley): with ≥2 entries each note bar renders N stacked per-player strips */
  playerStrips?: NotePlayerStrip[];
  /** Player names for the strips legend (first names, tiny dots) */
  playerNames?: Array<{ id: string; name: string }>;
  showPlayerLabel?: boolean;
  playerName?: string;
  playerNumber?: number;
  visibleTop?: number;
  visibleRange?: number;
  className?: string;
  isBlindSection?: boolean;
  /**
   * Force the LEGACY note rendering (profile-based quality colours, ghost
   * bars). Reserved for modes that still encode pitch info.
   */
  legacyNoteStyle?: boolean;
  /**
   * FLAT note rendering (Battle Royale): notes fill with ONE uniform
   * colour as the sing line passes them — no pitch data visualised, no
   * samples needed (cheapest pipeline). Mutually exclusive with
   * legacyNoteStyle (flat wins when both are set).
   */
  flatNoteFill?: string;
}

// ===================== SUB-COMPONENTS =====================

/** Shared empty samples array for flat mode (stable reference). */
const EMPTY_PERF_SAMPLES: Array<{ time: number; accuracy: number; hit: boolean; sungPitch?: number | null }> = [];

const PitchGrid = React.memo(function PitchGrid({ count = 7, playerColor = '#22d3d3ee' }: { count?: number; playerColor?: string }) {
  const borderColor = withAlpha(playerColor, 0.1);
  return (
    <div className="absolute inset-0 pointer-events-none">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="absolute w-full border-t"
          style={{ top: count <= 1 ? '50%' : `${(i / (count - 1)) * 100}%`, borderColor }}
        />
      ))}
    </div>
  );
});

const SingLine = React.memo(function SingLine({
  position,
  playerColor = '#22d3d3ee',
}: {
  position: number;
  playerColor?: string;
}) {
  return (
    <div
      className="absolute top-0 bottom-0 z-20 w-1 shadow-lg"
      style={{
        left: `${position}%`,
        background: `linear-gradient(to bottom, transparent, ${playerColor}, transparent)`,
        boxShadow: `0 0 8px ${withAlpha(playerColor, 0.5)}`,
      }}
    >
      <div
        className="absolute -left-1 top-0 bottom-0 w-0.5"
        style={{ backgroundColor: withAlpha(playerColor, 0.3) }}
      />
    </div>
  );
});

/**
 * R116 memo comparator — NoteBlock re-renders ONLY when its visual output
 * actually changed. The 25 ms-gated parent renders (~40 fps) used to run
 * the FULL getNoteDisplayStyleClasses pipeline (segment mapping, ghost-bar
 * scan, laser state) for EVERY visible note on EVERY frame — the main
 * render-load driver across all modes and a big contributor to the hitch
 * at PTM player switches.
 *
 * Time-driven visuals (fill fraction, active glow, past opacity, live
 * samples) advance at segment granularity (≥ 50 ms per segment) — a 40 ms
 * time bucket is visually indistinguishable from the old 25 ms gate while
 * cutting NoteBlock reconciliation work by ~40%. The horizontal MOTION is
 * no longer React-driven at all (direct-DOM position loop in NoteHighway).
 *
 * R120 (user report: "immer noch viel Stocken", Shift+F9 shows all JS spans
 * ≤ 2 ms → the hitch time lives in React re-renders + style/layout/paint,
 * not in the loops): the 40 ms bucket flip used to re-render EVERY visible
 * note (~20-30 per line), each running the full segment/ghost/laser
 * pipeline + React diffing ~15 segment divs + allocating dozens of arrays
 * → hundreds of pipeline runs per second + constant GC pressure. But a
 * note's rendered tree is TIME-STATIC outside its "engaged" span:
 *  - before startTime: no fill, no samples (scoring samples only active
n *    notes — see sampleVisualTicks), no glow, no ghosts → byte-identical
 *  - after endTime + 600 ms: past-opacity fade (400 ms) and the one-shot
 *    seal-complete flash (500 ms) are finished; samples stopped growing
 *    the moment the note ended → byte-identical
 * So bucket flips now re-render ONLY the 1-3 engaged notes. Backward time
 * jumps (practice-mode seek) always re-render to un-stale past/present
 * state; forward jumps re-render on the next bucket flip they cross.
 *
 * R121 (user report: "nicht mehr alle Noten eingeflogen — erschienen erst
 * mit der Wertung"): the unreached-skip had a fatal interaction with the
 * right-edge cull in the render body. The note list (visibleNotes) is
 * admitted with the FRESH game-clock time (written every rAF by the game
 * loops), but the cull computed its x position from the 25 ms-gated React
 * `currentTime` prop. Any render that ran after a newer rAF frame had
 * admitted a note at the 4 s window edge therefore computed x slightly
 * ABOVE 120 and committed a CULLED (null) tree — and this comparator then
 * correctly skipped every further render of the "time-static" unreached
 * note, freezing the null commit until the sing line reached it: the note
 * popped in "with the rating" instead of flying in. Two fixes:
 *  (a) the cull now uses the same fresh game clock as the admission
 *      (see the cull comment in the render body) — an admitted note can
 *      never be right-culled at mount;
 *  (b) large forward time jumps (> 500 ms — practice seeks, segment
 *      switches) always re-render, so no seek can strand a note in a
 *      stale null commit either.
 */
function areNoteBlockPropsEqual(
  prev: {
    note: NoteWithLine;
    currentTime: number;
    pitchStats: PitchStats;
    singLinePosition: number;
    noteWindow: number;
    visibleTop: number;
    visibleRange: number;
    noteWidthExtra?: number;
    playerColor?: string;
    noteTint?: string;
    notePerformance?: Map<string, Array<{ time: number; accuracy: number; hit: boolean; sungPitch?: number | null; playerColor?: string }>>;
    playerStrips?: NotePlayerStrip[];
    renderMode: NoteRenderMode;
    flatFill?: string;
    registerEntry: RegisterNoteEntry;
  },
  next: typeof prev,
): boolean {
  if (
    prev.note !== next.note ||
    prev.pitchStats !== next.pitchStats ||
    prev.notePerformance !== next.notePerformance ||
    prev.playerStrips !== next.playerStrips ||
    prev.playerColor !== next.playerColor ||
    prev.noteTint !== next.noteTint ||
    prev.renderMode !== next.renderMode ||
    prev.flatFill !== next.flatFill ||
    prev.singLinePosition !== next.singLinePosition ||
    prev.noteWindow !== next.noteWindow ||
    prev.visibleTop !== next.visibleTop ||
    prev.visibleRange !== next.visibleRange ||
    prev.noteWidthExtra !== next.noteWidthExtra ||
    prev.registerEntry !== next.registerEntry
  ) {
    return false;
  }
  // notePerformance/playerStrips are mutated IN PLACE — the time-bucket
  // change is the re-read trigger for fresh samples (the same role the
  // 25 ms gate played before).
  const t1 = prev.currentTime;
  const t2 = next.currentTime;
  if (Math.floor(t1 / 40) === Math.floor(t2 / 40)) return true;
  // Bucket flipped — render only when the note's visuals actually move:
  if (t2 < t1) return false; // backward jump (practice seek) — always refresh
  // R121: large FORWARD jumps (practice seek, segment time-base switches)
  // refresh every note as well — after a seek a note can sit in the list
  // with a stale culled (null) commit that the unreached-skip below would
  // otherwise keep frozen until it becomes engaged. Natural renders are
  // 25-40 ms apart; anything > 500 ms apart is a seek (or a long stall
  // whose catch-up render is cheap anyway).
  if (t2 - t1 > 500) return false;
  const start = next.note.startTime;
  if (t2 < start) return true; // still fully unreached → static tree
  const tail = start + next.note.duration + 600; // past-fade + seal tail done
  if (t1 >= tail && t2 >= tail) return true; // long past → static tree
  return false; // engaged (active or recently passed) → render
}

const NoteBlock = React.memo(function NoteBlock({
  note,
  currentTime,
  pitchStats,
  singLinePosition,
  noteWindow,
  visibleTop,
  visibleRange,
  noteWidthExtra = 20,
  playerColor = '#22d3d3ee',
  noteTint,
  notePerformance,
  playerStrips,
  renderMode,
  flatFill,
  registerEntry,
}: {
  note: NoteWithLine;
  currentTime: number;
  pitchStats: PitchStats;
  singLinePosition: number;
  noteWindow: number;
  visibleTop: number;
  visibleRange: number;
  noteWidthExtra?: number;
  playerColor?: string;
  /** Optional per-singer note tint (Medley): unsung track in the singer's color */
  noteTint?: string;
  notePerformance?: Map<string, Array<{ time: number; accuracy: number; hit: boolean; sungPitch?: number | null; playerColor?: string }>>;
  /** Multi-player strips (Medley): ≥2 entries → per-player strip rendering */
  playerStrips?: NotePlayerStrip[];
  renderMode: NoteRenderMode;
  /** Flat mode fill colour */
  flatFill?: string;
  /** Registry for the direct-DOM position loop (stable identity per highway) */
  registerEntry: RegisterNoteEntry;
}) {
  const noteEnd = note.startTime + note.duration;
  const isActive = currentTime >= note.startTime && currentTime <= noteEnd;
  const isPast = currentTime > noteEnd;

  // R121: the cull position is computed from the FRESH game clock, not the
  // 25 ms-gated React `currentTime` prop. The note list is admitted by the
  // game loops with the fresh clock value every rAF frame; a render that
  // runs after a newer rAF frame (very common — React renders as a task
  // between frames, and score/player store writes trigger renders at any
  // time) saw a just-admitted note at the 4 s window edge compute x > 120
  // from the older prop time and commit a CULLED (null) tree, which the
  // R120 comparator then froze until the note became engaged — notes
  // "appeared with the rating" instead of flying in. The fresh clock is
  // always ≥ the admission time (never behind the list), so an admitted
  // note computes x ≤ 120 and mounts. When no live game loop drives the
  // clock (paused game, preview) it falls back to the prop — the exact
  // pre-R121 behaviour.
  const cullTime = readGameClockTime(currentTime);
  const cullDistance = ((note.startTime - cullTime) / noteWindow) * (100 - singLinePosition + noteWidthExtra);
  const x = Math.round((singLinePosition + cullDistance) * 100) / 100;

  // Stable identity across renders (note object + registerEntry are stable):
  // React would otherwise detach/re-attach the ref on every re-render.
  const noteKey = note.id || `note-${note.startTime}`;
  const registerRef = useCallback(
    (el: HTMLDivElement | null) => {
      // R119 — diagnostics: note DOM mounts/unmounts (bursts land exactly
      // when the next line's notes enter the 4 s window — the fly-pointer
      // phase — and are prime hitch suspects in the Shift+F9 report).
      perfDiag.mark(el !== null ? 'notenMount' : 'notenAbbau');
      registerEntry(noteKey, el, note);
    },
    [registerEntry, noteKey, note],
  );

  const pr = pitchStats.pitchRange || 1;
  const pitchY = Math.round((visibleTop + visibleRange - ((note.pitch - pitchStats.minPitch) / pr) * visibleRange) * 100) / 100;

  const noteWidthPercent = Math.round(((note.duration / noteWindow) * (100 - singLinePosition + noteWidthExtra)) * 100) / 100;

  // Singstar-style fill fraction: how much of the note the singline
  // has already passed.  0 = not started, 1 = fully passed.
  const fillFraction = note.duration > 0
    ? Math.max(0, Math.min(1, (currentTime - note.startTime) / note.duration))
    : 1;

  // ── Multi-player strips mode (Medley): N stacked per-player strips ──
  // The bar grows with the player count and every strip renders in ONE
  // single color per player (see getMultiPlayerNoteOverlay).
  const stripsMode = !!playerStrips && playerStrips.length >= 2;
  const noteHeight = stripsMode && playerStrips
    ? Math.min(34, Math.max(24, playerStrips.length * 8))
    : 24;

  // Cull notes whose right edge has exited the left screen boundary.
  // R121: the right boundary is widened 120 → 125 — the window edge itself
  // sits at exactly x = 120 (singLine + span), so the old boundary offered
  // ZERO tolerance for the clock-fallback path (paused game: prop time can
  // lag the admission by up to one 25 ms store gate ≈ 0.6 % x). Everything
  // between 100 % and 125 % is clipped by the container's overflow:hidden
  // anyway, so the margin is visually free while making a mount-cull
  // impossible in every path.
  if (x > 125 || x + noteWidthPercent < -30) return null;

  const containerHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

  const stripsResult = stripsMode && playerStrips
    ? getMultiPlayerNoteOverlay(
        playerStrips.map(p => ({
          id: p.id,
          color: p.color,
          samples: p.performance.get(note.id || `note-${note.startTime}`) || [],
        })),
        note.startTime,
        note.duration,
        fillFraction,
        note.isGolden || false,
        note.isBonus || false,
        note.pitch,
        pitchStats,
        visibleTop,
        visibleRange,
        containerHeight,
      )
    : null;

  // Flat mode needs neither accuracy nor samples — skip the lookups.
  const isFlat = renderMode === 'flat';

  const getNoteAccuracy = (): number => {
    if (!notePerformance) return 0;
    const noteId = note.id || `note-${note.startTime}`;
    const samples = notePerformance.get(noteId) || [];
    if (samples.length === 0) return 0;
    return samples.reduce((sum, s) => sum + s.accuracy, 0) / samples.length;
  };

  const accuracy = isFlat ? 0 : getNoteAccuracy();

  const notePerfSamples = isFlat
    ? EMPTY_PERF_SAMPLES
    : notePerformance
      ? (notePerformance.get(note.id || `note-${note.startTime}`) || [])
      : [];

  const glowColor = withAlpha(playerColor, 0.8);

  // Strips mode: neutral container (no playerTint), the returned hitGlow
  // lights the container while the note is active.
  const hitGlow = stripsResult?.hitGlow ?? null;
  const hitGlowShadow = hitGlow
    ? (hitGlow.startsWith('#') ? `0 0 15px ${withAlpha(hitGlow, 0.8)}` : `0 0 15px ${hitGlow}`)
    : null;

  const displayStyle = stripsResult
    ? {
        additionalClasses: 'overflow-visible',
        inlineStyle: {
          backgroundImage: 'linear-gradient(135deg, rgba(255, 255, 255, 0.06) 0%, rgba(120, 160, 200, 0.04) 100%)',
          backgroundColor: 'rgba(100, 130, 160, 0.08)',
          border: '1.5px solid rgba(255, 255, 255, 0.16)',
          // R120: the drop-shadow filter is replaced by an equivalent extra
          // box-shadow — a filter forces the WHOLE note (all segments, laser,
          // ghosts) into a filtered group whose shadow re-renders on every
          // internal repaint; a static box-shadow paints once per style change.
          boxShadow: isActive && hitGlowShadow
            ? hitGlowShadow
            : 'inset 0 2px 0 rgba(255,255,255,0.12), inset 0 -2px 0 rgba(0,0,0,0.18), 0 2px 4px rgba(0,0,0,0.2), 0 1px 2px rgba(0,0,0,0.22)',
        } as React.CSSProperties,
        overlayElement: stripsResult.overlayElement,
        pastOpacity: 0.75,
      }
    : getNoteDisplayStyleClasses(
        'tick-fill-singstar',
        accuracy,
        note.isGolden || false,
        note.isFreestyle || note.isBonus || false,
        notePerfSamples,
        note.pitch,
        pitchStats,
        visibleTop,
        visibleRange,
        fillFraction,
        note.startTime,
        note.duration,
        containerHeight,
        noteTint,
        renderMode,
        flatFill,
        note.isRap || false,
      );

  return (
    <div
      // R116/R120: the horizontal position is written by NoteHighway's
      // direct-DOM rAF loop at full display refresh rate via `transform`
      // (translateX — compositor-only, no layout, no paint) — React never
      // manages `transform`, so re-renders can never quantize or reset the
      // note motion. `left` stays a constant 0; `top`/`width` are static
      // per note. will-change is scoped to `transform` ONLY: that is the
      // one property the rAF loop mutates 60×/s, and the hint guarantees
      // the note lives on its own compositor layer, so per-frame motion
      // costs ZERO main-thread style/layout/paint work (the old hint
      // included 'left/top/width' — layout properties the hint can't help,
      // while the per-frame `left` writes forced style recalc + layout for
      // every visible note on every frame).
      ref={registerRef}
      className={`absolute ${displayStyle.additionalClasses}`}
      style={{
        left: 0,
        top: `${pitchY}%`,
        width: `${noteWidthPercent}%`,
        height: `${noteHeight}px`,
        willChange: 'transform',
        // R120: opacity fade is compositor-friendly; the old 200 ms
        // box-shadow transition repainted the full note bar (incl. its
        // glow blur) on ~12 consecutive frames at every activation —
        // the glow now switches instantly (single paint).
        transition: 'opacity 400ms ease-out',
        boxShadow: isActive ? `0 0 15px ${glowColor}` : 'none',
        opacity: isPast ? (displayStyle.pastOpacity ?? (accuracy > 0.3 ? 0.8 : 0.3)) : 1,
        ...displayStyle.inlineStyle,
      }}
    >
      {displayStyle.overlayElement}
    </div>
  );
}, areNoteBlockPropsEqual);

const PlayerLabel = React.memo(function PlayerLabel({
  playerName,
  playerNumber,
  playerColor = '#22d3d3ee',
}: {
  playerName: string;
  playerNumber: number;
  playerColor?: string;
}) {
  return (
    <div className="absolute top-20 left-4 z-20 bg-black/50 backdrop-blur-sm rounded-lg px-2 py-1 border" style={{ borderColor: withAlpha(playerColor, 0.3) }}>
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white" style={{ backgroundColor: playerColor }}>
          P{playerNumber}
        </div>
        <span className="text-xs" style={{ color: withAlpha(playerColor, 0.7) }}>{playerName}</span>
      </div>
    </div>
  );
});

// ===================== MAIN COMPONENT =====================

export const NoteHighway = React.memo(function NoteHighway({
  visibleNotes,
  currentTime,
  pitchStats,
  notePerformance,
  singLinePosition = 25,
  noteWindow = 4000,
  playerColor,
  noteTint,
  playerStrips,
  playerNames,
  showPlayerLabel = false,
  playerName,
  playerNumber = 1,
  visibleTop = 8,
  visibleRange = 77,
  className = '',
  isBlindSection = false,
  legacyNoteStyle = false,
  flatNoteFill,
}: NoteHighwayProps) {
  const { t } = useTranslation();

  // ── R116/R120: direct-DOM note motion (60 fps glide without React) ──
  // The React currentTime prop updates only at the 25 ms store gate — at
  // 60 Hz refresh that quantizes onto every 2nd rAF frame, so notes visibly
  // stepped in ~33 ms jumps ("Stocken/Stottern der Noten", alle Modi). A
  // local rAF loop now moves the mounted note elements at FULL display
  // refresh rate, completely bypassing React for the horizontal motion.
  // R120: motion is written as `transform: translate(xPx, -50%)` instead of
  // `left` — a compositor-only property. The old per-frame `left` writes
  // invalidated layout for EVERY visible note on EVERY frame (style recalc
  // + layout + subsequent paint, exactly the unattributed frame time the
  // Shift+F9 report showed). With transform + will-change:transform each
  // note is its own compositor layer: per-frame motion costs no main-thread
  // rendering work at all, and internal repaints (segment burns) stay
  // contained inside the note's own layer texture.
  // The clock source is the shared game-clock singleton (written
  // UNTHROTTLED by every game loop: Standard/Duet, PTM, CPTM, Medley,
  // Battle Royale); when no live writer is present (paused game or a
  // consumer without its own loop) it falls back to the latest React
  // currentTime prop — the exact pre-R116 behaviour.
  const noteElsRef = useRef(new Map<string, { el: HTMLDivElement; note: NoteWithLine }>());
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Highway width in px — cached (ResizeObserver), read by the transform
  // math every frame WITHOUT forcing layout.
  const containerWidthRef = useRef(0);
  const lastTimeRef = useRef(currentTime);
  lastTimeRef.current = currentTime;

  // Keep the cached width in sync with the actual container size.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') {
      containerWidthRef.current = el.getBoundingClientRect().width;
      return;
    }
    containerWidthRef.current = el.getBoundingClientRect().width;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        containerWidthRef.current = entry.contentRect.width;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Position one note for song time t (percent math identical to the old
  // `left` computation — just resolved to px and written to `transform`).
  // R121: before the ResizeObserver effect has cached the container width
  // (the very first notes of a game mount DURING the commit — the ref
  // callback runs before NoteHighway's own effects), w is still 0 and the
  // px math would place every note at x=0 (left edge) for its first paint.
  // Fall back to a percent `left` + translateY(-50%) for that one paint —
  // positionally identical, needs no width. The rAF loop switches to the
  // transform path on its next frame once the width is cached.
  const positionNote = useCallback((el: HTMLDivElement, note: NoteWithLine, t: number) => {
    const span = 100 - singLinePosition + NOTE_WIDTH_EXTRA;
    const xPct = singLinePosition + ((note.startTime - t) / noteWindow) * span;
    const w = containerWidthRef.current;
    if (w > 0) {
      if (el.style.left !== '0px') el.style.left = '0px';
      el.style.transform = `translate(${((xPct / 100) * w).toFixed(2)}px, -50%)`;
    } else {
      el.style.left = `${xPct.toFixed(2)}%`;
      el.style.transform = 'translateY(-50%)';
    }
  }, [singLinePosition, noteWindow]);

  const registerEntry = useCallback<RegisterNoteEntry>((key, el, note) => {
    if (el) {
      // Position immediately on mount so the very first paint is not at
      // transform:none (the rAF loop refines it every frame afterwards).
      positionNote(el, note, readGameClockTime(lastTimeRef.current));
      noteElsRef.current.set(key, { el, note });
    } else {
      noteElsRef.current.delete(key);
    }
  }, [positionNote]);

  useEffect(() => {
    let rafId = 0;
    const moveNotes = () => {
      rafId = requestAnimationFrame(moveNotes);
      const t = readGameClockTime(lastTimeRef.current);
      for (const entry of noteElsRef.current.values()) {
        positionNote(entry.el, entry.note, t);
      }
    };
    rafId = requestAnimationFrame(moveNotes);
    return () => cancelAnimationFrame(rafId);
  }, [positionNote]);

  const effectiveColor = playerColor ?? (playerNumber === 2 ? '#ec4899' : '#22d3ee');
  const resolvedPlayerName = playerName || t('prominentScore.player1');
  const renderMode: NoteRenderMode = flatNoteFill !== undefined
    ? 'flat'
    : legacyNoteStyle ? 'legacy' : 'modern';
  const stripsActive = !!playerStrips && playerStrips.length >= 2;

  return (
    <div ref={containerRef} className={`relative w-full h-full overflow-hidden ${className}`} style={{ contain: 'content' }}>
      <div className="absolute inset-0 pointer-events-none" style={{ background: `linear-gradient(${playerNumber === 1 ? 'to bottom' : 'to top'}, ${withAlpha(effectiveColor, 0.2)}, transparent)` }} />

      <PitchGrid count={7} playerColor={effectiveColor} />
      <SingLine position={singLinePosition} playerColor={effectiveColor} />

      {/* Per-player strip legend: tiny dot + first name per player, so
          viewers know which strip belongs to whom. */}
      {stripsActive && playerStrips && (
        <div className="absolute top-20 left-4 z-10 flex items-center gap-3 pointer-events-none">
          {playerStrips.map(p => {
            const fullName = playerNames?.find(n => n.id === p.id)?.name ?? '';
            const short = fullName.trim().split(/\s+/)[0] || p.id;
            return (
              <div key={p.id} className="flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: p.color, boxShadow: `0 0 5px ${p.color}` }}
                />
                <span className="text-[10px] text-white/60 whitespace-nowrap">{short}</span>
              </div>
            );
          })}
        </div>
      )}

      {!isBlindSection && visibleNotes.map((note) => (
        <NoteBlock
          key={note.id || `note-${note.startTime}`}
          note={note}
          currentTime={currentTime}
          pitchStats={pitchStats}
          singLinePosition={singLinePosition}
          noteWindow={noteWindow}
          visibleTop={visibleTop}
          visibleRange={visibleRange}
          playerColor={effectiveColor}
          noteTint={noteTint}
          notePerformance={notePerformance}
          playerStrips={playerStrips}
          renderMode={renderMode}
          flatFill={flatNoteFill}
          registerEntry={registerEntry}
        />
      ))}

      {isBlindSection && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 flex flex-col items-center gap-2 pointer-events-none">
          <div className="w-16 h-16 rounded-full bg-white/5 border border-white/10 flex items-center justify-center" style={{ animation: 'ptm-cursor-blink 1.5s ease-in-out infinite' }}>
            <span className="text-3xl">🙈</span>
          </div>
          <span className="text-xs text-white/30 font-medium">BLIND</span>
        </div>
      )}

      {showPlayerLabel && (
        <PlayerLabel
          playerName={resolvedPlayerName}
          playerNumber={playerNumber}
          playerColor={effectiveColor}
        />
      )}
    </div>
  );
});

export default NoteHighway;
