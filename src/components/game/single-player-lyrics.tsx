'use client';

import { useMemo, useRef, useCallback, useLayoutEffect, useEffect, useDeferredValue, memo } from 'react';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { LyricLine, type GameMode } from '@/types/game';
import { LyricLineDisplay } from './lyric-line-display';
import { readGameClockTime } from '@/lib/game/game-clock';
import { findLyricPhase, lyricFillStateChanged, easeInOutQuad } from './lyric-timing';


// ===================== TYPES =====================

export interface SinglePlayerLyricsProps {
  /** Sorted lyric lines */
  sortedLines: LyricLine[];
  /** Current game time in milliseconds */
  currentTime: number;
  /** Player color for styling */
  playerColor?: string;
  /** Note display style from settings */
  noteDisplayStyle?: string;
  /** Note performance for visual feedback */
  notePerformance?: Map<string, Array<{ time: number; accuracy: number; hit: boolean }>>;
  /** Game mode */
  gameMode?: GameMode;
  /** Missing words indices for missing-words mode */
  missingWordsIndices?: number[];
  /** Is blind section for blind mode */
  isBlindSection?: boolean;
  /** Hardcore blind mode: text hidden when notes visible */
  isBlindHardcore?: boolean;
  /** Hardcore Missing Words mode: hidden words stay hidden until song ends */
  hardcoreMissingWords?: boolean;
  /** Preview time in milliseconds (how early to show next line) */
  previewTime?: number;
  /** Lyrics size setting: 'small', 'medium', or 'large' */
  lyricsSize?: string;
}

// ===================== MEMO COMPARATOR =====================

/**
 * R117 comparator — SinglePlayerLyrics re-renders ONLY when a visual
 * boundary is actually crossed (line change, fly-phase flip, or a syllable
 * flip inside the current line). The currentTime prop changes at the 25 ms
 * store-tick rate during the whole song, and this component used to
 * re-render its full subtree (card + flying pointer styles + LyricLineDisplay
 * span tree + preview text) at that rate — 40×/s for the entire game, with
 * layout-thrashing pointer styles changing per tick exactly during the fly
 * window (the reported note-flow stutter right before notes reach the sing
 * line, all game modes).
 *
 * The flying pointer is now animated by a direct-DOM rAF loop at FULL
 * display refresh rate (see below) — it no longer needs React ticks at all,
 * so this component renders exactly when the lyric CONTENT changes and
 * never quantizes or blocks the frame budget.
 */
function areSinglePlayerLyricsPropsEqual(
  prev: SinglePlayerLyricsProps,
  next: SinglePlayerLyricsProps,
): boolean {
  if (
    prev.sortedLines !== next.sortedLines ||
    prev.playerColor !== next.playerColor ||
    prev.noteDisplayStyle !== next.noteDisplayStyle ||
    prev.notePerformance !== next.notePerformance ||
    prev.gameMode !== next.gameMode ||
    prev.missingWordsIndices !== next.missingWordsIndices ||
    prev.isBlindSection !== next.isBlindSection ||
    prev.isBlindHardcore !== next.isBlindHardcore ||
    prev.hardcoreMissingWords !== next.hardcoreMissingWords ||
    prev.previewTime !== next.previewTime ||
    prev.lyricsSize !== next.lyricsSize
  ) {
    return false;
  }
  if (prev.currentTime === next.currentTime) return true;
  // Time moved — re-render only when the lyric phase (active/fly line, or
  // none) changed, or a syllable boundary inside the current line flipped.
  const t1 = prev.currentTime;
  const t2 = next.currentTime;
  const p1 = findLyricPhase(next.sortedLines, t1, next.previewTime ?? 2000);
  const p2 = findLyricPhase(next.sortedLines, t2, next.previewTime ?? 2000);
  if (p1.line !== p2.line || p1.flying !== p2.flying) return false; // → render
  if (!p2.line) return true; // both show nothing
  return !lyricFillStateChanged(p2.line.notes, t1, t2);
}

// ===================== MAIN COMPONENT =====================

// Shared empty Map to avoid creating a new one on every render (defeats React.memo)
const EMPTY_NOTE_PERFORMANCE = new Map<string, Array<{ time: number; hit: boolean; accuracy: number }>>();

