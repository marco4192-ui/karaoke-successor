'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { Song, Note, LyricLine, EMPTY_PLAYER_SCORE } from '@/types/game';
import { useGameStore } from '@/lib/game/store';
import { usePartyStore } from '@/lib/game/party-store';
import { useGameMedia } from '@/hooks/use-game-media';
import { useGameSettings } from '@/hooks/use-game-settings';
import { useMobileGameSync } from '@/hooks/use-mobile-game-sync';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import { getVisibleNotes, NOTE_WINDOW, calculatePitchStats } from '@/lib/game/note-utils';
import { writeGameClock } from '@/lib/game/game-clock';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import type { CptmPlayer, CptmSegment, CptmSettings, CptmRoundResult, GamePhase } from './cptm-types';
import { DEFAULT_CPTM_SETTINGS } from './cptm-types';

// ── Sub-hooks ──
import { useCompanionPitchPolling } from './cptm-companion-polling';
import { useCptmScoring } from './cptm-scoring';
import { useCptmTurnManagement, sendCompanionTurnSignal, buildCptmPlayerInfo } from './cptm-turn-management';
import { useCptmSeries } from './cptm-series';
import { usePtmMedley } from './use-ptm-medley';
import { useYouTubeGame } from '@/hooks/use-youtube-game';

// ===================== CONSTANTS =====================

/** Default lead time in seconds before segment end to start blink warning.
 *  2.2 (user request): fest auf 2 Sekunden — der Setup-Regler wurde entfernt. */
const DEFAULT_BLINK_LEAD_TIME = 2;

// ===================== HOOK INTERFACES =====================

interface CptmGameHookProps {
  players: CptmPlayer[];
  song: Song;
  segments: CptmSegment[];
  settings: CptmSettings | null;
  onUpdateGame: (_players: CptmPlayer[], _segments: CptmSegment[]) => void;
  onEndGame: () => void;
  onNavigate?: (_screen: string) => void;
}

interface CptmGameHookReturn {
  // Phase
  phase: GamePhase;
  countdown: number;

  // Media
  effectiveSong: Song | null;
  mediaLoaded: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Song whose audio actually plays (current medley snippet in medley mode). */
  audioSong: Song | null;
  isMedleyMode: boolean;
  isPlaying: boolean;
  currentTime: number;

  // ── Streaming platform (YouTube/Dailymotion/Vimeo/Rutube/VK/Bilibili/
  //    Niconico — full-stream songs without local media, same contract as
  //    ptm-game-hook) ──
  /** True when the song's video is a YouTube stream. */
  isYouTube: boolean;
  /** YouTube video id (null for other platforms / local media). */
  youtubeVideoId: string | null;
  /** True when the YouTube player provides the audio. */
  useYouTubeAudio: boolean;
  /** Detected streaming platform of the song's video URL. */
  videoPlatform: import('@/lib/url-utils').VideoPlatform;
  /** Full platform video URL (non-YouTube players). */
  platformVideoUrl: string | null;
  /** True when ANY streaming player provides the audio. */
  usePlatformAudio: boolean;
  /** Ad state (platform streams may run ads — the game pauses meanwhile). */
  isAdPlaying: boolean;
  adCountdown: number | undefined;
  adPlatformLabel: string;
  /** Manual song-start gate (Bilibili / dead Niconico API). */
  manualStartPending: boolean;
  manualStartConfirmed: boolean;
  confirmManualStart: () => void;
  requestManualGate: () => void;
  /** Platform player time report in MILLISECONDS. */
  onYoutubeTimeUpdate: (_time: number) => void;
  handleAdStart: () => void;
  handleAdEnd: () => void;

  // Game state
  currentPlayerIndex: number;
  currentPlayer: CptmPlayer | undefined;
  players: CptmPlayer[];

  // Note data
  allNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  sortedLines: LyricLine[];
  /** Real pitch stats from the song's notes. */
  pitchStats: ReturnType<typeof import('@/lib/game/note-utils').calculatePitchStats>;
  /** @deprecated Scoring is now segment-scoped inside useCptmScoring. Always null. */
  scoringMeta: null;
  visibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  /** Live note-hit samples for the NoteHighway fill/miss rendering. */
  notePerformance: import('./cptm-scoring').CptmNotePerformance;
  displayDuration: number;

  // Settings
  showBackgroundVideo: boolean;
  useAnimatedBackground: boolean;
  safeSettings: CptmSettings;

