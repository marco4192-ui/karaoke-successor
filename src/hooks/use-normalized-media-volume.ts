'use client';

import { useEffect } from 'react';
import { getNumber, StorageKeys } from '@/lib/storage';
import {
  applyLoudnessVolume,
  clearLoudnessGain,
  createSongMediaFallback,
  getSongLoudnessGainDb,
} from '@/lib/audio/loudness';

/** Minimal song shape — accepts the full Song type as well as slimmer
 *  snippet song objects. */
interface NormalizedVolumeSong {
  id: string;
  audioUrl?: string | null;
  videoBackground?: string | null;
  videoUrl?: string | null;
  storedMedia?: unknown;
  relativeAudioPath?: string | null;
  relativeVideoPath?: string | null;
  baseFolder?: string | null;
}

/**
 * Master-Volume + 89-dB-Loudness-Normalisierung für Party-Bildschirme,
 * deren Medien-Elemente vorher VÖLLIG ROH liefen (volume 1.0, weder Master-
 * noch Loudness-Regelung): PTM-, CPTM- und Medley-Game-Screen sowie das
 * PTM-Intro. Damit normalisieren ALLE Playback-Pfade einheitlich auf 89 dB.
 *
 * - Wird je Song neu ausgeführt (Snippet-Wechsel im Medley = neuer Song = neue
 *   Analyse → der persistente Audio-Player bekommt pro Snippet den richtigen
 *   Gain).
 * - Kein Song/kein Element → no-op. Fehler werden komplett geschluckt (der
 *   analyze-Pfad kann nie werfen).
 * - Embedded-Audio-Songs (kein audioUrl) werden über das Video analysiert —
 *   decodeAudioData extrahiert die Tonspur aus mp4/webm.
 */
export function useNormalizedMediaVolume(
  elRef: { readonly current: HTMLMediaElement | null },
  song: NormalizedVolumeSong | null | undefined,
): void {
  const songId = song?.id;
  const audioUrl = song?.audioUrl;
  const videoBackground = song?.videoBackground;
  const videoUrl = song?.videoUrl;

  useEffect(() => {
    const el = elRef.current;
    if (!el || !songId) return;

    let cancelled = false;
    const master = getNumber(StorageKeys.MASTER_VOLUME, 100);
    const mediaUrl = audioUrl ?? videoBackground ?? videoUrl ?? null;
    const kind: 'audio' | 'video' = audioUrl ? 'audio' : 'video';

    // Sofort Master-Volume anwenden (roh, bis die Analyse liefert — Cache
    // oder Prewarm machen dieses Fenster meist unsichtbar).
    applyLoudnessVolume(el, master, 0);
    if (!mediaUrl) return;

    void getSongLoudnessGainDb(songId, mediaUrl, createSongMediaFallback(song ?? null, kind))
      .then((gainDb) => {
        if (cancelled) return;
        applyLoudnessVolume(el, master, gainDb);
      })
      .catch(() => {
        // Analyse fehlgeschlagen → Basis-Volume bleibt. Wird nie geworfen.
      });

    return () => {
      cancelled = true;
      clearLoudnessGain(el);
    };
  }, [elRef, songId, audioUrl, videoBackground, videoUrl, song]);
}