export const SinglePlayerLyrics = memo(function SinglePlayerLyrics({
  sortedLines,
  currentTime,
  playerColor = '#22d3ee',
  noteDisplayStyle = 'classic',
  notePerformance = EMPTY_NOTE_PERFORMANCE,
  gameMode = 'standard',
  missingWordsIndices = [],
  isBlindSection = false,
  isBlindHardcore = false,
  hardcoreMissingWords = false,
  previewTime = 2000,
  lyricsSize,
}: SinglePlayerLyricsProps) {
  // ── Find current and next lines ──
  const { currentLine, nextLine } = useMemo(() => {
    const phase = findLyricPhase(sortedLines, currentTime, previewTime);
    if (!phase.line) return { currentLine: null, nextLine: null };
    const currentLineIndex = sortedLines.findIndex(line => line === phase.line);
    const nextLine = currentLineIndex >= 0 ? sortedLines[currentLineIndex + 1] : null;
    return { currentLine: phase.line, nextLine };
  }, [sortedLines, currentTime, previewTime]);

  // R119 — diagnostics: mark every lyric phase flip (fly start + sing start
  // per line). These coincide with the user-reported stutter phase — the
  // Shift+F9 report correlates hitches with these flips.
  const lastPhaseLineRef = useRef(currentLine);
  useEffect(() => {
    if (lastPhaseLineRef.current !== currentLine) {
      lastPhaseLineRef.current = currentLine;
      perfDiag.mark('zeilenWechsel');
    }
  }, [currentLine]);

  // ── Refs for measuring + the direct-DOM flying pointer ──
  const containerRef = useRef<HTMLDivElement>(null);
  const firstNoteNodeRef = useRef<HTMLSpanElement | null>(null);
  // Measured position of the first singable note (percent of container width)
  const firstNoteXPctRef = useRef<number | null>(null);
  // Container width in px (re-measured on resize) for px-accurate transforms
  const containerWidthRef = useRef<number>(0);
  // Pointer elements (persistent — animated by the rAF loop below, never re-mounted)
  const pointerRef = useRef<HTMLDivElement | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const arrowRef = useRef<SVGSVGElement | null>(null);

  // Latest props for the rAF loop (stable loop, fresh values)
  const lastTimeRef = useRef(currentTime);
  lastTimeRef.current = currentTime;
  const sortedLinesRef = useRef(sortedLines);
  sortedLinesRef.current = sortedLines;
  const previewTimeRef = useRef(previewTime);
  previewTimeRef.current = previewTime;

  // Callback ref for the first note element in LyricLineDisplay
  const firstNoteRefCallback = useCallback((node: HTMLSpanElement | null) => {
    firstNoteNodeRef.current = node;
  }, []);

  // ── Measurement (refs only — NO setState, NO extra re-render) ──
  // The pointer target (first note position) and the container width are
  // read by the rAF loop directly from refs. Measuring used to live behind
  // a state update that re-rendered the whole card once per line change.
  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    containerWidthRef.current = container.getBoundingClientRect().width;
    const noteEl = firstNoteNodeRef.current;
    if (!noteEl || containerWidthRef.current === 0) {
      firstNoteXPctRef.current = null;
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const noteRect = noteEl.getBoundingClientRect();
    const relativeX = ((noteRect.left - containerRect.left) / containerRect.width) * 100;
    firstNoteXPctRef.current = Math.max(0, Math.min(100, relativeX));
  }, []);

  // Measure the container + first-note position on mount and on resize.
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      firstNoteNodeRef.current = null;
      firstNoteXPctRef.current = null;
    };
  }, [measure]);

  // Re-measure the first-note position whenever the current line changes
  // (the new line's spans just committed — measurement happens before the
  // browser paints, so the pointer retargets without a single stale frame).
  useLayoutEffect(() => {
    measure();
  }, [currentLine, measure]);

  // ── R117: flying pointer — direct-DOM rAF loop at full refresh rate ──
  // The pointer used to be animated by React: per 25 ms store tick the
  // component re-rendered and wrote layout-thrashing inline styles (left%,
  // orb width/height, blur radii) — 40 Hz style-recalc + layout + paint
  // (through the card's backdrop-blur) exactly during the fly window, which
  // blocked frames and made the note stream visibly stutter in every mode.
  //
  // Now the pointer elements stay persistently mounted with STATIC base
  // styles; ONE rAF loop drives them via compositor-friendly transforms
  // (translate/scale/opacity — no layout, no paint) at the display's full
  // refresh rate, using the shared unthrottled game clock (R116) with the
  // React currentTime as fallback (pause / non-clock consumers freeze the
  // pointer exactly like before). Visually identical ramp: position moves
  // linearly from -5% to the measured first note, size/glow/opacity follow
  // the original ease-in-out — now at true 60 fps instead of 40 fps steps.
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const pointer = pointerRef.current;
      if (!pointer) return;
      const t = readGameClockTime(lastTimeRef.current);
      const phase = findLyricPhase(sortedLinesRef.current, t, previewTimeRef.current);
      if (!phase.line || !phase.flying) {
        if (pointer.style.visibility !== 'hidden') pointer.style.visibility = 'hidden';
        return;
      }
      const rawProgress = Math.max(0, Math.min(1, 1 - (phase.line.startTime - t) / previewTimeRef.current));
      const eased = easeInOutQuad(rawProgress);
      // Position: linear flight from off-screen left (-5%) to the target
      const targetPct = firstNoteXPctRef.current ?? 50;
      const xPct = -5 + rawProgress * (targetPct + 5);
      const xPx = (xPct / 100) * containerWidthRef.current;
      pointer.style.visibility = 'visible';
      pointer.style.opacity = String(0.4 + eased * 0.6);
      pointer.style.transform = `translate(${xPx.toFixed(2)}px, -50%)`;
      const orb = orbRef.current;
      if (orb) orb.style.transform = `scale(${(0.625 + eased * 0.375).toFixed(4)})`;
      const arrow = arrowRef.current;
      if (arrow) arrow.style.transform = `scale(${(0.7 + eased * 0.3).toFixed(4)})`;
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // ── IMPORTANT: All hooks MUST be called before any early return below. ──
  // (There is no early return anymore — the card stays permanently mounted,
  // hidden via `visibility` during instrumental gaps. This avoids the full
  // card remount (DOM teardown + rebuild + forced reflow) that used to hit
  // exactly when the fly window opened, i.e. right before notes reached the
  // sing line.)

  // Check if preview should be entirely hidden (blind mode only)
  const shouldHidePreview = useMemo(() => {
    if (!nextLine) return false;
    // Blind mode: hide preview entirely — no text cues allowed
    if (gameMode === 'blind') {
      if (isBlindSection) return true;
      if (isBlindHardcore) return true;
    }
    return false;
  }, [nextLine, gameMode, isBlindSection, isBlindHardcore]);

  // Compute preview text with missing-words replacement applied.
  // Returns null if the entire next line is hidden (passage mode),
  // or the text with hidden words replaced by underscores (word/both mode).
  const previewText = useMemo(() => {
    if (!nextLine) return null;

    if (gameMode === 'missing-words' && missingWordsIndices.length > 0) {
      // Entire next line is a hidden passage → don't show preview (all underscores = useless)
      if (missingWordsIndices.includes(nextLine.startTime)) return null;

      // Check if any words in the next line are individually hidden
      const hasHiddenWords = nextLine.notes.some(n => missingWordsIndices.includes(n.startTime));

      if (!hasHiddenWords) {
        // No hidden words in next line → show full preview text
        return nextLine.notes.map(n => n.lyric).join('');
      }

      // Some words hidden → replace only hidden words with underscores
      return nextLine.notes.map(n => {
        if (missingWordsIndices.includes(n.startTime)) {
          return n.lyric.replace(/[^-\s]/g, '_');
        }
        return n.lyric;
      }).join('');
    }

    // Default: show full preview text
    return nextLine.notes.map(n => n.lyric).join('');
  }, [nextLine, gameMode, missingWordsIndices]);

  // R120 (Stocken im Fly-Fenster): at the moment the fly pointer starts,
  // findLyricPhase flips and this component swaps TWO text trees in ONE
  // commit — the current line's full per-syllable span tree (unmount old +
  // mount new + text raster on the backdrop-blur card) AND the preview
  // line's new text. Both raster bursts landed in the same frame — the
  // exact moment the user reports the note flow hitching. useDeferredValue
  // lets the line swap commit first (time-critical) and renders the dim
  // preview text a beat later at low priority — imperceptible (~1 frame
  // on a text-white/40 line), but the two raster jobs land in SEPARATE
  // frames instead of stacking into one 50-100 ms hitch.
  const deferredPreviewText = useDeferredValue(previewText);

  return (
    <div
      className="absolute bottom-0 left-0 right-0 z-20 px-4 pb-7"
      style={{ visibility: currentLine ? 'visible' : 'hidden' }}
    >
      {/* B3.6: BR-style lyric background card — rounded, blurred, bordered;
          lifted above the bottom-corner time displays (pb-7).
          R117: permanently mounted (visibility toggle instead of unmount) so
          line transitions never rebuild the card DOM. */}
      <div className="bg-black/40 backdrop-blur-sm rounded-xl px-4 py-2 border border-white/10">
        <div ref={containerRef} className="font-bold text-center drop-shadow-lg relative w-full">
          {/* Flying Pointer — flies from off-screen left to the first singable note.
              Disappears immediately when singing starts (no lingering indicator).
              R117: persistently mounted + animated by the direct-DOM rAF loop
              above (compositor transforms, full refresh rate, zero React work).
              Base sizes are the MAX (orb 16px, arrow 20px); the loop scales
              them down for the start of the flight — same visual ramp as the
              old per-tick width/height writes, without any layout/paint. */}
          <div
            ref={pointerRef}
            className="absolute top-1/2 left-0 flex items-center pointer-events-none"
            style={{
              visibility: 'hidden',
              opacity: 0,
              zIndex: 100,
              willChange: 'transform, opacity',
            }}
          >
            {/* Glowing orb (base 16px, scaled 0.625→1 = 10→16px during flight) */}
            <div
              ref={orbRef}
              className="rounded-full flex items-center justify-center flex-shrink-0"
              style={{
                width: '16px',
                height: '16px',
                background: 'radial-gradient(circle, rgba(34, 211, 238, 1) 0%, rgba(34, 211, 238, 0.7) 50%, transparent 100%)',
                boxShadow: '0 0 40px rgba(34, 211, 238, 1)',
                animation: 'pulse 0.4s ease-in-out infinite',
                willChange: 'transform',
              }}
            />
            {/* Arrow pointing right toward the text
                (base 20px, scaled 0.7→1 = 14→20px during flight) */}
            <svg
              ref={arrowRef}
              className="text-cyan-400 flex-shrink-0"
              style={{
                width: '20px',
                height: '20px',
                marginLeft: '3px',
                filter: 'drop-shadow(0 0 20px rgba(34, 211, 238, 0.9))',
                willChange: 'transform',
              }}
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>

          {/* Current lyrics — pass firstNoteRef for pointer targeting.
              R117: only renders when a syllable boundary actually flips
              (boundary-crossing memo comparator) instead of every tick. */}
          {currentLine && (
            <LyricLineDisplay
              line={currentLine}
              currentTime={currentTime}
              playerColor={playerColor}
              noteDisplayStyle={noteDisplayStyle}
              notePerformance={notePerformance}
              gameMode={gameMode}
              missingWordsIndices={missingWordsIndices}
              isBlindSection={isBlindSection}
              isBlindHardcore={isBlindHardcore}
              hardcoreMissingWords={hardcoreMissingWords}
              firstNoteRef={firstNoteRefCallback}
              lyricsSize={lyricsSize}
            />
          )}
        </div>

        {/* Next Line Preview — hidden in blind mode; in missing-words mode, hidden words shown as underscores */}
        {nextLine && !shouldHidePreview && deferredPreviewText && (
          <p className={`${lyricsSize === 'large' ? 'text-xl md:text-2xl' : lyricsSize === 'small' ? 'text-base md:text-lg' : 'text-base md:text-lg'} text-center text-white/40 mt-3`} style={{ whiteSpace: 'pre-wrap' }}>
            {deferredPreviewText}
          </p>
        )}
      </div>
    </div>
  );
}, areSinglePlayerLyricsPropsEqual);

export default SinglePlayerLyrics;
