'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { cn } from '@/lib/utils';
import type { Note } from '@/types/game';
import { NoteBlock } from './note-block';
import { LyricTrack } from './lyric-track';
import { Play, Pause, ZoomIn, ZoomOut, RotateCcw, SkipBack, SkipForward, Gauge, Magnet, Columns2, Info, Star, X } from 'lucide-react';
import { EDITOR_PLAYBACK_RATES } from '@/hooks/use-editor-playback';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { useTranslation } from '@/lib/i18n/translations';
import { snapTimeToBeat } from '@/lib/editor/beat-utils';
import { NoteDetailsInputs } from './note-details';
import { PitchMinimap } from './pitch-minimap';
import { TimelineGrid } from './timeline-grid';
import { isBlackKeyPitch, naturalNoteLabel, pitchDeltaWithHysteresis, pitchLineCenterY, marqueeHitTest } from './timeline-utils';
import {
  DRAG_AXIS_DEADZONE_PX,
  DRAG_AXIS_ESCAPE_ROWS,
  LEFT_GUTTER,
  MARQUEE_THRESHOLD_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  SPLIT_PITCH_RANGE,
  SPLIT_PITCH_RANGE_MULTI,
  VISIBLE_PITCH_RANGE,
  ZOOM_PRESETS,
  type MarqueeState,
  type NoteDragState,
  type PitchLane,
  type TimelineProps,
} from './timeline-types';

// Public surface re-exports — the module's export signature must stay identical
// to the pre-split monolith (external importers rely on these exact names).
export { TAP_LINE_GAP_MS } from './timeline-types';
export type { NoteHistoryMode } from './timeline-types';

