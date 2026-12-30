'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { usePitchDetector } from '@/hooks/use-pitch-detector';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import { useNoteScoring } from '@/hooks/use-note-scoring';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { useGameSettings } from '@/hooks/use-game-settings';
import { useModeWarningCues } from '@/hooks/use-mode-warning-cues';
import { useGameAudioEffects } from '@/hooks/use-game-audio-effects';
import { useGameStore } from '@/lib/game/store';
import { usePartyStore } from '@/lib/game/party-store';
import {
  WebcamBackgroundConfig,
  DEFAULT_WEBCAM_CONFIG,
  loadWebcamConfig,
  saveWebcamConfig,
  getActiveWebcamStream,
} from '@/components/game/webcam-background';
import {
  useParticleEmitter,
  useSongEnergy,
} from '@/components/game/visual-effects';
import { useRemoteControl } from '@/hooks/use-remote-control';
import { useMobilePitchPolling, type MobilePitchData } from '@/hooks/use-mobile-pitch-polling';
import { useGameMedia } from '@/hooks/use-game-media';
import { useGameLoop } from '@/hooks/use-game-loop';
import { useNativeAudio } from '@/hooks/use-native-audio';
import { useYouTubeGame } from '@/hooks/use-youtube-game';
import { useGameModes } from '@/hooks/use-game-modes';
import { useMobileGameSync } from '@/hooks/use-mobile-game-sync';
import { usePracticePlayback } from '@/hooks/use-practice-playback';
import { useMediaSession } from '@/hooks/use-media-session';
import { useReplayRecorder } from '@/hooks/use-replay-recorder';
import { setLastReplayId } from '@/lib/replay-state';
import { getPitchDetector } from '@/lib/audio/pitch-detector';
import { getMultiMicrophoneManager } from '@/lib/audio/microphone-manager';
import { isMidiSongMusic } from '@/lib/audio/midi-synth';
import { setVocalRemoval, clearVocalRemoval } from '@/lib/audio/vocal-filter';
import {
  applyLoudnessVolume,
  clearLoudnessGain,
  getSongLoudnessGainDb,
  createSongMediaFallback,
} from '@/lib/audio/loudness';
import { cleanupOldReplays } from '@/lib/db/replay-db';
import { isDuetSong } from '@/components/screens/library/utils';
import { enterFullscreen } from '@/hooks/use-app-effects';

// ── Re-export types from dedicated file ──
export type { GameScreenProps, TimingData, GameScreenHookReturn } from './game-screen-types';

// ── Sub-hooks ──
import { useGameScreenSettings } from '@/hooks/use-game-screen-settings';
import { useGameTimingData } from '@/hooks/use-game-timing-data';
import { useDuetP2Pitch } from '@/hooks/use-duet-p2-pitch';
import { useDisplayDuration } from '@/hooks/use-display-duration';

import type { GameScreenProps, GameScreenHookReturn } from './game-screen-types';

// ===================== MAIN HOOK =====================

