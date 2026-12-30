'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { applyPreviewVolume, clearLoudnessGain } from '@/lib/audio/loudness';

const PREVIEW_DURATION_SECONDS = 15;

interface UseMobileSongPreviewOptions {
  onPreviewStart?: () => void;
  onPreviewEnd?: () => void;
}

interface UseMobileSongPreviewReturn {
  isPreviewPlaying: boolean;
  previewSongId: string | null;
  previewProgress: number; // 0–1 based on elapsed time out of 15s
  playPreview: (songId: string, audioUrl: string) => void;
  stopPreview: () => void;
}

export function useMobileSongPreview(options: UseMobileSongPreviewOptions = {}): UseMobileSongPreviewReturn {
  const { onPreviewStart, onPreviewEnd } = options;

  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewSongId, setPreviewSongId] = useState<string | null>(null);
  const [previewProgress, setPreviewProgress] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timeUpdateHandlerRef = useRef<((e: Event) => void) | null>(null);
  const startTimestampRef = useRef<number>(0);
  const progressRAFRef = useRef<number | null>(null);
  const autoStopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopPreviewRef = useRef<(() => void) | null>(null);

  // Progress animation loop — updates every animation frame for smooth ring.
  // Lokale tick-Funktion (selbst-referenzierender Closure) statt selbst-
  // referenzierendem useCallback: React-Compiler-konform (kein Zugriff auf
  // eine Variable vor ihrer Deklaration).
  const stopPreviewLoop = useCallback(() => {
    if (progressRAFRef.current !== null) {
      cancelAnimationFrame(progressRAFRef.current);
      progressRAFRef.current = null;
    }
  }, []);

  const startProgressLoop = useCallback(() => {
    const tick = () => {
      const elapsed = (Date.now() - startTimestampRef.current) / 1000;
      const progress = Math.min(elapsed / PREVIEW_DURATION_SECONDS, 1);
      setPreviewProgress(progress);

      if (progress < 1) {
        progressRAFRef.current = requestAnimationFrame(tick);
      }
    };
    stopPreviewLoop();
    progressRAFRef.current = requestAnimationFrame(tick);
  }, [stopPreviewLoop]);

  const stopPreview = useCallback(() => {
    stopPreviewLoop();

    if (autoStopTimeoutRef.current) {
      clearTimeout(autoStopTimeoutRef.current);
      autoStopTimeoutRef.current = null;
    }

    if (audioRef.current) {
      clearLoudnessGain(audioRef.current); // R49: reset a possible boost gain node
      audioRef.current.pause();
      if (timeUpdateHandlerRef.current) {
        audioRef.current.removeEventListener('timeupdate', timeUpdateHandlerRef.current);
      }
      if (stopPreviewRef.current) {
        audioRef.current.removeEventListener('ended', stopPreviewRef.current);
      }
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
      audioRef.current = null;
    }
    timeUpdateHandlerRef.current = null;

    setIsPreviewPlaying(false);
    setPreviewSongId(null);
    setPreviewProgress(0);

    onPreviewEnd?.();
  }, [stopPreviewLoop, onPreviewEnd]);

  const playPreview = useCallback((songId: string, audioUrl: string) => {
    // Stop any existing preview first
    if (audioRef.current) {
      stopPreview();
    }

    const audio = new Audio();
    // R49: preview-volume setting + 89 dB loudness normalization (was a
    // hardcoded 0.6 — the normalization never ran on companion previews).
    // The per-song gain analysis runs on-device once per song (cached in
    // localStorage) and applies as soon as it resolves — playback itself
    // starts immediately at the base preview volume, never blocked.
    applyPreviewVolume(
      audio,
      songId,
      audioUrl,
      () => audioRef.current === audio,
    );
    audio.preload = 'auto';
    audio.src = audioUrl;

    const handleTimeUpdate = () => {
      if (audio.currentTime >= PREVIEW_DURATION_SECONDS) {
        audio.pause();
        stopPreview();
        return;
      }
    };

    timeUpdateHandlerRef.current = handleTimeUpdate;
    audio.addEventListener('timeupdate', handleTimeUpdate);
    stopPreviewRef.current = stopPreview;
    audio.addEventListener('ended', stopPreview);

    audioRef.current = audio;

    audio.addEventListener('canplaythrough', () => {
      if (audio.paused && audioRef.current === audio) {
        audio.currentTime = 0;
        audio.play().catch(() => {
          stopPreview();
        });
      }
    }, { once: true });

    // Fallback: try playing immediately if already buffered
    if (audio.readyState >= 3) {
      audio.currentTime = 0;
      audio.play().catch(() => {
        stopPreview();
      });
    }

    setIsPreviewPlaying(true);
    setPreviewSongId(songId);
    setPreviewProgress(0);
    startTimestampRef.current = Date.now();

    // Start progress animation
    startProgressLoop();

    // Auto-stop safety net
    autoStopTimeoutRef.current = setTimeout(() => {
      stopPreview();
    }, PREVIEW_DURATION_SECONDS * 1000 + 500);

    onPreviewStart?.();
  }, [stopPreview, startProgressLoop, onPreviewStart]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPreviewLoop();
      if (autoStopTimeoutRef.current) {
        clearTimeout(autoStopTimeoutRef.current);
      }
      if (audioRef.current) {
        clearLoudnessGain(audioRef.current); // R49: reset a possible boost gain node
        audioRef.current.pause();
        if (timeUpdateHandlerRef.current) {
          audioRef.current.removeEventListener('timeupdate', timeUpdateHandlerRef.current);
        }
        if (stopPreviewRef.current) {
          audioRef.current.removeEventListener('ended', stopPreviewRef.current);
        }
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
    };
  }, [stopPreviewLoop]);

  return {
    isPreviewPlaying,
    previewSongId,
    previewProgress,
    playPreview,
    stopPreview,
  };
}