export function Timeline({
  song,
  currentTime,
  isPlaying,
  selectedNoteId,
  selectedNoteIds,
  snapEnabled = false,
  onToggleSnap,
  playbackRate = 1.0,
  onPlaybackRateChange,
  onTimeChange,
  onPlayPause,
  onNoteSelect,
  onNoteCtrlToggle,
  onNoteUpdate,
  onNotesBatchMove,
  onMarqueeSelect,
  onSelectLineOfNote,
  onCommitHistory,
  onNoteAdd,
  onLyricChange,
  noteJumpCommand,
  comparisonNotes = null,
  onClearComparison,
}: TimelineProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const lastScrollCheckRef = useRef<number>(0);
  const [zoom, setZoom] = useState(1);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  // Unified note-drag gesture state — see NoteDragState (timeline-types):
  // 1 original = single note, N = multi-selection group, ALL = Alt+Drag
  // move-all (horizontal only, uniform beat-snapped delta).
  const [dragState, setDragState] = useState<NoteDragState | null>(null);
  // Suppress the click-select that fires right after a group/move-all drag
  // released (it would collapse the multi-selection to the grabbed note).
  // Cleared via timeout: the click event dispatches before any timer runs.
  const suppressNoteClickRef = useRef(false);
  // Same for the container click after a finished marquee selection (it
  // would immediately deselect the freshly lasso'd notes).
  const marqueeJustSelectedRef = useRef(false);
  // Guard against the CONTAINER click that fires when a note drag ends on
  // EMPTY space (mousedown on the note, mouseup outside it → the browser
  // fires the click on the common ancestor = the timeline container, which
  // would deselect). Set on every drag release, cleared on the next task —
  // the click dispatches before any timer runs.
  const dragJustEndedRef = useRef(false);
  // Rubber-band (lasso) selection gesture on empty lane space.
  const [marqueeState, setMarqueeState] = useState<MarqueeState | null>(null);
  // Synchronous mirror of marqueeState — the mouseup handler must read the
  // LATEST rectangle even when move+release happen within one frame.
  const marqueeRef = useRef<MarqueeState | null>(null);
  // Viewport size (measured via ResizeObserver → responsive pitch grid)
  const [viewport, setViewport] = useState({ width: 1200, height: 700 });
  // Duet split view — both vocal tracks on separate pitch ladders
  const [duetSplit, setDuetSplit] = useState(false);

  // ── Viewport measurement (restored after db498381) ──
  // The scroll content container is observed with a ResizeObserver so the
  // pitch grid, waveform, minimap and note-details band adapt to the actually
  // available space (default 1200×700 only until the first measurement).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setViewport(prev =>
        Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
          ? prev
          : { width, height },
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // ── Layout constants ──────────────────────────────────────────
  // R14 (user request 3): 100 → 500. The zoom label still shows zoom*100%,
  // so "100%" now displays the old "500%" detail level.
  const basePixelsPerSecond = 500;
  const pixelsPerSecond = basePixelsPerSecond * zoom;
  const TOTAL_MIN_PITCH = 24; // C1
  const TOTAL_MAX_PITCH = 96; // C7 (6-octave total range)
  const lyricTrackHeight = 40;
  const minimapHeight = 44;
  // Height reserved for the note-details band between lyric track and minimap.
  // R8: the useless pitch-graph strip above the lanes was removed — its 60 px
  // go 1:1 into this band (108 → 168), so the pitch ladder keeps its size and
  // just moves up while the primary input fields get roomier controls.
  const noteInfoHeight = 168;
  const totalDuration = song.duration;
  const totalWidth = totalDuration / 1000 * pixelsPerSecond;

  // Notes per voice (split view). Unassigned notes count as the first voice.
  const allNotes = useMemo(() => {
    return song.lyrics.flatMap(line => line.notes);
  }, [song.lyrics]);
  const hasPlayerNotes = useMemo(
    () => allNotes.some(n => n.player === 'P1' || n.player === 'P2' || n.player === 'P4' || n.player === 'P8'),
    [allNotes],
  );
  // ── Golden notes coverage (R140, user request 4) ──
  // Live stat: allNotes re-derives from song.lyrics on EVERY note add /
  // remove / type change, so the coverage updates just-in-time. "Optimal"
  // is the user-defined band of 5–10% of the total ticks.
  const goldenNotesStat = useMemo(() => {
    const total = allNotes.length;
    const golden = allNotes.reduce((acc, n) => (n.isGolden ? acc + 1 : acc), 0);
    const pct = total > 0 ? (golden / total) * 100 : 0;
    const optimalMin = Math.max(1, Math.ceil(total * 0.05));
    const optimalMax = Math.max(optimalMin, Math.floor(total * 0.1));
    const status: 'low' | 'ok' | 'high' = pct < 5 ? 'low' : pct <= 10 ? 'ok' : 'high';
    return { total, golden, pct, optimalMin, optimalMax, status };
  }, [allNotes]);
  // Voices present in the song, in singing order (P1, P2, P4=3rd, P8=4th)
  const presentVoices = useMemo(() => {
    const voices: Array<'P1' | 'P2' | 'P4' | 'P8'> = [];
    for (const tag of ['P1', 'P2', 'P4', 'P8'] as const) {
      if (allNotes.some(n => n.player === tag)) voices.push(tag);
    }
    return voices;
  }, [allNotes]);
  // Voice-tagged notes (P1/P2/P4/P8) — used by the split-view lanes below.
  // Unassigned/'both' notes belong to the P1 lane.

  // Responsive pitch lane height: adapt to the available container height so
  // the timeline fits smaller screens (previously fixed 20px → 860px minimum
  // layout overflowed laptops).
  const notesAreaHeight = useMemo(() => {
    return Math.max(200, viewport.height - lyricTrackHeight - noteInfoHeight - minimapHeight);
  }, [viewport.height]);

  const combinedPitchHeight = useMemo(() => {
    // R9: caps raised (12–22 → 14–34) so larger screens get proportionally
    // thicker note bars instead of everything being clamped at 22px.
    return Math.max(14, Math.min(34, Math.floor(notesAreaHeight / VISIBLE_PITCH_RANGE)));
  }, [notesAreaHeight]);
  const splitPitchHeight = useMemo(() => {
    const laneCount = Math.max(2, presentVoices.length || 2);
    // 2 voices get 16-semitave lanes (thicker bars, R9); 3-4 voices get 10
    // semitones each so all lanes fit into the available area.
    const rangePerLane = laneCount <= 2 ? SPLIT_PITCH_RANGE : SPLIT_PITCH_RANGE_MULTI;
    return Math.max(10, Math.min(30, Math.floor((notesAreaHeight / laneCount) / rangePerLane)));
  }, [notesAreaHeight, presentVoices.length]);

  // ── Calculate center pitch from song's notes ──
  // The center pitch is the median of all note pitches, snapped to the nearest
  // C (octave boundary) so that C is always centered.
  const centerOfNotes = useCallback((notes: Note[]): number => {
    if (notes.length === 0) return 60; // Default: C4
    const pitches = notes.map(n => n.pitch).sort((a, b) => a - b);
    const median = pitches[Math.floor(pitches.length / 2)];
    return Math.floor(median / 12) * 12;
  }, []);

  const [pitchScrollCenter, setPitchScrollCenter] = useState(() => centerOfNotes(allNotes));
  // Split view: both lanes start auto-centered on their own player's notes and
  // share one offset so Shift+wheel keeps them aligned.
  const [splitCenterOffset, setSplitCenterOffset] = useState(0);

  const clampCenter = useCallback((center: number) => {
    const minAllowed = TOTAL_MIN_PITCH + VISIBLE_PITCH_RANGE / 2;
    const maxAllowed = TOTAL_MAX_PITCH - VISIBLE_PITCH_RANGE / 2;
    return Math.max(minAllowed, Math.min(maxAllowed, center));
  }, []);

  // Reset centers when song changes
  const songIdRef = useRef(song.id);
  useEffect(() => {
    if (song.id !== songIdRef.current) {
      songIdRef.current = song.id;

      setPitchScrollCenter(centerOfNotes(allNotes));

      setSplitCenterOffset(0);

      setDuetSplit(false);
    }
  }, [song.id, allNotes, centerOfNotes]);

  // ── Lane definitions (combined = 1 lane over everything; split = 2 lanes) ──
  const lanes: PitchLane[] = useMemo(() => {
    if (!duetSplit || !hasPlayerNotes) {
      const timelineHeight = VISIBLE_PITCH_RANGE * combinedPitchHeight;
      return [{
        key: 'combined',
        notes: allNotes,
        topOffset: 0,
        height: timelineHeight,
        minPitch: pitchScrollCenter - VISIBLE_PITCH_RANGE / 2,
        maxPitch: pitchScrollCenter + VISIBLE_PITCH_RANGE / 2,
        pitchHeight: combinedPitchHeight,
      }];
    }

    // ── Split view: one lane per voice (duet = 2, trio = 3, quartet = 4) ──
    // P1 is ALWAYS the first lane — unassigned/'both' notes live there. When
    // only stray P2/P4/P8 notes exist (no explicit P1), the P1 lane still
    // shows so unassigned notes don't get swallowed by another voice's lane.
    const laneVoices: Array<'P1' | 'P2' | 'P4' | 'P8'> = presentVoices.includes('P1')
      ? presentVoices
      : ['P1', ...presentVoices];
    const laneCount = Math.max(2, laneVoices.length);
    const rangePerLane = laneCount <= 2 ? SPLIT_PITCH_RANGE : SPLIT_PITCH_RANGE_MULTI;
    const laneHeight = rangePerLane * splitPitchHeight;
    const clampSplitCenter = (center: number) => {
      const minAllowed = TOTAL_MIN_PITCH + rangePerLane / 2;
      const maxAllowed = TOTAL_MAX_PITCH - rangePerLane / 2;
      return Math.max(minAllowed, Math.min(maxAllowed, center));
    };

    // R8: voice colors match the sub-header dropdown (P3 = emerald, P4 = orange)
    const badgeStyles: Record<string, string> = {
      P1: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
      P2: 'text-purple-300 bg-purple-500/15 border-purple-400/30',
      P4: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
      P8: 'text-orange-300 bg-orange-500/15 border-orange-400/30',
    };
    const voiceNameIndex: Record<string, number> = { P1: 0, P2: 1, P4: 2, P8: 3 };

    return laneVoices.map((tag, i) => {
      const laneNotes = tag === 'P1'
        ? allNotes.filter(n => n.player === 'P1' || (!n.player || n.player === 'both'))
        : allNotes.filter(n => n.player === tag);
      const center = clampSplitCenter(centerOfNotes(laneNotes) + splitCenterOffset);
      return {
        key: tag,
        badge: song.duetPlayerNames?.[voiceNameIndex[tag]] || tag,
        badgeClass: badgeStyles[tag],
        notes: laneNotes,
        topOffset: i * (laneHeight + 4),
        height: laneHeight,
        minPitch: center - rangePerLane / 2,
        maxPitch: center + rangePerLane / 2,
        pitchHeight: splitPitchHeight,
      };
    });
  }, [
    duetSplit, hasPlayerNotes, allNotes, combinedPitchHeight, pitchScrollCenter,
    splitPitchHeight, splitCenterOffset, song.duetPlayerNames, presentVoices, centerOfNotes,
  ]);

  const lanesTotalHeight = lanes.reduce((sum, l) => Math.max(sum, l.topOffset + l.height), 0);

  // ── Selected-note details (rendered in the band below the lyric track) ──
  const selectedDetailNote = useMemo(
    () => (selectedNoteId ? allNotes.find(n => n.id === selectedNoteId) : undefined),
    [allNotes, selectedNoteId],
  );
  const selectedLineIndex = useMemo(
    () => (selectedNoteId ? song.lyrics.findIndex(line => line.notes.some(n => n.id === selectedNoteId)) : -1),
    [song.lyrics, selectedNoteId],
  );
  const multiSelectCount = selectedNoteIds?.size ?? 0;
  // Beat position — inverse of the UltraStar formula (beat n at GAP + n·15000/BPM)
  const detailBeatDuration = 15000 / (song.bpm > 0 ? song.bpm : 120);
  const detailBeat = selectedDetailNote
    ? (selectedDetailNote.startTime - song.gap) / detailBeatDuration
    : 0;

  // ── Beat snapping (YASS-style magnet) ──
  // Shared formula with the export/parser: beat n occurs at GAP + n * 15000/BPM
  const snapTime = useCallback((t: number) => snapTimeToBeat(t, song.bpm, song.gap, snapEnabled), [snapEnabled, song.bpm, song.gap]);

  // Calculate playhead position
  const playheadPosition = (currentTime / 1000) * pixelsPerSecond - scrollOffset;

  // Clamp scroll offset when zooming out reduces totalWidth
  // Adjust-during-render (React-Compiler: kein setState-in-Effect),
  // Sentinel-Startwert: feuert beim Mount wie der frühere Effect.
  const scrollClampKey = `${totalWidth}:${viewport.width}`;
  const [prevScrollClampKey, setPrevScrollClampKey] = useState<string | null>(null);
  if (scrollClampKey !== prevScrollClampKey) {
    setPrevScrollClampKey(scrollClampKey);
    const maxScroll = Math.max(0, totalWidth - viewport.width + LEFT_GUTTER);
    setScrollOffset(prev => Math.min(prev, maxScroll));
  }

  // ── Zoom anchored at the playhead (or viewport center) ──
  // Keeps the time under the anchor stable instead of jumping to the left edge.
  const zoomAt = useCallback((nextZoom: number, anchorScreenX?: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    setZoom(prevZoom => {
      if (clamped === prevZoom) return prevZoom;
      const pps = basePixelsPerSecond;
      const anchorX = anchorScreenX != null && anchorScreenX >= 0
        ? anchorScreenX - LEFT_GUTTER
        : (playheadPosition >= 0 && playheadPosition <= viewport.width
          ? playheadPosition
          : viewport.width / 2 - LEFT_GUTTER);
      // Time under the anchor before the zoom change
      const anchorTime = (scrollOffset + Math.max(0, anchorX)) / (pps * prevZoom);
      // Scroll offset that keeps the anchor time at the same screen position
      const newOffset = Math.max(0, anchorTime * (pps * clamped) - Math.max(0, anchorX));
      setScrollOffset(newOffset);
      return clamped;
    });
  }, [playheadPosition, scrollOffset, viewport.width]);

  // Handle scroll
  const handleScroll = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      // Zoom with ctrl+scroll — anchored at the cursor position,
      // exponential so the whole 25%…1000% range stays reachable.
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      const rect = containerRef.current?.getBoundingClientRect();
      const anchor = rect ? e.clientX - rect.left : undefined;
      zoomAt(zoom * factor, anchor);
    } else if (e.shiftKey) {
      // Vertical pitch scroll with Shift+wheel — moves every lane's center
      const scrollStep = 2; // semitones per scroll tick
      const delta = -Math.sign(e.deltaY) * scrollStep;
      if (duetSplit) {
        setSplitCenterOffset(prev => prev + delta);
      } else {
        setPitchScrollCenter(prev => {
          const newCenter = prev + delta;
          const minAllowed = TOTAL_MIN_PITCH + VISIBLE_PITCH_RANGE / 2;
          const maxAllowed = TOTAL_MAX_PITCH - VISIBLE_PITCH_RANGE / 2;
          return Math.max(minAllowed, Math.min(maxAllowed, newCenter));
        });
      }
    } else {
      // Horizontal scroll
      setScrollOffset(prev => {
        const maxScroll = totalWidth - (containerRef.current?.clientWidth || 0) + LEFT_GUTTER;
        return Math.max(0, Math.min(maxScroll, prev + e.deltaY));
      });
    }
  }, [totalWidth, zoom, zoomAt, duetSplit]);

  // Handle playhead drag
  const handlePlayheadMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDraggingPlayhead(true);
  }, []);

  // Empty-space click: deselect (note-adding is handled per lane below).
  // Never fires right after a finished marquee selection (suppressed) or
  // while a gesture is still running.
  const handleTimelineClick = useCallback((e: React.MouseEvent) => {
    if (dragState) return;
    if (marqueeState) return;
    if (marqueeJustSelectedRef.current) return;
    if (dragJustEndedRef.current) return;
    if (e.button !== 0) return;
    onNoteSelect(undefined);
  }, [dragState, marqueeState, onNoteSelect]);

  // Per-lane mousedown on EMPTY space (mousedown on a note never reaches here
  // — NoteBlock stops propagation): starts a rubber-band (lasso) selection.
  // Shift stays reserved for note-adding (Shift+Click), Ctrl/Cmd makes the
  // lasso additive (union with the current selection).
  // The window listeners attach SYNCHRONOUSLY here (not via useEffect, which
  // only runs after the next paint — a fast flick with a single mousemove
  // would otherwise be missed entirely and the lasso never activate).
  const handleLaneMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (e.shiftKey) return;
    if (dragState || isDraggingPlayhead) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left - LEFT_GUTTER;
    const y = e.clientY - rect.top;
    const start: MarqueeState = {
      startX: x, startY: y, curX: x, curY: y,
      additive: e.ctrlKey || e.metaKey,
      active: false,
    };
    marqueeRef.current = start;
    setMarqueeState(start);

    // View geometry captured at gesture START (fresh via the deps below) —
    // scrolling/zooming mid-lasso is not a supported interaction.
    const gesturePps = pixelsPerSecond;
    const gestureScroll = scrollOffset;

    // ── Synchronous marquee listeners (removed on mouseup) ──
    const onMove = (ev: MouseEvent) => {
      const prev = marqueeRef.current;
      const liveRect = containerRef.current?.getBoundingClientRect();
      if (!prev || !liveRect) return;
      const curX = ev.clientX - liveRect.left - LEFT_GUTTER;
      const curY = ev.clientY - liveRect.top;
      const dx = Math.abs(curX - prev.startX);
      const dy = Math.abs(curY - prev.startY);
      const next: MarqueeState = {
        ...prev,
        curX,
        curY,
        active: prev.active || dx > MARQUEE_THRESHOLD_PX || dy > MARQUEE_THRESHOLD_PX,
      };
      marqueeRef.current = next;
      setMarqueeState(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const marquee = marqueeRef.current;
      marqueeRef.current = null;
      setMarqueeState(null);
      if (marquee?.active) {
        const ids = marqueeHitTest(lanes, gesturePps, gestureScroll, {
          x1: marquee.startX,
          y1: marquee.startY,
          x2: marquee.curX,
          y2: marquee.curY,
        });
        onMarqueeSelect(ids, marquee.additive);
        // The container click after the mouseup would immediately deselect
        // the freshly lasso'd notes — suppress it for this event cycle.
        marqueeJustSelectedRef.current = true;
        setTimeout(() => { marqueeJustSelectedRef.current = false; }, 0);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [dragState, isDraggingPlayhead, lanes, onMarqueeSelect, pixelsPerSecond, scrollOffset]);

  // Live preview of the lasso result: every note intersecting the current
  // marquee rectangle gets the multi-selection ring while dragging.
  const marqueePreviewIds = useMemo(() => {
    if (!marqueeState?.active) return null;
    return new Set(marqueeHitTest(lanes, pixelsPerSecond, scrollOffset, {
      x1: marqueeState.startX,
      y1: marqueeState.startY,
      x2: marqueeState.curX,
      y2: marqueeState.curY,
    }));
  }, [marqueeState, lanes, pixelsPerSecond, scrollOffset]);

  // Per-lane click: Shift+Click adds a note at the clicked pitch/position
  const makeLaneClick = useCallback((lane: PitchLane) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (!e.shiftKey) return; // no note to add → let the container deselect

    e.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const clickX = e.clientX - rect.left - LEFT_GUTTER + scrollOffset;
    const clickY = e.clientY - rect.top - lane.topOffset;

    const clickedTime = (clickX / pixelsPerSecond) * 1000;
    const clickedPitch = Math.round(lane.maxPitch - (clickY / lane.pitchHeight));

    if (clickedPitch >= lane.minPitch && clickedPitch <= lane.maxPitch) {
      onNoteAdd(snapTime(clickedTime), clickedPitch);
    }
  }, [scrollOffset, pixelsPerSecond, snapTime, onNoteAdd]);

  // Handle mouse move for playhead drag + note drag (live updates, no history flood)
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDraggingPlayhead) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const x = e.clientX - rect.left - LEFT_GUTTER + scrollOffset;
        const newTime = (x / pixelsPerSecond) * 1000;
        onTimeChange(Math.max(0, Math.min(totalDuration, newTime)));
      }

      if (dragState) {
        const deltaX = e.clientX - dragState.startX;
        const deltaY = e.clientY - dragState.startY;
        const deltaTime = (deltaX / pixelsPerSecond) * 1000;

        if (dragState.type === 'move') {
          // R14 (user requests 1 + 2): axis-locked 2D move with hysteresis —
          // now for the WHOLE gesture group (single note, multi-selection
          // or Alt+Drag move-all):
          // - The first significant mouse movement locks the drag to its
          //   dominant axis: horizontal drags only change the time, vertical
          //   drags only the pitch. A deliberate ≥2.5-row move on the other
          //   axis unlocks both axes.
          // - Move-all (Alt+Drag) is ALWAYS horizontal — the whole song is
          //   shifted on the time axis only; pitch changes stay per-note /
          //  via transposition.
          const pitchHeight = dragState.pitchHeight > 0 ? dragState.pitchHeight : 12;
          const rows = -deltaY / pitchHeight; // positive = up

          if (dragState.moveAll) {
            dragState.axis = 'horizontal';
          } else if (dragState.axis === 'undecided') {
            if (Math.abs(deltaX) >= DRAG_AXIS_DEADZONE_PX && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
              dragState.axis = 'horizontal';
            } else if (Math.abs(deltaY) >= DRAG_AXIS_DEADZONE_PX && Math.abs(deltaY) > Math.abs(deltaX) * 1.5) {
              dragState.axis = 'vertical';
            } else if (Math.abs(deltaX) >= 8 || Math.abs(deltaY) >= 8) {
              // moved, but no clear dominance → legacy free 2D behaviour
              dragState.axis = 'free';
            }
          }
          if (dragState.axis === 'horizontal' && Math.abs(deltaY) > DRAG_AXIS_ESCAPE_ROWS * pitchHeight) {
            dragState.axis = 'free';
          } else if (dragState.axis === 'vertical' && Math.abs(deltaX) > DRAG_AXIS_ESCAPE_ROWS * pitchHeight) {
            dragState.axis = 'free';
          }

          const allowTime = dragState.axis === 'horizontal' || dragState.axis === 'free';
          const allowPitch = !dragState.moveAll && (dragState.axis === 'vertical' || dragState.axis === 'free');

          // Time delta. Move-all shifts EVERY note uniformly: only the anchor
          // (earliest) note snaps to the beat grid, so relative distances
          // between notes can never change. Single/group drags snap each note
          // (quantizes an off-grid selection onto the beat lattice, magnet).
          let shiftMs: number | null = null;
          if (allowTime) {
            if (dragState.moveAll) {
              const target = snapTime(Math.max(0, dragState.anchorStart + deltaTime));
              shiftMs = target - dragState.anchorStart;
            } else {
              shiftMs = deltaTime;
            }
          }

          // Pitch delta: ONE shared semitone step for the whole group — the
          // intervals between the selected notes can never drift. R142: every
          // step applies, including the return to delta 0 (original pitch).
          let pitchDelta: number | null = null;
          let prevPitchDelta = 0;
          if (allowPitch) {
            prevPitchDelta = dragState.lastPitchDelta;
            pitchDelta = pitchDeltaWithHysteresis(rows, prevPitchDelta);
            dragState.lastPitchDelta = pitchDelta;
          }

          // Absolute updates derived from the gesture's START snapshots —
          // every frame describes the net change, so a drag that ends where
          // it started is net-zero and creates no phantom undo entry.
          const updates: Record<string, Partial<Note>> = {};
          let changed = false;
          for (const [id, orig] of dragState.originals) {
            const u: Partial<Note> = {};
            if (shiftMs !== null) {
              const newStart = Math.round(
                dragState.moveAll
                  ? Math.max(0, orig.startTime + shiftMs)
                  : snapTime(Math.max(0, orig.startTime + shiftMs)),
              );
              if (newStart !== orig.startTime) u.startTime = newStart;
            }
            if (pitchDelta !== null) {
              const clampPitch = (p: number) => Math.max(0, Math.min(127, p));
              const nextPitch = clampPitch(orig.pitch + pitchDelta);
              const lastAppliedPitch = clampPitch(orig.pitch + prevPitchDelta);
              if (nextPitch !== lastAppliedPitch) u.pitch = nextPitch;
            }
            if (u.startTime !== undefined || u.pitch !== undefined) {
              updates[id] = u;
              changed = true;
            }
          }
          dragState.moved = changed;
          if (changed) {
            onNotesBatchMove(updates, 'live');
          }
        } else if (dragState.type === 'resize-left') {
          const orig = dragState.originals.get(dragState.primaryId);
          if (orig) {
            const newStart = snapTime(Math.max(0, orig.startTime + deltaTime));
            const newDuration = orig.duration - (newStart - orig.startTime);
            if (newDuration > 100) {
              if (newStart !== orig.startTime || newDuration !== orig.duration) {
                dragState.moved = true;
              }
              onNoteUpdate(dragState.primaryId, {
                startTime: newStart,
                duration: newDuration
              }, 'live');
            }
          }
        } else if (dragState.type === 'resize-right') {
          const orig = dragState.originals.get(dragState.primaryId);
          if (orig) {
            // Snap the note END to the beat grid when magnet is on
            const originalEnd = orig.startTime + orig.duration;
            const newEnd = snapTime(originalEnd + deltaTime);
            const newDuration = Math.max(100, newEnd - orig.startTime);
            if (newDuration !== orig.duration) dragState.moved = true;
            onNoteUpdate(dragState.primaryId, { duration: newDuration }, 'live');
          }
        }
      }

      // NOTE: the marquee (lasso) gesture runs on its OWN synchronous
      // listeners attached in handleLaneMouseDown — nothing to do here.
    };

    const handleMouseUp = () => {
      if (isDraggingPlayhead) setIsDraggingPlayhead(false);
      if (dragState) {
        // One history entry per drag gesture (not per mousemove frame)
        if (dragState.moved) onCommitHistory();
        // A released group/move-all drag must not collapse the selection
        // through the click that follows the mouseup on the same note.
        if (dragState.moved && (dragState.moveAll || dragState.originals.size > 1)) {
          suppressNoteClickRef.current = true;
          setTimeout(() => { suppressNoteClickRef.current = false; }, 0);
        }
        // A drag that ends OUTSIDE the grabbed note fires the click on the
        // timeline container instead — keep the selection there too.
        dragJustEndedRef.current = true;
        setTimeout(() => { dragJustEndedRef.current = false; }, 0);
        setDragState(null);
      }
    };

    if (isDraggingPlayhead || dragState) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [isDraggingPlayhead, dragState, scrollOffset, pixelsPerSecond, totalDuration, lanes, onTimeChange, onNoteUpdate, onNotesBatchMove, onCommitHistory, snapTime]);

  // Handle note drag start — captures the lane's pitch height so vertical
  // mouse movement maps to semitone steps during the drag.
  // R14: axis starts undecided; the dominant first move locks it.
  // Group gestures: Alt+Drag = move-ALL notes (horizontal only), dragging a
  // note inside a multi-selection moves the whole selection (2D).
  const handleNoteDragStart = useCallback((noteId: string, startX: number, startY: number, type: 'move' | 'resize-left' | 'resize-right', altKey: boolean) => {
    const note = allNotes.find(n => n.id === noteId);
    if (!note) return;
    const lane = lanes.find(l => l.notes.some(n => n.id === noteId));
    const pitchHeight = lane?.pitchHeight ?? 12;

    // Alt+Drag on any note → move-ALL gesture: every note, horizontal only.
    // The uniform shift is anchored at the earliest note so the beat magnet
    // can quantize the SHIFT without ever altering relative distances.
    if (type === 'move' && altKey && allNotes.length > 0) {
      const originals = new Map(allNotes.map(n => [n.id, { ...n }] as const));
      const anchorStart = allNotes.reduce((min, n) => Math.min(min, n.startTime), Infinity);
      setDragState({
        startX, startY, type, primaryId: noteId, originals,
        pitchHeight, moved: false, axis: 'horizontal', lastPitchDelta: 0,
        moveAll: true, anchorStart,
      });
      return;
    }

    // Drag on a note inside a multi-selection (≥2) → the whole group moves,
    // horizontal AND vertical (axis-locked, one shared semitone delta).
    if (type === 'move' && selectedNoteIds && selectedNoteIds.size > 1 && selectedNoteIds.has(noteId)) {
      const originals = new Map(
        allNotes.filter(n => selectedNoteIds.has(n.id)).map(n => [n.id, { ...n }] as const),
      );
      if (originals.size > 1) {
        setDragState({
          startX, startY, type, primaryId: noteId, originals,
          pitchHeight, moved: false, axis: 'undecided', lastPitchDelta: 0,
          moveAll: false, anchorStart: 0,
        });
        return;
      }
    }

    // Single note (classic behaviour) — resize gestures always land here.
    setDragState({
      startX, startY, type, primaryId: noteId,
      originals: new Map([[noteId, { ...note }]]),
      pitchHeight, moved: false, axis: 'undecided', lastPitchDelta: 0,
      moveAll: false, anchorStart: 0,
    });
  }, [allNotes, lanes, selectedNoteIds]);

  // Handle note click — Ctrl/Cmd+Click toggles the multi-selection (YASS-style).
  // R9 (user request 1.2): clicking an ALREADY-selected note whose rectangle
  // is fully covered by other notes (duet: both players sing the same pitch at
  // the same time) cycles to the next stacked note underneath, so P1's and
  // P2's simultaneous notes can be selected and edited INDEPENDENTLY in the
  // combined view without switching to the split view.
  const handleNoteClick = useCallback((noteId: string, event: React.MouseEvent) => {
    event.stopPropagation();
    // A group/move-all drag just released — keep the selection untouched
    // instead of collapsing it onto the note under the cursor.
    if (suppressNoteClickRef.current) return;
    if (event.ctrlKey || event.metaKey) {
      onNoteCtrlToggle(noteId);
      return;
    }
    // Alt+Click WITHOUT a drag (Alt+Drag moves all notes) → quick-select
    // the note's whole lyric line (verse/row) for a subsequent group move.
    if (event.altKey) {
      onSelectLineOfNote(noteId);
      return;
    }
    if (noteId === selectedNoteId) {
      const lane = lanes.find(l => l.notes.some(n => n.id === noteId));
      const clicked = lane?.notes.find(n => n.id === noteId);
      if (lane && clicked) {
        // Stacked = same lane, same pitch row, overlapping time ranges
        const stacked = lane.notes.filter(n =>
          n.id !== noteId &&
          n.pitch === clicked.pitch &&
          n.startTime < clicked.startTime + clicked.duration &&
          n.startTime + n.duration > clicked.startTime,
        );
        if (stacked.length > 0) {
          // Cycle in RENDER order: the next stacked note after the clicked
          // one's DOM position (wraps around). The newly selected note gets
          // the z-10 ring and paints on top, so each subsequent click on the
          // same spot advances through the stack one note at a time.
          const order = lane.notes;
          const currentIdx = order.findIndex(n => n.id === noteId);
          const stackedIds = new Set(stacked.map(n => n.id));
          let nextId: string | null = null;
          for (let i = 1; i <= order.length; i++) {
            const cand = order[(currentIdx + i + order.length) % order.length];
            if (stackedIds.has(cand.id)) { nextId = cand.id; break; }
          }
          if (nextId) {
            onNoteSelect(nextId);
            return;
          }
        }
      }
    }
    onNoteSelect(noteId);
  }, [onNoteSelect, onNoteCtrlToggle, onSelectLineOfNote, selectedNoteId, lanes]);

  // Double-click on a note → select its whole lyric line (verse/row).
  // Discoverable alternative to Alt+Click and the L shortcut.
  const handleNoteDoubleClick = useCallback((noteId: string) => {
    onSelectLineOfNote(noteId);
  }, [onSelectLineOfNote]);

  // ── Jump-to-note (shared by lyric-track double-click + lyrics panel) ──
  // Brings a note into view: horizontally centered in the viewport, vertically
  // centered on its pitch (combined view: move the pitch center; split view:
  // shift the shared lane offset so all lanes stay aligned).
  const jumpToNoteInView = useCallback((note: Note) => {
    // Horizontal: center the note in the visible area
    const noteCenterX = ((note.startTime + note.duration / 2) / 1000) * pixelsPerSecond;
    const visibleWidth = viewport.width - LEFT_GUTTER;
    const maxScroll = Math.max(0, totalWidth - viewport.width + LEFT_GUTTER);
    const targetScroll = Math.max(0, Math.min(maxScroll, noteCenterX - visibleWidth / 2));
    setScrollOffset(targetScroll);

    // Vertical: center the note's pitch in its lane
    const lane = lanes.find(l => l.notes.some(n => n.id === note.id));
    if (duetSplit && hasPlayerNotes && lane) {
      // Split view — shift the shared offset by the delta between the note's
      // pitch and its lane's current center (keeps all lanes aligned).
      const laneCenter = (lane.minPitch + lane.maxPitch) / 2;
      setSplitCenterOffset(prev => prev + (note.pitch - laneCenter));
    } else {
      setPitchScrollCenter(clampCenter(note.pitch));
    }
  }, [pixelsPerSecond, viewport.width, totalWidth, lanes, duetSplit, hasPlayerNotes, clampCenter]);

  // Lyric track: double-click on a lyric → select + jump to the note.
  // The note-details band below remains the primary editing surface.
  const handleLyricJump = useCallback((note: Note) => {
    onNoteSelect(note.id);
    jumpToNoteInView(note);
  }, [onNoteSelect, jumpToNoteInView]);

  // Lyrics panel (left sidebar): double-click fires a jump command through
  // the parent — {noteId, nonce} so repeated jumps to the same note retrigger.
  const lastJumpNonceRef = useRef(0);
  useEffect(() => {
    if (!noteJumpCommand || noteJumpCommand.nonce === lastJumpNonceRef.current) return;
    lastJumpNonceRef.current = noteJumpCommand.nonce;
    const note = allNotes.find(n => n.id === noteJumpCommand.noteId);
    // React-Compiler (set-state-in-effect): Jump (setzt Scroll-State) im
    // Microtask — das Latch verhindert Doppelausführung.
    if (note) void Promise.resolve().then(() => jumpToNoteInView(note));
  }, [noteJumpCommand, allNotes, jumpToNoteInView]);

  // ── Zoom controls (presets 25%…1000%) ──
  const handleZoomIn = useCallback(() => {
    const next = ZOOM_PRESETS.find(z => z > zoom + 0.001) ?? MAX_ZOOM;
    zoomAt(next);
  }, [zoom, zoomAt]);

  const handleZoomOut = useCallback(() => {
    const prev = [...ZOOM_PRESETS].reverse().find(z => z < zoom - 0.001) ?? MIN_ZOOM;
    zoomAt(prev);
  }, [zoom, zoomAt]);

  const handleZoomReset = useCallback(() => {
    setZoom(1);
    setScrollOffset(0);
  }, []);

  // Keep refs for values the scroll loop needs without re-triggering the effect
  const currentTimeRef = useRef(currentTime);
  const scrollOffsetRef = useRef(scrollOffset);
  const ppsRef = useRef(pixelsPerSecond);
  useEffect(() => {
    currentTimeRef.current = currentTime;
    scrollOffsetRef.current = scrollOffset;
    ppsRef.current = pixelsPerSecond;
  }, [currentTime, scrollOffset, pixelsPerSecond]);

  // Auto-scroll while playing — reads currentTime from a ref so the effect
  // is only mounted/unmounted when isPlaying changes, NOT every frame.
  useEffect(() => {
    if (!isPlaying) return;

    let animationId: number;

    const tick = () => {
      const container = containerRef.current;
      if (!container) {
        animationId = requestAnimationFrame(tick);
        return;
      }

      const now = Date.now();
      if (now - lastScrollCheckRef.current > 80) {
        lastScrollCheckRef.current = now;

        const playheadX = (currentTimeRef.current / 1000) * ppsRef.current;
        const visibleWidth = container.clientWidth;
        const currentScroll = scrollOffsetRef.current;

        if (playheadX < currentScroll || playheadX > currentScroll + visibleWidth - 120) {
          setScrollOffset(Math.max(0, playheadX - 120));
        }
      }

      animationId = requestAnimationFrame(tick);
    };

    animationId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animationId);
    };
  }, [isPlaying]);

  // Format time display
  const formatTime = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    const millis = Math.floor((ms % 1000) / 10);
    return `${minutes}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(2, '0')}`;
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 rounded-lg overflow-hidden">
      {/* Timeline Controls */}
      <div className="flex items-center gap-2 p-2 bg-slate-900 border-b border-slate-700">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onTimeChange(0)}
          className="text-slate-400 hover:text-white"
        >
          <SkipBack className="w-4 h-4" />
        </Button>

        <Button
          size="sm"
          variant="default"
          onClick={onPlayPause}
          className={cn(
            'w-10 h-10 rounded-full',
            isPlaying ? 'bg-purple-600 hover:bg-purple-700' : 'bg-cyan-600 hover:bg-cyan-700'
          )}
        >
          {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => onTimeChange(totalDuration)}
          className="text-slate-400 hover:text-white"
        >
          <SkipForward className="w-4 h-4" />
        </Button>

        <div className="flex-1 flex items-center gap-2 px-4">
          <span className="text-cyan-400 font-mono text-sm min-w-[80px]">
            {formatTime(currentTime)}
          </span>
          <Slider
            value={[currentTime]}
            max={totalDuration}
            step={100}
            onValueChange={([value]) => onTimeChange(value)}
            className="flex-1"
            hideThumb
          />
          <span className="text-slate-400 font-mono text-sm min-w-[80px]">
            {formatTime(totalDuration)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {/* Playback speed selector */}
          <div className="flex items-center gap-0.5 mr-1">
            <Gauge className="w-3 h-3 text-slate-500" />
            {EDITOR_PLAYBACK_RATES.map(({ value, label }) => (
              <Button
                key={value}
                size="sm"
                variant={playbackRate === value ? 'default' : 'ghost'}
                className={cn(
                  'h-7 px-1.5 text-[10px]',
                  playbackRate === value
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'text-slate-400 hover:text-white'
                )}
                onClick={() => onPlaybackRateChange?.(value)}
              >
                {label}
              </Button>
            ))}
          </div>

          <span className="text-slate-600 text-xs mx-1">|</span>

          {/* Duet split view — both vocal tracks on separate pitch ladders */}
          {hasPlayerNotes && (
            <Button
              size="sm"
              variant={duetSplit ? 'default' : 'ghost'}
              onClick={() => setDuetSplit(prev => !prev)}
              title={t('editor.timeline.duetSplit')}
              aria-pressed={duetSplit}
              data-testid="editor-duet-split-toggle"
              className={duetSplit
                ? 'bg-purple-600 hover:bg-purple-700 text-white'
                : 'text-slate-400 hover:text-white'}
            >
              <Columns2 className="w-4 h-4" />
            </Button>
          )}

          {/* Beat snap toggle (magnet) */}
          {onToggleSnap && (
            <Button
              size="sm"
              variant={snapEnabled ? 'default' : 'ghost'}
              onClick={onToggleSnap}
              title={t('editor.timeline.snap')}
              className={snapEnabled
                ? 'bg-cyan-600 hover:bg-cyan-700 text-white'
                : 'text-slate-400 hover:text-white'}
              data-testid="editor-snap-toggle"
            >
              <Magnet className="w-4 h-4" />
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            onClick={handleZoomOut}
            disabled={zoom <= MIN_ZOOM}
            className="text-slate-400 hover:text-white"
          >
            <ZoomOut className="w-4 h-4" />
          </Button>
          <span className="text-slate-400 text-xs min-w-[50px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={handleZoomIn}
            disabled={zoom >= MAX_ZOOM}
            className="text-slate-400 hover:text-white"
          >
            <ZoomIn className="w-4 h-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={handleZoomReset}
            className="text-slate-400 hover:text-white"
          >
            <RotateCcw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Timeline Content */}
      <div
        ref={containerRef}
        className="flex-1 relative overflow-hidden cursor-crosshair"
        onWheel={handleScroll}
        onClick={handleTimelineClick}
      >
        {/* Notes area (R8: the pitch-graph/waveform strip that used to sit here
            was removed — the pitch ladder starts directly at the top now, right
            below the transport bar / sub-header) — one lane (combined) or up to
            four lanes (duet/trio/quartet split) */}
        <div
          className="absolute left-0 right-0"
          style={{
            top: 0,
            height: lanesTotalHeight,
          }}
>
          {lanes.map(lane => (
            <div
              key={lane.key}
              className="absolute left-0 right-0"
              style={{ top: lane.topOffset, height: lane.height }}
              onClick={makeLaneClick(lane)}
              onMouseDown={handleLaneMouseDown}
            >
              {/* Background grid — beat lines match the UltraStar export formula
                  (beatDuration = 15000/BPM, beats offset by GAP) */}
              <TimelineGrid
                viewportWidth={viewport.width - LEFT_GUTTER}
                pixelsPerSecond={pixelsPerSecond}
                scrollOffset={scrollOffset}
                bpm={song.bpm}
                gap={song.gap}
                minPitch={lane.minPitch}
                maxPitch={lane.maxPitch}
                pitchHeight={lane.pitchHeight}
              />

              {/* ── MIDI/KAR comparison overlay (3.5) ──
                  Hollow, dashed outline blocks in the SAME coordinate space as
                  NoteBlock (beat → x via the current song's bpm/gap, pitch → y),
                  but pointer-events-none and painted BELOW the real notes.
                  Pure editor state — never serialized, never exported. */}
              {comparisonNotes && comparisonNotes.length > 0 && (
                <div
                  className="absolute inset-0 ml-8 pointer-events-none"
                  aria-hidden
                  data-testid="editor-comparison-layer"
                >
                  {comparisonNotes
                    .filter(cn => cn.pitch >= lane.minPitch && cn.pitch <= lane.maxPitch)
                    .map((cn, i) => {
                      // Inverse of the export formula: beat n sits at GAP + n·15000/BPM
                      const startMs = song.gap + cn.beat * detailBeatDuration;
                      const startX = (startMs / 1000) * pixelsPerSecond - scrollOffset;
                      const width = Math.max(6, (cn.lengthBeats * detailBeatDuration / 1000) * pixelsPerSecond);
                      const blockHeight = Math.min(lane.pitchHeight - 1, Math.round(lane.pitchHeight * 0.96) + 4);
                      // 2px vertical offset keeps overlaps with real notes readable
                      const y = (lane.maxPitch - cn.pitch) * lane.pitchHeight + (lane.pitchHeight - blockHeight) / 2 + 2;
                      if (startX + width < 0 || startX > viewport.width) return null;
                      return (
                        <div
                          key={`cmp-${i}`}
                          className="absolute rounded border-2 border-dashed border-amber-500/70 bg-amber-500/5 opacity-60"
                          style={{
                            left: `${startX}px`,
                            top: `${y}px`,
                            width: `${width}px`,
                            height: `${blockHeight}px`,
                          }}
                        />
                      );
                    })}
                </div>
              )}

              {/* Pitch labels — R141: aligned to the note LINES (row centers).
                  Every natural note gets a label so a target pitch is found
                  instantly instead of counted up from C; black keys stay
                  unlabeled (they live between the lines). C keeps its bright
                  cyan octave-anchor styling. */}
              <div className="absolute left-0 top-0 bottom-0 w-8 bg-slate-900/80 border-r border-slate-700 z-20">
                {Array.from({ length: Math.floor(lane.maxPitch - lane.minPitch) + 1 }, (_, i) => {
                  const pitch = Math.round(lane.maxPitch) - i;
                  if (isBlackKeyPitch(pitch)) return null;
                  const label = naturalNoteLabel(pitch);
                  const isC = ((pitch % 12) + 12) % 12 === 0;
                  // Same formula/geometrie as the grid lines (fractional
                  // lane bounds included) → labels sit exactly ON the lines.
                  const lineY = pitchLineCenterY(lane.maxPitch, pitch, lane.pitchHeight);
                  // Skip labels whose line falls outside the lane (fractional
                  // bound edge case — keeps the gutter from bleeding into a
                  // neighbouring split lane).
                  if (lineY < 0 || lineY > (lane.maxPitch - lane.minPitch) * lane.pitchHeight) return null;
                  return (
                    <div
                      key={pitch}
                      className={cn(
                        'absolute right-0 pr-1 font-mono',
                        isC ? 'text-[10px] text-cyan-400' : 'text-[9px] text-slate-500'
                      )}
                      style={{ top: lineY - (isC ? 6 : 5) }}
                    >
                      {label}
                    </div>
                  );
                })}
              </div>

              {/* Lane badge (duet split) */}
              {lane.badge && (
                <div className={cn(
                  'absolute left-10 top-1 z-20 px-2 py-0.5 rounded-md border text-[10px] font-semibold tracking-wide backdrop-blur-sm pointer-events-none',
                  lane.badgeClass,
                )}>
                  {lane.badge}
                </div>
              )}

              {/* Lane divider (between split lanes) */}
              {lane.key !== 'combined' && lanes[lanes.length - 1]?.key !== lane.key && (
                <div className="absolute left-0 right-0 bottom-0 h-px bg-slate-600 z-10 pointer-events-none" />
              )}

              {/* Notes */}
              <div className="absolute inset-0 ml-8">
                {lane.notes.map(note => (
                  <NoteBlock
                    key={note.id}
                    note={note}
                    isSelected={selectedNoteId === note.id}
                    isMultiSelected={
                      selectedNoteId !== note.id &&
                      ((selectedNoteIds?.has(note.id) || false) || (marqueePreviewIds?.has(note.id) || false))
                    }
                    isPlayingNote={
                      isPlaying &&
                      currentTime >= note.startTime &&
                      currentTime < note.startTime + note.duration
                    }
                    zoom={zoom}
                    pixelsPerSecond={pixelsPerSecond}
                    scrollOffset={scrollOffset}
                    maxPitch={lane.maxPitch}
                    pitchHeight={lane.pitchHeight}
                    onClick={handleNoteClick}
                    onDragStart={handleNoteDragStart}
                    onDoubleClick={handleNoteDoubleClick}
                  />
                ))}
              </div>
            </div>
          ))}

          {/* Rubber-band (lasso) selection rectangle — dashed cyan overlay in
              content coordinates (LEFT_GUTTER offset included) */}
          {marqueeState?.active && (
            <div
              className="absolute z-40 border border-dashed border-cyan-400 bg-cyan-400/10 rounded-sm pointer-events-none"
              style={{
                left: LEFT_GUTTER + Math.min(marqueeState.startX, marqueeState.curX),
                top: Math.min(marqueeState.startY, marqueeState.curY),
                width: Math.abs(marqueeState.curX - marqueeState.startX),
                height: Math.abs(marqueeState.curY - marqueeState.startY),
              }}
              aria-hidden
              data-testid="editor-marquee-rect"
            />
          )}
        </div>

        {/* ── MIDI/KAR comparison legend chip (3.5) ──
            Non-blocking (pointer-events-none) except the ✕ clear button,
            which removes the reference overlay entirely. */}
        {comparisonNotes && comparisonNotes.length > 0 && (
          <div
            className="absolute z-30 flex items-center gap-1.5 pl-1.5 pr-1 py-0.5 rounded-md border border-amber-400/50 bg-amber-500/15 text-amber-300 text-[10px] font-semibold tracking-wide backdrop-blur-sm pointer-events-none"
            style={{ top: 4, left: LEFT_GUTTER + 8 }}
            data-testid="editor-comparison-legend"
          >
            <span
              className="w-3.5 h-2 rounded-sm border border-dashed border-amber-400/80 bg-amber-500/10"
              aria-hidden
            />
            {t('editor.midiImport.comparisonLegend')}
            {onClearComparison && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClearComparison();
                }}
                className="pointer-events-auto p-0.5 rounded hover:bg-amber-500/30 text-amber-300 transition-colors"
                title={t('editor.midiImport.comparisonClear')}
                aria-label={t('editor.midiImport.comparisonClear')}
                data-testid="editor-comparison-clear"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Lyric track */}
        <div
          className="absolute left-0 right-0 ml-8"
          style={{
            top: lanesTotalHeight,
            height: lyricTrackHeight
          }}
>
          <LyricTrack
            notes={allNotes}
            pixelsPerSecond={pixelsPerSecond}
            scrollOffset={scrollOffset}
            height={lyricTrackHeight}
            onLyricSelect={onNoteSelect}
            onLyricJump={handleLyricJump}
            selectedNoteId={selectedNoteId}
          />
        </div>

        {/* ── Note details band ("Noten-Details") ──
            R7 redesign: the input fields from the old left-panel note tab
            live HERE now — Lyric, Pitch (MIDI), Start (ms) and Duration (ms)
            are the primary editing surface, plus a DropUp menu for the note
            type (opens upward — the band sits at the bottom of the screen).
            R8: the band inherits the full height of the removed pitch graph —
            roomier inputs, compact chips.
            Non-duplicate info (frequency, beat, line, voice) stays as chips.
            Clicks are stopped so interacting with the band keeps the selection. */}
        <div
          className="absolute left-0 right-0 z-20 border-t border-slate-700 bg-slate-900/70 cursor-default overflow-hidden"
          style={{
            top: lanesTotalHeight + lyricTrackHeight,
            bottom: minimapHeight,
          }}
          onClick={(e) => e.stopPropagation()}
          data-testid="editor-note-details-band"
        >
          <div className="h-full flex flex-col px-3 py-2 min-w-0">
            {/* Header row: title + selection count + golden-notes coverage */}
            <div className="flex flex-wrap items-center gap-2 shrink-0 min-w-0">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 shrink-0">
                <Info className="w-3 h-3 text-cyan-400" aria-hidden />
                {t('editor.noteDetails.title')}
              </h3>
              {multiSelectCount > 1 && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-medium shrink-0"
                  data-testid="editor-note-details-count"
                >
                  {t('editor.noteDetails.selectedCount').replace('{count}', String(multiSelectCount))}
                </span>
              )}
              {/* Golden notes coverage (R140, user request 4): ticks + % of
                  golden notes plus the optimal recommendation (5–10% of
                  ticks) — updates just-in-time with every note edit. */}
              <div
                className="ml-auto flex items-center gap-1.5 shrink-0"
                title={`${t(`editor.noteDetails.goldenStatus${goldenNotesStat.status === 'low' ? 'Low' : goldenNotesStat.status === 'ok' ? 'Ok' : 'High'}`)} · ${t('editor.noteDetails.goldenOptimal')
                  .replace('{min}', String(goldenNotesStat.optimalMin))
                  .replace('{max}', String(goldenNotesStat.optimalMax))}`}
                data-testid="editor-golden-notes-stat"
              >
                <Star
                  className={cn(
                    'w-3 h-3',
                    goldenNotesStat.status === 'ok' ? 'text-amber-400' : goldenNotesStat.status === 'low' ? 'text-amber-400/60' : 'text-rose-400',
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    'text-[10px] font-mono font-semibold whitespace-nowrap tabular-nums',
                    goldenNotesStat.status === 'ok' ? 'text-emerald-300' : goldenNotesStat.status === 'low' ? 'text-amber-300/80' : 'text-rose-300',
                  )}
                  data-testid="editor-golden-notes-stat-value"
                >
                  {t('editor.noteDetails.goldenStat')
                    .replace('{golden}', String(goldenNotesStat.golden))
                    .replace('{total}', String(goldenNotesStat.total))
                    .replace('{pct}', goldenNotesStat.total > 0 ? goldenNotesStat.pct.toFixed(1) : '0.0')}
                </span>
                <span className="text-[10px] text-slate-500 whitespace-nowrap">
                  {t('editor.noteDetails.goldenOptimal')
                    .replace('{min}', String(goldenNotesStat.optimalMin))
                    .replace('{max}', String(goldenNotesStat.optimalMax))}
                </span>
              </div>
            </div>

            {selectedDetailNote ? (
              <NoteDetailsInputs
                key={selectedDetailNote.id}
                note={selectedDetailNote}
                beat={detailBeat}
                lineIndex={selectedLineIndex}
                onNoteUpdate={onNoteUpdate}
                onLyricChange={onLyricChange}
                onCommitHistory={onCommitHistory}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-600">
                {t('editor.noteDetails.hint')}
              </div>
            )}
          </div>
        </div>

        {/* Playhead — spans waveform + lanes + lyric track (minimap has its own) */}
        <div
          className={cn(
            'absolute w-0.5 bg-purple-500 z-30 cursor-ew-resize',
            isDraggingPlayhead && 'bg-purple-400'
          )}
          style={{
            left: `${playheadPosition + LEFT_GUTTER}px`,
            top: 0,
            bottom: minimapHeight,
          }}
          onMouseDown={handlePlayheadMouseDown}
        >
          {/* Playhead handle */}
          <div className="absolute -top-1 -left-2 w-4 h-4 bg-purple-500 rounded-full border-2 border-purple-400" />

          {/* Time indicator */}
          <div className="absolute -top-8 -left-8 px-1 py-0.5 bg-slate-800 border border-purple-500 rounded text-xs text-purple-300 font-mono whitespace-nowrap">
            {formatTime(currentTime)}
          </div>
        </div>

        {/* ── Footer pitch-graph minimap (YASS-style maneuver strip) ──
            Full-song pitch overview: click/drag seeks AND centers the viewport —
            fast maneuvering across the entire song. */}
        <PitchMinimap
          notes={allNotes}
          totalDuration={totalDuration}
          width={Math.max(1, viewport.width - LEFT_GUTTER)}
          height={minimapHeight}
          pixelsPerSecond={pixelsPerSecond}
          scrollOffset={scrollOffset}
          viewportWidth={Math.max(1, viewport.width - LEFT_GUTTER)}
          currentTime={currentTime}
          onScrub={(timeMs, centerViewport) => {
            onTimeChange(Math.max(0, Math.min(totalDuration, timeMs)));
            if (centerViewport) {
              const x = (timeMs / 1000) * pixelsPerSecond;
              const maxScroll = Math.max(0, totalWidth - (containerRef.current?.clientWidth || 0) + LEFT_GUTTER);
              setScrollOffset(Math.max(0, Math.min(maxScroll, x - (viewport.width - LEFT_GUTTER) / 2)));
            }
          }}
        />
      </div>
    </div>
  );
}

export default Timeline;
