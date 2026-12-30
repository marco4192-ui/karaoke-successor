'use client';

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import {
  getActivePlayers,
  getPlayersByScore,
  getBattleRoyaleStats,
  updatePlayerScore,
  setCompanionScore,
  getCurrentMedleySnippet,
  eliminateWeakestMidRound,
  resolveTieBreakElimination,
  startTieBreak,
  getEffectiveRoundDuration,
  BattleRoyaleGame,
  BattleRoyalePlayer,
  TieBreakState,
} from '@/lib/game/battle-royale';
import { Song, Note, LyricLine, PitchDetectionResult } from '@/types/game';
import { calculatePitchStats, getVisibleNotes, PitchStats, NOTE_WINDOW } from '@/lib/game/note-utils';
import { writeGameClock } from '@/lib/game/game-clock';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { useMultiPitchDetector, type PlayerPitchConfig } from '@/hooks/use-multi-pitch-detector';
import { shuffleArray } from '@/lib/utils';
import { calculateScoringMetadata, evaluateTick } from '@/lib/game/scoring';
import { evaluateAndScoreTick } from '@/lib/game/party-scoring';
import { useBattleRoyaleSongMedia } from '@/hooks/use-battle-royale-song-media';
import { useBattleRoyaleRoundTimer } from '@/hooks/use-battle-royale-round-timer';
import { useMobileGameSync } from '@/hooks/use-mobile-game-sync';
import { usePartyStore } from '@/lib/game/party-store';
import { useBattleRoyaleRoundHandlers } from '@/hooks/use-battle-royale-round-handlers';
import { postGameState } from '@/lib/desktop-instance';
import { getSongLoudnessGainDb, applyLoudnessVolume, isSameOriginMedia, createSongMediaFallback } from '@/lib/audio/loudness';
import { resetSharedGainNode } from '@/lib/audio/shared-media-source';
import { StorageKeys, getNumber } from '@/lib/storage';
import { subscribeBrScoreFeed, isPitchFeedConnected } from '@/lib/socketio/socketio-pitch-feed';
import { setBrRoundTimingSync, clearBrRoundTimingSync, type BrRoundTimingSync } from '@/lib/game/br-round-sync';
import { DIFFICULTY_SETTINGS } from '@/types/game';
import { useYouTubeGame } from '@/hooks/use-youtube-game';

function getActiveNotesAtTime(notes: Note[], timeMs: number): Note[] {
  if (notes.length === 0) return [];
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].startTime + notes[mid].duration < timeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const result: Note[] = [];
  for (let i = lo; i < notes.length; i++) {
    const note = notes[i];
    if (note.startTime > timeMs) break;
    if (timeMs >= note.startTime && timeMs <= note.startTime + note.duration) {
      result.push(note);
    }
  }
  return result;
}

/** Stable empty array pinned to visibleNotesRef while the note highway is hidden (Fix 15). */
const EMPTY_VISIBLE_NOTES: Array<Note & { lineIndex: number; line: LyricLine }> = [];

// ── Ghost notes (user request: mic failures as ghost notes) ──────────
// Visual performance samples, same shape as the Medley strips pipeline
// (see getMultiPlayerNoteOverlay): wrong-pitch misses become ghost bars at
// the sung pitch in the player's colour, hits fill the per-player strips.
export interface BrNotePerformanceSample {
  time: number;
  accuracy: number;
  hit: boolean;
  sungPitch?: number | null;
}

/** Cap per note — 50 ms tick cadence needs 20/s; a 10s+ held ballad note
 *  needs 200+, and long full-song notes go beyond that. 400 covers 20 s
 *  (same rationale as the medley pipeline). */
const MAX_BR_PERF_SAMPLES = 400;
/** Notes whose last sample is older than this (ms, song-relative) drop out
 *  of the synced map (in-place prune — see the game loop). */
const BR_PERF_PRUNE_MS = 6000;

interface UseBattleRoyaleGameParams {
  game: BattleRoyaleGame;
  songs: Song[];
  onUpdateGame: (_game: BattleRoyaleGame) => void;
}

interface UseBattleRoyaleGameReturn {
  stats: ReturnType<typeof getBattleRoyaleStats>;
  sortedPlayers: BattleRoyalePlayer[];
  activePlayers: BattleRoyalePlayer[];
  currentSong: Song | null;
  currentTime: number;
  roundTimeLeft: number;
  snippetTimeLeft: number | null; // #1 Medley: time left in current snippet
  currentSnippetIndex: number; // #1 Medley
  totalSnippets: number; // #1 Medley
  audioRef: React.RefObject<HTMLAudioElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Base audio volume (master volume × per-song loudness gain) that ALL BR fades run toward/from. */
  baseVolumeRef: React.MutableRefObject<number>;
  handleRoundEnd: () => void;
  handleStartRound: () => void;
  handleVoteSubmit: (_playerId: string, _songIndex: number) => void;
  handleStartRoundAfterVote: () => void;
  handleGrandFinaleIntroComplete: () => void;
  setCurrentTime: (_time: number) => void;
  /** R19 tie-break showdown (active while tied players battle the 10s
   *  extension) — drives the amber ⚔️ HUD + frame. */
  tieBreak: TieBreakState | null;
  pitchStats: PitchStats | null;
  visibleNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  playerPitchMap: Map<string, PitchDetectionResult | null>; // Per-player pitch data
  multiPitchErrors: Map<string, string>; // Per-player pitch errors
  /** Per-player note performance samples (ghost notes): playerId → noteKey → samples. */
  brNotePerformance: Map<string, Map<string, BrNotePerformanceSample[]>>;
  songProgress: number; // 0-100
  countdown: number;
  eliminationPhase: null | 'eliminating' | 'survivor-flash';
  /** Seconds until the next mid-round elimination (full-song rhythm rounds
   *  only; null when no rhythm elimination is scheduled). Drives the HUD
   *  badge so the configured interval is VISIBLE while playing. During a
   *  tie-break showdown it counts down the SHOWDOWN deadline instead. */
  nextEliminationIn: number | null;
  /** Latest mid-round elimination notice ({name} + id) for the non-blocking
   *  HUD banner; auto-clears after a few seconds. byCoinFlip = the showdown
   *  ended in a coin flip (R19). */
  midRoundEliminationNotice: { id: string; name: string; byCoinFlip?: boolean } | null;

  // ── Streaming platform (full-stream songs — same contract as PTM) ──
  isYouTube: boolean;
  youtubeVideoId: string | null;
  useYouTubeAudio: boolean;
  videoPlatform: import('@/lib/url-utils').VideoPlatform;
  platformVideoUrl: string | null;
  usePlatformAudio: boolean;
  /** The platform player's isPlaying flag (game state + ads/manual gate). */
  platformPlaying: boolean;
  isAdPlaying: boolean;
  adCountdown: number | undefined;
  adPlatformLabel: string;
  manualStartPending: boolean;
  manualStartConfirmed: boolean;
  confirmManualStart: () => void;
  requestManualGate: () => void;
  onYoutubeTimeUpdate: (_time: number) => void;
  handlePlatformVideoEnded: () => void;
  handleAdStart: () => void;
  handleAdEnd: () => void;
}

