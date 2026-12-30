import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from '@/lib/i18n/translations';
import { calculateScoringMetadata } from '@/lib/game/scoring';
import { ensureSongUrls } from '@/lib/game/song-url-restore';
import { detectVideoPlatform } from '@/lib/url-utils';
import type { Note, LyricLine, Song } from '@/types/game';
import type { MedleySong, MedleyGamePhase, VoiceModifier } from '../medley-types';
import { VOICE_MODIFIERS } from '../medley-types';
import { snapSnippetEndToPhrase, vocalAnchoredStart } from '../medley-snippet-generator';

/** True when the song plays via a STREAMING PLATFORM (YouTube/Dailymotion/
 *  Vimeo/Rutube/VK/Bilibili/Niconico) — the AllKaraoke full-stream concept:
 *  no local media at all, the platform player in GameBackground provides
 *  video AND audio. Also catches a platform URL that landed in
 *  videoBackground (Tauri import path). Direct video file URLs (MP4/WebM)
 *  are NOT platform streams — they keep using the video-as-audio fallback. */
export function hasPlatformStreamUrl(song: Song): boolean {
  const candidates = [
    song.youtubeUrl, song.dailymotionUrl, song.vimeoUrl, song.rutubeUrl,
    song.vkVideoUrl, song.bilibiliUrl, song.nicovideoUrl, song.videoBackground,
  ];
  return candidates.some(u => !!u && detectVideoPlatform(u) !== null);
}

// ===================== PARAMS =====================

export interface UseMedleyAudioParams {
  currentSnippet: MedleySong | null;
  currentSnippetIdx: number;
  /** The snippet AFTER the current one — preloaded while current plays (Item 7). */
  nextSnippet: MedleySong | null;
  phase: MedleyGamePhase;
  phaseRef: React.MutableRefObject<MedleyGamePhase>;
  isPlaying: boolean;
  activeModifier: VoiceModifier;
  pauseDialogAction: string | null;
  currentTimeMs: number;
}

// ===================== RETURN =====================

export interface UseMedleyAudioReturn {
  // Refs
  audioRef: React.RefObject<HTMLAudioElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Separate video ref for audio fallback — NOT shared with GameBackground */
  fallbackVideoRef: React.RefObject<HTMLVideoElement | null>;
  // Shared refs (read by game loop / fallback timer in main hook)
  scoringMetaRef: React.MutableRefObject<ReturnType<typeof calculateScoringMetadata> | null>;
  /** Beat duration (ms) used for the current snippet's scoring metadata. */
  beatDurationRef: React.MutableRefObject<number>;
  effectiveSnippetRef: React.MutableRefObject<{ startTime: number; endTime: number } | null>;
  isPausedRef: React.MutableRefObject<boolean>;
  fallbackTimerRef: React.MutableRefObject<ReturnType<typeof setInterval> | null>;
  lastPlayPhaseRef: React.MutableRefObject<string>;
  isPreparingRef: React.MutableRefObject<boolean>;
  // State
  audioUrl: string | null;
  audioError: string | null;
  restoredSong: Song | null;
  mediaReady: boolean;
  /** Reactive mirror of effectiveSnippetRef.startTime (repositioned snippets
   *  shift the time base — consumers like currentLyricLine must match the
   *  game loop's effective start, not the original snippet start). */
  effectiveStartMs: number;
  snippetNotes: Note[];
  snippetLyrics: LyricLine[];
  // Actions
  cancelFallbackTimer: () => void;
  /** Round-Transition-Reset (react-hooks/immutability): räumt den effektiven
   *  Snippet-Bereich auf und re-armt den Play-on-Phase-Effekt. Muss als
   *  AKTION im Hook liegen — äußere Schreibzugriffe auf die Hook-Ref-Slots
   *  (audio.effectiveSnippetRef.current = …) verbietet der Compiler
   *  ("Modifying a value returned from a hook"). */
  resetSnippetState: () => void;
  /** Hält beide Media-Elemente an und setzt die playbackRate zurück
   *  (End-Song/Early-End-Bereinigung — gleiche Begründung wie oben). */
  stopMediaAndResetRate: () => void;
}

