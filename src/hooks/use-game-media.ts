'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import type { Song, LyricLine } from '@/types/game';

interface UseGameMediaResult {
  /** Song with URLs restored via ensureSongUrls (for Tauri compatibility) */
  restoredSong: Song | null;
  /** Song with restored URLs AND on-demand loaded lyrics */
  effectiveSong: Song | null;
  /** Lyrics loaded on-demand from IndexedDB */
  loadedLyrics: LyricLine[];
  /** Error message if lyrics loading failed */
  lyricsLoadError: string | null;
  /** Whether media (audio/video) has finished loading and is ready to play */
  mediaLoaded: boolean;
  /** Ref to the <audio> element */
  audioRef: React.RefObject<HTMLAudioElement | null>;
  /** Ref to the <video> element */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Ref tracking audio element load state */
  audioLoadedRef: React.RefObject<boolean>;
  /** Ref tracking video element load state */
  videoLoadedRef: React.RefObject<boolean>;
}

/**
 * Hook that encapsulates all song media preparation:
 * - URL restoration for Tauri (ensureSongUrls)
 * - On-demand lyrics loading from IndexedDB (storedTxt flag)
 * - Media loading detection (audio/video canplay events)
 * - Computes the final effectiveSong with restored URLs + loaded lyrics
 */
