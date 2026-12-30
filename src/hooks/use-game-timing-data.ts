'use client';

import { useMemo, useState, useEffect, useRef } from 'react';
import type { Song, Difficulty, LyricLine, Note } from '@/types/game';
import { calculateScoringMetadata } from '@/lib/game/scoring';
import {
  calculatePitchStats,
  PitchStats,
  NOTE_WINDOW,
  getVisibleNotes,
} from '@/lib/game/note-utils';
import type { TimingData } from '@/components/screens/game-screen-types';

interface GameTimingDataParams {
  effectiveSong: Song | null;
  isDuetMode: boolean;
  difficulty: Difficulty;
  currentTime: number;
}

interface GameTimingDataResult {
  timingData: TimingData | null;
  beatDuration: number;
  pitchStats: PitchStats;
  p1PitchStats: PitchStats;
  p2PitchStats: PitchStats;
  visibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  p1VisibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  p2VisibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  /** Ref updated by the game loop every rAF frame with frame-accurate visible notes. */
  visibleNotesRef: React.MutableRefObject<Array<Note & { lineIndex: number; line: LyricLine }>>;
  /** Ref for P1 visible notes (duet mode). */
  p1VisibleNotesRef: React.MutableRefObject<Array<Note & { lineIndex: number; line: LyricLine }>>;
  /** Ref for P2 visible notes (duet mode). */
  p2VisibleNotesRef: React.MutableRefObject<Array<Note & { lineIndex: number; line: LyricLine }>>;
  /** Ref to latest timingData, read by the game loop for per-frame note computation. */
  timingDataRef: React.MutableRefObject<TimingData | null>;
}

/**
 * Computes all timing-related data: note extraction, scoring metadata,
 * pitch stats, and visible notes. Extracted from useGameScreenLogic.
 */