// ===================== HOOK =====================

/**
 * Audio & media management for the Medley game.
 *
 * Owns all audio/video refs, loading logic, playback effects,
 * pause/resume sync, and modifier playback-rate application.
 */
export function useMedleyAudio({
  currentSnippet,
  currentSnippetIdx,
  nextSnippet,
  phase,
  phaseRef,
  isPlaying,
  activeModifier,
  pauseDialogAction,
  currentTimeMs,
}: UseMedleyAudioParams): UseMedleyAudioReturn {
  const { t } = useTranslation();

  // ── Audio / Video ──
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Separate ref for video-as-audio fallback — NOT shared with GameBackground
  // which would overwrite videoRef.current with its own visual <video> element.
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [restoredSong, setRestoredSong] = useState<Song | null>(null);
  // Track whether audio media is loaded and ready to play (set by prepare effect)
  const mediaReadyRef = useRef(false);
  // State mirror so the play effect re-fires when media becomes ready
  const [mediaReady, setMediaReady] = useState(false);
  // Flag: play was requested but audio wasn't ready yet (set by play trigger, consumed by canplay handler)
  const playWhenReadyRef = useRef(false);
  // Flag: prepare effect is actively loading audio/lyrics — suppress stall fallback
  const isPreparingRef = useRef(false);
  // Ref to the fallback timer so the game loop can cancel it when audio starts
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Effective snippet range (may differ from currentSnippet after repositioning)
  const effectiveSnippetRef = useRef<{ startTime: number; endTime: number } | null>(null);
  // ROUND 2 (user report: lyric lines switch at the wrong time): reactive
  // mirror of effectiveSnippetRef.startTime. The game loop always derives
  // time from the EFFECTIVE (repositioned) start, but currentLyricLine used
  // the ORIGINAL currentSnippet.startTime — for repositioned snippets (no
  // lyric overlap at generation time) every line switch was offset by the
  // reposition delta for the whole snippet. Consumers that must match the
  // loop's time base read this state instead of guessing.
  const [effectiveStartMs, setEffectiveStartMs] = useState<number>(0);

  // ── Ref to track the currently playing media (audio or fallback video)
  // so we can cancel the fallback timer when real media starts.
  const playingMediaRef = useRef<HTMLAudioElement | HTMLVideoElement | null>(null);

  // ── Pause ref (shared with game loop to freeze time during pause) ──
  const isPausedRef = useRef(false);
  useEffect(() => {
    if (pauseDialogAction === 'song-pause') {
      isPausedRef.current = true;
      return;
    }
    isPausedRef.current = false;
  }, [pauseDialogAction]);

  // ── Snippet notes (for lyrics display) ──
  const [snippetNotes, setSnippetNotes] = useState<Note[]>([]);
  const [snippetLyrics, setSnippetLyrics] = useState<LyricLine[]>([]);

  // ── Item 7: preload the NEXT snippet's audio while the current one plays ──
  // Keeps a detached <audio> element warmed with the next snippet's media URL
  // so the browser/WebView cache holds the data when the prepare effect swaps
  // the main element's src — snippet transitions become uniform instead of
  // alternating instant/ loading gaps.
  const preloadAudioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying || !nextSnippet) return;
    let cancelled = false;
    const preload = async () => {
      try {
        const prepared = await ensureSongUrls(nextSnippet.song);
        if (cancelled) return;
        const url = prepared.audioUrl || prepared.videoBackground;
        if (!url) return;
        if (!preloadAudioRef.current) {
          preloadAudioRef.current = new Audio();
          preloadAudioRef.current.preload = 'auto';
          preloadAudioRef.current.muted = true;
        }
        if (preloadAudioRef.current.src !== url) {
          preloadAudioRef.current.src = url;
          preloadAudioRef.current.load();
          // eslint-disable-next-line no-console
          console.log('[Medley] Preloading next snippet media:', nextSnippet.song.title);
        }
      } catch { /* best-effort preload */ }
    };
    preload();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextSnippet?.song.id, phase, isPlaying]);

  // ── Scoring metadata ──
  const scoringMetaRef = useRef<ReturnType<typeof calculateScoringMetadata> | null>(null);
  const beatDurationRef = useRef(500);

  // De-dup key for the play effect
  const lastPlayPhaseRef = useRef<string>('');

  // ── Helper: cancel fallback timer ──
  const cancelFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  // ── Round-Transition-Reset (react-hooks/immutability) ──
  // Die Ref-Slots dürfen nur INNERHALB dieses Hooks geschrieben werden;
  // medley-game-hook ruft diese Aktion statt selbst zuzugreifen.
  const resetSnippetState = useCallback(() => {
    effectiveSnippetRef.current = null;
    lastPlayPhaseRef.current = '';
  }, []);

  // ── Media-Stop für "Lied beenden" ──
  // Pausiert Audio + Fallback-Video und setzt die Stimmen-Modifikator-Rate
  // zurück (Element-Mutationen über DIREKTE ref.current-Member-Expressions —
  // die einzigen Formen, die der Compiler in diesem Kontext erlaubt).
  const stopMediaAndResetRate = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.playbackRate = 1.0;
    }
    if (fallbackVideoRef.current) {
      fallbackVideoRef.current.pause();
    }
  }, []);

  // ── Background video sync helpers (user report: async video) ──
  // The VISIBLE background video (videoRef → GameBackground <video>) runs on
  // its own clock: it starts at 0:00 whenever its src is (re)loaded while the
  // audio seeks straight into the snippet. These helpers keep it glued to the
  // song position, honouring the song's videoGap offset like the normal game
  // (use-media-playback.ts: video.currentTime = start - videoGap).
  const bgVideoGapMsRef = useRef(0);

  const syncBackgroundVideo = useCallback((snippetStartMs: number, targetTimeMs?: number) => {
    const video = videoRef.current;
    if (!video) return;
    const gapSec = (bgVideoGapMsRef.current || 0) / 1000;
    const targetSec = Math.max(0, ((targetTimeMs ?? snippetStartMs) / 1000) - gapSec);
    const seek = () => {
      try {
        if (Math.abs(video.currentTime - targetSec) > 0.05) {
          video.currentTime = targetSec;
        }
        video.muted = true; // audio comes from the audio element
        video.play().catch(() => { /* autoplay guard — GameBackground retries via isPlaying */ });
      } catch {
        /* seeking an unloaded video can throw — the drift loop retries */
      }
    };
    if (video.readyState >= 1) {
      seek();
    } else {
      video.addEventListener('loadedmetadata', seek, { once: true });
    }
  }, []);

  // ── Pause / Resume sync ──
  // Only reacts to explicit pause dialog toggles (user clicks pause/resume).
  // Does NOT interfere with the centralized "play on phase" effect.
  // Uses mediaReadyRef to avoid calling pause()/play() on an unloaded element.
  const wasPausedByDialogRef = useRef(false);
  useEffect(() => {
    if (pauseDialogAction === 'song-pause') {
      wasPausedByDialogRef.current = true;
      if (audioRef.current && !audioRef.current.paused) audioRef.current.pause();
      if (fallbackVideoRef.current && !fallbackVideoRef.current.paused) fallbackVideoRef.current.pause();
    } else if (pauseDialogAction === null && wasPausedByDialogRef.current) {
      wasPausedByDialogRef.current = false;
      // Only resume if we were the ones who paused (not the play-on-phase effect)
      if (phase !== 'playing') return;
      if (audioRef.current && audioRef.current.src && mediaReadyRef.current && currentSnippet) {
        // eslint-disable-next-line no-console
        console.log('[Medley] Resuming playback after user pause');
        audioRef.current.currentTime = (currentSnippet.startTime + currentTimeMs) / 1000;
        audioRef.current.play().catch(() => {});
        // Keep the background video glued to the resume position too
        syncBackgroundVideo(currentSnippet.startTime, currentSnippet.startTime + currentTimeMs);
      } else if (fallbackVideoRef.current && fallbackVideoRef.current.paused && fallbackVideoRef.current.readyState >= 2 && currentSnippet) {
        fallbackVideoRef.current.currentTime = (currentSnippet.startTime + currentTimeMs) / 1000;
        fallbackVideoRef.current.play().catch(() => {});
        syncBackgroundVideo(currentSnippet.startTime, currentSnippet.startTime + currentTimeMs);
      }
    }
  }, [pauseDialogAction, phase, currentSnippet, currentTimeMs, syncBackgroundVideo]);

  // ── Prepare snippet audio + notes + video ──
  // Loads audio directly (sets src + waits for canplay) to avoid race condition
  // where a separate effect's load() call aborts a pending play().
  useEffect(() => {
    if (!currentSnippet) return;
    let cancelled = false;

    const prepare = async () => {
      setAudioUrl(null);
      setAudioError(null);
      // Clear the PREVIOUS snippet's notes/lyrics immediately — during the
      // loading window the UI must not keep showing stale notes (that made
      // transitions look like "two snippets loaded at once"). The loading
      // overlay (driven by !mediaReady) takes over until the new snippet is
      // ready to play.
      setSnippetNotes([]);
      setSnippetLyrics([]);
      mediaReadyRef.current = false;
      setMediaReady(false);
      isPreparingRef.current = true;

      try {
        const prepared = await ensureSongUrls(currentSnippet.song);
        if (cancelled) return;

        // Safety net: load lyrics if not present (same as PTM medley setup).
        // In Tauri, lyrics are stored separately in IndexedDB / .txt files.
        let preparedWithLyrics = prepared;
        if (!preparedWithLyrics.lyrics || preparedWithLyrics.lyrics.length === 0) {
          try {
            const { loadSongLyrics } = await import('@/lib/game/song-lyrics-loader');
            const lyrics = await loadSongLyrics(preparedWithLyrics);
            if (lyrics.length > 0) {
              preparedWithLyrics = { ...preparedWithLyrics, lyrics };
            }
          } catch { /* non-critical */ }
        }

        // Store fully restored song for GameBackground usage
        setRestoredSong(preparedWithLyrics);
        // Background video gap (sync target: videoPos = songPos - videoGap)
        bgVideoGapMsRef.current = preparedWithLyrics.videoGap || 0;

        // Determine effective snippet range. Repositioning is now the LAST
        // safety net (generation + prepareMedleySnippet normally anchor the
        // range correctly): when the now-loaded lyrics have NO notes in the
        // generated range, the snippet re-anchors to the vocal start
        // (3 s before the first note) and snaps its end to a phrase
        // boundary — the old density scan started ≥ 10 s into the song and
        // overrode even #MEDLEYSTARTBEAT-derived positions. Tag-anchored
        // snippets keep their position (the user rule treats the tag as
        // authoritative).
        let snippetStart = currentSnippet.startTime;
        let snippetEnd = currentSnippet.endTime;
        if (
          preparedWithLyrics.lyrics && preparedWithLyrics.lyrics.length > 0 &&
          currentSnippet.song.medleyStartBeat === undefined
        ) {
          const hasOverlap = preparedWithLyrics.lyrics.some(line =>
            line.notes.some(n =>
              n.startTime < snippetEnd && (n.startTime + n.duration) > snippetStart,
            ),
          );
          if (!hasOverlap) {
            snippetStart = vocalAnchoredStart(preparedWithLyrics);
            const rawEnd = Math.min(
              snippetStart + Math.max(currentSnippet.duration, 10_000),
              preparedWithLyrics.duration,
            );
            snippetEnd = snapSnippetEndToPhrase(
              preparedWithLyrics.lyrics, snippetStart, rawEnd, rawEnd,
            );
            // eslint-disable-next-line no-console
            console.log(`[Medley] Re-anchored snippet to vocal start ${snippetStart}-${snippetEnd}ms (lyrics had no overlap)`);
          }
        }
        effectiveSnippetRef.current = { startTime: snippetStart, endTime: snippetEnd };
        setEffectiveStartMs(snippetStart);

        // Extract notes within effective snippet range
        const notes: Note[] = [];
        const lyrics: LyricLine[] = [];
        if (preparedWithLyrics.lyrics && preparedWithLyrics.lyrics.length > 0) {
          for (const line of preparedWithLyrics.lyrics) {
            const lineNotes = line.notes.filter(
              n => n.startTime < snippetEnd && (n.startTime + n.duration) > snippetStart,
            );
            if (lineNotes.length > 0) {
              notes.push(...lineNotes);
              lyrics.push(line);
            }
          }
        }
        notes.sort((a, b) => a.startTime - b.startTime);
        setSnippetNotes(notes);
        setSnippetLyrics(lyrics);

        // Compute scoring metadata
        if (notes.length > 0 && prepared.bpm) {
          const beatDuration = 15000 / prepared.bpm;
          beatDurationRef.current = beatDuration;
          scoringMetaRef.current = calculateScoringMetadata(notes, beatDuration);
        } else {
          scoringMetaRef.current = null;
        }

        // eslint-disable-next-line no-console
        console.log(`[Medley] Prepared snippet: notes=${notes.length}, lyrics=${lyrics.length}, audioUrl=${prepared.audioUrl ? 'yes' : 'no'}, range=${snippetStart}-${snippetEnd}ms`);

        // Load audio (or video-as-audio fallback) directly here.
        // A separate effect calling load() would race with play() and cause
        // "play() was interrupted by a call to pause()" errors.
        if (prepared.audioUrl) {
          setAudioUrl(prepared.audioUrl);
          const audio = audioRef.current;
          if (audio) {
            audio.src = prepared.audioUrl;
            // Wait for audio to be loadable
            await new Promise<void>((resolve) => {
              if (cancelled) { resolve(); return; }
              if (audio.readyState >= 3) { resolve(); return; }
              const onReady = () => {
                audio.removeEventListener('canplay', onReady);
                audio.removeEventListener('error', onError);
                resolve();
              };
              const onError = () => {
                audio.removeEventListener('canplay', onReady);
                audio.removeEventListener('error', onError);
                resolve();
              };
              audio.addEventListener('canplay', onReady);
              audio.addEventListener('error', onError);
              audio.load();
            });
            if (cancelled) return;
            mediaReadyRef.current = true;
            setMediaReady(true);
            // eslint-disable-next-line no-console
            console.log('[Medley] Audio media ready');
            // If play was already requested (phase is playing), play now
            if (playWhenReadyRef.current && phaseRef.current === 'playing') {
              audio.currentTime = snippetStart / 1000;
              audio.play().catch(e => {
                // eslint-disable-next-line no-console
                console.warn('[Medley] Delayed play after load failed:', e);
              });
              playWhenReadyRef.current = false;
              // ROUND 2 (user report “Video läuft asynchron”): this delayed
              // path — NOT the play effect — is the one that actually starts
              // playback for every snippet after the first (the play effect
              // bails at !media.paused). It used to skip the background
              // video sync entirely, so the GameBackground video (remounted
              // per song, starting at 0:00) ran async until the 1.5s drift
              // corrector kicked in. Sync it HERE and register the media for
              // the drift corrector.
              playingMediaRef.current = audio;
              syncBackgroundVideo(snippetStart);
            }
          }
        } else if (hasPlatformStreamUrl(prepared)) {
          // Full-stream song (platform URL, no local media): the platform
          // player rendered by GameBackground provides audio AND video — it
          // starts via isPlaying and reports its position through
          // onYoutubeTimeUpdate (wired in medley-game-hook). No media element
          // to prepare; snippet media is "ready" once the song data is.
          // Must be checked BEFORE the videoBackground branch: a platform
          // URL in videoBackground would otherwise be fed to a <video> src.
          // eslint-disable-next-line no-console
          console.log('[Medley] Platform stream snippet — no local media to prepare');
          mediaReadyRef.current = true;
          setMediaReady(true);
        } else if (prepared.videoBackground) {
          // No separate audio file — use video element as audio source
          // eslint-disable-next-line no-console
          console.log('[Medley] No audioUrl, using video as audio fallback');
          const video = fallbackVideoRef.current;
          if (video) {
            // Ensure video src is set
            if (!video.src || video.src !== prepared.videoBackground) {
              video.src = prepared.videoBackground;
            }
            await new Promise<void>((resolve) => {
              if (cancelled) { resolve(); return; }
              if (video.readyState >= 3) { resolve(); return; }
              const onReady = () => {
                video.removeEventListener('canplay', onReady);
                video.removeEventListener('error', onError);
                resolve();
              };
              const onError = () => {
                video.removeEventListener('canplay', onReady);
                video.removeEventListener('error', onError);
                resolve();
              };
              video.addEventListener('canplay', onReady);
              video.addEventListener('error', onError);
              video.load();
            });
            if (cancelled) return;
            mediaReadyRef.current = true;
            setMediaReady(true);
            // eslint-disable-next-line no-console
            console.log('[Medley] Video fallback media ready');
            // If play was already requested (phase is playing), play now
            if (playWhenReadyRef.current && phaseRef.current === 'playing') {
              video.currentTime = snippetStart / 1000;
              video.play().catch(e => {
                // eslint-disable-next-line no-console
                console.warn('[Medley] Delayed video play after load failed:', e);
              });
              playWhenReadyRef.current = false;
              // ROUND 2: same as the audio path — register the fallback video
              // as the playing media (drift-corrector reference) and sync the
              // VISIBLE background video to the snippet position.
              playingMediaRef.current = video;
              syncBackgroundVideo(snippetStart);
            }
          } else {
            setAudioError(t('medley.noAudioAvailable'));
          }
        } else {
          setAudioError(t('medley.noAudioAvailable'));
        }
      } catch {
        if (!cancelled) setAudioError(t('medley.audioLoadFailed'));
      }
    };

    prepare().finally(() => { if (!cancelled) isPreparingRef.current = false; });
    return () => { cancelled = true; isPreparingRef.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSnippet?.song.id, currentSnippetIdx]);

  // ── Play audio when entering 'playing' phase OR when media becomes ready ──
  // Centralized: ALL initial play attempts go through this effect.
  // Fires on: phase/isPlaying change (user triggered) AND mediaReady change (load completed).
  // Supports both audio element and video element as audio source (fallback).
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying || !currentSnippet) return;
    // De-duplicate: only play once per (snippet, phase, mediaReady) combination
    const dedupKey = `${currentSnippetIdx}-${phase}-${mediaReady}`;
    if (lastPlayPhaseRef.current === dedupKey) return;
    lastPlayPhaseRef.current = dedupKey;

    // Determine primary media element: audio if ready, else video fallback.
    // ROUND 2: require audio.src — the <audio> element persists across
    // snippets, so for a video-only song it keeps mediaReady=true from a
    // PREVIOUS snippet while having NO src. The old check picked the empty
    // <audio>, its play() failed and playingMediaRef pointed at a dead
    // element → the drift corrector no-op'd and the background video never
    // synced for video-as-audio songs.
    const audio = audioRef.current;
    const fallbackVideo = fallbackVideoRef.current;
    const useVideoAsAudio = !audio?.src && fallbackVideo?.src && fallbackVideo?.readyState >= 2;
    const media = (audio?.src && mediaReadyRef.current) ? audio : (useVideoAsAudio ? fallbackVideo : null);

    if (!media) {
      // Neither audio nor video ready — set flag to play when canplay fires
      playWhenReadyRef.current = true;
      // eslint-disable-next-line no-console
      console.log('[Medley] Play requested but no media ready, will retry after load');
      return;
    }

    if (!media.paused) return; // Already playing

    // Cancel fallback timer — real media is about to play
    cancelFallbackTimer();
    playingMediaRef.current = media;

    // eslint-disable-next-line no-console
    console.log('[Medley] Playing media for snippet', currentSnippetIdx);
    const effectiveStart = effectiveSnippetRef.current?.startTime ?? currentSnippet.startTime;

    // ── Background video sync (user report: "Video läuft asynchron") ──
    // The visible background video (videoRef → GameBackground) is a SEPARATE
    // element from the audio source — nothing else seeks it, so it used to
    // start at 0:00 while the audio jumped into the middle of the song.
    // Seek it to the same snippet position (minus videoGap) and start it.
    syncBackgroundVideo(effectiveStart);
    // Apply active voice modifier playback rate
    const modDef = VOICE_MODIFIERS.find(m => m.id === activeModifier);

    // react-hooks/immutability: die Element-Mutationen laufen als DIREKTE
    // Member-Expressions auf den Refs (ref.current.x = v). Der Union-Alias
    // `media` darf nicht geschrieben werden: Seine Werte (audioRef.current /
    // fallbackVideoRef.current) sind bereits von früheren Effects erfasst —
    // der Compiler wertet eine Alias-Mutation dann als Modifikation von
    // audioRef/fallbackVideoRef. Synchroner Single-Thread-Code: Die Refs
    // können sich zwischen Lese- (audio/fallbackVideo oben) und Schreib-
    // zugriff nicht ändern — es sind dieselben Elemente, dieselben Werte.
    if (audio?.src && mediaReadyRef.current && audioRef.current) {
      audioRef.current.currentTime = effectiveStart / 1000;
      if (modDef) audioRef.current.playbackRate = modDef.playbackRate;
      audioRef.current.play().catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[Medley] Play on phase enter failed:', e);
      });
    } else if (useVideoAsAudio && fallbackVideoRef.current) {
      fallbackVideoRef.current.currentTime = effectiveStart / 1000;
      if (modDef) fallbackVideoRef.current.playbackRate = modDef.playbackRate;
      fallbackVideoRef.current.play().catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[Medley] Play on phase enter failed:', e);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, isPlaying, currentSnippetIdx, mediaReady]);

  // ── Feature #15: Apply playback rate when modifier changes ──
  // Only updates the rate on an already-playing audio element (does NOT call play/load)
  useEffect(() => {
    if (!audioRef.current) return;
    const modDef = VOICE_MODIFIERS.find(m => m.id === activeModifier);
    if (modDef) {
      audioRef.current.playbackRate = modDef.playbackRate;
    } else {
      audioRef.current.playbackRate = 1.0;
    }
  }, [activeModifier]);

  // ── Background video drift correction (runs while a snippet plays) ──
  // Even after the initial seek, the background <video> and the audio clock
  // drift apart over time (different decoders/buffers) — and voice modifiers
  // change the audio rate. Every 1500ms we compare the video position with
  // the ACTUAL playing media (audio element or fallback video) and re-seek
  // when the drift exceeds ~350ms. Cheap: two property reads per interval.
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying || !currentSnippet) return;

    const interval = setInterval(() => {
      if (isPausedRef.current || isPreparingRef.current) return;

      const media = playingMediaRef.current;
      const video = videoRef.current;
      if (!media || !video || media.paused || video.paused) return;
      if (video.readyState < 2 || media.readyState < 2) return;

      // Never compare the background video against ITSELF (video-as-audio
      // fallback uses a separate element, so this is always a cross-check).
      if (video === media) return;

      // Match the playback rate first (voice modifiers) — otherwise a rate
      // difference would build drift faster than the corrector removes it.
      if (video.playbackRate !== media.playbackRate) {
        video.playbackRate = media.playbackRate;
      }

      const gapSec = (bgVideoGapMsRef.current || 0) / 1000;
      const expectedSec = Math.max(0, media.currentTime - gapSec);
      const drift = video.currentTime - expectedSec;
      if (Math.abs(drift) > 0.35) {
        try {
          video.currentTime = expectedSec;
          // eslint-disable-next-line no-console
          console.log(`[Medley] Background video re-synced (drift ${drift.toFixed(2)}s)`);
        } catch {
          /* seek during decode can throw — retried next interval */
        }
      }
    }, 1500);

    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, isPlaying, currentSnippet?.song.id, currentSnippetIdx]);

  return {
    audioRef,
    videoRef,
    fallbackVideoRef,
    scoringMetaRef,
    beatDurationRef,
    effectiveSnippetRef,
    isPausedRef,
    fallbackTimerRef,
    lastPlayPhaseRef,
    isPreparingRef,
    audioUrl,
    audioError,
    restoredSong,
    mediaReady,
    effectiveStartMs,
    snippetNotes,
    snippetLyrics,
    cancelFallbackTimer,
    resetSnippetState,
    stopMediaAndResetRate,
  };
}