  // Series
  cptmSeriesHistory: CptmRoundResult[];
  currentSegmentIndex: number;
  /** HUD time/progress — snippet-RELATIVE in medley mode (resets per
   *  snippet), whole-song otherwise. */
  hudCurrentTime: number;
  hudDuration: number;

  // Callbacks
  startGame: () => Promise<void>;
  togglePause: () => void;
  showPauseDialog: () => void;
  requestEndSongEarly: () => void;
  handleEndSong: () => void;
  handleMediaEnded: () => void;
  /** Decorative background-video end — never ends a (medley) game. */
  handleBackgroundVideoEnded: () => void;
  /** Medley media-error recovery (retry with a replacement snippet). */
  handleMedleyMediaError: () => void;
  isRetryingMedleySnippet: boolean;
  handleContinue: () => void;
  handleEndSeries: () => void;
  handleEndSeriesComplete: () => void;
  onEndGame: () => void;
}

// ===================== MAIN HOOK =====================

export function useCptmGameLogic({
  players: initialPlayers,
  song,
  segments: initialSegments,
  settings,
  onUpdateGame,
  onEndGame,
  onNavigate,
}: CptmGameHookProps): CptmGameHookReturn {
  const safeSettings: CptmSettings = settings ?? DEFAULT_CPTM_SETTINGS;

  // ── Party store selectors ──
  const setIsSongPlaying = usePartyStore(s => s.setIsSongPlaying);
  const pauseDialogAction = usePartyStore(s => s.pauseDialogAction);
  const setPauseDialogAction = usePartyStore(s => s.setPauseDialogAction);
  const cptmSeriesHistory = usePartyStore(s => s.cptmSeriesHistory);
  const setCptmSeriesHistory = usePartyStore(s => s.setCptmSeriesHistory);
  const setCptmPlayers = usePartyStore(s => s.setCptmPlayers);
  const setCptmSong = usePartyStore(s => s.setCptmSong);
  const setCptmSegments = usePartyStore(s => s.setCptmSegments);
  const setCptmSettings = usePartyStore(s => s.setCptmSettings);
  const cptmSongSelection = usePartyStore(s => s.cptmSongSelection);
  const { setGameMode, resetGame } = useGameStore();

  // ── Refs for cleanup ──
  const lastIsSongPlayingRef = useRef(false);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountGuardRef = useRef(false);

  // ── Phase management ──
  const [phase, setPhaseRaw] = useState<GamePhase>('intro');
  // Plain setter — the ptm-phase-changed event is dispatched from the [phase]
  // effect below (after commit), same safe pattern as ptm-game-hook/medley.
  const setPhase = useCallback((newPhase: GamePhase | ((prev: GamePhase) => GamePhase)) => {
    setPhaseRaw(newPhase);
  }, []);
  const [countdown] = useState(3);

  // ── Dispatch phase for companion mirroring whenever it commits ──
  // Covers the initial 'intro' phase on mount AND every later change.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ptm-phase-changed', { detail: { phase } }));
  }, [phase]);

  // ── Media: URL restoration, lyrics, media element refs ──
  const {
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
  } = useGameMedia(song);

  // ── Game settings (display preferences) ──
  const {
    showBackgroundVideo,
    useAnimatedBackground,
  } = useGameSettings();

  // ── Playback state ──
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Streaming platform (full-stream songs) ──
  // ═══════════════════════════════════════════════════════
  // Same wiring as ptm-game-hook: platform detection (also covers a platform
  // URL that landed in videoBackground via the Tauri import path), ad pause/
  // resume and the manual start gate. CPTM previously hardcoded isYouTube:
  // false — a streaming-only song (AllKaraoke concept: #VIDEO YouTube URL,
  // no local media) had NO audio source at all and the game ran silently.
  const [youtubeTime, setYoutubeTime] = useState(0);
  const {
    youtubeVideoId,
    isYouTube,
    useYouTubeAudio,
    videoPlatform,
    platformVideoUrl,
    adPlatformLabel,
    usePlatformAudio,
    isAdPlaying,
    adCountdown,
    manualStartPending,
    manualStartConfirmed,
    confirmManualStart,
    requestManualGate,
    handleAdStart,
    handleAdEnd,
  } = useYouTubeGame({
    effectiveSong,
    isPlaying,
    setIsPlaying,
  });

  // ── Player state (local, mutable for performance) ──
  const playersRef = useRef<CptmPlayer[]>(
    initialPlayers.map(p => ({ ...p, ...EMPTY_PLAYER_SCORE }))
  );
  const [, rerender] = useState(0);
  const forceRender = useCallback(() => rerender(n => n + 1), []);
  const fallbackLyricsRef = useRef<LyricLine[] | null>(null);

  // ── Blink lead time from settings (default 3s) ──
  const blinkLeadTime = safeSettings.blinkWarning ?? DEFAULT_BLINK_LEAD_TIME;

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Series management ──
  // ═══════════════════════════════════════════════════════
  const {
    recordRound,
    handleContinue,
    handleEndSeries,
    handleEndSeriesComplete,
  } = useCptmSeries({
    effectiveSong,
    song,
    playersRef,
    cptmSeriesHistory,
    setCptmSeriesHistory,
    setCptmPlayers,
    setCptmSong,
    setCptmSegments,
    setCptmSettings,
    cptmSongSelection,
    setGameMode,
    resetGame,
    setIsSongPlaying,
    lastIsSongPlayingRef,
    setPhase,
    onNavigate,
  });

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Turn management (schedule + segments) ──
  // ═══════════════════════════════════════════════════════
  const {
    currentPlayerIndex,
    currentSegmentIndex,
    currentPlayer,
    currentPlayerIndexRef,
  } = useCptmTurnManagement({
    initialPlayers,
    initialSegments,
    playersRef,
    phase,
    isPlaying,
    currentTime,
    blinkLeadTime,
    onUpdateGame,
    recordRound,
    setIsPlaying,
    setPhase,
  });

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Medley mode (same engine as PTM) ──
  // CPTM medley rounds store their snippets in the shared ptmMedleySnippets
  // party-store slot (see party-game-screens 'ptm-next-medley'), but the
  // CPTM game hook never READ them — the game played the FIRST snippet's
  // song for all segments while the segment schedule pointed into OTHER
  // songs (user item: check the PTM tasks for CPTM too). Reusing the PTM
  // medley sub-hook gives CPTM the same persistent-<audio> snippet handoff,
  // videoGap-aware background-video sync and drift correction.
  // ═══════════════════════════════════════════════════════
  const cptmSegmentSwitchHandledRef = useRef(false);
  const {
    isMedleyMode,
    currentSnippet: cptmCurrentSnippet,
    audioSong,
    handleMediaError: handleMedleyMediaError,
    isRetryingSnippet: isRetryingMedleySnippet,
  } = usePtmMedley({
    phase,
    isPlaying,
    // Full-stream songs: the medley sub-hook must not touch media elements
    // for platform playback (same guard as ptm-game-hook).
    isYouTube: isYouTube || !!platformVideoUrl,
    effectiveSong,
    currentSegmentIndex,
    segmentCount: initialSegments.length,
    fallbackLyricsRef,
    unmountGuardRef,
    audioRef,
    videoRef,
    recordRound: () => recordRound(),
    setPhase,
    setIsPlaying,
    segmentSwitchHandledRef: cptmSegmentSwitchHandledRef,
    forceRender,
  });

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Companion pitch polling ──
  // ═══════════════════════════════════════════════════════
  // R126 (Scoring-Parität): difficulty passed so the per-profile stabilizer
  // runs at the desktop detector's frame depth (hard = 4) — CPTM companions
  // are now scored on the same note quality as PTM's mic players.
  const companionPitchCacheRef = useCompanionPitchPolling(phase, isPlaying, safeSettings.difficulty);

  // ── Mobile game sync ──
  useMobileGameSync(effectiveSong, isPlaying && phase === 'playing', 'companion-singalong', phase === 'song-results' || phase === 'series-results');

  // ── Song playing status for Escape handler ──
  useEffect(() => {
    const newVal = isPlaying && phase === 'playing';
    if (lastIsSongPlayingRef.current !== newVal) {
      lastIsSongPlayingRef.current = newVal;
      setIsSongPlaying(newVal);
    }
  }, [isPlaying, phase, setIsSongPlaying]);

  // ── Round-recorded guard to prevent double recordRound() ──
  // (Declared early: the pause/resume dialog effect below reads it to
  // suppress an auto-resume for a round that ended via EndSong.)
  const roundRecordedRef = useRef(false);

  // ── Pause / Resume sync (R37: latch-based, medley pattern) ──
  // Mirrors the PTM pattern from ptm-hud-controls.tsx:
  // When pauseDialogAction is set (by ESC or PauseButton), pause audio + game loop.
  // When it's cleared (Resume clicked in SongPauseDialog), resume everything.
  //
  // R37 FIX (stuck resume): the old prev-based resume
  // (`prev === 'song-pause' && now null`) missed the sequence
  // 'song-pause' → 'party-leave' → null (desktop ESC-ESC → Back): at the null
  // transition prev was 'party-leave', so a paused CPTM song NEVER resumed
  // and hung until the round was manually ended. The wasPausedByDialogRef
  // latch records "we paused via a dialog" and resumes on the FIRST null
  // transition regardless of which dialog closed. Pausing now also freezes
  // for ANY open dialog (BR parity, R20-2): a 'party-leave' dialog opened
  // while playing stops the media instead of letting it run behind the
  // confirmation.
  const wasPausedByDialogRef = useRef(false);
  useEffect(() => {
    if (pauseDialogAction === null) {
      if (wasPausedByDialogRef.current) {
        wasPausedByDialogRef.current = false;
        // Resume — only when still in the playing phase AND the round was
        // not recorded meanwhile (song ended via 'song-end-early' or the
        // companion EndSong command must NOT restart the media).
        if (phase === 'playing' && !roundRecordedRef.current) {
          audioRef.current?.play().catch(() => {});
          videoRef.current?.play().catch(() => {});
          setIsPlaying(true);
          setIsSongPlaying(true);
          lastIsSongPlayingRef.current = true;
        }
      }
      return;
    }
    if (pauseDialogAction === 'song-end-early') {
      // Abort clicked in pause dialog for CPTM — end song with evaluation
      setPauseDialogAction(null);
      if (!roundRecordedRef.current) {
        roundRecordedRef.current = true;
        audioRef.current?.pause();
        videoRef.current?.pause();
        setIsPlaying(false);
        setIsSongPlaying(false);
        recordRound();
        setPhase('song-results');
        sendCompanionTurnSignal(null, null, null, false);
      }
      return;
    }
    // Any other open dialog ('song-pause', 'party-leave') while playing → freeze
    if (isPlaying) {
      wasPausedByDialogRef.current = true;
      audioRef.current?.pause();
      videoRef.current?.pause();
      // Media-Freeze bleibt synchron (externes System); die State-Updates
      // laufen im Microtask — kein synchrones setState im Effect-Body
      // (react-hooks/set-state-in-effect), das Ref-Stempel direkt.
      lastIsSongPlayingRef.current = false;
      void Promise.resolve().then(() => {
        setIsPlaying(false);
        setIsSongPlaying(false);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pauseDialogAction, isPlaying, phase, setIsSongPlaying]);

  // ── Safety: load lyrics if effectiveSong has no lyrics ──
  useEffect(() => {
    const src = effectiveSong;
    if (!src) {
      fallbackLyricsRef.current = null;
      return;
    }
    if (src.lyrics && src.lyrics.length > 0) {
      if (fallbackLyricsRef.current) {
        fallbackLyricsRef.current = null;
      }
      return;
    }
    let cancelled = false;
    import('@/lib/game/song-library').then(({ getSongByIdWithLyrics }) => {
      getSongByIdWithLyrics(src.id).then(songWithLyrics => {
        if (cancelled || !songWithLyrics?.lyrics?.length) return;
        fallbackLyricsRef.current = songWithLyrics.lyrics;
        forceRender();
      }).catch(() => {});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [effectiveSong, forceRender]);

  // ── Build notesSource from the AUDIO song (with fallback lyrics) ──
  // In medley mode the audio song is the CURRENT SNIPPET's song — notes and
  // lyrics must follow what is actually audible, not the initial pick.
  // R136: the fallback lyrics were ref-copied per render and read in the
  // memo (react-hooks/refs taint chain: fallbackRef → notesSource →
  // allNotes → sub-hooks). The render read now goes through the sanctioned
  // useSyncExternalStore bridge — value and freshness identical: writers
  // (safety effect, startGame, medley sub-hook) reassign the ref and call
  // forceRender, so every render sees the last committed value.
  const fallbackLyrics = useRefSnapshot(fallbackLyricsRef);
  const notesSong = audioSong ?? effectiveSong;
  const notesSource = useMemo(() => {
    if (!notesSong) return null;
    if (notesSong.lyrics && notesSong.lyrics.length > 0) return notesSong;
    if (fallbackLyrics && fallbackLyrics.length > 0) {
      return { ...notesSong, lyrics: fallbackLyrics };
    }
    return notesSong;
  }, [notesSong, fallbackLyrics]);

  // ── Pre-compute note data for highway ──
  const { allNotes, sortedLines } = useMemo(() => {
    if (!notesSource?.lyrics?.length) {
      return { allNotes: [], sortedLines: [] };
    }

    const notes: Array<Note & { lineIndex: number; line: LyricLine }> = [];
    const lines = [...notesSource.lyrics].sort((a, b) => a.startTime - b.startTime);

    lines.forEach((line, lineIndex) => {
      line.notes.forEach(note => {
        notes.push({ ...note, lineIndex, line });
      });
    });
    notes.sort((a, b) => a.startTime - b.startTime);

    return { allNotes: notes, sortedLines: lines };
  }, [notesSource]);

  const visibleNotes = useMemo(
    () => getVisibleNotes(allNotes, currentTime, NOTE_WINDOW),
    [currentTime, allNotes]
  );

  // Real pitch stats from the song's notes (replaces the hardcoded
  // 40-80 range that mis-scaled the note highway).
  const pitchStats = useMemo(() => calculatePitchStats(allNotes), [allNotes]);

  // ═══════════════════════════════════════════════════════
  // ── SUB-HOOK: Scoring ──
  // ═══════════════════════════════════════════════════════
  const { notePerformance } = useCptmScoring({
    phase,
    isPlaying,
    playersRef,
    currentPlayerIndex,
    companionPitchCacheRef,
    notesSource,
    currentTime,
    difficulty: safeSettings.difficulty,
    allNotes,
    segments: initialSegments,
    currentSegmentIndex,
    forceRender,
  });

  // ── RAF-based time tracking (smooth ~40fps) ──
  const lastCurrentTimeUpdateRef = useRef(0);
  const currentTimeRef = useRef(currentTime);
  // R136: mirror sync after commit (react-hooks/refs) — readers are the RAF
  // loop and the wall-clock fallback below, all event-/effect-time.
  useEffect(() => {
    currentTimeRef.current = currentTime;
  });
  // Wall-clock fallback when no media is playing (audio failed/stalled):
  // without this the game would hang forever at the current time.
  const fallbackClockRef = useRef<{ base: number; startedAt: number | null }>({ base: 0, startedAt: null });

  // ── Platform clock (full-stream songs) ──
  // The streaming player reports its position via onYoutubeTimeUpdate in
  // coarse ~100 ms steps; the refs mirror the latest report for the RAF
  // loop (same "latest value" pattern as use-ptm-time-tracking.ts).
  const youtubeTimeRef = useRef(youtubeTime);
  useEffect(() => {
    youtubeTimeRef.current = youtubeTime;
  }, [youtubeTime]);
  // Wall-clock anchor of the last platform report — extrapolating between
  // reports keeps the note stream smooth instead of stepping in 100 ms jumps.
  const platformWallRef = useRef(0);
  useEffect(() => {
    platformWallRef.current = performance.now();
  }, [youtubeTime]);

  useEffect(() => {
    if (phase !== 'playing' || !isPlaying) {
      fallbackClockRef.current.startedAt = null;
      return;
    }
    let rafId: number;
    // R119 — diagnostics context (Shift+F9 report).
    perfDiag.setContext('Modus', 'cptm-party');

    const timeLoop = () => {
      let elapsedMs: number;

      if (usePlatformAudio && youtubeTimeRef.current > 0) {
        // Streaming-platform clock (YouTube/Dailymotion/Vimeo/…) — the
        // platform player provides the audio, its time IS the game clock.
        // Extrapolated between the coarse reports (lead clamped to 150 ms).
        const age = performance.now() - platformWallRef.current;
        const lead = Math.max(0, Math.min(age, 150));
        elapsedMs = youtubeTimeRef.current + lead;
        fallbackClockRef.current.startedAt = null;
      } else if (audioRef.current && !audioRef.current.paused && audioRef.current.readyState >= 2) {
        elapsedMs = audioRef.current.currentTime * 1000;
        fallbackClockRef.current.startedAt = null;
      } else if (videoRef.current && !videoRef.current.paused && videoRef.current.readyState >= 2) {
        elapsedMs = videoRef.current.currentTime * 1000;
        fallbackClockRef.current.startedAt = null;
      } else {
        // No media element playing — advance via wall clock so the game
        // (segments, turn switching, results) still progresses.
        const fc = fallbackClockRef.current;
        if (fc.startedAt === null) {
          fc.base = currentTimeRef.current;
          fc.startedAt = performance.now();
        }
        elapsedMs = fc.base + (performance.now() - fc.startedAt);
      }

      const now = performance.now();
      // R116: unthrottled frame clock — the CPTM NoteHighway positions its
      // note elements at display refresh rate via direct DOM writes
      // (independent of the 25 ms React state gate below).
      writeGameClock(elapsedMs);
      if (now - lastCurrentTimeUpdateRef.current >= 25) {
        setCurrentTime(elapsedMs);
        lastCurrentTimeUpdateRef.current = now;
      }

      rafId = requestAnimationFrame(timeLoop);
    };

    rafId = requestAnimationFrame(timeLoop);
    return () => cancelAnimationFrame(rafId);
    // usePlatformAudio is a per-song constant (its identity gates the
    // platform-vs-media clock choice); everything per-frame runs off refs.
  }, [phase, isPlaying, usePlatformAudio, audioRef, videoRef]);

  // ── Legacy timeupdate fallback (non-playing phases) ──
  useEffect(() => {
    if (phase === 'playing') return;

    if (usePlatformAudio) {
      setCurrentTime(youtubeTimeRef.current);
      return;
    }

    const audio = audioRef.current;
    if (audio) {
      const handleTimeUpdate = () => setCurrentTime(audio.currentTime * 1000);
      audio.addEventListener('timeupdate', handleTimeUpdate);
      return () => audio.removeEventListener('timeupdate', handleTimeUpdate);
    }

    const video = videoRef.current;
    if (video) {
      const handleTimeUpdate = () => setCurrentTime(video.currentTime * 1000);
      video.addEventListener('timeupdate', handleTimeUpdate);
      return () => video.removeEventListener('timeupdate', handleTimeUpdate);
    }
  }, [audioRef, videoRef, effectiveSong, phase, usePlatformAudio]);

  // ── Display duration ──
  const displayDuration = useMemo(() => {
    if (!effectiveSong) return 0;
    if (effectiveSong.end) return effectiveSong.end;
    return effectiveSong.duration;
  }, [effectiveSong]);

  // ── HUD-Zeit (User-Punkt 2): Im Medley snippet-relativer Timecode/Balken —
  // vorher lief der absolute Medien-Timer weiter (Balken ab Snippet 2 dauer-
  // haft „voll", Timecode nie zurückgesetzt). ──
  const currentCptmSegment = initialSegments[currentSegmentIndex];
  const hudDuration = isMedleyMode && currentCptmSegment
    ? Math.max(1, currentCptmSegment.endTime - currentCptmSegment.startTime)
    : displayDuration;
  const hudCurrentTime = isMedleyMode && currentCptmSegment
    ? Math.max(
        0,
        Math.min(currentTime - currentCptmSegment.startTime, currentCptmSegment.endTime - currentCptmSegment.startTime),
      )
    : currentTime;

  // ── Cleanup: reset isSongPlaying on unmount ──
  useEffect(() => {
    unmountGuardRef.current = false;
    return () => {
      unmountGuardRef.current = true;
      setIsSongPlaying(false);
      lastIsSongPlayingRef.current = false;
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
      }
      if (countdownRetryRef.current) {
        clearTimeout(countdownRetryRef.current);
        countdownRetryRef.current = null;
      }
      // Clear companion turn signal on unmount
      sendCompanionTurnSignal(null, null, null, false);
    };
  }, [setIsSongPlaying]);

  // ── Start game (no countdown for CPTM — straight to playing) ──
  const startGame = async () => {
    // Guard: ensure lyrics are available before starting
    const songToCheck = notesSource || effectiveSong;
    if (!songToCheck?.lyrics || songToCheck.lyrics.length === 0) {
      // eslint-disable-next-line no-console
      console.warn('[CPTM] No lyrics loaded, attempting reload...');
      try {
        const { getSongByIdWithLyrics } = await import('@/lib/game/song-library');
        if (!effectiveSong) return;
        const songWithLyrics = await getSongByIdWithLyrics(effectiveSong.id);
        if (songWithLyrics?.lyrics?.length) {
          fallbackLyricsRef.current = songWithLyrics.lyrics;
          forceRender();
        }
      } catch { /* non-critical */ }
    }

    // DO-NOT-CHANGE: CPTM skips the countdown phase entirely — players are
    // signaled via companion apps and switch seamlessly without a visible 3-2-1.
    setPhase('playing');
    setIsPlaying(true);
    setCurrentTime(0);

    // Send "YOUR TURN" to the first player's companion
    const firstPlayer = playersRef.current[currentPlayerIndexRef.current];
    if (firstPlayer) {
      sendCompanionTurnSignal(firstPlayer.id, null, null, true, {
        currentPlayerName: firstPlayer.name,
        currentPlayerColor: firstPlayer.color,
        players: buildCptmPlayerInfo(playersRef.current),
      });
    }

    requestAnimationFrame(() => {
      // Full-stream songs: NO media element exists — the platform player
      // (rendered by GameBackground) starts itself via isPlaying=true and
      // reports its position through onYoutubeTimeUpdate. Medley snippets
      // start at the song's #START (same limitation as PTM).
      if (usePlatformAudio) return;
      // Medley: snippet 0 starts mid-song — seek to its start (the medley
      // sub-hook also seeks on its first effect run; this covers the race
      // where play() starts before that effect fires). Non-medley: 0.
      const seekTo = isMedleyMode && cptmCurrentSnippet
        ? cptmCurrentSnippet.startTime / 1000
        : 0;
      // Background video honours the song's videoGap (see PTM/normal game).
      const bgVideoSeekTo = (audioRef.current && videoRef.current && videoRef.current !== audioRef.current)
        ? Math.max(0, seekTo - ((notesSong?.videoGap || 0) / 1000))
        : seekTo;
      if (audioRef.current) {
        audioRef.current.currentTime = seekTo;
        audioRef.current.play().catch(() => {});
        if (videoRef.current && videoRef.current !== audioRef.current && videoRef.current.paused) {
          videoRef.current.currentTime = bgVideoSeekTo;
          videoRef.current.play().catch(() => {});
        }
      } else if (videoRef.current) {
        videoRef.current.currentTime = seekTo;
        videoRef.current.play().catch(() => {});
      } else {
        // Media element not ready yet — retry shortly
        // eslint-disable-next-line no-console
        console.warn('[CPTM] No media element available at game start, retrying...');
        countdownRetryRef.current = setTimeout(() => {
          countdownRetryRef.current = null;
          if (unmountGuardRef.current) return;
          if (audioRef.current) {
            audioRef.current.currentTime = seekTo;
            audioRef.current.play().catch(() => {});
          } else if (videoRef.current) {
            videoRef.current.currentTime = seekTo;
            videoRef.current.play().catch(() => {});
          }
        }, 300);
      }
    });
  };

  // ── Toggle pause/resume ──
  const togglePause = useCallback(() => {
    if (isPlaying) {
      if (audioRef.current && !audioRef.current.paused) audioRef.current.pause();
      // Platform streams pause via isPlaying=false (the player reacts to the
      // prop) — the hidden video must not be touched for platform playback.
      if (videoRef.current && !videoRef.current.paused && !usePlatformAudio) videoRef.current.pause();
      setIsPlaying(false);
      setIsSongPlaying(false);
      lastIsSongPlayingRef.current = false;
    } else if (phase === 'playing') {
      setIsPlaying(true);
      if (audioRef.current && audioRef.current.paused) audioRef.current.play().catch(() => {});
      if (videoRef.current && videoRef.current.paused && !usePlatformAudio) videoRef.current.play().catch(() => {});
    }
  }, [isPlaying, phase, audioRef, videoRef, usePlatformAudio, setIsSongPlaying]);

  // ── Show pause dialog (routes through party store like PTM) ──
  const showPauseDialog = useCallback(() => {
    if (isPlaying) {
      setPauseDialogAction('song-pause');
    } else if (phase === 'playing') {
      setPauseDialogAction(null);
    }
  }, [isPlaying, phase, setPauseDialogAction]);

  // ── Request end song early — closes pause dialog, triggers evaluation ──
  const requestEndSongEarly = useCallback(() => {
    setPauseDialogAction(null);
    // Small delay to let the dialog close before transitioning
    setTimeout(() => {
      if (roundRecordedRef.current) return;
      roundRecordedRef.current = true;
      audioRef.current?.pause();
      videoRef.current?.pause();
      setIsPlaying(false);
      recordRound();
      setPhase('song-results');
      sendCompanionTurnSignal(null, null, null, false);
    }, 100);
  }, [recordRound, audioRef, videoRef, setIsPlaying, setPhase, setPauseDialogAction]);

  // ── Handle ending the song early ──
  const handleEndSong = useCallback(() => {
    audioRef.current?.pause();
    videoRef.current?.pause();
    if (roundRecordedRef.current) return;
    roundRecordedRef.current = true;
    setIsPlaying(false);
    recordRound();
    setPhase('song-results');
    sendCompanionTurnSignal(null, null, null, false);
  }, [recordRound, audioRef, videoRef, setPhase]);

  // ── Shared handler for audio/video end ──
  // MEDLEY-AWARE (user item: check the PTM tasks for CPTM too): in medley
  // mode a media 'ended' event may NOT end the game. The persistent <audio>
  // holds the snippet's FULL song file — 'ended' fires when the file ends
  // slightly before the segment boundary (duration mismatch), and the
  // decorative background <video> is a separate, often shorter file. CPTM's
  // time tracking has a WALL-CLOCK FALLBACK that keeps advancing currentTime
  // when no media plays, so the segment schedule stays authoritative: the
  // turn-management effect performs the switch to the next snippet (which
  // loads + plays its own media) and ends the game after the LAST segment.
  const handleMediaEnded = useCallback(() => {
    if (phase === 'playing' && isMedleyMode) {
      // Primary media hit its file end before the segment boundary. The
      // wall-clock fallback would crawl to the boundary in real time — jump
      // the clock there instead; the turn-management effect performs the
      // segment switch (which loads + plays the NEXT snippet's media) and
      // ends the game after the LAST segment.
      const seg = initialSegments[currentSegmentIndex];
      if (seg) setCurrentTime(seg.endTime);
      return;
    }
    if (phase === 'playing') {
      if (roundRecordedRef.current) return;
      roundRecordedRef.current = true;
      setIsPlaying(false);
      recordRound();
      setPhase('song-results');
      sendCompanionTurnSignal(null, null, null, false);
    }
  }, [phase, recordRound, isMedleyMode, initialSegments, currentSegmentIndex, setPhase]);

  // ── Decorative background-video end (GameBackground onVideoEnded) ──
  // Never ends a medley game (segment schedule is authoritative); in a
  // normal song only meaningful when the video IS the primary media.
  const handleBackgroundVideoEnded = useCallback(() => {
    if (isMedleyMode) return;
    if (audioRef.current?.src) return; // separate audio drives the game
    handleMediaEnded();
  }, [isMedleyMode, audioRef, handleMediaEnded]);

  // ── Return ──
  // R136: players is the render-safe snapshot of the mutable playersRef
  // (same stable array identity — memoized HUD children keep working with
  // the renderTick as their score-change signal; forceRender drives the
  // re-renders, see use-ref-snapshot.ts).
  const players = useRefSnapshot(playersRef);
  return {
    // Phase
    phase,
    countdown,

    // Media
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
    audioSong,
    isMedleyMode,
    isPlaying,
    currentTime,

    // Streaming platform (full-stream songs)
    isYouTube,
    youtubeVideoId,
    useYouTubeAudio,
    videoPlatform,
    platformVideoUrl,
    usePlatformAudio,
    isAdPlaying,
    adCountdown,
    adPlatformLabel,
    manualStartPending,
    manualStartConfirmed,
    confirmManualStart,
    requestManualGate,
    onYoutubeTimeUpdate: setYoutubeTime,
    handleAdStart,
    handleAdEnd,

    // Game state
    currentPlayerIndex,
    currentPlayer,
    players,

    // Note data
    allNotes,
    sortedLines,
    pitchStats,
    scoringMeta: null,
    visibleNotes,
    /** Live note-hit samples for the NoteHighway fill/miss rendering. */
    notePerformance,
    displayDuration,
    hudCurrentTime,
    hudDuration,

    // Settings
    showBackgroundVideo,
    useAnimatedBackground,
    safeSettings,

    // Series
    cptmSeriesHistory,
    currentSegmentIndex,

    // Callbacks
    startGame,
    togglePause,
    showPauseDialog,
    requestEndSongEarly,
    handleEndSong,
    handleMediaEnded,
    handleBackgroundVideoEnded,
    handleMedleyMediaError,
    isRetryingMedleySnippet,
    handleContinue,
    handleEndSeries,
    handleEndSeriesComplete,
    onEndGame,
  };
}