export function useGameTimingData({
  effectiveSong,
  isDuetMode,
  difficulty,
  currentTime,
}: GameTimingDataParams): GameTimingDataResult {
  // ── Safety: load lyrics on-demand for duel/duet mode when effectiveSong has none ──
  const [duetFallbackLyrics, setDuetFallbackLyrics] = useState<LyricLine[] | null>(null);
  // Reset (mode/song change or song carries its own lyrics) via
  // adjust-during-render (React-Compiler: kein setState-in-Effect) — der
  // async-Load-Effect unten greift nur noch im Bedarfsfall.
  const needsFallback = !!(
    isDuetMode && effectiveSong && !(effectiveSong.lyrics && effectiveSong.lyrics.length > 0)
  );
  const [prevNeedsFallback, setPrevNeedsFallback] = useState(needsFallback);
  if (needsFallback !== prevNeedsFallback) {
    setPrevNeedsFallback(needsFallback);
    if (!needsFallback) setDuetFallbackLyrics(null);
  }
  // Song-Wechsel mit fortbestehendem Bedarf: auch dann alten Fallback
  // verwerfen (der Effect lädt die Lyrics des neuen Songs nach).
  const [prevFallbackSong, setPrevFallbackSong] = useState(effectiveSong);
  if (effectiveSong !== prevFallbackSong) {
    setPrevFallbackSong(effectiveSong);
    setDuetFallbackLyrics(null);
  }
  useEffect(() => {
    if (!needsFallback) return;
    // effectiveSong has no lyrics but we need them for the highway — try loading
    let cancelled = false;
    import('@/lib/game/song-lyrics-loader').then(({ loadSongLyrics }) => {
      loadSongLyrics(effectiveSong).then(lyrics => {
        if (cancelled || lyrics.length === 0) return;
        setDuetFallbackLyrics(lyrics);
      }).catch(() => {});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [needsFallback, effectiveSong]);

  // ── Song with fallback lyrics for timing computation ──
  const songForTiming = useMemo(() => {
    if (!effectiveSong) return null;
    if (duetFallbackLyrics && duetFallbackLyrics.length > 0) {
      return { ...effectiveSong, lyrics: duetFallbackLyrics };
    }
    return effectiveSong;
  }, [effectiveSong, duetFallbackLyrics]);

  // =====================================================
  // PRE-COMPUTE ALL TIMING DATA ONCE WHEN SONG LOADS
  // =====================================================
  const timingData = useMemo<TimingData | null>(() => {
    const src = songForTiming || effectiveSong;
    // Robustness: malformed/corrupted song data (e.g. legacy localStorage imports)
    // must not hard-crash the game — treat as "no timing data" instead.
    if (!src || !Array.isArray(src.lyrics) || src.lyrics.length === 0) return null;

    const allNotes: Array<Note & { lineIndex: number; line: LyricLine }> = [];
    const p1Notes: Array<Note & { lineIndex: number; line: LyricLine }> = [];
    const p2Notes: Array<Note & { lineIndex: number; line: LyricLine }> = [];

    // Determine if notes have explicit voice markers (P1/P2/P4/P8) — needed
    // before the forEach below.
    // Trio/quartet songs carry the extra voices as P4 (3rd) / P8 (4th). With
    // two singers available, those extra voices are sung by BOTH players
    // (like 'both' notes) — every note stays visible, singable and no voice
    // is silently dropped.
    const sortedLines = [...src.lyrics]
      .filter(line => line && Array.isArray(line.notes))
      .sort((a, b) => a.startTime - b.startTime);
    if (sortedLines.length === 0) return null;
    const hasExplicitPlayerMarkers = sortedLines.some(
      line => line.player === 'P1' || line.player === 'P2' || line.player === 'P4' || line.player === 'P8'
        || line.notes.some(n => n.player === 'P1' || n.player === 'P2' || n.player === 'P4' || n.player === 'P8'),
    );

    sortedLines.forEach((line, lineIndex) => {
      line.notes.forEach(note => {
        const noteWithLine = { ...note, lineIndex, line };
        allNotes.push(noteWithLine);

        if (isDuetMode) {
          if (hasExplicitPlayerMarkers) {
            // P1 notes only for player 1, P2 notes only for player 2.
            // 'both' notes AND extra trio/quartet voices (P4/P8) are sung by
            // BOTH players — with two mics, extra voices act as join-in parts.
            if (note.player === 'P1' || note.player === 'both' || note.player === 'P4' || note.player === 'P8') {
              p1Notes.push(noteWithLine);
            }
            if (note.player === 'P2' || note.player === 'both' || note.player === 'P4' || note.player === 'P8') {
              p2Notes.push(noteWithLine);
            }
          } else {
            // Duel / no markers — both players sing all notes
            p1Notes.push(noteWithLine);
            p2Notes.push(noteWithLine);
          }
        }
      });
    });

    allNotes.sort((a, b) => a.startTime - b.startTime);
    p1Notes.sort((a, b) => a.startTime - b.startTime);
    p2Notes.sort((a, b) => a.startTime - b.startTime);

    const p1Lines = sortedLines.filter(line => {
      if (hasExplicitPlayerMarkers) {
        return line.player === 'P1' || line.player === 'both' || line.player === 'P4' || line.player === 'P8';
      }
      return true;
    });

    const p2Lines = sortedLines.filter(line => {
      if (hasExplicitPlayerMarkers) {
        return line.player === 'P2' || line.player === 'both' || line.player === 'P4' || line.player === 'P8';
      }
      return true;
    });

    const beatDurationMs = src.bpm ? 15000 / src.bpm : 500;
    const scoringMetadata = calculateScoringMetadata(allNotes, beatDurationMs, difficulty);
    const p1ScoringMetadata = calculateScoringMetadata(p1Notes, beatDurationMs, difficulty);
    const p2ScoringMetadata = calculateScoringMetadata(p2Notes, beatDurationMs, difficulty);

    return {
      allNotes, sortedLines, noteCount: allNotes.length, lineCount: sortedLines.length,
      p1Notes, p2Notes, p1Lines, p2Lines,
      p1NoteCount: p1Notes.length, p2NoteCount: p2Notes.length,
      scoringMetadata, p1ScoringMetadata, p2ScoringMetadata,
      beatDuration: beatDurationMs,
    };
  // effectiveSong ist nur der FALLBACK (songForTiming || effectiveSong) und
  // bewusst nicht im Array: Das Song-Objekt ändert Identität bei jedem
  // Store-Update (~40/s), das Timing-Memo (alle Noten/Linien) müsste sonst
  // dauerhaft neu rechnen. songForTiming trägt die tatsächlichen Änderungen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songForTiming, isDuetMode, difficulty]);

  // ── Refs for direct game-loop access (BR-pattern) ──
  // The game loop updates visibleNotesRef every rAF frame with frame-accurate data.
  // Components read from these refs on each render for smooth scrolling.
  // The useMemo below also updates the refs as a fallback for when the game
  // loop hasn't started yet (pre-gameplay renders).
  const visibleNotesRef = useRef<Array<Note & { lineIndex: number; line: LyricLine }>>([]);
  const p1VisibleNotesRef = useRef<Array<Note & { lineIndex: number; line: LyricLine }>>([]);
  const p2VisibleNotesRef = useRef<Array<Note & { lineIndex: number; line: LyricLine }>>([]);
  const timingDataRef = useRef(timingData);
  // R136: mirror sync after commit (react-hooks/refs) — reader is the game
  // loop sub-hook (event-time).
  useEffect(() => {
    timingDataRef.current = timingData;
  });

  const beatDuration = timingData?.beatDuration || (effectiveSong?.bpm ? 15000 / effectiveSong.bpm : 500);

  // Calculate pitch ranges
  const pitchStats = useMemo<PitchStats>(() => {
    return calculatePitchStats(timingData?.allNotes);
  }, [timingData]);

  const p1PitchStats = useMemo<PitchStats>(() => {
    const notes = timingData?.p1Notes;
    if (!notes || notes.length === 0) return pitchStats;
    return calculatePitchStats(notes);
  }, [timingData, pitchStats]);

  const p2PitchStats = useMemo<PitchStats>(() => {
    const notes = timingData?.p2Notes;
    if (!notes || notes.length === 0) return pitchStats;
    return calculatePitchStats(notes);
  }, [timingData, pitchStats]);

  // Get visible notes using shared utility.
  // Also store in refs so the game loop can override with frame-accurate data.
  // R136: the ref writes left the memo body (react-hooks/refs — "Cannot
  // update ref during render") and run after commit instead. Gameplay
  // freshness is unchanged: the rAF game loop overrides the refs with
  // frame-accurate data anyway (BR-pattern, see above); the effect only
  // maintains the pre-gameplay fallback, one commit later than before —
  // invisible, since pre-gameplay renders show the static time-0 window.
  const visibleNotes = useMemo(() => {
    return getVisibleNotes(timingData?.allNotes, currentTime, NOTE_WINDOW);
  }, [currentTime, timingData]);

  const p1VisibleNotes = useMemo(() => {
    return getVisibleNotes(timingData?.p1Notes, currentTime, NOTE_WINDOW);
  }, [currentTime, timingData]);

  const p2VisibleNotes = useMemo(() => {
    return getVisibleNotes(timingData?.p2Notes, currentTime, NOTE_WINDOW);
  }, [currentTime, timingData]);

  useEffect(() => {
    visibleNotesRef.current = visibleNotes;
    p1VisibleNotesRef.current = p1VisibleNotes;
    p2VisibleNotesRef.current = p2VisibleNotes;
  });

  return {
    timingData,
    beatDuration,
    pitchStats,
    p1PitchStats,
    p2PitchStats,
    visibleNotes,
    p1VisibleNotes,
    p2VisibleNotes,
    visibleNotesRef,
    p1VisibleNotesRef,
    p2VisibleNotesRef,
    timingDataRef,
  };
}