export function useGameMedia(song: Song | null): UseGameMediaResult {
  // ── State for song with restored URLs (if needed) ──
  const [restoredSong, setRestoredSong] = useState<Song | null>(null);

  // ── On-demand URL restoration for Tauri - ensure media URLs are valid ──
  // React-Compiler (set-state-in-effect): der null-Reset läuft als
  // adjust-during-render (kein synchrones setState im Effect-Body); die
  // Restore-Logik bleibt async im Effect.
  const [prevMediaSong, setPrevMediaSong] = useState(song);
  if (song !== prevMediaSong) {
    setPrevMediaSong(song);
    if (!song) setRestoredSong(null);
  }
  useEffect(() => {
    if (!song) return;

    // Fix (Code Review #5): Add cancellation to prevent race condition
    // when song.id changes rapidly (e.g., quick navigation).
    // Without this, a slow restoreUrls() for song A could finish after
    // song B has already started, setting stale URL data.
    let cancelled = false;
    const restoreUrls = async () => {
      try {
        const { ensureSongUrls } = await import('@/lib/game/song-url-restore');
        let preparedSong = await ensureSongUrls(song);

        // Browser: also restore audio/video from IndexedDB if storedMedia flag is set
        // and URLs are missing or stale (blob URLs may have expired after page reload)
        const isStaleBlob = (url: string | undefined) => url?.startsWith('blob:') ?? false;
        const needsIdxDbAudio = !preparedSong.audioUrl || isStaleBlob(preparedSong.audioUrl);
        const needsIdxDbVideo = !preparedSong.videoBackground || isStaleBlob(preparedSong.videoBackground);
        if (preparedSong.storedMedia && (needsIdxDbAudio || needsIdxDbVideo)) {
          try {
            // R41: getSongMediaUrls returns STABLE shared URLs (media-db cache).
            // No per-call revocation anymore — revoking here would kill the
            // very URLs the library covers and other consumers display.
            const { getSongMediaUrls } = await import('@/lib/db/media-db');
            const mediaUrls = await getSongMediaUrls(preparedSong.id);
            if (mediaUrls.audioUrl && needsIdxDbAudio) preparedSong = { ...preparedSong, audioUrl: mediaUrls.audioUrl };
            if (mediaUrls.videoUrl && needsIdxDbVideo) preparedSong = { ...preparedSong, videoBackground: mediaUrls.videoUrl };
          } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('[GameScreen] Failed to restore media from IndexedDB:', e);
          }
        }

        if (cancelled) return;
        setRestoredSong(preparedSong);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[GameScreen] Error ensuring URLs:', err);
        if (cancelled) return;
        setRestoredSong(song);
      }
    };

    restoreUrls();
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- song sub-properties are destructured to avoid infinite loops with full song object
  }, [song?.id, song?.audioUrl, song?.videoBackground, song?.coverImage, song?.relativeAudioPath, song?.relativeVideoPath, song?.relativeCoverPath, song?.storedMedia]);

  // Use restored song if available, otherwise use original song
  const effectiveSongBase = restoredSong || song;

  // ── On-demand lyrics loading - load lyrics from IndexedDB if storedTxt flag is set ──
  const [loadedLyrics, setLoadedLyrics] = useState<LyricLine[]>([]);
  const [lyricsLoadError, setLyricsLoadError] = useState<string | null>(null);

  useEffect(() => {
    // Fix (#60): Cancellation flag to prevent stale lyrics from overwriting
    // when song changes rapidly during async lyrics loading.
    let cancelled = false;

    if (song && (!song.lyrics || song.lyrics.length === 0) && (song.storedTxt || song.relativeTxtPath)) {
      // Load lyrics on-demand from IndexedDB
      // React-Compiler: Reset im Microtask (cancelled-guarded) — die Ladung
      // selbst läuft ohnehin async.
      void Promise.resolve().then(() => {
        if (!cancelled) setLyricsLoadError(null);
      });

      import('@/lib/game/song-lyrics-loader').then(({ loadSongLyrics }) => {
        loadSongLyrics(song).then(lyrics => {
          if (cancelled) return; // Song changed while loading — discard stale result
          if (lyrics.length > 0) {
            setLoadedLyrics(lyrics);
            setLyricsLoadError(null);
          } else {
            setLyricsLoadError('Failed to load lyrics from IndexedDB - empty result');
          }
        }).catch(err => {
          if (cancelled) return;
          // eslint-disable-next-line no-console
          console.error('[GameScreen] Error loading lyrics:', err);
          setLyricsLoadError(`Error loading lyrics: ${err.message}`);
        });
      }).catch(err => {
        if (cancelled) return;
        // eslint-disable-next-line no-console
        console.error('[GameScreen] Error importing song-library:', err);
        setLyricsLoadError(`Error importing module: ${err.message}`);
      });
    } else {
      // React-Compiler (set-state-in-effect): Reset im Microtask
      // (cancelled-guarded) — läuft vor dem Paint, nach dem Commit.
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setLoadedLyrics([]);
          setLyricsLoadError(null);
        }
      });
    }

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- song sub-properties are destructured for stability
  }, [song?.id, song?.storedTxt, song?.relativeTxtPath, song?.lyrics]);

  // ── Compute effectiveSong: restored URLs + loaded lyrics ──
  const effectiveSong = useMemo(() => {
    if (!effectiveSongBase) return null;
    if (loadedLyrics.length > 0) {
      return { ...effectiveSongBase, lyrics: loadedLyrics };
    }
    return effectiveSongBase;
  }, [effectiveSongBase, loadedLyrics]);

  // ── Media element refs ──
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioLoadedRef = useRef(false);
  const videoLoadedRef = useRef(false);

  // ── Media loaded state ──
  const [mediaLoaded, setMediaLoaded] = useState(false);

  // Initialize media elements on mount
  // DO-NOT-CHANGE: Uses effectiveSongBase (not effectiveSong) as dependency.
  // effectiveSong changes when lyrics load async from IndexedDB, but media
  // URLs (audioUrl, videoBackground) remain the same. Re-triggering media
  // loading on lyrics change would reset mediaLoaded→false, causing the
  // game init effect to stop pitch detection mid-game.
  // React-Compiler (set-state-in-effect): der mediaLoaded-Reset läuft als
  // adjust-during-render (Initialwert ist ohnehin false → Mount-Feuer war
  // ein No-op); die Ref-Resets + Event-Waits bleiben im Effect.
  const [prevEffectiveSongBase, setPrevEffectiveSongBase] = useState(effectiveSongBase);
  if (effectiveSongBase !== prevEffectiveSongBase) {
    setPrevEffectiveSongBase(effectiveSongBase);
    if (effectiveSongBase) setMediaLoaded(false);
  }
  useEffect(() => {
    if (!effectiveSongBase) return;

    audioLoadedRef.current = false;
    videoLoadedRef.current = false;

    // Event-based media loading helper — avoids busy-waiting anti-pattern
    const waitForMediaEvent = (
      element: HTMLAudioElement | HTMLVideoElement | null,
      eventName: string,
      timeoutMs: number = 5000
    ): Promise<boolean> => {
      if (!element) return Promise.resolve(false);

      // False-positive guard: if the element is already playable, canplay has
      // fired before this listener attached (fast/cached media, or the effect
      // re-ran after restoredSong changed identity without changing the src).
      // Resolve immediately instead of waiting 5s for an event that never comes.
      if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        return Promise.resolve(true);
      }

      return new Promise((resolve) => {
        let settled = false;
        const abortController = new AbortController();

        const onReady = () => {
          if (settled) return;
          settled = true;
          abortController.abort(); // Clean up timeout
          resolve(true);
        };

        element.addEventListener(eventName, onReady, { once: true, signal: abortController.signal });

        // Timeout fallback — also cleans up listener
        setTimeout(() => {
          if (settled) return;
          settled = true;
          // Listener auto-removed by abort or once:true when element fires
          resolve(false);
        }, timeoutMs);
      });
    };

    let cancelled = false;

    const loadMedia = async () => {
      let audioReady = true;
      let videoReady = true;
      let anyMedia = false;

      // For songs with audioUrl, wait for audio element to be canplay
      if (effectiveSongBase.audioUrl && audioRef.current) {
        anyMedia = true;
        audioReady = await waitForMediaEvent(audioRef.current, 'canplay', 5000);
        audioLoadedRef.current = audioReady;

        if (!audioReady) {
          // eslint-disable-next-line no-console
          console.warn('[GameScreen] Audio load timeout, proceeding anyway');
        }
      }

      // For songs with embedded audio (video), wait for video element
      if (effectiveSongBase.hasEmbeddedAudio && effectiveSongBase.videoBackground && !effectiveSongBase.audioUrl) {
        anyMedia = true;
        if (videoRef.current) {
          videoReady = await waitForMediaEvent(videoRef.current, 'canplay', 5000);
          videoLoadedRef.current = videoReady;

          if (!videoReady) {
            // eslint-disable-next-line no-console
            console.warn('[GameScreen] Video load timeout, proceeding anyway');
          }
        }
      }

      // For streaming-platform videos (YouTube/Dailymotion/Vimeo/Rutube/VK/
      // Bilibili/Niconico), just need a small delay for the player iframe/SDK to initialize
      if (
        effectiveSongBase.youtubeUrl ||
        effectiveSongBase.dailymotionUrl ||
        effectiveSongBase.vimeoUrl ||
        effectiveSongBase.rutubeUrl ||
        effectiveSongBase.vkVideoUrl ||
        effectiveSongBase.bilibiliUrl ||
        effectiveSongBase.nicovideoUrl
      ) {
        anyMedia = true;
        await new Promise(resolve => setTimeout(resolve, 500));
      }

      if (cancelled) return;

      // Mark as loaded — proceed regardless of individual media load failures.
      // If a timeout occurred, log the warning but still proceed.
      // The game should not hang because of a single media file failure.
      // NOTE: `!anyMedia` (no waitable media at all — e.g. a song whose only
      // video source is a platform not counted above) is NOT a failure:
      // nothing was waited for, so resolve silently (debug level only).
      if (!audioReady || !videoReady) {
        // eslint-disable-next-line no-console
        console.warn('[GameScreen] Media load had failures, proceeding anyway after timeout');
      } else if (!anyMedia) {
        // eslint-disable-next-line no-console
        console.debug('[GameScreen] No waitable media for this song, proceeding immediately');
      }
      setMediaLoaded(true);
    };

    loadMedia();

    return () => { cancelled = true; };
  }, [effectiveSongBase]);

  return {
    restoredSong,
    effectiveSong,
    loadedLyrics,
    lyricsLoadError,
    mediaLoaded,
    audioRef,
    videoRef,
    audioLoadedRef,
    videoLoadedRef,
  };
}
