'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { Song, LyricLine, Note, EMPTY_PLAYER_SCORE } from '@/types/game';

import { usePartyStore } from '@/lib/game/party-store';
import { usePitchDetector } from '@/hooks/use-pitch-detector';
import { useGameMedia } from '@/hooks/use-game-media';
import { useSmoothedPitch } from '@/hooks/use-smoothed-pitch';
import { useGameSettings } from '@/hooks/use-game-settings';
import { useYouTubeGame } from '@/hooks/use-youtube-game';
import { useMobileGameSync } from '@/hooks/use-mobile-game-sync';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import { toast } from '@/hooks/use-toast';
import { t as tFn } from '@/lib/i18n/translations';
import type { PassTheMicRoundResult } from '@/lib/game/party-store';

import type { PtmPlayer, PtmSegment, PassTheMicSettings, GamePhase } from '@/components/game/ptm-types';
import { DEFAULT_SETTINGS } from '@/components/game/ptm-types';

// Sub-hooks
import { buildPlayerSchedule, type PtmScheduleEntry } from './ptm-schedule';
import { usePtmNoteData } from './use-ptm-note-data';
import { usePtmScoring } from './use-ptm-scoring';
import { usePtmTimeTracking } from './use-ptm-time-tracking';
import { usePtmSongEnergy } from './use-ptm-song-energy';
import { usePtmMedley } from './use-ptm-medley';
import { usePtmSeriesNav } from './use-ptm-series-nav';

// ===================== HOOK INTERFACE =====================

interface PtmGameScreenProps {
  players: PtmPlayer[];
  song: Song;
  segments: PtmSegment[];
  settings: PassTheMicSettings | null;
  onUpdateGame: (_players: PtmPlayer[], _segments: PtmSegment[]) => void;
  onEndGame: () => void;
  onNavigate?: (_screen: string) => void;
}

interface PtmGameHookReturn {
  // Phase
  phase: GamePhase;
  countdown: number;

  // Media
  effectiveSong: Song | null;
  mediaLoaded: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoLoadedRef: React.RefObject<boolean>;
  audioSong: Song | null;
  isYouTube: boolean;
  youtubeVideoId: string | null;
  useYouTubeAudio: boolean;
  videoPlatform: import('@/lib/url-utils').VideoPlatform;
  platformVideoUrl: string | null;
  adPlatformLabel: string;
  usePlatformAudio: boolean;
  isAdPlaying: boolean;
  adCountdown: number;
  /** True while the manual song-start gate (Bilibili / Niconico fallback) waits for user confirmation. */
  manualStartPending: boolean;
  /** True once the user confirmed the manual start gate — passed down to the players. */
  manualStartConfirmed: boolean;
  /** Confirm the manual start gate ("Musik läuft — Los!"). */
  confirmManualStart: () => void;
  /** A player requests the manual gate (Niconico API dead). */
  requestManualGate: () => void;
  handleAdStart: () => void;
  handleAdEnd: () => void;
  onYoutubeTimeUpdate: (_time: number) => void;

  // Game state
  isPlaying: boolean;
  currentTime: number;
  smoothedPitch: number | null;
  currentPlayerIndex: number;
  currentPlayer: PtmPlayer | undefined;
  players: PtmPlayer[];
  /** Monotonic counter bumped by forceRender (score ticks etc.) — the
   *  score-change signal for memoized HUD children (see forceRender). */
  renderTick: number;
  isMedleyMode: boolean;

  // Note data
  allNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  sortedLines: LyricLine[];
  pitchStats: ReturnType<typeof import('@/lib/game/note-utils').calculatePitchStats>;
  scoringMeta: ReturnType<typeof import('@/lib/game/scoring').calculateScoringMetadata> | null;
  visibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  /** Live note-hit samples for the NoteHighway fill/miss rendering. */
  notePerformance: import('./use-ptm-scoring').PtmNotePerformance;
  displayDuration: number;
  songEnergy: number;

  // Settings
  showBackgroundVideo: boolean;
  useAnimatedBackground: boolean;
  safeSettings: PassTheMicSettings;

  // Transition
  transitionVisible: boolean;
  transitionNextPlayer: { id: string; name: string; avatar?: string; color: string } | null;
  completeTransition: () => void;

  // Series
  passTheMicSeriesHistory: PassTheMicRoundResult[];
  currentSegmentIndex: number;
  medleySnippetCount: number;
  initialSegmentsLength: number;
  /** HUD time/progress — snippet-RELATIVE in medley mode (resets per
   *  snippet), whole-song otherwise. Fixes the “bar stays full / timecode
   *  never resets” regression from snippet 2 onwards. */
  hudCurrentTime: number;
  hudDuration: number;