export function useGameScreenLogic({ onEnd, onBack }: GameScreenProps): GameScreenHookReturn {
  // DO-NOT-CHANGE: Single selector for gameState. Previous attempt to split into 15
  // individual selectors + useMemo did NOT help because currentTime (40fps) and
  // detectedPitch (60fps) are included in the combined object — they force useMemo
  // to create a new object at the same rate. The split only added overhead (15 Zustand
  // subscription checks instead of 1). To actually reduce re-renders, currentTime and
  // detectedPitch would need to be removed from this object and passed separately — but
  // that requires refactoring all downstream consumers.
  const gameState = useGameStore(s => s.gameState);
  const setCurrentTime = useGameStore(s => s.setCurrentTime);
  const setDetectedPitch = useGameStore(s => s.setDetectedPitch);
  const updatePlayer = useGameStore(s => s.updatePlayer);
  const endGame = useGameStore(s => s.endGame);
  const setResults = useGameStore(s => s.setResults);
  const addPlayer = useGameStore(s => s.addPlayer);
  const createProfile = useGameStore(s => s.createProfile);
  const profiles = useGameStore(s => s.profiles);
  const setMissingWordsIndices = useGameStore(s => s.setMissingWordsIndices);
  const setBlindSection = useGameStore(s => s.setBlindSection);
  const setBlindHardcore = useGameStore(s => s.setBlindHardcore);
  const setHardcoreMissingWords = useGameStore(s => s.setHardcoreMissingWords);
  const blindFrequency = usePartyStore(s => {
    // Primary: competitive game (party flow) stores numeric frequency (0.15, 0.30, etc.)
    const comp = s.competitiveGame?.settings?.blindFrequency;
    if (typeof comp === 'number') return comp;
    // Fallback: unified setup result (library quick-start) stores label ('light', 'normal', etc.)
    const label = (s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.blindFrequency as string | undefined;
    const freqMap: Record<string, number> = { light: 0.15, normal: 0.30, hard: 0.60, insane: 0.90 };
    return freqMap[label || 'normal'];
  });
  const missingWordFrequency = usePartyStore(s => {
    // Primary: competitive game (party flow) stores numeric frequency (0.15, 0.30, etc.)
    const comp = s.competitiveGame?.settings?.missingWordFrequency;
    if (typeof comp === 'number') return comp;
    // Fallback: unified setup result (library quick-start) stores label ('light', 'normal', etc.)
    const label = (s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.missingWordFrequency as string | undefined;
    const freqMap: Record<string, number> = { light: 0.15, easy: 0.15, normal: 0.30, hard: 0.60, insane: 0.90 };
    return freqMap[label || 'normal'];
  });
  const blindHardcore = usePartyStore(s =>
    s.competitiveGame?.settings?.hardcore ?? !!(s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.hardcore
  );
  const hardcoreMissingWords = usePartyStore(s =>
    s.competitiveGame?.settings?.hardcoreMissingWords ?? !!(s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.hardcoreMissingWords
  );
  const missingWordsGranularity = usePartyStore(s =>
    (s.competitiveGame?.settings?.missingWordsGranularity ?? (s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.granularity) as 'word' | 'passage' | 'both' | undefined
  );
  const escalating = usePartyStore(s =>
    s.competitiveGame?.settings?.escalating ?? !!(s.unifiedSetupResult?.settings as Record<string, unknown> | undefined)?.escalating
  );
  const { pitchResult, pitchResultRef: detectorPitchRef, initialize: initializePitch, start: startPitchDetector, stop, setDifficulty: setPitchDifficulty } = usePitchDetector();

  // ── R51/Bug11 — P1 singt über die Companion-App ──
  // Wurde im Queue-Item / Start-Modal „Companion-App" als Gesangs-Gerät für
  // P1 gewählt (deviceAssignment.p1Companion), bleibt das Desktop-Mikro
  // GESCHLOSSEN (kein doppeltes Scoring, kein Mithör-Echo) und der
  // Companion-Pitch-Stream (Handy-Mikro) speist P1-Scoring + Anzeige —
  // dasselbe Muster wie P2 (use-duet-p2-pitch).
  const p1Companion = gameState.deviceAssignment?.p1Companion === true;
  const p1CompanionRef = useRef(p1Companion);
  // R136: mirror sync after commit (react-hooks/refs) — readers are
  // event-time (initialize/start callbacks) and the game-loop sub-hook.
  useEffect(() => {
    p1CompanionRef.current = p1Companion;
  });

  // ── Resolve P1 microphone deviceId + stereoChannel from party setup ──
  // When the game is launched via the unified party setup, the first player's
  // mic assignment (micId = mic-manager internal ID) and stereoChannel are
  // available in unifiedSetupResult.players[0]. We resolve the browser deviceId
  // from the mic manager so the pitch detector opens the correct device.
  const p1MicRef = useRef<{ deviceId?: string; stereoChannel?: number } | null>(null);
  useEffect(() => {
    const setupResult = usePartyStore.getState().unifiedSetupResult;
    const p1 = setupResult?.players?.[0];
    if (!p1 || p1.playerType !== 'microphone' || !p1.micId) {
      p1MicRef.current = null;
      return;
    }
    // Look up the mic manager's internal ID → browser deviceId
    try {
      const micManager = getMultiMicrophoneManager();
      const assigned = micManager.getAssignedMicrophones().find(m => m.id === p1.micId);
      p1MicRef.current = {
        deviceId: assigned?.deviceId,
        stereoChannel: p1.stereoChannel,
      };
    } catch {
      p1MicRef.current = { deviceId: undefined, stereoChannel: p1.stereoChannel };
    }
  }, []);

  // Wrap initialize to inject P1's deviceId and stereoChannel.
  // R51/Bug11: Singt P1 über die Companion-App, wird KEIN Desktop-Mikro
  // geöffnet — initialize() meldet Erfolg (das Spiel startet normal), der
  // Pitch kommt aus dem Companion-Stream (siehe p1CompanionRef/mobilePitchRef
  // im Game-Loop).
  const initialize = useCallback(async () => {
    if (p1CompanionRef.current) return true;
    const mic = p1MicRef.current;
    return initializePitch(mic?.deviceId, mic?.stereoChannel);
  }, [initializePitch]);

  // R51/Bug11: start() nur aufrufen, wenn ein Desktop-Detektor existiert
  // (verhindert die „Pitch detector not initialized"-Konsolenmeldung im
  // Companion-Modus).
  const start = useCallback(() => {
    if (p1CompanionRef.current) return;
    startPitchDetector();
  }, [startPitchDetector]);

  // Current song reference - must be defined early as it's used by multiple hooks
  const song = gameState.currentSong;

  // ── Media: URL restoration, lyrics loading, media element refs ──
  const {
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
    audioLoadedRef,
    videoLoadedRef,
  } = useGameMedia(song);

  // ── Settings: localStorage-backed display settings + challenge/practice mode ──
  const settings = useGameScreenSettings();
  const {
    showScore,
    showParticles,
    showCombo,
    autoFullscreen,
    masterVolume,
    lyricsSize,
    youtubeQuality,
    replayEnabled,
    activeChallenge,
    hasChallengeNoPitchGuide,
    challengeModifiers,
    challengeTimeLimit,
    practiceMode,
    setPracticeMode,
    showPracticeControls,
    setShowPracticeControls,
    timeRemaining,
    setTimeRemaining,
  } = settings;

  const [youtubeTime, setYoutubeTime] = useState(0);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const wasPlayingRef = useRef(false);

  // Track the audio element for media-element consumers (avoids reading ref during render)
  const audioElRefCallback = useCallback((el: HTMLAudioElement | null) => {
    audioRef.current = el;
  }, [audioRef]);

  // Native audio (ASIO / WASAPI)
  const nativeAudio = useNativeAudio();

  // Settings from localStorage - managed via useGameSettings hook
  const {
    showBackgroundVideo,
    useAnimatedBackground,
    performanceMode,
  } = useGameSettings();

  // Derived: is low-performance mode?
  const isLowPerf = performanceMode === 'low';

  // Practice playback: apply playbackRate to audio/video, loop detection
  usePracticePlayback({
    practiceMode,
    isPlaying,
    currentTime: gameState.currentTime,
    audioRef,
    videoRef,
  });

  // Mobile client state - pitch polling extracted to dedicated hook
  // R52 — Profil-Matching: Singt P1 über die Companion-App, werden NUR die
  // Pitch-Frames desjenigen Handys akzeptiert, dessen Profil P1 ist (bei
  // mehreren verbundenen Companions griff „first wins" sonst das falsche
  // Mikro). Ohne P1-Companion bleibt der Parameter null (Legacy-Verhalten).
  // R60 — PERF-FIX: Pitch läuft im REF-Modus direkt in den Ref — ohne
  // setState/Re-Render pro Frame (30 Hz × 2 Companion-Sänger im Duell
  // renderten die GameScreen-Baumgruppe vorher bis zu 60×/s neu → Stocken).
  // Der Game-Loop liest mobilePitchRef.current ohnehin mit rAF-Takt.
  const mobilePitchRef = useRef<MobilePitchData | null>(null);
  // R114 (user): PITCH = PUSH — ohne Companion-Spieler läuft GAR KEIN Pitch-Poll.
  // Der Hook erhielt bisher IMMER den Song (auch reine Desktop-Mic-Spiele)
  // und schickte dann getpitch-Requests als Liveness-Takt ins Leere. Ab hier
  // aktiviert nur noch ein echter P1-Companion (deviceAssignment.p1Companion)
  // den Hook — Song null = kein HTTP-Pull, kein Socket-Abo, kein Cleanup-Lauf.
  // Mit Companion bleibt der Socket-Push der Datenpfad; HTTP misst nur noch
  // als 2-s-Liveness-Probe (Full-Pull nur bei nachgewiesenem HTTP-Fallback).
  useMobilePitchPolling(
    p1Companion ? song : null,
    p1Companion ? (gameState.players?.[0]?.id ?? null) : null,
    mobilePitchRef,
    // R126 (Scoring-Parität): Companion-Stabilisator auf derselben
    // Frame-Tiefe wie der Desktop-Detektor (hard = 4 Frames).
    gameState.difficulty,
  );

  // YouTube + Ad handling - URL extraction, ad callbacks, countdown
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

  // Webcam background state - SEPARATE camera for filming singers
  const [webcamConfig, setWebcamConfig] = useState<WebcamBackgroundConfig>({ ...DEFAULT_WEBCAM_CONFIG });

  // ── MIDI/KAR as the song's music file → Web Audio synthesis ──
  // A .mid/.midi/.kar "#MP3" cannot be decoded by <audio>; game-screen.tsx
  // then renders <MidiAudioSource> instead of the hidden <audio> element and
  // the audioRef receives an HTMLAudioElement-compatible synth adapter.
  const midiAudioUrl = effectiveSong?.audioUrl ?? null;
  const midiMusicActive = !!midiAudioUrl && isMidiSongMusic(effectiveSong, midiAudioUrl);

  // Audio effects - lazy init, cleanup managed by hook. Also carries the
  // vocal filter (Gesangsfilter): it needs to know whether the music is the
  // MIDI synth (no-op), comes from the song's own audio file (filterable) or
  // from a platform player / native audio output (unavailable).
  const {
    audioEffects,
    setAudioEffects,
    showAudioEffects,
    toggleAudioEffects,
    reverbAmount,
    setReverbAmount,
    echoAmount,
    setEchoAmount,
    applyEffectPreset,
    vocalFilterAmount,
    setVocalFilterAmount,
    vocalFilterAmountRef,
    vocalFilterUnsupportedReason,
    voiceFx,
    setVoiceFx,
    voiceFxAvailable,
  } = useGameAudioEffects({
    audioRef,
    videoRef,
    midiMusicActive,
    songAudioUrl: midiMusicActive ? null : (effectiveSong?.audioUrl ?? null),
    nativeAudioEnabled: nativeAudio.enabled,
  });

  // ── Audio effects: reverb/echo/vocal-filter/voice-fx (useGameAudioEffects) ──
  // R111 (user 3): the manual Pitch Shift feature (R105) was REMOVED from
  // the single/duel game screen on user request — the shared media graph and
  // the vocal filter remain untouched (pristine source → sharedGain routing).

  // SAFETY: Ensure at least one player exists before game starts
  useEffect(() => {
    if (gameState.players.length === 0 && song) {
      if (profiles.length > 0) {
        const activeProfile = profiles.find(p => p.isActive !== false) || profiles[0];
        addPlayer(activeProfile);
      } else {
        const defaultProfile = createProfile('Player 1');
        addPlayer(defaultProfile);
      }
    }
  }, [song, gameState.players.length, profiles, addPlayer, createProfile]);

  useEffect(() => {
    const savedConfig = loadWebcamConfig();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional state sync
    setWebcamConfig(savedConfig);
  }, []);

  // R39/P10: Live-Reload der Webcam-Config — wenn die Companion-App die
  // Webcam per settings_set aktiviert/ändert (settingsChange-Event), wird
  // die Konfiguration sofort übernommen. Vorher galt sie erst ab dem
  // nächsten Song-Mount, wodurch der Enable-Button auf dem Handy wirkungslos
  // erschien, obwohl der Desktop die Config bereits gespeichert hatte.
  useEffect(() => {
    const handleWebcamSettingsChange = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail?.key !== 'karaoke-webcam-config' || !detail?.companionSetting) return;
      const next = loadWebcamConfig();
      setWebcamConfig(prev => {
        // Nur übernehmen, wenn sich wirklich etwas ändert (verhindert
        // Endlos-Loops mit dem eigenen saveWebcamConfig).
        const changed = JSON.stringify(prev) !== JSON.stringify(next);
        return changed ? next : prev;
      });
    };
    window.addEventListener('settingsChange', handleWebcamSettingsChange);
    return () => window.removeEventListener('settingsChange', handleWebcamSettingsChange);
  }, []);

  // Update webcam config and save to localStorage
  const updateWebcamConfig = useCallback((updates: Partial<WebcamBackgroundConfig>) => {
    setWebcamConfig(prev => {
      const newConfig = { ...prev, ...updates };
      saveWebcamConfig(newConfig);
      return newConfig;
    });
  }, []);

  // Visual Effects - Particle system for score feedback
  const {
    particles,
    emitPerfectHit,
    emitGoldenNote,
    emitComboFirework,
    emitConfetti,
  } = useParticleEmitter();

  // Emit confetti burst when the song finishes (celebration effect)
  const prevStatusRef = useRef(gameState.status);
  useEffect(() => {
    if (prevStatusRef.current !== 'ended' && gameState.status === 'ended') {
      emitConfetti(window.innerWidth / 2, window.innerHeight / 2);
    }
    prevStatusRef.current = gameState.status;
  }, [gameState.status, emitConfetti]);

  // Song energy for visual effects intensity
  const songEnergy = useSongEnergy(audioRef);

  // Check if this is a duet song (use comprehensive detection, not just flag)
  // Also treat blind/missing-words competitive modes as duet when 2+ players are added
  // NOTE: In low-performance mode, force single-player (no duet split-screen)
  const isCompetitiveMultiplayer = !isLowPerf && (gameState.gameMode === 'blind' || gameState.gameMode === 'missing-words') && gameState.players.length >= 2;
  const isDuelOrDuetGameMode = gameState.gameMode === 'duet' || gameState.gameMode === 'duel';
  const isDuetMode = !isLowPerf && ((song ? isDuetSong(song) : false) || isDuelOrDuetGameMode || isCompetitiveMultiplayer);

  // ── Timing data, pitch stats, visible notes ──
  const {
    timingData,
    beatDuration,
    pitchStats,
    p1PitchStats,
    p2PitchStats,
    visibleNotesRef,
    p1VisibleNotesRef,
    p2VisibleNotesRef,
    timingDataRef,
  } = useGameTimingData({
    effectiveSong,
    isDuetMode,
    difficulty: gameState.difficulty,
    currentTime: gameState.currentTime,
  });

  // Note scoring hook - handles all scoring logic
  const {
    scoreEvents,
    notePerformance,
    p2NotePerformance,
    p2State,
    p2DetectedPitch,
    setP2DetectedPitch,
    checkNoteHits,
    checkP2NoteHits,
    sampleVisualTicks,
    sampleP2VisualTicks,
    resetScoring,
    p1PerfectNotesCount,
  } = useNoteScoring({
    song,
    difficulty: gameState.difficulty,
    players: gameState.players,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- TimingData is a superset of TimingDataForScoring
    timingData: timingData as any,
    isDuetMode,
    beatDuration,
    isBlindSection: gameState.isBlindSection,
    updatePlayer,
    challengeModifiers,
    onPerfectHit: emitPerfectHit,
    onGoldenNote: emitGoldenNote,
    onComboMilestone: useCallback((combo: number, x: number, y: number) => emitComboFirework(x, y, combo), [emitComboFirework]),
  });

  // ── P2 pitch detection (duet/duel mode) ──
  // R52 — P2-Companion bekommt einen EIGENEN, auf P2s Profil gematchten
  // Pitch-Stream. Vorher teilten sich P1 und P2 denselben mobilePitch — bei
  // zwei singenden Handys (Duell/Duett mit 2× Companion-Gerät) hätten beide
  // Spieler das Mikro von P1s Handy bezogen. Der zweite Hook teilt sich den
  // Socket-Feed-Singleton (unabhängige Listener); der HTTP-Watchdog läuft
  // nur, solange P2 nicht selbst streamt.
  const p2CompanionActive = isDuetMode && gameState.deviceAssignment?.p2Companion !== false;
  // R119 — diagnostics context: P2 mic source in the Shift+F9 report.
  useEffect(() => {
    perfDiag.setContext('Mikro P2', isDuetMode ? (p2CompanionActive ? 'Handy (Companion)' : 'Desktop') : '—');
  }, [isDuetMode, p2CompanionActive]);
  // R60 — PERF-FIX: Auch P2s Stream im Ref-Modus (siehe P1 oben).
  // R114 (user): PITCH = PUSH — P2-Poll ebenso nur mit echtem Companion-
  // Spieler (siehe P1-Kommentar): reine Desktop-Mic-Duette ziehen keinen
  // einzigen getpitch-Request mehr.
  const p2MobilePitchRef = useRef<MobilePitchData | null>(null);
  useMobilePitchPolling(
    p2CompanionActive ? song : null,
    p2CompanionActive ? (gameState.players?.[1]?.id ?? null) : null,
    p2MobilePitchRef,
    // R126 (Scoring-Parität): gleiche Stabilisator-Tiefe für P2 (hard = 4).
    gameState.difficulty,
  );
  const { p2Volume, setP2Volume } = useDuetP2Pitch({
    isDuetMode,
    song,
    // R52 — P2s EIGENER Companion-Stream (auf P2s Profil gematcht), nicht
    // mehr der P1-Stream. Null, wenn P2 nicht über die Companion-App singt
    // → P2 bleibt beim Desktop-Mikro. R60: als Ref statt Value.
    mobilePitchRef: p2CompanionActive ? p2MobilePitchRef : null,
    setP2DetectedPitch,
    difficulty: gameState.difficulty,
    // R39/P5: explizite Gerät-Auswahl — singt P2 laut Queue-Item/Start-Modal
    // über die Companion-App, wird die Handy-Pitch auf P2 gelegt; sonst
    // bleibt P2 beim Desktop-Mikrofon (Default true = altes Verhalten).
    p2Companion: gameState.deviceAssignment?.p2Companion !== false,
  });

  // Mobile companion sync - periodic game state updates
  const tournamentMatchId = usePartyStore(s => s.currentTournamentMatch?.id || null);
  const competitiveGame = usePartyStore(s => s.competitiveGame);
  useMobileGameSync(song, isPlaying, gameState.gameMode, gameState.status === 'ended', tournamentMatchId);

  // ── Blind / Missing-Words warning state (drives the in-game warning banner) ──
  // useGameModes fires these callbacks per frame with (countdown, isActive):
  //   countdown > 0 && isActive → N seconds until the blind/hidden section starts
  //   countdown = 0 && isActive → currently inside a blind/hidden section
  //   countdown = 0 && !isActive → idle
  // The prev-check keeps repeated per-frame setState calls cheap (identical values
  // return the previous state object → React skips the re-render).
  const [blindWarning, setBlindWarning] = useState({ countdown: 0, active: false });
  const [missingWordsWarning, setMissingWordsWarning] = useState({ countdown: 0, active: false });
  // Audible attention cues for blind/hidden section transitions
  // (visual banner + sound — singers can't stare at the HUD while singing)
  useModeWarningCues(gameState.gameMode, blindWarning, missingWordsWarning);
  const onBlindWarning = useCallback((countdown: number, isActive: boolean) => {
    setBlindWarning(prev => (prev.countdown === countdown && prev.active === isActive)
      ? prev
      : { countdown, active: isActive });
  }, []);
  const onMissingWordsWarning = useCallback((countdown: number, isActive: boolean) => {
    setMissingWordsWarning(prev => (prev.countdown === countdown && prev.active === isActive)
      ? prev
      : { countdown, active: isActive });
  }, []);

  // Clear stale warning state when playback stops (game end / pause exits the
  // per-frame callback loop, so an active warning would otherwise persist).
  // Uses the React "adjust state during render" pattern instead of an effect
  // to avoid cascading renders (react-hooks/set-state-in-effect).
  const [wasPlaying, setWasPlaying] = useState(isPlaying);
  if (wasPlaying !== isPlaying) {
    setWasPlaying(isPlaying);
    if (!isPlaying) {
      setBlindWarning({ countdown: 0, active: false });
      setMissingWordsWarning({ countdown: 0, active: false });
    }
  }

  // Special game modes (blind + missing words)
  useGameModes({
    gameMode: gameState.gameMode,
    status: gameState.status,
    isPlaying,
    currentTime: gameState.currentTime,
    songId: song?.id,
    sortedLines: timingData?.sortedLines,
    setBlindSection,
    setBlindHardcore,
    setHardcoreMissingWords,
    setMissingWordsIndices,
    currentMissingWordsIndices: gameState.missingWordsIndices,
    onBlindWarning,
    onMissingWordsWarning,
    blindFrequency,
    missingWordFrequency,
    hardcore: blindHardcore,
    hardcoreMissingWords,
    missingWordsGranularity,
    escalatingMultiplier: escalating ? (competitiveGame?.rounds[competitiveGame.currentRoundIndex]?.frequencyMultiplier ?? 1.0) : undefined,
  });

  // ── Replay Recorder: mic + webcam during gameplay ──
  const {
    startRecording: replayStart,
    stopRecording: replayStop,
    pauseRecording: replayPause,
    resumeRecording: replayResume,
  } = useReplayRecorder({
    enabled: replayEnabled,
    songId: song?.id ?? null,
    songTitle: song?.title ?? '',
    songArtist: song?.artist ?? '',
    playerName: gameState.players[0]?.name || 'Player 1',
    isWebcamActive: webcamConfig.enabled,
    getMicStream: useCallback(() => {
      try { return getPitchDetector().getMediaStream() || null; } catch { return null; }
    }, []),
    // R104: reuse the LIVE webcam stream from the background hook — the
    // recorder must not open a second camera session on the same device.
    getWebcamStream: useCallback(() => {
      try { return getActiveWebcamStream(); } catch { return null; }
    }, []),
    onReplaySaved: useCallback((replay: { id: string }) => {
      setLastReplayId(replay.id);
    }, []),
  });

  // Run replay cleanup on mount (delete replays >30 days, keep max 50)
  useEffect(() => { cleanupOldReplays().catch(() => {}); }, []);

  // ── Display duration for progress bar & time display ──
  const { displayDuration, setDisplayDuration } = useDisplayDuration({
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
  });

  // ── Replay: stop recording BEFORE navigating to results screen ──
  const handleEnd = useCallback(() => {
    if (replayEnabled) {
      replayStop(gameState.results);
    }
    onEnd();
  }, [replayEnabled, replayStop, gameState.results, onEnd]);

  // Remote control polling - commands from mobile companions
  useRemoteControl({
    audioRef,
    videoRef,
    isPlaying,
    setIsPlaying,
    isAdPlaying,
    stop,
    onBack,
    onEnd: handleEnd,
  });

  // ── Game Loop: countdown, game loop, media playback, song-end detection ──
  const {
    countdown,
    volume,
    pauseGame,
    resumeGame,
    endGameAndCleanup,
    abortGameLoop,
  } = useGameLoop({
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
    isYouTube,
    isStreamingVideo: isYouTube || videoPlatform !== null,
    manualStartPending,
    youtubeVideoId,
    youtubeTime,
    isPlaying,
    setIsPlaying,
    pitchResult,
    detectorPitchRef,
    initialize,
    start,
    stop,
    setPitchDifficulty,
    p1CompanionRef,
    mobilePitchRef,
    setCurrentTime,
    setDetectedPitch,
    endGame,
    setResults,
    resetScoring,
    checkNoteHits,
    checkP2NoteHits,
    sampleVisualTicks,
    sampleP2VisualTicks,
    difficulty: gameState.difficulty,
    gameMode: gameState.gameMode,
    timingOffset: 0,
    isDuetMode,
    p2DetectedPitch,
    p2Volume,
    setP2Volume,
    onEnd: handleEnd,
    audioEffects,
    setAudioEffects,
    song,
    players: gameState.players,
    p2ScoringState: p2State,
    p1PerfectNotesCount,
    playbackRate: practiceMode.playbackRate,
    // MIDI songs always use the Web Audio engine — native audio (ASIO/WASAPI)
    // cannot synthesize MIDI, so the fake element's output must stay unmuted.
    isNativeAudio: nativeAudio.enabled && !midiMusicActive,
    nativeAudioTime: nativeAudio.currentPosition,
    nativeAudioPlay: nativeAudio.play,
    nativeAudioPause: nativeAudio.pause,
    nativeAudioResume: nativeAudio.resume,
    nativeAudioStop: nativeAudio.stop,
    nativeAudioSeek: nativeAudio.seek,
    // BR-pattern: pass refs for per-frame visible notes updates
    timingDataRef,
    visibleNotesRef,
    p1VisibleNotesRef,
    p2VisibleNotesRef,
  });

  // ── Challenge Time Limit: countdown timer that ends the game when expired ──
  // Uses a ref so the interval callback always calls the latest endGameAndCleanup
  const endGameAndCleanupForTimerRef = useRef(endGameAndCleanup);
  useEffect(() => { endGameAndCleanupForTimerRef.current = endGameAndCleanup; }, [endGameAndCleanup]);

  useEffect(() => {
    if (!challengeTimeLimit || !isPlaying) return;

    setTimeRemaining(challengeTimeLimit);
    const interval = setInterval(() => {
      setTimeRemaining(prev => {
        if (prev === null || prev <= 1) {
          clearInterval(interval);
          // Trigger end of game via the same cleanup path as song-end
          endGameAndCleanupForTimerRef.current?.();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [challengeTimeLimit, isPlaying, setTimeRemaining]);

  // ── OS Media Controls: song metadata, media keys, position seekbar ──
  useMediaSession({
    song,
    isPlaying,
    audioRef,
    onPause: pauseGame,
    onResume: resumeGame,
  });

  // ── Loudness normalization: per-song gain toward the 89 dB ReplayGain reference ──
  // Analysis is async and NEVER blocks playback start: the gain is applied as
  // soon as it arrives (and re-applied whenever masterVolume changes) by the
  // volume effect below. Failures yield gain 0 (unchanged volume). The state is
  // tagged with the analyzed songId so a stale (previous song's) gain is
  // ignored while the new song's analysis is still running.
  const [loudnessGain, setLoudnessGain] = useState<{ songId: string | null; gainDb: number }>({ songId: null, gainDb: 0 });
  // Embedded-Audio-Songs (kein separates audioUrl) werden über die VIDEO-
  // Datei analysiert — decodeAudioData extrahiert die Tonspur aus mp4/webm.
  // Vorher wurden diese Songs komplett übersprungen und liefen unnormalisiert.
  const songLoudnessUrl = effectiveSong?.audioUrl
    ?? effectiveSong?.videoBackground
    ?? effectiveSong?.videoUrl;
  const songLoudnessKind: 'audio' | 'video' = effectiveSong?.audioUrl ? 'audio' : 'video';
  const songLoudnessId = effectiveSong?.id;
  // R58 ("keine Ausnahmen"): normalization is unconditional — no toggle gate.
  const loudnessGainDb = loudnessGain.songId === songLoudnessId
    ? loudnessGain.gainDb
    : 0;
  useEffect(() => {
    // Capture the element that belongs to THIS song (the <audio> element is
    // re-created per song via key={song.id}) so cleanup clears the right one.
    const el = audioRef.current;
    let cancelled = false;
    if (el) {
      clearLoudnessGain(el);
      // Vocal filter: bypass the old element's chain (it is discarded with
      // the song change, but leaving pristine routing is defensive and free).
      clearVocalRemoval(el);
    }
    if (!songLoudnessId || !songLoudnessUrl) return;
    getSongLoudnessGainDb(
      songLoudnessId,
      songLoudnessUrl,
      createSongMediaFallback(effectiveSong, songLoudnessKind),
    )
      .then((gainDb) => {
        if (cancelled) return;
        setLoudnessGain({ songId: songLoudnessId, gainDb });
      })
      .catch(() => {
        // Never throw — analysis failure means gain 0 (no state update).
      });
    return () => {
      cancelled = true;
      if (el) {
        clearLoudnessGain(el);
        clearVocalRemoval(el);
      }
    };
  }, [songLoudnessId, songLoudnessUrl, audioRef, effectiveSong, songLoudnessKind]);

  // Apply master volume (+ loudness normalization) to audio/video elements.
  // songLoudnessId is a dependency so a freshly created <audio> element (new
  // song) gets the volume applied even when masterVolume itself didn't change.
  useEffect(() => {
    if (audioRef.current) {
      applyLoudnessVolume(audioRef.current, masterVolume, loudnessGainDb);
      // ── Vocal filter piggyback: apply the persisted amount on game start
      // and on every song change / volume change (the filter's dry factor
      // lives on its own node, so re-applying after loudness is conflict-free
      // — see vocal-filter.ts). Ref-read keeps slider drags out of the deps.
      // Guarded: MIDI synth music has no element source, and setVocalRemoval's
      // own guards (cross-origin etc.) remain the second line of defense.
      if (!midiMusicActive && vocalFilterAmountRef.current > 0) {
        void setVocalRemoval(audioRef.current, vocalFilterAmountRef.current);
      }
    }
    // The video element is only audible when it carries the song's embedded
    // audio (no separate audioUrl — in that case the gain is 0 anyway); when a
    // separate audio file exists the background video is muted. Apply the
    // element-level attenuation only (no Web Audio graph for the video).
    if (videoRef.current) {
      const factor = loudnessGainDb <= 0 ? Math.pow(10, loudnessGainDb / 20) : 1;
      videoRef.current.volume = Math.min(1, Math.max(0, (masterVolume / 100) * factor));
    }
    // ── R9 (user request 4): native audio output volume ──
    // When native audio (ASIO/WASAPI) carries the song's sound, the browser
    // element is muted — master volume + loudness normalization MUST also be
    // forwarded to the Rust player, otherwise volume changes (and the 89 dB
    // normalization) silently do nothing. The Rust side clamps to 0..1, so
    // only attenuation (gainDb <= 0) folds in; boosts keep the element path
    // (muted anyway) at master and cap at 1 here — same effective behavior.
    if (nativeAudio.enabled && !midiMusicActive) {
      const factor = loudnessGainDb <= 0 ? Math.pow(10, loudnessGainDb / 20) : 1;
      void nativeAudio.setVolume(Math.min(1, Math.max(0, (masterVolume / 100) * factor)));
    }
    // nativeAudio.setVolume is a stable useCallback; using the object itself as
    // a dep would re-fire this effect on every render.
    // nativeAudio ist ein Per-Render-Objekt: enabled + setVolume (stabiler
    // useCallback) decken die tatsächlichen Reads ab — das Basis-Objekt als
    // Dep würde den Effekt bei jedem Render neu feuern.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masterVolume, loudnessGainDb, songLoudnessId, midiMusicActive, vocalFilterAmountRef, audioRef, videoRef, nativeAudio.enabled, nativeAudio.setVolume]);

  // Auto-fullscreen on game start (uses Tauri native API when available — Escape won't exit)
  useEffect(() => {
    if (isPlaying && autoFullscreen && !document.fullscreenElement) {
      enterFullscreen().catch(() => {});
    }
  }, [isPlaying, autoFullscreen]);

  // ── Replay: start/pause/resume recording based on isPlaying transitions ──
  useEffect(() => {
    if (isPlaying && !wasPlayingRef.current) {
      replayStart();
    } else if (!isPlaying && wasPlayingRef.current) {
      replayPause();
    } else if (isPlaying && wasPlayingRef.current) {
      replayResume();
    }
    wasPlayingRef.current = isPlaying;
  }, [isPlaying, replayStart, replayPause, replayResume]);

  return {
    // Game state
    gameState,
    song,
    isPlaying,
    setIsPlaying,
    isDuetMode,
    isLowPerf,

    // Media
    effectiveSong,
    mediaLoaded,
    audioRef,
    videoRef,
    audioLoadedRef,
    videoLoadedRef,
    audioElRefCallback,
    /** True when the song's music file is a MIDI/KAR played via the synth engine. */
    midiMusicActive,
    displayDuration,
    setDisplayDuration,
    nativeAudio,

    // Streaming video platform (YouTube / Dailymotion / Vimeo / Rutube / VK / Bilibili / Niconico)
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
    youtubeTime,
    setYoutubeTime,
    youtubeError,
    setYoutubeError,

    // Pitch & Scoring
    pitchResult,
    scoreEvents,
    notePerformance,
    p2NotePerformance,
    p2State,
    p2DetectedPitch,

    // Timing — read from refs so the game loop's frame-accurate data is used
    timingData,
    // R136: the three visible-notes arrays are rAF-maintained ref stores
    // (written every frame in the game loop, event-time); the render reads
    // go through the sanctioned uSES bridge — the currentTime-driven
    // re-renders pick up the fresh values with exactly the timing the
    // direct .current reads had (see use-ref-snapshot.ts).
    visibleNotes: useRefSnapshot(visibleNotesRef),
    p1VisibleNotes: useRefSnapshot(p1VisibleNotesRef),
    p2VisibleNotes: useRefSnapshot(p2VisibleNotesRef),
    pitchStats,
    p1PitchStats,
    p2PitchStats,

    // Settings
    showBackgroundVideo,
    useAnimatedBackground,
    hasChallengeNoPitchGuide,
    activeChallenge,
    challengeTimeLimit,
    timeRemaining,
    setTimeRemaining,
    showScore,
    showParticles,
    showCombo,
    autoFullscreen,
    masterVolume,
    lyricsSize,
    youtubeQuality,

    // Practice mode
    practiceMode,
    showPracticeControls,
    setShowPracticeControls,
    setPracticeMode,

    // Audio effects
    audioEffects,
    showAudioEffects,
    toggleAudioEffects,
    reverbAmount,
    setReverbAmount,
    echoAmount,
    setEchoAmount,
    applyEffectPreset,
    /** Vocal filter (Gesangsfilter) — amount 0..1, persisted, 0 = off. */
    vocalFilterAmount,
    setVocalFilterAmount,
    /** null = vocal filter available; otherwise the reason it is not. */
    vocalFilterUnsupportedReason,
    /** Voice FX Studio (feature idea #16) — persisted settings + availability. */
    voiceFx,
    setVoiceFx,
    voiceFxAvailable,

    // Webcam
    webcamConfig,
    updateWebcamConfig,

    // Visual effects
    songEnergy,
    particles,

    // Game loop
    countdown,
    volume,
    pauseGame,
    resumeGame,
    endGameAndCleanup,
    abortGameLoop,
    resetScoring,
    stop,

    // Callbacks
    handleEnd,

    // Blind / Missing-Words warning banner state
    blindWarning,
    missingWordsWarning,
  };
}