export function useBattleRoyaleGame({ game, songs, onUpdateGame }: UseBattleRoyaleGameParams): UseBattleRoyaleGameReturn {
  const onUpdateGameRef = useRef(onUpdateGame);
  // R136: callback ref sync after commit (react-hooks/refs) — readers are
  // event-time (score flush in the rAF game loop, L1491).
  useEffect(() => {
    onUpdateGameRef.current = onUpdateGame;
  });

  const stats = useMemo(() => getBattleRoyaleStats(game), [game]);

  const sortedPlayers = useMemo(() => getPlayersByScore(game), [game]);
  const activePlayers = useMemo(() => getActivePlayers(game), [game]);
  const currentRound = game.rounds[game.rounds.length - 1];

  // Use effective difficulty (may be escalated) instead of base difficulty
  const difficulty = game.effectiveDifficulty;

  // #1 Medley: current snippet info
  const currentSnippetIndex = game.currentSnippetIndex;
  const totalSnippets = game.medleySnippetList.length;

  // ── Song & Media ───────────────────────────────────────────────────
  // Determine which song to load: medley snippet or main round song
  const currentMedleySnippet = getCurrentMedleySnippet(game);
  const currentRoundSongId = currentMedleySnippet?.songId ?? currentRound?.songId;

  const {
    currentSong,
    mediaLoaded,
    audioRef,
    videoRef,
    resolvedAudioUrlRef,
    resolvedVideoUrlRef,
    audioHasPlayedRef,
  } = useBattleRoyaleSongMedia({
    currentRoundSongId,
    songs,
    gameCurrentRound: game.currentRound,
    medleySnippetIndex: game.medleySnippetList.length > 0 ? game.currentSnippetIndex : undefined,
  });

  // ── Pause state (read from store — needed early for the platform player) ──
  const pauseDialogAction = usePartyStore(s => s.pauseDialogAction);

  // ── Streaming platform (full-stream songs) ──
  // Same wiring as ptm-game-hook: platform detection on the current round's
  // song, ad pause/resume and the manual start gate. The platform player
  // (rendered by PlayingView's GameBackground) starts/stops via isPlaying —
  // BR's own playback flag (game.status + open pause dialog) drives it, with
  // the ad/manual-gate flows toggling it in between.
  const [platformPlaying, setPlatformPlaying] = useState(false);
  const derivedPlatformPlaying = game.status === 'playing' && pauseDialogAction === null;
  // Adjust-during-render mit Sentinel-Wert (kanonisches Muster, s.
  // unified-party-setup.hook): feuert wie ein Mount-Effect auch beim ersten
  // Render, danach nur bei echten Wertänderungen — kein synchrones setState
  // im Effect-Body (react-hooks/set-state-in-effect). Ad-Start/Ende und der
  // Manual-Gate-Flow setzen den Wert ZWISCHEN den Ableitungen direkt.
  const [prevDerivedPlaying, setPrevDerivedPlaying] = useState<boolean | null>(null);
  if (derivedPlatformPlaying !== prevDerivedPlaying) {
    setPrevDerivedPlaying(derivedPlatformPlaying);
    setPlatformPlaying(derivedPlatformPlaying);
  }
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
    effectiveSong: currentSong,
    isPlaying: platformPlaying,
    setIsPlaying: setPlatformPlaying,
  });

  // Platform clock: the streaming player reports its position via
  // onYoutubeTimeUpdate in coarse ~100 ms steps; the refs mirror the latest
  // report for the game loop (extrapolated between reports).
  const youtubeTimeRef = useRef(youtubeTime);
  useEffect(() => {
    youtubeTimeRef.current = youtubeTime;
  }, [youtubeTime]);
  const platformWallRef = useRef(0);
  useEffect(() => {
    platformWallRef.current = performance.now();
  }, [youtubeTime]);
  // Mirror for the (deps-free) game loop — usePlatformAudio is a per-song
  // constant that the loop must read at event time, not at closure creation.
  const usePlatformAudioRef = useRef(usePlatformAudio);
  useEffect(() => {
    usePlatformAudioRef.current = usePlatformAudio;
  }, [usePlatformAudio]);

  // ── Loudness normalization: base volume for ALL BR audio fades ──
  // BR plays short snippets with imperative fades; every fade-in/out now runs
  // toward/from this base instead of a literal 1. The base combines the
  // persisted master volume with the per-song loudness gain toward the 89 dB
  // reference. R9: quiet-song BOOSTS go through the shared Web Audio gain node
  // (applyLoudnessVolume) instead of being clamped away; attenuations fold
  // into the element volume as before. Analysis is cached per songId and
  // never blocks playback: until the gain arrives the base is just the master
  // volume.
  const baseVolumeRef = useRef(1);
  useEffect(() => {
    let cancelled = false;
    const songId = currentSong?.id;
    const audioUrl = resolvedAudioUrlRef.current;
    const masterVolume = getNumber(StorageKeys.MASTER_VOLUME, 100) / 100;
    baseVolumeRef.current = Math.min(1, Math.max(0, masterVolume));
    if (!songId || !audioUrl) return;
    getSongLoudnessGainDb(songId, audioUrl, createSongMediaFallback(currentSong, 'audio'))
      .then((gainDb) => {
        if (cancelled) return;
        // R9 (user request 3 — volume normalization "greift nicht"):
        // previously the boost was CLAMPED away here (Math.min(1, master ×
        // 10^(gain/20))) — quiet songs stayed quiet in BR because element.volume
        // cannot exceed 1. Now boosts (> 0 dB) run through the same Web Audio
        // GainNode path the regular game screen uses (applyLoudnessVolume),
        // while the fade base stays at master volume. Attenuation (<= 0 dB)
        // keeps folding into element volume as before.
        if (gainDb > 0) {
          baseVolumeRef.current = Math.min(1, Math.max(0, masterVolume));
          if (audioRef.current && isSameOriginMedia(audioRef.current)) {
            applyLoudnessVolume(audioRef.current, masterVolume * 100, gainDb);
          }
        } else {
          baseVolumeRef.current = Math.min(1, Math.max(0, masterVolume * Math.pow(10, gainDb / 20)));
        }
        // Apply immediately (lowering only — never interrupt an active fade-out
        // or raise the volume mid-fade; PlayingView's per-second reset effect
        // re-asserts the base afterwards).
        if (audioRef.current && audioRef.current.volume > baseVolumeRef.current) {
          audioRef.current.volume = baseVolumeRef.current;
        }
      })
      .catch(() => {
        // Never throw — analysis failure means gain 0 (base = master volume).
      });
    // Element-Capture (s. use-base-volume): zurückgesetzt wird das Element
    // dieser Effect-Instanz, nicht das evtl. bereits gewechselte ref.current.
    const configuredEl = audioRef.current;
    return () => {
      cancelled = true;
      // Song change: reset any boost left on the shared gain node so the
      // previous song's gain cannot leak into the next one.
      if (configuredEl) resetSharedGainNode(configuredEl);
    };
  // currentSong bewusst NICHT als Basis-Dep: Das Song-Objekt ändert seine
  // Identität bei JEEDER Game-Store-Update (~40/s) — die Analyse hängt nur an
  // der Song-ID (currentSong?.id), nicht an der Objekt-Identität.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSong?.id, mediaLoaded, audioRef, resolvedAudioUrlRef]);

  // ── 6.2: Companion scoring moved to the PHONES ─────────────────────
  // Companions evaluate their own singing locally (use-mobile-br-scoring)
  // and push the ABSOLUTE round score via the br-score feed — see the
  // ingestion effect below. The old desktop-side companion pitch polling
  // (useBattleRoyaleCompanionPolling) is gone: no more 200 ms HTTP pulls,
  // no 350 ms scoring hold, and the phone's indicator shows its own local
  // state with zero round-trip latency.

  // Current round anchor: unique per round AND per medley snippet
  // (`${songId}#${roundNumber}#${startedAtMs}`). Incoming phone scores are
  // validated against this key — a stale push (old snippet/round) is
  // rejected instead of corrupting the fresh score.
  const currentRoundKeyRef = useRef<string | null>(null);
  const brRoundAnchorRef = useRef<BrRoundTimingSync | null>(null);
  const lastAnchoredMediaKeyRef = useRef<string>('');

  // ── Multi-Pitch Detection (one detector per local mic player) ─────
  // Build player configs from ACTIVE (non-eliminated) mic players, each with
  // their own microphoneId. Use a stable key so this only recalculates when
  // player IDs/types/devices/elimination change, NOT on every scoring tick
  // (which changes game.players every ~100ms).
  // Fix 18: the key MUST include the elimination flag — otherwise the memo
  // would keep returning the stale array (with eliminated players) forever.
  const playerConfigsKey = game.players.map(p => `${p.id}:${p.playerType}:${p.microphoneId ?? ''}:${p.stereoChannel ?? ''}:${p.eliminated ? 'e' : 'a'}`).join('|');
  const playerConfigs = useMemo<PlayerPitchConfig[]>(() =>
    game.players
      .filter(p => p.playerType === 'microphone' && !p.eliminated)
      .map(p => ({
        playerId: p.id,
        type: 'local' as const,
        deviceId: p.microphoneId,
        stereoChannel: p.stereoChannel,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playerConfigsKey],
  );

  const multiPitch = useMultiPitchDetector({
    players: playerConfigs,
    difficulty,
    autoStart: false,
  });

  // Ref to multiPitch for use in game loop callbacks (avoids stale closure)
  const multiPitchRef = useRef(multiPitch);
  // R136: mirror sync after commit (react-hooks/refs) — readers are the
  // elimination effect (L289), rAF loop (L1364) and unmount cleanup, all
  // event-time.
  useEffect(() => {
    multiPitchRef.current = multiPitch;
  });

  // ── Fix 18: tear down detectors of newly eliminated mic players ─────
  // Eliminated players' microphones must stop recording immediately: their
  // detector/stream/analyser is torn down via multiPitch.removePlayer →
  // PitchDetectorManager.removePlayer (stream.stop + analyser.disconnect).
  // Diffs the eliminated set against the previous render so each player is
  // removed exactly once.
  const prevEliminatedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const eliminatedNow = new Set(
      game.players.filter(p => p.eliminated).map(p => p.id),
    );
    const prev = prevEliminatedIdsRef.current;
    prevEliminatedIdsRef.current = eliminatedNow;

    for (const playerId of eliminatedNow) {
      if (prev.has(playerId)) continue;
      // removePlayer is idempotent (manager early-returns unknown ids), so
      // this is safe even before/after manager re-initialization.
      multiPitchRef.current.removePlayer(playerId);
    }
  }, [game.players]);

  // ── Game State ─────────────────────────────────────────────────────
  const mountedRef = useRef(true);
  const [currentTime, setCurrentTime] = useState(0);
  const gameLoopRef = useRef<number | null>(null);
  const lastCurrentTimeUpdateRef = useRef(0);

  // Item 3 (BR perf): note-performance sampling removed entirely — the BR
  // note highway uses the flat single-colour fill driven purely by the sing
  // line, so no per-tick samples are collected or synced to state. This
  // saves per-tick array pushes AND a Map copy + setState every ~100ms (a
  // full PlayingView re-render) in the most performance-critical mode.
  const prefetchAudioRef = useRef<HTMLAudioElement | null>(null);
  /** Pre-fetched next song (warmed during the last seconds of a round) —
   *  consumed by handleStartRound via consumePrefetchedSong. Declared here
   *  (before the round handlers) because the consume callback closes over it. */
  const prefetchedSongRef = useRef<Song | null>(null);
  /** Store-write throttling (user rule 6.1): scores accumulate here between
   *  throttled store writes — see the game loop for the full rationale. */
  const pendingScoredGameRef = useRef<BattleRoyaleGame | null>(null);
  const lastStoreWriteRef = useRef(0);

  // ── R14 (user request 6 — “Ausfälle bei der Wertung”): pitch hold ──
  // A single null detection frame (YIN miss on a note onset/vibrato turn,
  // momentary volume dip, rAF cadence mismatch with the 60ms scoring tick)
  // used to skip that scoring tick entirely — sustained singing regularly
  // produced gaps in the rating. We now bridge short dropouts: while the
  // microphone is still audible (volume above silence level) the last valid
  // pitch keeps scoring for up to PITCH_HOLD_MS. Real pauses (volume → 0)
  // are NOT bridged, and neither are long dropouts.
  // R118: 200 → 350 ms — parity with use-game-loop/use-ptm-scoring (R110).
  // The user reports rating cutoffs on clearly sustained tones in ALL game
  // modes ("es kommt zu Abbrüche, obwohl der Ton klar durchgesungen wurde");
  // Battle Royale was still on the old 200 ms window.
  const PITCH_HOLD_MS = 350;
  /** volume (0–1, amplified) above which a null-pitch frame counts as "still singing, detector just missed". */
  const PITCH_HOLD_MIN_VOLUME = 0.04;
  const lastValidPitchRef = useRef<Map<string, { note: number; at: number }>>(new Map());

  // ── Countdown state (V3) ───────────────────────────────────────────
  // DO-NOT-CHANGE: countdown is derived synchronously from game.status to avoid
  // a one-frame gap where game.status='countdown' but countdown=0 (from stale useState).
  // This gap caused the raw PlayingView (with pause overlay) to flash briefly during
  // round transitions before the countdown overlay could cover it.
  const targetCountdown = game.status === 'countdown' ? game.settings.countdownDuration : 0;
  // DO-NOT-CHANGE semantics preserved: countdown follows targetCountdown
  // synchronously — via adjust-during-render even BEFORE the first commit
  // (React verwirft das Render-Ergebnis und rendert sofort neu). Der Ticker-
  // Effect unten dekrementiert unabhängig davon.
  const [countdown, setCountdown] = useState(targetCountdown);
  const [prevTargetCountdown, setPrevTargetCountdown] = useState(targetCountdown);
  if (targetCountdown !== prevTargetCountdown) {
    setPrevTargetCountdown(targetCountdown);
    setCountdown(targetCountdown);
  }
  const gameRefRef = useRef<{ current: BattleRoyaleGame }>({ current: game } as { current: BattleRoyaleGame });
  // gameRef is provided by round handlers below, but we need a placeholder here

  useEffect(() => {
    if (countdown <= 0 || game.status !== 'countdown') return;
    const timer = setTimeout(() => {
      if (!mountedRef.current) return;
      const next = countdown - 1;
      if (next <= 0) {
        onUpdateGameRef.current({ ...gameRefRef.current.current, status: 'playing' });
      }
      setCountdown(next);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, game.status, mountedRef]);

  // ── Scoring window (user rule 6.2: "sehr wenig Punkte") ─────────────
  // The 10,000-point budget used to be spread over the ENTIRE song's notes,
  // but a round only ever plays a slice of it (round duration or medley
  // snippet) — so players could only ever reach a fraction of the tick pool.
  // The metadata is now computed over the notes inside the ACTUAL play
  // window only, which puts per-tick points on par with a regular game of
  // that length. BR plays songs from position 0, so the window is simply
  // [0, windowMs).
  const playWindowMs = useMemo(() => {
    if (game.medleySnippetList.length > 0) {
      return (getCurrentMedleySnippet(game)?.duration ?? 30) * 1000;
    }
    const round = game.rounds[game.rounds.length - 1];
    return round && round.duration > 0 ? round.duration * 1000 : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rounds/snippets only change on transitions
  }, [game.medleySnippetList, game.currentSnippetIndex, game.rounds, game.currentRound]);

  // ── Pre-compute timing data for scoring ────────────────────────────
  const timingData = useMemo(() => {
    if (!currentSong || currentSong.lyrics.length === 0) return null;
    const allNotes: Array<Note & { lineIndex: number; line: LyricLine }> = [];
    currentSong.lyrics.forEach((line, lineIndex) => {
      line.notes.forEach(note => {
        allNotes.push({ ...note, lineIndex, line });
      });
    });
    allNotes.sort((a, b) => a.startTime - b.startTime);
    const beatDurationMs = currentSong.bpm ? 15000 / currentSong.bpm : 500;
    // 6.2: window-restricted metadata (see playWindowMs above). Fall back to
    // the full song when the window has (almost) no notes (long intro) so the
    // pool never degenerates.
    const windowNotes = playWindowMs > 0
      ? allNotes.filter(n => n.startTime < playWindowMs)
      : allNotes;
    const metaNotes = windowNotes.length >= 4 ? windowNotes : allNotes;
    const scoringMetadata = calculateScoringMetadata(metaNotes, beatDurationMs);
    const pitchStats = calculatePitchStats(allNotes);
    return { allNotes, beatDuration: beatDurationMs, scoringMetadata, pitchStats };
  }, [currentSong, playWindowMs]);

  // ── Visible notes ref (updated every frame) ────────────────────────
  const visibleNotesRef = useRef<Array<Note & { lineIndex: number; line: LyricLine }>>([]);

  // ── Per-player note performance (ghost notes) ─────────────────────
  // Written on every scoring tick inside the rAF game loop (plain ref, no
  // render), handed to React EVERY tick with the SAME identity (in-place
  // mutation — the medley pattern, see medley-game-hook.ts): the 25 ms-gated
  // currentTime re-render is what makes consumers re-read the live sample
  // arrays, so no per-tick Map copies are needed anymore.
  const brNotePerformanceRef = useRef<Map<string, Map<string, BrNotePerformanceSample[]>>>(new Map());
  const [brNotePerformance, setBrNotePerformance] = useState<Map<string, Map<string, BrNotePerformanceSample[]>>>(new Map());
  // Round-Wechsel → Performance-Samples resetten (adjust-during-render statt
  // setState im Round-Reset-Effect; die Ref-Resets bleiben dort — externes
  // System). Der Initialwert ist ohnehin ein leeres Map.
  const [prevBrRound, setPrevBrRound] = useState(game.currentRound);
  if (game.currentRound !== prevBrRound) {
    setPrevBrRound(game.currentRound);
    setBrNotePerformance(new Map());
  }

  // ── 6.3: vibrato snap + visual dropout bridge (ported from the Medley
  // Contest hook). Samples that only jitter around the last accepted pitch
  // (±0.5 semitones, typical vibrato) are SNAPPED to it but still recorded —
  // steady singing renders as a continuous fill instead of every-other-tick
  // gaps. Short detector dropouts (≤150 ms) keep painting with the held
  // pitch; real silence records explicit miss samples (no gap-punching).
  const lastVisualSungPitchRef = useRef<Map<string, number | null>>(new Map());
  const lastVisualValidAtRef = useRef<Map<string, number>>(new Map());
  const VIBRATO_THRESHOLD_SEMITONES = 0.5;
  const VISUAL_DROPOUT_BRIDGE_MS = 150;

  /** Push a visual sample for a player + note (stable key formula: note.id || `note-${startTime}`). */
  const pushPerformanceSample = useCallback((playerId: string, note: Note, sample: BrNotePerformanceSample) => {
    const noteKey = note.id || `note-${note.startTime}`;
    let playerMap = brNotePerformanceRef.current.get(playerId);
    if (!playerMap) {
      playerMap = new Map();
      brNotePerformanceRef.current.set(playerId, playerMap);
    }
    let samples = playerMap.get(noteKey);
    if (!samples) {
      samples = [];
      playerMap.set(noteKey, samples);
    }
    if (samples.length >= MAX_BR_PERF_SAMPLES) samples.splice(0, samples.length - MAX_BR_PERF_SAMPLES + 1);
    samples.push(sample);
  }, []);

  // ── Fix 15: note-highway work is gated on the showNoteHighway setting ──
  // BR doesn't need the singing visualization when the highway is hidden, so
  // the game loop skips visible-note recomputation and note-performance state
  // syncs entirely. The rAF loop reads it via ref (stable closure); the memo
  // below reads the plain value (proper dep).
  const showNoteHighwaySetting = game.settings.showNoteHighway;
  const showNoteHighwaySettingRef = useRef(showNoteHighwaySetting);
  useEffect(() => {
    showNoteHighwaySettingRef.current = game.settings.showNoteHighway;
  }, [game.settings.showNoteHighway]);

  const timingDataRef = useRef(timingData);
  const currentSongRef = useRef(currentSong);
  const difficultyRef = useRef(difficulty);
  // R136: mirror syncs after commit (react-hooks/refs) — readers are the
  // rAF game loop + postBrRoundNotes callback, all event-time (the file's
  // own precedent: showNoteHighwaySettingRef above). pitchStats was the
  // fourth mirror here, read ONLY in the return — it is now derived
  // directly from timingData (fresh same-render value, no ref detour).
  useEffect(() => {
    timingDataRef.current = timingData;
    currentSongRef.current = currentSong;
    difficultyRef.current = difficulty;
  });

  // ── 6.2: push the round's notes + scoring normalization to the server ──
  // Fired once per roundKey (round AND medley snippet — both load fresh
  // audio and play from position 0). pointsPerMs mirrors the desktop tick
  // pipeline: a hit tick earns max(1, round(accuracy × pointsPerTick)) every
  // 50 ms (TICK_INTERVAL), so a sustained perfect tone earns
  // pointsPerTick / 50 per millisecond. Golden notes use the golden pool.
  // windowMs comes from the caller (the playback-start effect's fresh game
  // snapshot) — medley snippet window = snippet duration, full-song rounds
  // = round duration (BR always plays from position 0).
  const postBrRoundNotes = useCallback((
    roundKey: string,
    startAudioMs: number,
    roundStartClock: number,
    windowMs: number,
  ) => {
    const td = timingDataRef.current;
    const song = currentSongRef.current;
    if (!td || !song || td.allNotes.length === 0) return;

    // +2 s tail so notes straddling the window end are still found by the
    // phone's binary search.
    const windowNotes = windowMs > 0
      ? td.allNotes.filter(n => n.startTime < windowMs + 2000)
      : td.allNotes;
    if (windowNotes.length === 0) return;

    const notes = windowNotes.map(n => (
      [Math.round(n.startTime), Math.round(n.duration), Math.round(n.pitch), n.isGolden ? 1 : 0] as [number, number, number, number]
    ));
    const pointsPerMs = td.scoringMetadata.pointsPerTick / 50;
    const goldenPointsPerMs = (td.scoringMetadata.goldenPointsPerTick || td.scoringMetadata.pointsPerTick) / 50;
    const tolerance = DIFFICULTY_SETTINGS[difficultyRef.current].pitchTolerance;

    fetch('/api/mobile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'br-round-notes',
        payload: {
          roundKey,
          songId: song.id,
          notes,
          startAudioMs,
          roundStartClock,
          scoring: { maxPoints: 10_000, pointsPerMs, goldenPointsPerMs, tolerance },
        },
      }),
    }).catch(() => {
      // Best-effort: without notes the phones simply don't score this
      // round locally (companion scores stay 0).
    });
  }, []);

  // ── Random song picker ─────────────────────────────────────────────
  // Full-stream songs are playable too: a streaming-platform URL
  // (YouTube/Dailymotion/Vimeo/Rutube/VK/Bilibili/Niconico — the AllKaraoke
  // concept) plays through the platform player, a DIRECT video file URL
  // (MP4/WebM, videoBackground) through the <audio> element. Songs with
  // neither local media nor a remote source stay excluded.
  const isPlayablePoolSong = useCallback((s: Song): boolean =>
    !!(
      s.audioUrl || s.relativeAudioPath || s.storedMedia ||
      s.youtubeUrl || s.dailymotionUrl || s.vimeoUrl || s.rutubeUrl ||
      s.vkVideoUrl || s.bilibiliUrl || s.nicovideoUrl ||
      s.videoBackground
    ), []);
  const getRandomSong = useCallback((excludeIds?: string[]): Song | null => {
    const playableSongs = songs.filter(s =>
      isPlayablePoolSong(s) &&
      (!excludeIds || !excludeIds.includes(s.id))
    );
    if (playableSongs.length === 0) return null;
    return playableSongs[Math.floor(Math.random() * playableSongs.length)];
  }, [songs, isPlayablePoolSong]);

  const getRandomSongs = useCallback((count: number, excludeIds?: string[]): Song[] => {
    const playableSongs = songs.filter(s =>
      isPlayablePoolSong(s) &&
      (!excludeIds || !excludeIds.includes(s.id))
    );
    const shuffled = shuffleArray(playableSongs);
    return shuffled.slice(0, count);
  }, [songs, isPlayablePoolSong]);

  // Resolve a song by id (host-voted first-round song from party setup)
  const getSongById = useCallback((id: string): Song | null => {
    return songs.find(s => s.id === id) ?? null;
  }, [songs]);

  // ── Mid-round elimination HUD notice (2.2-R3 + R19 coin-flip variant) ──
  // Non-blocking banner: WHO just went out (and whether a coin flip decided
  // it). Defined BEFORE the round handlers so they can surface forced
  // showdown resolutions (song ending mid-showdown) on the same banner.
  const [midRoundEliminationNotice, setMidRoundEliminationNotice] = useState<{ id: string; name: string; byCoinFlip?: boolean } | null>(null);
  const elimNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (elimNoticeTimerRef.current !== null) clearTimeout(elimNoticeTimerRef.current);
  }, []);

  const notifyElimination = useCallback((info: { id: string; name: string; byCoinFlip?: boolean }) => {
    setMidRoundEliminationNotice({ id: info.id, name: info.name, byCoinFlip: info.byCoinFlip });
    if (elimNoticeTimerRef.current !== null) {
      clearTimeout(elimNoticeTimerRef.current);
    }
    elimNoticeTimerRef.current = setTimeout(() => {
      elimNoticeTimerRef.current = null;
      setMidRoundEliminationNotice(null);
    }, 3500);
  }, []);

  // ── Round Handlers ────────────────────────────────────────────────
  // Consume the pre-fetched song so the next round starts without a loading
  // pause (the media was already warmed during the previous round's tail).
  const consumePrefetchedSong = useCallback((): Song | null => {
    const song = prefetchedSongRef.current;
    prefetchedSongRef.current = null;
    return song;
  }, []);

  const {
    handleRoundEnd,
    handleStartRound,
    handleVoteSubmit,
    handleStartRoundAfterVote,
    handleGrandFinaleIntroComplete,
    handleRoundEndRef,
    onSnippetEndRef,
    activePlayersRef,
    gameRef,
    roundEndingRef,
    eliminationPhase,
  } = useBattleRoyaleRoundHandlers({
    game,
    activePlayers,
    onUpdateGame,
    stopPitch: multiPitch.stop,
    audioRef,
    videoRef,
    audioHasPlayedRef,
    getRandomSong,
    getRandomSongs,
    getSongById,
    consumePrefetchedSong,
    notifyElimination,
  });

  // Keep gameRefRef in sync with gameRef from round handlers
  useEffect(() => {
    gameRefRef.current = gameRef;
  }, [gameRef]);

  // ── Pause state (refs + effects — the store read moved ABOVE, before the
  // platform-player wiring that needs it) ──────────────────────────────
  // R20-2 (user report "Video läuft bei Abort weiter"): ANY open dialog
  // freezes the game — not just the pause menu. Abort swaps 'song-pause' →
  // 'party-leave' in one batched store write; React never renders the null
  // state in between, so checks for 'song-pause' alone left the round timer,
  // elimination ticker and the background VIDEO running behind the leave
  // dialog while the audio stayed paused → video desynced on Back.
  const pausedRef = useRef(pauseDialogAction !== null);
  // R136: mirror sync after commit (react-hooks/refs) — readers are the
  // video-ad skip + rAF loop, all event-time.
  useEffect(() => {
    pausedRef.current = pauseDialogAction !== null;
  });

  // Stop pitch detection while paused (like standard game mode does)
  useEffect(() => {
    if (pauseDialogAction !== null) {
      multiPitch.stop();
    } else if (gameRef.current.status === 'playing') {
      // Restart pitch detection after unpause (game init effect won't re-fire)
      if (!multiPitch.isRunning) {
        multiPitch.start();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- multiPitch is stable for .stop()/.start()
  }, [pauseDialogAction]);

  // ── Mid-round eliminations (user request 2.2-R2) ─────────────────
  // Full-song rounds (songSelection random/vote) eliminate the weakest
  // player in the CONFIGURED rhythm while the song keeps playing — only
  // the player is out, the round is never interrupted. The interval comes
  // from getEffectiveRoundDuration (the same settings value the setup
  // slider shows; the shrinking-timer setting reduces it in later rounds) —
  // there are NO hardcoded intervals. Timestamp-based instead of
  // setInterval so the rhythm survives pause/unpause (the deadline shifts
  // by the paused time) and is frozen per round.
  // Medley keeps its snippet-based budget; grand finale rounds decide via
  // round wins, not eliminations.

  const [nextEliminationIn, setNextEliminationIn] = useState<number | null>(null);

  const handleMidRoundElimination = useCallback(() => {
    if (roundEndingRef.current) return;
    // Base on the not-yet-flushed accumulation so the elimination decision
    // sees the very latest scores (same rationale as the game loop).
    const base = pendingScoredGameRef.current ?? gameRef.current;

    // ── R19 showdown: the deadline of an ACTIVE showdown has come —
    // resolve it (lowest of the tied players goes out; STILL tied → coin
    // flip; nobody goes out when only one contender remains). ──
    if (base.tieBreak) {
      const res = resolveTieBreakElimination(base);
      if (res) {
        const updated = res.game;
        gameRef.current = updated;
        pendingScoredGameRef.current = updated;
        if (res.eliminatedId) {
          const eliminated = updated.players.find(p => p.id === res.eliminatedId);
          if (eliminated) {
            notifyElimination({ id: eliminated.id, name: eliminated.name, byCoinFlip: res.byCoinFlip });
          }
        }
        if (updated.status === 'completed') {
          // Coin flip decided the last man standing: stop media + pitch,
          // then commit — the screen router switches to the WinnerView.
          if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ''; }
          if (videoRef.current) { videoRef.current.pause(); videoRef.current.src = ''; }
          audioHasPlayedRef.current = false;
          multiPitch.stop();
          roundEndingRef.current = true; // game loop stops touching the game
        }
        onUpdateGame(updated);
      }
      return;
    }

    const result = eliminateWeakestMidRound(base);
    if (!result) return;

    // ── R19 user rule: TIE at the bottom → start the 10-second showdown
    // instead of eliminating arbitrarily. The song keeps playing; the
    // ticker counts down the showdown and fires this handler again at its
    // deadline (resolution branch above). ──
    if ('tie' in result) {
      const showdown = startTieBreak(base, result.tiedIds);
      gameRef.current = showdown;
      pendingScoredGameRef.current = showdown;
      onUpdateGame(showdown);
      return;
    }

    const updated = result.game;
    gameRef.current = updated;
    // Keep the loop's pending base consistent so the throttled store write
    // can never revert the elimination.
    pendingScoredGameRef.current = updated;

    // Non-blocking HUD notice (user follow-up 2.2-R3: the inline ✕ on the
    // player card is easy to miss — surface WHO just went out so the
    // configured rhythm is unmissable).
    const eliminated = updated.players.find(p => p.id === result.eliminatedId);
    if (eliminated) {
      notifyElimination({ id: eliminated.id, name: eliminated.name });
    }

    if (updated.status === 'completed') {
      // Last man standing mid-song: stop media + pitch, then commit — the
      // screen router switches to the WinnerView.
      if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ''; }
      if (videoRef.current) { videoRef.current.pause(); videoRef.current.src = ''; }
      audioHasPlayedRef.current = false;
      multiPitch.stop();
      roundEndingRef.current = true; // game loop stops touching the game
    }
    onUpdateGame(updated);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- stable refs + stable multiPitch object + stable notifyElimination
  }, [notifyElimination]);

  const handleMidRoundElimRef = useRef(handleMidRoundElimination);
  useEffect(() => {
    handleMidRoundElimRef.current = handleMidRoundElimination;
  }, [handleMidRoundElimination]);

  // Full-song rhythm rounds: random/vote, no medley, no grand finale.
  const isFullSongRound =
    (game.settings.songSelection === 'random' || game.settings.songSelection === 'vote') &&
    !game.settings.medleyMode &&
    !game.isGrandFinale;

  // Elimination clock: deadline timestamp (ms) or null when disarmed.
  const nextElimAtRef = useRef<number | null>(null);
  const elimPausedAtRef = useRef<number | null>(null);
  // R15 (user request 1.3): remaining elimination time carried across a
  // round transition (song ended before the deadline). The rhythm is a
  // GAME clock, not a per-round timer — the next song CONTINUES the
  // countdown instead of restarting the full interval ("ein neuer Song
  // startete wieder mit 120 Sekunden Countdown").
  const elimCarryMsRef = useRef<number | null>(null);
  // Minimum carried-over countdown when the next round starts (seconds) — a
  // fresh song gets a fair start before a due/overdue elimination fires.
  const ELIM_CARRY_MIN_SEC = 5;

  // Effective rhythm for the given game state — always from the settings
  // (roundDuration / finalRoundDuration / shrinking timer).
  const elimIntervalSec = useCallback((g: BattleRoyaleGame): number =>
    Math.max(5, getEffectiveRoundDuration(
      g.settings,
      g.currentRound,
      g.players.filter(p => !p.eliminated).length,
      g.isGrandFinale,
    )), []);

  // Arm the clock at the START of each full-song round (playing transition
  // or round change). Frozen afterwards — in-round eliminations only
  // re-arm AFTER firing (see the ticker), never mid-interval.
  // R15 (user request 1.3): when the previous round's SONG ended before the
  // deadline (song shorter than the remaining elimination countdown), the
  // next round CONTINUES the leftover countdown (min 5s) instead of
  // re-arming the full interval — an elimination that was 8s away stays
  // 8s away, regardless of how long the next song is.
  // R19: an ACTIVE tie-break showdown owns the clock while it runs (the
  // ticker derives its deadline from game.tieBreak.until) — leave the ref
  // alone so the showdown resolution path can re-arm it cleanly.
  useEffect(() => {
    if (gameRef.current?.tieBreak) {
      nextElimAtRef.current = null;
      return;
    }
    if (game.status !== 'playing' || !isFullSongRound) {
      // Leaving a rhythm round (song ended → voting / finale / game over):
      // remember the remaining elimination time so the NEXT round can
      // continue the rhythm instead of restarting it.
      if (nextElimAtRef.current !== null) {
        const remainingMs = nextElimAtRef.current - Date.now();
        elimCarryMsRef.current = remainingMs > 0 ? remainingMs : null;
      }
      nextElimAtRef.current = null;
      elimPausedAtRef.current = null;
      return;
    }
    // Direct round change while staying in 'playing' (song ended → next
    // song starts immediately, no intermediate render): the old deadline
    // is still armed — continue it.
    const prevDeadline = nextElimAtRef.current;
    if (prevDeadline !== null) {
      const remainingMs = prevDeadline - Date.now();
      // Overdue (< 0.5s: the song ended right at the deadline before the
      // 500ms ticker could fire) → fire shortly into the next song instead
      // of wiping a due elimination.
      nextElimAtRef.current = Date.now() + Math.max(ELIM_CARRY_MIN_SEC * 1000, remainingMs);
      elimCarryMsRef.current = null;
      return;
    }
    // Re-entering 'playing' after an intermediate phase (voting): continue
    // the carried-over countdown, else the full configured interval.
    const carried = elimCarryMsRef.current;
    elimCarryMsRef.current = null;
    if (carried != null) {
      nextElimAtRef.current = Date.now() + Math.max(ELIM_CARRY_MIN_SEC * 1000, carried);
      return;
    }
    nextElimAtRef.current = Date.now() + elimIntervalSec(gameRef.current) * 1000;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads gameRef.current on purpose (freeze the interval at round start)
  }, [game.status, game.currentRound, isFullSongRound]);

  // Pause: shift the deadline by the paused duration — the rhythm rests
  // during the pause and resumes where it was, never firing while paused.
  // R19: an active showdown deadline rests during the pause too (the tied
  // players must not lose extension time while the game stands still).
  // R20-2: ANY open dialog rests the clock (pause menu AND the leave
  // confirmation that opens on top of it) — only latch the pause start ONCE
  // so the full dialog duration shifts the deadline when it finally closes.
  useEffect(() => {
    if (pauseDialogAction !== null) {
      if (elimPausedAtRef.current === null) {
        elimPausedAtRef.current = Date.now();
      }
    } else if (elimPausedAtRef.current !== null) {
      const pausedFor = Date.now() - elimPausedAtRef.current;
      if (nextElimAtRef.current !== null) {
        nextElimAtRef.current += pausedFor;
      }
      const gBase = pendingScoredGameRef.current ?? gameRef.current;
      if (gBase?.tieBreak) {
        const shifted: BattleRoyaleGame = {
          ...gBase,
          tieBreak: { ...gBase.tieBreak, until: gBase.tieBreak.until + pausedFor },
        };
        gameRef.current = shifted;
        pendingScoredGameRef.current = shifted;
        onUpdateGame(shifted);
      }
      elimPausedAtRef.current = null;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads refs on purpose; onUpdateGame is stable from the screen
  }, [pauseDialogAction]);

  // R19: the ticker also runs during a showdown in NON-rhythm rounds (medley
  // / grand finale) — it counts the showdown down and resolves it.
  const hasTieBreak = !!game.tieBreak;

  // Ticker: cheap 500ms check that fires the elimination when the deadline
  // passes, then re-arms with a freshly computed interval (player count may
  // have changed) or disarms when the finale duel / game end takes over.
  // Also SELF-HEALING (2.2-R3): if the deadline is null while a rhythm round
  // is still running (e.g. a missed transition after an unexpected state
  // change), re-arm instead of silently staying disarmed — the rhythm must
  // never stop mid-round.
  // R19: an ACTIVE tie-break showdown takes precedence — countdown to its
  // deadline; at expiry, rhythm showdowns resolve directly (elimination /
  // coin flip), medley & finale showdowns end the round (the round-end path
  // holds the final resolver: coin flip on a still-standing tie).
  // Ticker-Entwaffnung (status/round-type weg) setzt die Restzeit-Anzeige
  // zurück — adjust-during-render statt synchronem setState im Effect-Body.
  const eliminationTickerArmed = game.status === 'playing' && (isFullSongRound || hasTieBreak);
  const [prevElimTickerArmed, setPrevElimTickerArmed] = useState(eliminationTickerArmed);
  if (eliminationTickerArmed !== prevElimTickerArmed) {
    setPrevElimTickerArmed(eliminationTickerArmed);
    if (!eliminationTickerArmed) setNextEliminationIn(null);
  }

  useEffect(() => {
    if (game.status !== 'playing' || (!isFullSongRound && !hasTieBreak)) return;
    const iv = setInterval(() => {
      if (pauseDialogAction !== null) return; // dialog open — the clock is shifted, not ticking

      // ── R19: active showdown — its deadline IS the clock ──
      const tie = gameRef.current.tieBreak;
      if (tie) {
        setNextEliminationIn(Math.max(0, Math.ceil((tie.until - Date.now()) / 1000)));
        if (Date.now() < tie.until) return;

        const g0 = gameRef.current;
        const lastRound0 = g0.rounds[g0.rounds.length - 1];
        if (lastRound0?.roundType === 'full' && !g0.isGrandFinale) {
          // Rhythm showdown: resolve the elimination directly.
          handleMidRoundElimRef.current();
        } else {
          // Medley / grand-finale showdown: the round ends NOW — the
          // round-end path resolves the tie (coin flip if still tied).
          handleRoundEndRef.current();
        }

        // Re-arm the rhythm clock after the resolution (or disarm at game
        // end / when another showdown took over)
        const g = gameRef.current;
        const active = g.players.filter(p => !p.eliminated).length;
        const finaleEnabled = g.settings.grandFinaleBestOf > 1;
        if (g.status === 'completed' || g.tieBreak || (finaleEnabled ? active <= 2 : active <= 1)) {
          nextElimAtRef.current = null;
          setNextEliminationIn(null);
        } else {
          nextElimAtRef.current = Date.now() + elimIntervalSec(g) * 1000;
        }
        return;
      }

      let next = nextElimAtRef.current;

      // Self-heal: re-arm a lost deadline (never extend an armed one).
      if (next === null) {
        const g0 = gameRef.current;
        const active0 = g0.players.filter(p => !p.eliminated).length;
        const finaleEnabled0 = g0.settings.grandFinaleBestOf > 1;
        const rhythmApplies = g0.status === 'playing' && !g0.isGrandFinale &&
          (finaleEnabled0 ? active0 > 2 : active0 > 1);
        if (rhythmApplies) {
          next = Date.now() + elimIntervalSec(g0) * 1000;
          nextElimAtRef.current = next;
        }
      }

      if (next === null) {
        setNextEliminationIn(null);
        return;
      }
      setNextEliminationIn(Math.max(0, Math.ceil((next - Date.now()) / 1000)));
      if (Date.now() < next) return;

      handleMidRoundElimRef.current();

      // Re-arm or disarm based on the post-elimination state. R19: a
      // freshly STARTED showdown (tie signal) owns the clock now — its
      // deadline comes from game.tieBreak.until, so disarm the rhythm ref.
      const g = gameRef.current;
      const active = g.players.filter(p => !p.eliminated).length;
      const finaleEnabled = g.settings.grandFinaleBestOf > 1;
      if (g.status === 'completed' || g.tieBreak || (finaleEnabled ? active <= 2 : active <= 1)) {
        // The finale duel decides between the last two / last man standing
        // won / a showdown is running — no further rhythm eliminations.
        nextElimAtRef.current = null;
        setNextEliminationIn(null);
      } else {
        nextElimAtRef.current = Date.now() + elimIntervalSec(g) * 1000;
      }
    }, 500);
    return () => clearInterval(iv);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refs + primitives only
  }, [game.status, isFullSongRound, hasTieBreak, pauseDialogAction]);

  // ── Item 8.1: Companion game-state sync ──────────────────────────
  // Same mechanism CPTM/PTM use (useMobileGameSync): pushes the current
  // (snippet) song + isPlaying to all companion apps so a participating
  // player's phone shows the BR in-game screen and streams pitch (the
  // mobile pitch loop only runs/sends while gameState.isPlaying is true).
  // R20-2: frozen during ANY open dialog (pause + leave confirmation).
  const brCompanionPlaying = game.status === 'playing' && pauseDialogAction === null;
  useMobileGameSync(
    currentSong,
    brCompanionPlaying,
    'battle-royale',
    game.status === 'completed',
    undefined,
    'battle-royale-game',
  );

  // Item 8.1: on unmount (game over / party left) tell the companions the BR
  // game is over — stops their microphone/pitch stream immediately instead of
  // relying on the next periodic sync.
  // R43: unified postGameState helper (senderId + 409 backoff).
  useEffect(() => {
    return () => {
      void postGameState({ isPlaying: false, songEnded: true, brGameData: null });
    };
  }, []);

  // ── Round Timer ────────────────────────────────────────────────────
  const { roundTimeLeft, snippetTimeLeft } = useBattleRoyaleRoundTimer({
    gameStatus: game.status,
    roundDuration: currentRound?.duration,
    gameCurrentRound: game.currentRound,
    handleRoundEndRef,
    medleySnippetList: game.medleySnippetList,
    currentSnippetIndex: game.currentSnippetIndex,
    onSnippetEndRef,
    // R20-2: frozen during ANY open dialog — the leave confirmation must
    // not let the round (or a snippet) expire behind the user's back.
    isPaused: pauseDialogAction !== null,
  });

  // ── Game Initialization & Playback ─────────────────────────────────
  // Track which round last triggered a fade-in so we can skip the fade on
  // snippet transitions within the same round (Bug #3: audible volume dips).
  const lastFadeInRoundRef = useRef<number>(-1);

  // react-hooks/immutability: startGameLoopRef muss VOR dem Init-Effect
  // (initGame ruft sie) deklariert sein — sonst wertet der Compiler den
  // Mirror-Sync-Effekt weiter unten als Modifikation eines "used
  // previously in an effect function"-Werts (Capture-vor-Deklaration).
  // Noop-Initialwert; der Mirror-Effekt synchronisiert nach dem ersten Commit.
  const startGameLoopRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (game.status === 'playing' && mediaLoaded && currentSong) {
      let cancelled = false;
      const currentRoundNum = game.currentRound;
      const isNewRound = currentRoundNum !== lastFadeInRoundRef.current;
      // IMPORTANT: Don't fade in during snippet transitions within the same round.
      // Only fade in when a new round starts — snippet transitions should be seamless.
      // Do NOT remove this check — fading on every snippet causes audible volume dips.

      const initGame = async () => {
        // Initialize multi-pitch detector (one per local mic player)
        const ok = await multiPitch.initialize();
        if (cancelled) return;
        if (ok) {
          multiPitch.start();
        } else {
          // eslint-disable-next-line no-console
          console.warn('[BattleRoyale] Multi-pitch initialization failed – mic detection unavailable. Check microphone permissions and ensure at least one player has playerType="microphone".');
        }

        const audio = audioRef.current;
        const fadeInAudio = () => {
          if (!audio) return;
          audio.volume = 0;
          const fadeStart = performance.now();
          const FADE_DURATION = 800; // 800ms fade-in
          const fadeIn = (now: number) => {
            if (cancelled || !audio) return;
            const elapsed = now - fadeStart;
            const progress = Math.min(elapsed / FADE_DURATION, 1);
            // Fade toward the normalized base volume (master × loudness gain),
            // NOT a literal 1 — re-read the ref every frame so a gain that
            // arrives mid-fade is respected immediately.
            audio.volume = Math.max(0, Math.min(1, baseVolumeRef.current * progress));
            if (progress < 1) requestAnimationFrame(fadeIn);
          };
          requestAnimationFrame(fadeIn);
        };

        const startPlayback = (onReady: () => void) => {
          if (!audio || !resolvedAudioUrlRef.current) return;
          if (audio.readyState >= 3) {
            onReady();
          } else {
            const onCanPlay = () => {
              audio.removeEventListener('canplay', onCanPlay);
              onReady();
            };
            audio.addEventListener('canplay', onCanPlay);
          }
        };

        // ── 6.2: stamp the round anchor + push the round notes ──
        // Fires once per round AND per medley snippet (each loads fresh
        // audio). startAudioMs/roundStartClock let the phones compute
        // songPos = startAudioMs + (desktopNow − roundStartClock); the
        // 1 s timing-sync refresh below re-anchors drift.
        const stampRoundAnchor = (startAudioMs: number) => {
          const snippetKey = game.medleySnippetList.length > 0 ? `:${game.currentSnippetIndex}` : '';
          const mediaKey = `${game.currentRound}:${currentSong?.id ?? ''}${snippetKey}`;
          if (mediaKey !== lastAnchoredMediaKeyRef.current) {
            lastAnchoredMediaKeyRef.current = mediaKey;
            const roundStartClock = Date.now();
            const roundKey = `${currentSong?.id ?? 'song'}#${game.currentRound}#${roundStartClock}`;
            currentRoundKeyRef.current = roundKey;
            brRoundAnchorRef.current = {
              roundKey,
              startAudioMs,
              roundStartClock,
              currentAudioMs: startAudioMs,
              currentClock: roundStartClock,
            };
            setBrRoundTimingSync(brRoundAnchorRef.current);
            // Window for the phone's note lookup: snippet duration (medley)
            // or round duration (full-song rounds) — BR plays from 0.
            const windowMs = game.medleySnippetList.length > 0
              ? (game.medleySnippetList[game.currentSnippetIndex]?.duration ?? 30) * 1000
              : (game.rounds[game.rounds.length - 1]?.duration ?? 0) * 1000;
            postBrRoundNotes(roundKey, startAudioMs, roundStartClock, windowMs);
          }
        };

        if (audio && resolvedAudioUrlRef.current) {
          startPlayback(() => {
            if (cancelled || pausedRef.current) return;
            if (isNewRound) {
              // New round: smooth 800ms fade-in from silence
              fadeInAudio();
              lastFadeInRoundRef.current = currentRoundNum;
            } else {
              // Snippet transition within same round: set volume to the
              // normalized base immediately so there's no audible dip
              // between snippets.
              audio.volume = baseVolumeRef.current;
            }

            stampRoundAnchor(audio.currentTime * 1000);

            audio.play()
              .then(() => { audioHasPlayedRef.current = true; })
              // eslint-disable-next-line no-console
              .catch(e => console.error('Audio play error:', e));
          });
        } else if (usePlatformAudioRef.current) {
          // Full-stream song: NO audio element — the platform player
          // (PlayingView's GameBackground) starts via platformPlaying and
          // reports its position through onYoutubeTimeUpdate. Stamp the
          // anchor now (startAudioMs 0 — the 1 s timing refresh re-anchors
          // with the real platform position as soon as the player reports).
          if (!cancelled && !pausedRef.current) {
            stampRoundAnchor(youtubeTimeRef.current);
          }
        } else {
          // eslint-disable-next-line no-console
          console.warn('[BattleRoyale] No audio URL resolved');
        }
        if (videoRef.current && resolvedVideoUrlRef.current && !pausedRef.current) {
          // eslint-disable-next-line no-console
          videoRef.current.play().catch(e => console.error('Video play error:', e));
        }

        startGameLoopRef.current();
      };
      initGame();

      return () => {
        cancelled = true;
        multiPitch.stop();
        if (gameLoopRef.current) {
          cancelAnimationFrame(gameLoopRef.current);
        }
      };
    }
  // R125-2: game.currentRound is a DEP — startRound deliberately sets round
  // 2+ DIRECTLY to status 'playing' (eliminations must not interrupt the
  // game, battle-royale.ts startRound: `game.rounds.length >= 1 ?
  // 'playing' : 'countdown'`), so the status NEVER leaves 'playing' across
  // the round transition. With a REPEATED song (tiny library — the
  // no-repeat fallback can re-pick it) neither status nor currentSong
  // changes → this effect never re-ran → round 2+ sat at 0:00 with paused
  // audio (handleRoundEnd pauses + clears the src) until the round timer
  // expired on a 0-0 tie. The effect body is designed per-round anyway:
  // the mediaKey anchor guard (`${currentRound}:${songId}`) stamps one
  // roundKey per round and postBrRoundNotes pushes the phone notes per
  // round — both NEED this re-run. Different-song rounds re-ran via the
  // currentSong dep all along; the same-song round was the uncovered path.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.status, mediaLoaded, currentSong, game.currentRound]);

  // ── Pre-fetch next song during last 5 seconds of round ──
  const prefetchedMediaRef = useRef<{ audioUrl?: string; videoUrl?: string } | null>(null);

  useEffect(() => {
    if (
      game.status !== 'playing' ||
      roundTimeLeft > 5 ||
      roundTimeLeft === 0 ||
      game.settings.songSelection === 'vote' || // can't pre-pick in voting mode
      game.settings.medleyMode // medley rounds bundle several fresh snippets
    ) return;

    // Only pre-fetch once per round
    if (prefetchedSongRef.current) return;

    const preFetch = async () => {
      try {
        // Pick a random song (same logic as handleStartRound)
        const recentlyPlayed = game.recentlyPlayedSongIds || [];
        const candidates = songs.filter(
          s => s.audioUrl && !recentlyPlayed.includes(s.id)
        );
        if (candidates.length === 0) return;

        const randomIndex = Math.floor(Math.random() * candidates.length);
        const nextSong = candidates[randomIndex];

        // Pre-resolve URLs
        let preparedSong = nextSong;
        try {
          const { ensureSongUrls } = await import('@/lib/game/song-url-restore');
          preparedSong = await ensureSongUrls(nextSong);
        } catch { /* non-critical */ }

        prefetchedSongRef.current = preparedSong;

        // Pre-warm audio element
        if (preparedSong.audioUrl && audioRef.current) {
          prefetchAudioRef.current = new Audio();
          prefetchAudioRef.current.preload = 'auto';
          prefetchAudioRef.current.src = preparedSong.audioUrl;
          prefetchedMediaRef.current = { audioUrl: preparedSong.audioUrl };
        }
      } catch {
        // eslint-disable-next-line no-console
        console.warn('[BattleRoyale] Pre-fetch failed');
      }
    };

    preFetch();

    return () => {
      // Clear pre-fetch when round ends (new game state)
      if (prefetchAudioRef.current) {
        prefetchAudioRef.current.pause();
        prefetchAudioRef.current.src = '';
        prefetchAudioRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.status, roundTimeLeft, songs, game.recentlyPlayedSongIds, game.settings.songSelection]);

  // Clear prefetch + pending score accumulation when the round changes —
  // a stale pendingScoredGameRef from the PREVIOUS round would otherwise be
  // resurrected by the next game-loop tick (old players/rounds bleeding
  // into the new round). The round handlers already committed the fresh
  // post-elimination game (including the final scores via gameRef).
  useEffect(() => {
    prefetchedSongRef.current = null;
    prefetchedMediaRef.current = null;
    pendingScoredGameRef.current = null;
    // Fresh round → fresh performance samples (ghosts must never bleed
    // across songs/rounds; the note keys would collide otherwise).
    brNotePerformanceRef.current = new Map();
    // R14 (6): pitch hold must not bridge across rounds either — the new
    // round's audio time restarts at 0, so a stale lastValidPitch entry
    // would look "fresh" to the diff check.
    lastValidPitchRef.current = new Map();
    // 6.3: the visual vibrato/bridge refs start fresh too (the ≤150 ms
    // window self-guards against the audio-time reset, but a clean slate
    // keeps the first note of a round from snapping to a stale pitch).
    lastVisualSungPitchRef.current = new Map();
    lastVisualValidAtRef.current = new Map();
    // 6.2: invalidate the round anchor — until the new round's audio
    // actually starts (and a fresh roundKey is stamped), incoming phone
    // score pushes are rejected instead of corrupting the reset scores.
    currentRoundKeyRef.current = null;
    brRoundAnchorRef.current = null;
    clearBrRoundTimingSync();
  }, [game.currentRound]);

  // ── Game Loop for simultaneous per-player scoring ──────────────────

  // ── Store-write throttling (user rule 6.1: stutter even without 4 mics) ──
  // Every scoring tick used to push the whole game object into the party
  // store (~10 Hz), re-rendering the entire party tree — the visible hitch
  // of the note highway whenever singing was evaluated. Scores now
  // accumulate in a ref and the store is written at most every 120 ms
  // (6.3: 400 → 120, aligned with the Medley Contest display cadence).
  // gameRef is kept fresh on EVERY tick (plain ref assignment, no render),
  // so round-end handlers (elimination) still see the very latest scores.
  const STORE_WRITE_INTERVAL_MS = 120;
  /** 6.2: throttle for the round-timing sync refresh (phones re-anchor from
   *  it via the 2 s master gamestate push). */
  const TIMING_SYNC_INTERVAL_MS = 1000;
  const lastTimingSyncRef = useRef(0);

  const startGameLoop = useCallback(() => {
    // R119 — diagnostics context (Shift+F9 report).
    perfDiag.setContext('Modus', 'battle-royale');
    // R9 (user request 2.3 — latency): 100 → 60 ms scoring cadence; 6.3:
    // 60 → 50 ms — parity with the Medley Contest logic tick (25 ms time
    // sync + 50 ms tick). The tick only does light math per player
    // (evaluate + score update), so the extra ticks/s cost nothing
    // measurable while cutting the average pitch→score latency.
    const TICK_INTERVAL = 50;
    let lastTickTime = performance.now();
    let tickCount = 0;

    const gameLoop = (timestamp: number) => {
      if (roundEndingRef.current) return; // Stop immediately when round is ending
      if (gameRef.current.status !== 'playing') return;
      // Skip scoring ticks while paused (audio is paused, don't score silence)
      if (pausedRef.current) { gameLoopRef.current = requestAnimationFrame(gameLoop); return; }

      const deltaTime = timestamp - lastTickTime;

      // Song clock: platform player position for full-stream songs (reported
      // in ~100 ms steps, extrapolated between reports), else the audio
      // element's currentTime.
      const readSongTimeMs = (): number => {
        if (usePlatformAudioRef.current && youtubeTimeRef.current > 0) {
          const age = performance.now() - platformWallRef.current;
          const lead = Math.max(0, Math.min(age, 150));
          return youtubeTimeRef.current + lead;
        }
        return audioRef.current ? audioRef.current.currentTime * 1000 : 0;
      };

      // Update visible notes every frame — but ONLY when the note highway is
      // shown (Fix 15). When hidden, pin a stable empty array so consumers see
      // a constant reference instead of per-frame recomputation.
      const tdForVis = timingDataRef.current;
      const currentAudioTimeForVis = readSongTimeMs();
      if (tdForVis) {
        if (showNoteHighwaySettingRef.current) {
          visibleNotesRef.current = getVisibleNotes(tdForVis.allNotes, currentAudioTimeForVis, NOTE_WINDOW);
        } else {
          visibleNotesRef.current = EMPTY_VISIBLE_NOTES;
        }
      }

      if (usePlatformAudioRef.current || audioRef.current) {
        // R116: unthrottled frame clock — the BR NoteHighway positions its
        // note elements at display refresh rate via direct DOM writes
        // (independent of the 25 ms React state gate below).
        writeGameClock(readSongTimeMs());
        const now = performance.now();
        if (now - lastCurrentTimeUpdateRef.current >= 25) {
          setCurrentTime(readSongTimeMs());
          lastCurrentTimeUpdateRef.current = now;
        }
        // 6.2: refresh the round-timing sync snapshot ~1×/s — the master
        // gamestate sync embeds it into brGameData so every phone can
        // re-anchor its song position (songPos = currentAudioMs +
        // (desktopNow − currentClock)). Frozen audio (pause) freezes the
        // snapshot too — exactly what the phones need.
        if (timestamp - lastTimingSyncRef.current >= TIMING_SYNC_INTERVAL_MS && brRoundAnchorRef.current) {
          lastTimingSyncRef.current = timestamp;
          setBrRoundTimingSync({
            ...brRoundAnchorRef.current,
            currentAudioMs: readSongTimeMs(),
            currentClock: Date.now(),
          });
        }
      }

      const td = timingDataRef.current;
      if (deltaTime >= TICK_INTERVAL && td && currentSongRef.current) {
        lastTickTime = timestamp;
        tickCount++;

        const currentAudioTime = readSongTimeMs();
        // Fix 15 (6.3): visual sample collection is gated on the highway setting.
        const collectVisualSamples = showNoteHighwaySettingRef.current;

        // Resume from the not-yet-flushed accumulation (never lose scores
        // to a throttled store write), else from the latest game ref.
        let batchedGame = pendingScoredGameRef.current ?? gameRef.current;
        let scoreChanged = false;

        const activeNotes = getActiveNotesAtTime(td.allNotes, currentAudioTime);

        if (activeNotes.length > 0) {
          const micPlayers = activePlayersRef.current.filter(p => p.playerType === 'microphone');

          const comboMap = new Map(batchedGame.players.map(p => [p.id, p.currentCombo]));

          /** Pick the active note closest to the player's detected pitch. */
          const findClosestNote = (detectedNote: number) => {
            if (activeNotes.length === 1) return activeNotes[0];
            let best = activeNotes[0];
            let bestDist = Math.abs(detectedNote - best.pitch);
            for (let i = 1; i < activeNotes.length; i++) {
              const dist = Math.abs(detectedNote - activeNotes[i].pitch);
              if (dist < bestDist) { bestDist = dist; best = activeNotes[i]; }
            }
            return best;
          };

          /** Shared scoring tick for a single mic player.
           *  Returns [updatedGame, activeNote, tick] so callers can reuse evaluation results. */
          const scorePlayerTick = (
            playerId: string,
            detectedNote: number,
            currentGame: BattleRoyaleGame,
          ): { game: BattleRoyaleGame; activeNote: Note; tick: { accuracy: number; hit: boolean } } => {
            const activeNote = findClosestNote(detectedNote);
            const tick = evaluateAndScoreTick(detectedNote, activeNote, difficultyRef.current, td.scoringMetadata);

            let updatedGame: BattleRoyaleGame;
            if (tick.hit) {
              // R19: raw points — the bounty multiplier was removed together
              // with the bounty system (per-round scores, user decision).
              const adjustedPoints = Math.round(tick.points);
              updatedGame = updatePlayerScore(
                currentGame,
                playerId,
                adjustedPoints,
                tick.accuracy,
                1, 0, 1,
              );
            } else {
              const currentCombo = comboMap.get(playerId) || 0;
              if (currentCombo > 0) {
                updatedGame = updatePlayerScore(
                  currentGame,
                  playerId,
                  0, 0, 0, 1,
                  -currentCombo,
                );
              } else {
                updatedGame = currentGame;
              }
            }
            return { game: updatedGame, activeNote, tick };
          };

          // Score all active MICROPHONE players — each with THEIR OWN pitch detector.
          // R9 (user request 2.1 — "nur jeder zweite Ton wird gewertet"): the
          // former humming/singing gate is REMOVED from scoring. It classified
          // sustained steady notes (low pitch variance, no fresh onset) as
          // "humming" — exactly what a held karaoke syllable looks like — so the
          // gate dropped ticks in a regular per-note rhythm (same fix the
          // single-player mode already made, see use-note-scoring.ts P1).
          // R44: the classifier is deleted entirely (VocalDetector removed).
          // Pitch presence + the detector's own volume/noise gates filter noise.
          // R14 (user request 6): + pitch hold — see lastValidPitchRef above.
          // 6.2: COMPANION players are no longer scored here — their phones
          // evaluate locally (use-mobile-br-scoring) and push the ABSOLUTE
          // score via the br-score feed (see the ingestion effect below).
          // 6.3: visual samples run FIRST and decoupled from the scoring
          // gates (the medley ROUND-2 pattern): every tick with an active
          // note records a sample — vibrato-snapped, short-dropout-bridged —
          // so lanes fill continuously; the POINT evaluation below keeps its
          // own gating.
          for (const player of micPlayers) {
            const playerPitch = multiPitchRef.current.getPlayerPitch(player.id);

            let detectedNote: number | null = null;
            if (playerPitch && playerPitch.note != null) {
              detectedNote = playerPitch.note;
              lastValidPitchRef.current.set(player.id, { note: detectedNote, at: currentAudioTime });
            } else {
              const lastValid = lastValidPitchRef.current.get(player.id);
              const stillAudible = (playerPitch?.volume ?? 0) >= PITCH_HOLD_MIN_VOLUME;
              // diff >= 0 guards the round change: each round loads a new
              // <audio> element, so currentAudioTime resets to 0 and a bare
              // `diff <= PITCH_HOLD_MS` would bridge a stale pitch for the
              // whole following round.
              const diff = lastValid ? currentAudioTime - lastValid.at : -1;
              if (lastValid && stillAudible && diff >= 0 && diff <= PITCH_HOLD_MS) {
                detectedNote = lastValid.note; // bridge the dropout
              }
            }

            // ── Visual sample path (6.3: vibrato snap + 150 ms bridge) ──
            // Uses the RAW detector pitch (not the 350 ms scoring hold) —
            // mirrors medley's visual sampler exactly.
            if (collectVisualSamples) {
              const rawNote = playerPitch && playerPitch.note != null ? playerPitch.note : null;
              let visualPitch: number | null;
              if (rawNote != null) {
                // Vibrato snap per player: jitter (< ±0.5 semitones, octave-
                // wrapped) keeps the last accepted pitch; a real change
                // accepts and remembers the new one.
                const lastAccepted = lastVisualSungPitchRef.current.get(player.id) ?? null;
                if (lastAccepted != null) {
                  let wrapped = Math.abs(rawNote - lastAccepted) % 12;
                  if (wrapped > 6) wrapped = 12 - wrapped;
                  if (wrapped < VIBRATO_THRESHOLD_SEMITONES) {
                    visualPitch = lastAccepted;
                  } else {
                    visualPitch = rawNote;
                    lastVisualSungPitchRef.current.set(player.id, rawNote);
                  }
                } else {
                  visualPitch = rawNote;
                  lastVisualSungPitchRef.current.set(player.id, rawNote);
                }
                lastVisualValidAtRef.current.set(player.id, currentAudioTime);
              } else {
                // Dropout bridge: hold the last accepted pitch for ≤150 ms;
                // longer silence records an explicit miss sample.
                const lastValidAt = lastVisualValidAtRef.current.get(player.id) ?? -Infinity;
                const held = lastVisualSungPitchRef.current.get(player.id) ?? null;
                visualPitch = held != null && currentAudioTime - lastValidAt <= VISUAL_DROPOUT_BRIDGE_MS
                  ? held
                  : null;
              }

              const sampleNote = visualPitch != null ? findClosestNote(visualPitch) : activeNotes[0];
              if (visualPitch != null) {
                const visualTick = evaluateTick(visualPitch, sampleNote.pitch, difficultyRef.current);
                pushPerformanceSample(player.id, sampleNote, {
                  time: currentAudioTime,
                  accuracy: visualTick.accuracy,
                  hit: visualTick.isHit,
                  sungPitch: visualPitch,
                });
              } else {
                pushPerformanceSample(player.id, sampleNote, {
                  time: currentAudioTime,
                  accuracy: 0,
                  hit: false,
                  sungPitch: null,
                });
              }
            }

            // ── Point evaluation (own gating — unchanged) ──
            if (detectedNote == null) continue;

            const { game: updatedGame } = scorePlayerTick(player.id, detectedNote, batchedGame);
            if (updatedGame !== batchedGame) {
              batchedGame = updatedGame;
              scoreChanged = true;
            }
          }
        }

        // ── Ghost-note state sync (6.3: EVERY tick, same identity) ──────
        // Medley pattern: the ref maps are mutated in place and handed to
        // React with the SAME identity every tick — the 25 ms-gated
        // currentTime re-render (and the NoteBlock time-bucket comparator)
        // re-reads the live sample arrays, so no per-tick Map copies are
        // needed. Gated on the showNoteHighway setting (Fix 15).
        if (
          showNoteHighwaySettingRef.current &&
          brNotePerformanceRef.current.size > 0 &&
          mountedRef.current
        ) {
          setBrNotePerformance(brNotePerformanceRef.current);
        }

        // In-place prune (every 10th tick ≈ 500 ms): drop notes that fully
        // scrolled past — the old immutable snapshot did this on copy.
        if (collectVisualSamples && tickCount % 10 === 0) {
          const pruneBefore = currentAudioTime - BR_PERF_PRUNE_MS;
          for (const playerMap of brNotePerformanceRef.current.values()) {
            for (const [noteKey, samples] of playerMap) {
              const lastTime = samples.length > 0 ? samples[samples.length - 1].time : -1;
              if (lastTime < pruneBefore) playerMap.delete(noteKey);
            }
          }
        }

        if (scoreChanged) {
          // Accumulate + keep gameRef current WITHOUT re-rendering (plain ref
          // assignment) — round-end handlers read gameRef and must see these
          // scores even if the throttled store write hasn't happened yet.
          pendingScoredGameRef.current = batchedGame;
          gameRef.current = batchedGame;
        }
        // Throttled store write (6.1/6.3): at most every 120 ms — the party
        // tree re-renders ~8×/s instead of ~20×/s while singing is evaluated.
        const nowWrite = performance.now();
        if (
          pendingScoredGameRef.current &&
          nowWrite - lastStoreWriteRef.current >= STORE_WRITE_INTERVAL_MS &&
          mountedRef.current &&
          !roundEndingRef.current
        ) {
          lastStoreWriteRef.current = nowWrite;
          onUpdateGameRef.current(pendingScoredGameRef.current);
          pendingScoredGameRef.current = null;
        }
      }

      gameLoopRef.current = requestAnimationFrame(gameLoop);
    };

    gameLoopRef.current = requestAnimationFrame(gameLoop);
  // Stabiler rAF-Game-Loop: ALLE Live-Werte laufen über Refs (bewusst [] —
  // sonst würde der Loop bei jedem Render ab- und neu angemeldet).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { startGameLoopRef.current = startGameLoop; }, [startGameLoop]);

  // ── 6.2: companion score ingestion (phone-side scoring) ──────────────
  // Phones evaluate their own singing locally and push the ABSOLUTE round
  // score. Push path: 'br-score' Socket.IO events (same feed socket as the
  // pitch frames). Fallback path: GET brscores every 500 ms — polled ONLY
  // while the feed socket is down (probe pattern, mirrors the pitch
  // watchdogs). Every push carries the roundKey; anything that doesn't
  // match the CURRENT round (stale snippet/round push, replayed packet) is
  // rejected, and the absolute value is SET via setCompanionScore —
  // idempotent against dropped or duplicated packets.
  const activeCompanionKey = useMemo(
    () => game.players
      .filter(p => p.playerType === 'companion' && !p.eliminated)
      .map(p => p.id)
      .join('|'),
    // Identity key over players — re-runs only when the active companion
    // SET changes (game.players identity changes on every store write, the
    // joined string only on actual roster changes).
    [game.players],
  );
  useEffect(() => {
    if (game.status !== 'playing' || activeCompanionKey === '') return;
    const activeCompanionIds = new Set(activeCompanionKey.split('|').filter(Boolean));

    const applyScore = (profileId: string, roundKey: string, score: number, hitRate: number | undefined) => {
      if (!activeCompanionIds.has(profileId)) return;
      if (roundKey !== currentRoundKeyRef.current) return; // stale/foreign round
      const base = pendingScoredGameRef.current ?? gameRef.current;
      const updated = setCompanionScore(base, profileId, score, hitRate);
      if (updated !== base) {
        // Feed the rAF batch + the throttled store write (plain ref writes,
        // no render — the score cards pick the values up on the next
        // 120 ms store flush).
        gameRef.current = updated;
        pendingScoredGameRef.current = updated;
      }
    };

    const unsubBrScore = subscribeBrScoreFeed((event) => {
      const profileId = event.profile?.id;
      if (!profileId || !event.data) return;
      applyScore(profileId, event.data.roundKey, event.data.score, event.data.hitRate);
    });

    // HTTP fallback — pure liveness probe while the socket feed is up.
    let abort: AbortController | null = null;
    const pollBrScores = async () => {
      if (isPitchFeedConnected()) return;
      try {
        if (abort) abort.abort();
        abort = new AbortController();
        const res = await fetch('/api/mobile?action=brscores', { signal: abort.signal });
        if (!res.ok) return;
        const data = await res.json();
        const scores = data?.scores as
          | Record<string, { roundKey: string; score: number; hitRate: number; ts: number }>
          | null
          | undefined;
        if (!scores) return;
        for (const [profileId, entry] of Object.entries(scores)) {
          if (!entry) continue;
          applyScore(profileId, entry.roundKey, entry.score, entry.hitRate);
        }
      } catch {
        // Ignore — the next probe retries.
      }
    };
    const pollIv = setInterval(() => { void pollBrScores(); }, 500);

    return () => {
      unsubBrScore();
      clearInterval(pollIv);
      if (abort) abort.abort();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refs + status/key only
  }, [game.status, activeCompanionKey]);

  // ── 6.2 (removed): the br-singing producer ──────────────────────────
  // The 500 ms all-players singing POST loop is GONE — companions no longer
  // need a desktop-pushed monitor; each phone shows its OWN local scoring
  // feedback (points + hit indicator) from use-mobile-br-scoring with zero
  // round-trip latency. The server-side plumbing (POST br-singing →
  // 'br-singing' socket event) stays for backwards compatibility but has no
  // producers or consumers left.

  // ── Cleanup on unmount ─────────────────────────────────────────────────
  // Use empty deps + multiPitchRef to avoid re-firing every render.
  // multiPitch is a new object every render (playerPitches Map changes ~50Hz),
  // so [multiPitch] as dep would call stop() every render, which creates
  // a new empty Map via setPlayerPitches(new Map()), triggering another
  // render → infinite loop (React #185 "Maximum update depth exceeded").
  useEffect(() => {
    return () => {
      multiPitchRef.current.stop();
      // 6.2: release the round-timing sync snapshot (no stale BR timing for
      // the master gamestate push after the screen unmounted).
      clearBrRoundTimingSync();
    };

  }, []);

  // R136: visibleNotes is the render-safe snapshot of the rAF-maintained
  // visibleNotesRef (written every frame in the game loop, event-time; the
  // loop's setCurrentTime drives the re-renders — see use-ref-snapshot.ts).
  const visibleNotes = useRefSnapshot(visibleNotesRef);
  return {
    stats,
    sortedPlayers,
    activePlayers,
    currentSong,
    currentTime,
    roundTimeLeft,
    snippetTimeLeft,
    currentSnippetIndex,
    totalSnippets,
    audioRef,
    videoRef,
    baseVolumeRef,
    // Streaming platform (full-stream songs)
    isYouTube,
    youtubeVideoId,
    useYouTubeAudio,
    videoPlatform,
    platformVideoUrl,
    usePlatformAudio,
    platformPlaying,
    isAdPlaying,
    adCountdown,
    adPlatformLabel,
    manualStartPending,
    manualStartConfirmed,
    confirmManualStart,
    requestManualGate,
    onYoutubeTimeUpdate: setYoutubeTime,
    handlePlatformVideoEnded: () => { /* BR rounds end via timer, not media end */ },
    handleAdStart,
    handleAdEnd,
    handleRoundEnd,
    handleStartRound,
    handleVoteSubmit,
    handleStartRoundAfterVote,
    handleGrandFinaleIntroComplete,
    setCurrentTime,
    tieBreak: game.tieBreak,
    pitchStats: timingData?.pitchStats ?? null,
    visibleNotes,
    playerPitchMap: multiPitch.playerPitches,
    multiPitchErrors: multiPitch.errors,
    brNotePerformance,
    songProgress: currentSong && currentSong.duration > 0
      ? Math.min(100, Math.max(0, (currentTime / currentSong.duration) * 100))
      : 0,
    countdown,
    eliminationPhase,
    nextEliminationIn,
    midRoundEliminationNotice,
  };
}