  // Callbacks
  startGame: () => Promise<void>;
  togglePause: () => void;
  handleEndSong: () => void;
  handleMediaEnded: () => void;
  /** Decorative background-video end — never ends a (medley) game. */
  handleBackgroundVideoEnded: () => void;
  handleMediaError: () => void;
  isRetryingSnippet: boolean;
  handleContinue: () => void;
  handleEndSeries: () => void;
  handleEndSeriesComplete: () => void;
  handleContinueWithPlayers: () => void;
  activeWebcamStreamsRef: React.RefObject<MediaStream[]>;
  onEndGame: () => void;
}

// ===================== MAIN HOOK =====================

export function usePtmGameLogic({
  players: initialPlayers,
  song,
  segments: initialSegments,
  settings,
  onUpdateGame,
  onEndGame,
  onNavigate,
}: PtmGameScreenProps): PtmGameHookReturn {
  const safeSettings: PassTheMicSettings = settings ?? DEFAULT_SETTINGS;
  const setIsSongPlaying = usePartyStore(s => s.setIsSongPlaying);
  const pauseDialogAction = usePartyStore(s => s.pauseDialogAction);
  const passTheMicSeriesHistory = usePartyStore(s => s.passTheMicSeriesHistory);
  const setPassTheMicSeriesHistory = usePartyStore(s => s.setPassTheMicSeriesHistory);
  const ptmMedleySnippets = usePartyStore(s => s.ptmMedleySnippets);
  const lastIsSongPlayingRef = useRef(false);
  const activeWebcamStreamsRef = useRef<MediaStream[]>([]);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountGuardRef = useRef(false);

  // ── Phase management ──
  const [phase, setPhaseRaw] = useState<GamePhase>('intro');
  const setPhase = useCallback((newPhase: GamePhase | ((prev: GamePhase) => GamePhase)) => {
    setPhaseRaw(newPhase);
    // NOTE: the ptm-phase-changed event is dispatched from the [phase] effect
    // below (after commit) — dispatching synchronously here caused
    // "Cannot update a component while rendering a different component" when
    // setPhase was called from a state-updater function.
  }, []);
  const ptmPhaseRef = useRef<GamePhase>('intro');
  // Keep ref in sync for the function-form of setPhase
  useEffect(() => { ptmPhaseRef.current = phase; }, [phase]);
  const [countdown, setCountdown] = useState(3);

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
    videoLoadedRef,
  } = useGameMedia(song);

  // ── Game settings (display preferences) ──
  const {
    showBackgroundVideo,
    useAnimatedBackground,
  } = useGameSettings();

  // ── YouTube handling ──
  const [isPlaying, setIsPlaying] = useState(false);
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

  // ── Smoothed pitch (visual display only) ──
  // Uses rawNote (un-stabilized) for responsive pitch indicator.
  // Scoring uses pitchResult.note (stabilized) separately.
  const { pitchResult, pitchResultRef: detectorPitchRef, stop, switchMicrophone, setDifficulty: setPitchDifficulty } = usePitchDetector();
  const smoothedPitch = useSmoothedPitch(pitchResult?.rawNote ?? null, 0.90, 0.08);

  // ── Player state (local, mutable for performance) ──
  const playersRef = useRef<PtmPlayer[]>(
    initialPlayers.map(p => ({ ...p, ...EMPTY_PLAYER_SCORE }))
  );
  // R136: render-safe snapshot of the mutable playersRef (same stable array
  // identity — memoized HUD children keep working with the renderTick as
  // their score-change signal; forceRender drives the re-renders, see
  // use-ref-snapshot.ts). Declared early: currentPlayer below derives from
  // it instead of reading the ref directly.
  const players = useRefSnapshot(playersRef);
  const [renderTick, rerender] = useState(0);
  // Force-render is needed because score updates mutate refs (for performance) instead of state.
  // renderTick is ALSO exported: React.memo'd HUD children (player ranking)
  // use it as their score-change signal — their players-array prop has a
  // stable identity (playersRef.current), so without the tick a memo would
  // freeze the scores (R111/user 8: PTM render load at the mic handoff).
  const forceRender = useCallback(() => rerender(n => n + 1), []);
  const fallbackLyricsRef = useRef<LyricLine[] | null>(null);
  const segmentSwitchHandledRef = useRef(false);
  const transitionHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ── Round-recorded guard to prevent double recordRound() ──
  // react-hooks/immutability: Die Ref muss VOR allen sie nutzenden Effects
  // deklariert sein (Segment-Effekt ~L520, Handler ~L860). Deklariert der
  // Compiler sie erst NACH dem Effect, wertet er Callback-Mutationen als
  // "Modifying a value used previously in an effect function".
  const roundRecordedRef = useRef(false);

  // ── Pre-computed player schedule ──
  const scheduleRef = useRef<PtmScheduleEntry[]>([]);

  const [currentPlayerIndex, setCurrentPlayerIndex] = useState(0);
  const currentPlayerIndexRef = useRef(currentPlayerIndex);
  // R136: mirror sync after commit (react-hooks/refs) — readers are event-
  // time (schedule effects at L535/L855, handoff at L560).
  useEffect(() => {
    currentPlayerIndexRef.current = currentPlayerIndex;
  });
  const [currentSegmentIndex, setCurrentSegmentIndex] = useState(0);
  const currentPlayer = players[currentPlayerIndex];
  const currentSegment = initialSegments[currentSegmentIndex];

  // ── Build initial player schedule ──
  useEffect(() => {
    const { schedule, assigned, initialPlayerIndex } = buildPlayerSchedule(playersRef.current, initialSegments);
    scheduleRef.current = schedule;
    setCurrentPlayerIndex(initialPlayerIndex);
    onUpdateGame(playersRef.current, assigned);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Medley mode (sub-hook) ──
  const {
    isMedleyMode,
    currentSnippet,
    audioSong,
    handleMediaError,
    isRetryingSnippet,
    medleyClockArmedRef,
  } = usePtmMedley({
    phase,
    isPlaying,
    isYouTube,
    effectiveSong,
    currentSegmentIndex,
    // Stale-snippet guard: medley games are built 1:1 (one segment per
    // snippet) — a count mismatch means leftover snippets from a previous
    // round and the game must run as a normal single song.
    segmentCount: initialSegments.length,
    fallbackLyricsRef,
    unmountGuardRef,
    audioRef,
    videoRef,
    recordRound: () => recordRound(),
    setPhase,
    setIsPlaying,
    segmentSwitchHandledRef,
    forceRender,
  });

  // ── Notes source with fallback lyrics ──
  // R136: the fallback lyrics were ref-copied per render and read in the
  // memo (react-hooks/refs taint). The render read now goes through the
  // sanctioned useSyncExternalStore bridge — writers (safety effect,
  // startGame, medley sub-hook) reassign the ref and call forceRender, so
  // every render sees the last committed value (see cptm-game-hook, same
  // migration).
  const fallbackLyrics = useRefSnapshot(fallbackLyricsRef);
  const notesSource = useMemo(() => {
    if (!audioSong) return null;
    if (audioSong.lyrics && audioSong.lyrics.length > 0) return audioSong;
    if (fallbackLyrics && fallbackLyrics.length > 0) {
      return { ...audioSong, lyrics: fallbackLyrics };
    }
    return audioSong;
  }, [audioSong, fallbackLyrics]);

  // ── Time tracking (sub-hook) ──
  const { currentTime, setCurrentTime, currentTimeRef } = usePtmTimeTracking({
    phase,
    isPlaying,
    isYouTube,
    isStreamingVideo: videoPlatform !== null,
    youtubeTime,
    audioRef,
    videoRef,
    audioSong,
  });

  // ── Note data (sub-hook) ──
  const { allNotes, sortedLines, pitchStats, scoringMeta, visibleNotes } = usePtmNoteData({
    notesSource,
    currentTime,
  });

  // ── Song energy (sub-hook) ──
  const { songEnergy } = usePtmSongEnergy({
    allNotes,
    isPlaying,
    phase,
    currentTimeRef,
  });

  // ── Scoring (sub-hook) — also produces the visual notePerformance map ──
  // R110 (user point 10): pitchSourceRef = der SYNCHRONE Detektor-Ref (schon
  // R95/2 im Standard-Spiel so). Der Scoring-RAF-Loop liest sonst das 50 ms
  // gedrosselte React-State-Ergebnis + Render-Latenz — unter Last (Medley-
  // Snippet-Wechsel, Transition-Overlay, Full-Screen-Re-Renders) hinkt die
  // Wertung sichtbar 0,5–1 s hinter dem Gesang her. Über den Ref fällt die
  // Erkennung/Anzeige praktisch verzögerungsfrei aus — wie in Single/Duell.
  const { notePerformance } = usePtmScoring({
    phase,
    isPlaying,
    pitchResult,
    pitchSourceRef: detectorPitchRef,
    notesSource,
    currentTime,
    difficulty: safeSettings.difficulty,
    currentPlayerIndex,
    segments: initialSegments,
    currentSegmentIndex,
    allNotes,
    playersRef,
    forceRender,
  });

  // ── Display duration ──
  const displayDuration = useMemo(() => {
    if (!effectiveSong) return 0;
    if (effectiveSong.end) return effectiveSong.end;
    return effectiveSong.duration;
  }, [effectiveSong]);

  // ── HUD-Zeit (User-Punkt 2): Im Medley zeigen Timecode und Balken die
  // Position INNERHALB des aktuellen Snippets — der absolute Medien-Timer
  // lief vorher weiter, sodass ab Snippet 2 der Balken dauerhaft „voll"
  // stand und der Timecode Werte wie 1:05 / 0:42 zeigte. ──
  const hudDuration = isMedleyMode && currentSegment
    ? Math.max(1, currentSegment.endTime - currentSegment.startTime)
    : displayDuration;
  const hudCurrentTime = isMedleyMode && currentSegment
    ? Math.max(
        0,
        Math.min(currentTime - currentSegment.startTime, currentSegment.endTime - currentSegment.startTime),
      )
    : currentTime;

  // ── Transition state ──
  const [transitionVisible, setTransitionVisible] = useState(false);
  const [transitionNextPlayer, setTransitionNextPlayer] = useState<{
    id: string; name: string; avatar?: string; color: string;
  } | null>(null);

  // ── Mobile game sync ──
  useMobileGameSync(effectiveSong, isPlaying && phase === 'playing', 'pass-the-mic', phase === 'song-results' || phase === 'series-results');

  // ── Song playing status for Escape handler ──
  useEffect(() => {
    const newVal = isPlaying && phase === 'playing';
    if (lastIsSongPlayingRef.current !== newVal) {
      lastIsSongPlayingRef.current = newVal;
      setIsSongPlaying(newVal);
    }
  }, [isPlaying, phase, setIsSongPlaying]);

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
    };
  }, [setIsSongPlaying]);

  // ── Pause / Resume sync ──
  useEffect(() => {
    if (pauseDialogAction === 'song-pause') {
      if (audioRef.current && !audioRef.current.paused) audioRef.current.pause();
      else if (videoRef.current && !videoRef.current.paused && !isYouTube) videoRef.current.pause();
    } else if (pauseDialogAction === null && isPlaying && phase === 'playing') {
      if (audioRef.current && audioRef.current.paused) audioRef.current.play().catch(() => {});
      else if (videoRef.current && videoRef.current.paused && !isYouTube) videoRef.current.play().catch(() => {});
    }
  }, [pauseDialogAction, isPlaying, phase, audioRef, videoRef, isYouTube]);

  // ── Reset transition refs when segment changes ──
  const transitionShownRef = useRef(false);
  useEffect(() => {
    segmentSwitchHandledRef.current = false;
    transitionShownRef.current = false;
    if (transitionHideTimerRef.current) {
      clearTimeout(transitionHideTimerRef.current);
      transitionHideTimerRef.current = null;
    }
  }, [currentSegmentIndex]);

  // ── Safety: load lyrics if effectiveSong has no lyrics ──
  useEffect(() => {
    const src = isMedleyMode && currentSnippet ? currentSnippet.song : effectiveSong;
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
   
  }, [effectiveSong, currentSnippet, isMedleyMode, forceRender]);

  // ── Show transition text ──
  const showTransitionText = useCallback((nextPlayerIdx: number) => {
    const nextPlayer = playersRef.current[nextPlayerIdx];
    if (!nextPlayer) return;
    setTransitionNextPlayer({
      id: nextPlayer.id,
      name: nextPlayer.name,
      avatar: nextPlayer.avatar,
      color: nextPlayer.color,
    });
    setTransitionVisible(true);
  // eslint (react-hooks/preserve-manual-memoization): setTransitionVisible in
  // die Deps aufgenommen — der Compiler schließt die Inferred-Dependency ein;
  // State-Setter haben stabile Identität, das Memo-Verhalten ändert sich nicht.
  }, [setTransitionVisible]);

  // Dismiss transition overlay
  const completeTransition = useCallback(() => {
    setTransitionVisible(false);
  }, [setTransitionVisible]);

  // ── Record round results ──
  const recordRound = useCallback(() => {
    const round: PassTheMicRoundResult = {
      songTitle: isMedleyMode ? tFn('passTheMic.medleySongTitle').replace('{n}', String(ptmMedleySnippets.length)) : (effectiveSong?.title || song.title),
      songArtist: isMedleyMode ? '' : (effectiveSong?.artist || song.artist),
      playedAt: Date.now(),
      playerScores: {},
    };
    for (const p of playersRef.current) {
      round.playerScores[p.id] = {
        score: p.score,
        notesHit: p.notesHit,
        notesMissed: p.notesMissed,
        maxCombo: p.maxCombo,
      };
    }
    setPassTheMicSeriesHistory([...usePartyStore.getState().passTheMicSeriesHistory, round]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads from store at call-time via getState()
  }, [effectiveSong, song, setPassTheMicSeriesHistory]);

  // ── Segment switching (deterministic, using pre-computed schedule) ──
  const TRANSITION_LEAD_TIME = 2000;
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying || !currentSegment) return;

    // ── Medley stale-clock guard (user report: "nur 2 Medleys gespielt, 3.
    //    Spieler aufgerufen, Spiel 1 s später regular beendet") ──
    //    While the persistent <audio> still holds the PREVIOUS snippet's
    //    song, currentTime reflects that song's position. A stale position
    //    beyond the NEW segment's end instantly "switched" through every
    //    remaining segment (one per render commit) and ended the game.
    //    The medley sub-hook arms the clock only after it seeked the media
    //    to the current snippet's start — until then this effect must not
    //    evaluate any boundary.
    if (isMedleyMode && !medleyClockArmedRef.current) return;

    const schedule = scheduleRef.current;
    if (!schedule.length) return;

    // Show transition text 2s before segment end (visual only, game continues)
    if (currentSegmentIndex < initialSegments.length - 1 &&
        !transitionShownRef.current &&
        currentTime >= currentSegment.endTime - TRANSITION_LEAD_TIME) {
      transitionShownRef.current = true;
      const nextEntry = schedule[currentSegmentIndex + 1];
      if (nextEntry) {
        showTransitionText(nextEntry.playerIndex);
      }
    }

    // Switch player at segment end (deterministic, single code path)
    if (currentTime >= currentSegment.endTime && !segmentSwitchHandledRef.current) {
      segmentSwitchHandledRef.current = true;

      if (currentSegmentIndex < initialSegments.length - 1) {
        const currentEntry = schedule[currentSegmentIndex];
        const nextSegIdx = currentSegmentIndex + 1;
        const nextEntry = schedule[nextSegIdx];

        if (currentEntry && playersRef.current[currentEntry.playerIndex]) {
          playersRef.current[currentEntry.playerIndex].segmentsSung++;
        }

        // React-Compiler (set-state-in-effect): die State-Updates des Segment-
        // Wechsels laufen in einem Microtask — der Effect-Body bleibt frei von
        // synchronem setState. Refs/Timer bleiben synchron; das
        // segmentSwitchHandledRef-Latch verhindert Doppelausführung.
        void Promise.resolve().then(() => {
          setCurrentSegmentIndex(nextSegIdx);
          setCurrentPlayerIndex(nextEntry?.playerIndex ?? currentPlayerIndexRef.current);
        });

        // Auto-hide transition text after 1.5s
        if (transitionHideTimerRef.current) clearTimeout(transitionHideTimerRef.current);
        transitionHideTimerRef.current = setTimeout(() => {
          setTransitionVisible(false);
          transitionHideTimerRef.current = null;
        }, 1500);
      } else {
        // Song finished — guard against double recordRound
        if (roundRecordedRef.current) return;
        roundRecordedRef.current = true;
        setIsPlaying(false);
        setTransitionVisible(false);
        recordRound();
        setPhase('song-results');
      }
    }
  }, [phase, isPlaying, currentTime, currentSegment, currentSegmentIndex, initialSegments, showTransitionText, recordRound, isMedleyMode, medleyClockArmedRef, setPhase]);

  // ── Random switch (rare mid-segment, no phase change) ──
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying || !safeSettings.randomSwitches) return;
    const interval = setInterval(() => {
      if (Math.random() < 0.003) {
        const currentIndex = currentPlayerIndexRef.current;
        // Fairness: hand the surprise segment to the player with the FEWEST
        // completed segments so far (ties → random) instead of a uniformly
        // random player — random targets stacked extra turns on the same
        // players, skewing both singing time and point chances.
        const roster = playersRef.current;
        let candidates: number[] = [];
        let minSung = Infinity;
        for (let i = 0; i < roster.length; i++) {
          if (i === currentIndex) continue;
          const sung = roster[i].segmentsSung;
          if (sung < minSung) {
            minSung = sung;
            candidates = [i];
          } else if (sung === minSung) {
            candidates.push(i);
          }
        }
        if (candidates.length === 0) return;
        const next = candidates[Math.floor(Math.random() * candidates.length)];
        if (playersRef.current[currentIndex]) {
          playersRef.current[currentIndex].segmentsSung++;
        }
        setCurrentPlayerIndex(next);
        showTransitionText(next);
        if (transitionHideTimerRef.current) clearTimeout(transitionHideTimerRef.current);
        transitionHideTimerRef.current = setTimeout(() => {
          setTransitionVisible(false);
          transitionHideTimerRef.current = null;
        }, 2000);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [phase, isPlaying, showTransitionText, safeSettings.randomSwitches]);

  // ── Player switches are purely LOGICAL — no mic handoff ──
  // PTM is a shared-mic game: ONE device (sharedMicId → micId fallback) is
  // opened exactly once in startGame() and stays open for the whole
  // song/series. A player switch only changes which player the scoring
  // sub-hook credits (currentPlayerIndex) plus the transition overlay —
  // the device is never touched between game start and game end.
  //
  // The former "mic handoff" effect called switchMicrophone(player.micId)
  // on EVERY player change — a relic of a per-player-mic architecture that
  // PTM never used (unified setup's 'shared-mic' deviceAssignmentMode gives
  // every player the identical micId; per-player devices exist only in
  // Medley). Before R44 that re-registered the whole audio pipeline per
  // switch (the original handoff stutter); R44's same-device fast-path
  // already skipped the re-init — and this removal finally drops the
  // leftover async call, its console log and the redundant difficulty
  // re-apply as well. Difficulty is synced by the settings effect below
  // and after startGame's init — the detector instance never changes
  // mid-game, so there is nothing to re-configure at a switch.

  // ── Sync pitch detector difficulty when settings change mid-game ──
  // The HUD controls allow cycling difficulty during gameplay. The scoring
  // sub-hook already reads safeSettings.difficulty on every tick, but the
  // pitch detector's internal config (noise gate, volume threshold, etc.)
  // also needs to be updated so that raw pitch detection matches.
  useEffect(() => {
    setPitchDifficulty(safeSettings.difficulty);
  }, [safeSettings.difficulty, setPitchDifficulty]);

  // ── Series navigation (sub-hook) ──
  const { handleContinue, handleEndSeriesComplete, handleContinueWithPlayers } = usePtmSeriesNav({
    isMedleyMode,
    playersRef,
    stop,
    lastIsSongPlayingRef,
    onNavigate,
  });

  // ── End series ──
  const handleEndSeries = useCallback(() => {
    setPhase('series-results');
  }, [setPhase]);

  // ── Start game (countdown → playing) ──
  const startGame = async () => {
    const songToCheck = notesSource || (isMedleyMode && currentSnippet ? currentSnippet.song : effectiveSong);
    if (!songToCheck?.lyrics || songToCheck.lyrics.length === 0) {
      // Lyrics may legitimately not be in memory yet (async IndexedDB load).
      // Reload first and only warn if the reload ALSO comes up empty —
      // otherwise this fires on every normal game start.
      // eslint-disable-next-line no-console
      console.debug('[PTM] No lyrics loaded, attempting reload...');
      const fallbackSrc = isMedleyMode && currentSnippet ? currentSnippet.song : effectiveSong;
      let lyricsReloaded = false;
      try {
        const { getSongByIdWithLyrics } = await import('@/lib/game/song-library');
        if (!fallbackSrc) return;
        const songWithLyrics = await getSongByIdWithLyrics(fallbackSrc.id);
        if (songWithLyrics?.lyrics?.length) {
          fallbackLyricsRef.current = songWithLyrics.lyrics;
          forceRender();
          lyricsReloaded = true;
        }
      } catch { /* non-critical */ }
      if (!lyricsReloaded) {
        // eslint-disable-next-line no-console
        console.warn('[PTM] No lyrics available after reload attempt, continuing without lyrics');
      }
    }

    setPhase('countdown');
    setCountdown(3);
    const micId = safeSettings.sharedMicId && safeSettings.sharedMicId !== 'default'
      ? safeSettings.sharedMicId
      : (safeSettings.micId && safeSettings.micId !== 'default' ? safeSettings.micId : undefined);

    // ── Initialize pitch detector with retry ──
    // eslint-disable-next-line no-console
    console.log(`[PTM] Initializing microphone (micId=${micId ?? 'default'})...`);

    let micSuccess = false;
    try {
      micSuccess = await switchMicrophone(micId);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[PTM] switchMicrophone threw:', err);
    }

    // If first attempt failed, wait 500ms and retry once
    if (!micSuccess) {
      // eslint-disable-next-line no-console
      console.warn('[PTM] First mic init failed, retrying in 500ms...');
      await new Promise(r => setTimeout(r, 500));
      try {
        micSuccess = await switchMicrophone(micId);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[PTM] switchMicrophone retry threw:', err);
      }
    }

    if (!micSuccess) {
      // eslint-disable-next-line no-console
      console.error('[PTM] Pitch detector initialization failed after retry. Scoring will be disabled.');
      toast({
        title: tFn('passTheMic.micIssueTitle'),
        description: tFn('passTheMic.micIssueDesc'),
        variant: 'destructive',
      });
    } else {
      // Set pitch detector difficulty to match game settings.
      // Without this, the detector uses KARAOKE_DEFAULT_CONFIG (medium-like)
      // which may not match the user-selected difficulty, causing pitch
      // detection to be too strict/lenient and scoring to fail.
      setPitchDifficulty(safeSettings.difficulty);

      // Verification: wait 300ms and check if pitchResult has been populated
      await new Promise<void>(resolve => {
        setTimeout(() => {
          // pitchResult is captured from the React hook's state; we check the ref
          // via the closure — if it's still null after 300ms, the callback may not be firing.
          // eslint-disable-next-line no-console
          console.log('[PTM] Mic init succeeded. Verifying pitch callback...');
          resolve();
        }, 300);
      });
    }

    // Pure countdown interval — all side effects moved OUT of the state
    // updater (React may invoke updaters during render / twice in StrictMode;
    // calling setPhase() inside previously dispatched ptm-phase-changed during
    // render, which updated KaraokeApp while rendering PTMGameScreen — the
    // "Cannot update a component while rendering a different component" warning).
    let countdownValue = 3;
    const interval = setInterval(() => {
      countdownValue -= 1;
      setCountdown(countdownValue);
      if (countdownValue > 0) return;

      clearInterval(interval);
      countdownIntervalRef.current = null;
      setPhase('playing');
      setIsPlaying(true);
      setCurrentTime(0);
      const seekTo = isMedleyMode && ptmMedleySnippets[0]
        ? ptmMedleySnippets[0].startTime / 1000
        : 0;

      requestAnimationFrame(() => {
        // Background-video seek target honours the song's videoGap — same
        // rule as the normal game (use-media-playback.ts) and the medley
        // contest (use-medley-audio.ts). Without it every videoGap song ran
        // its background video permanently offset (user report: async
        // music/video in PTM medley).
        const bgVideoSeekTo = (audioRef.current && videoRef.current && videoRef.current !== audioRef.current && !isYouTube)
          ? Math.max(0, seekTo - ((effectiveSong?.videoGap || 0) / 1000))
          : seekTo;
        if (audioRef.current) {
          audioRef.current.currentTime = seekTo;
          audioRef.current.play().catch(() => {});
          if (videoRef.current && videoRef.current !== audioRef.current && !isYouTube && videoRef.current.paused) {
            videoRef.current.currentTime = bgVideoSeekTo;
            videoRef.current.play().catch(() => {});
          }
        } else if (videoRef.current && !isYouTube) {
          videoRef.current.currentTime = seekTo;
          videoRef.current.play().catch(() => {});
        } else {
          // eslint-disable-next-line no-console
          console.warn('[PTM] No media element available at game start, retrying...');
          countdownRetryRef.current = setTimeout(() => {
            countdownRetryRef.current = null;
            if (unmountGuardRef.current) return;
            if (audioRef.current) {
              audioRef.current.currentTime = seekTo;
              audioRef.current.play().catch(() => {});
            } else if (videoRef.current && !isYouTube) {
              videoRef.current.currentTime = seekTo;
              videoRef.current.play().catch(() => {});
            }
          }, 300);
        }
      });
    }, 1000);
    countdownIntervalRef.current = interval;
  };

  // ── Cleanup on unmount ──
  useEffect(() => {
    return () => {
      if (transitionHideTimerRef.current) {
        clearTimeout(transitionHideTimerRef.current);
        transitionHideTimerRef.current = null;
      }
      try { stop(); } catch { /* already stopped */ }
      activeWebcamStreamsRef.current.forEach(stream => {
        stream.getTracks().forEach(t => t.stop());
      });
      activeWebcamStreamsRef.current = [];
      document.querySelectorAll('video[style*="z-index:100"]').forEach(el => el.remove());
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    };
  }, [stop]);

  // ── Toggle pause/resume ──
  const togglePause = useCallback(() => {
    if (isPlaying) {
      if (audioRef.current && !audioRef.current.paused) audioRef.current.pause();
      if (videoRef.current && !videoRef.current.paused && !isYouTube) videoRef.current.pause();
      setIsPlaying(false);
      setIsSongPlaying(false);
      lastIsSongPlayingRef.current = false;
    } else if (phase === 'playing') {
      setIsPlaying(true);
      if (audioRef.current && audioRef.current.paused) audioRef.current.play().catch(() => {});
      if (videoRef.current && videoRef.current.paused && !isYouTube) videoRef.current.play().catch(() => {});
    }
  }, [isPlaying, phase, audioRef, videoRef, isYouTube, setIsSongPlaying]);

  // ── Handle ending the song early ──
  const handleEndSong = useCallback(() => {
    audioRef.current?.pause();
    videoRef.current?.pause();
    if (roundRecordedRef.current) return;
    roundRecordedRef.current = true;
    setIsPlaying(false);
    recordRound();
    setPhase('song-results');
  }, [recordRound, audioRef, videoRef, setPhase]);

  // ── Shared handler for audio/video end ──
  // MEDLEY-AWARE (user report: only 2-3 of 10 snippets played, only 3 of 6
  // players sang): in medley mode a media 'ended' event may NOT end the game —
  // the persistent <audio> holds the snippet's FULL song file, so 'ended'
  // fires when the file ends slightly before the segment boundary (metadata
  // duration mismatch), and the decorative background <video> (a separate,
  // often SHORTER file) firing 'ended' ended the whole game mid-medley. The
  // segment schedule is authoritative: a primary-media end ADVANCES to the
  // next snippet; only the LAST segment may end the game.
  const handleMediaEnded = useCallback(() => {
    if (phase !== 'playing') return;
    if (roundRecordedRef.current) return;

    if (isMedleyMode) {
      const isLast = currentSegmentIndex >= initialSegments.length - 1;
      if (!isLast) {
        // Suppress the time-based segment effect for this segment (its
        // condition can never fire — the media clock stopped at the file
        // end below the segment boundary) and perform the handoff manually.
        segmentSwitchHandledRef.current = true;
        const schedule = scheduleRef.current;
        const currentEntry = schedule[currentSegmentIndex];
        if (currentEntry && playersRef.current[currentEntry.playerIndex]) {
          playersRef.current[currentEntry.playerIndex].segmentsSung++;
        }
        const nextSegIdx = currentSegmentIndex + 1;
        const nextEntry = schedule[nextSegIdx];
        setCurrentSegmentIndex(nextSegIdx);
        setCurrentPlayerIndex(nextEntry?.playerIndex ?? currentPlayerIndexRef.current);
        setTransitionVisible(false);
        forceRender();
        return;
      }
    }

    roundRecordedRef.current = true;
    setIsPlaying(false);
    recordRound();
    setPhase('song-results');
  // setPhase ist ein stabiler useCallback-Wrapper (identitätskonstant) und
  // bewusst NICHT im Array: Seine Nennung lässt den React Compiler die
  // Memoization dieses Callbacks nicht erhalten (preserve-manual-memoization).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, recordRound, isMedleyMode, currentSegmentIndex, initialSegments.length, setCurrentPlayerIndex, forceRender]);

  // ── Decorative background-video end (GameBackground onVideoEnded) ──
  // The visible background video is a SEPARATE file that is routinely
  // shorter than the audio (or starts offset via videoGap) — its 'ended'
  // event must never end the game. Only when NO separate <audio> drives
  // playback (video-as-audio fallback, where videoRef IS the primary media)
  // does a video end mean the song/segment actually ended.
  const handleBackgroundVideoEnded = useCallback(() => {
    if (isMedleyMode) return; // segment schedule is authoritative in medley
    if (audioRef.current?.src) return; // separate audio drives the game
    handleMediaEnded();
  }, [isMedleyMode, audioRef, handleMediaEnded]);

  // R136: see the early useRefSnapshot above — players/currentPlayer are
  // derived render-safe now.
  return {
    // Phase
    phase,
    countdown,

    // Media
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
    videoLoadedRef,
    audioSong,
    isYouTube,
    youtubeVideoId,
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
    onYoutubeTimeUpdate: setYoutubeTime,
    /** Decorative background-video end — never ends a (medley) game. */
    handleBackgroundVideoEnded,

    // Game state
    isPlaying,
    currentTime,
    smoothedPitch,
    currentPlayerIndex,
    currentPlayer,
    players,
    /** Monotonic counter bumped by forceRender (score ticks etc.) — the
     *  score-change signal for memoized HUD children (see forceRender). */
    renderTick,
    isMedleyMode,

    // Note data
    allNotes,
    sortedLines,
    pitchStats,
    scoringMeta,
    visibleNotes,
    /** Live note-hit samples for the NoteHighway fill/miss rendering. */
    notePerformance,
    displayDuration,
    songEnergy,

    // Settings
    showBackgroundVideo,
    useAnimatedBackground,
    safeSettings,

    // Transition
    transitionVisible,
    transitionNextPlayer,
    completeTransition,

    // Series
    passTheMicSeriesHistory,
    currentSegmentIndex,
    medleySnippetCount: ptmMedleySnippets.length,
    initialSegmentsLength: initialSegments.length,
    hudCurrentTime,
    hudDuration,

    // Callbacks
    startGame,
    handleEndSong,
    togglePause,
    handleMediaEnded,
    handleMediaError,
    isRetryingSnippet,
    handleContinue,
    handleEndSeries,
    handleEndSeriesComplete,
    handleContinueWithPlayers,
    activeWebcamStreamsRef,
    onEndGame,
  };
}
