'use client';

import { useState, useEffect, useCallback } from 'react';
import { useGameStore } from '@/lib/game/store';
import { usePartyStore } from '@/lib/game/party-store';
import { safeAlert } from '@/lib/safe-dialog';
import { t as tFn } from '@/lib/i18n/translations';
import type { Song } from '@/types/game';
import type { PtmSegment } from '@/components/game/ptm-types';

export interface QueueItemInfo {
  id: string;
  songId: string;
  songTitle: string;
  songArtist: string;
  addedBy: string;
  gameMode?: 'single' | 'duel' | 'duet';
  isFromCompanion: boolean;
  // R95/1: Partner eines Duell-/Duett-Queue-Items (Server-QueueItem führt
  // partnerId/partnerName mit) — nötig, um beim "Nächster Song"-Start beide
  // Spieler ins Spiel zu übernehmen.
  partnerId?: string;
  partnerName?: string;
}

/**
 * Fetches the next song from the companion queue and provides a handler to play it.
 */
export function useQueueNextSong(onPlayAgain: () => void) {
  const { activeProfileId, profiles, setSong, setGameMode, addPlayer } = useGameStore();
  const party = usePartyStore();

  const [nextQueueItem, setNextQueueItem] = useState<QueueItemInfo | null>(null);

  // Fetch next song from queue (both local and companion)
  useEffect(() => {
    const fetchNextInQueue = async () => {
      try {
        const response = await fetch('/api/mobile?action=getqueue');
        if (!response.ok) return;
        const data = await response.json();
        if (data.success && data.queue && data.queue.length > 0) {
          // R39/P7: Desktop-Queue-Einträge (isDesktop) sind ausgeschlossen —
          // sie leben in der lokalen zustand-Queue, und "Nächster Song" auf
          // der Ergebnisseite meint die Companion-Wünsche (vorheriges Verhalten).
          const companionOnly = data.queue.filter((q: { isDesktop?: boolean }) => !q.isDesktop);
          const nextItem = companionOnly.find((q: { status: string }) => q.status === 'pending');
          if (nextItem) {
            setNextQueueItem({
              id: nextItem.id,
              songId: nextItem.songId,
              songTitle: nextItem.songTitle,
              songArtist: nextItem.songArtist,
              addedBy: nextItem.addedBy,
              gameMode: nextItem.gameMode || 'single',
              isFromCompanion: true,
              partnerId: nextItem.partnerId,
              partnerName: nextItem.partnerName,
            });
          }
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.debug('[ResultsScreen] fetchNextInQueue failed:', error);
      }
    };

    fetchNextInQueue();
  }, []);

  // Play next song from queue
  const handlePlayFromQueue = useCallback(async () => {
    if (!nextQueueItem) return;

    // Get full song from library
    const { getAllSongsAsync, getSongByIdWithLyrics } = await import('@/lib/game/song-library');
    const { ensureSongUrls } = await import('@/lib/game/song-url-restore');
    const songs = await getAllSongsAsync();
    let fullSong: Song | undefined = songs.find(s => s.id === nextQueueItem.songId);

    // Fallback: match by title + artist (handles companion song ID mismatches)
    if (!fullSong) {
      fullSong = songs.find(s =>
        s.title.toLowerCase() === nextQueueItem.songTitle.toLowerCase() &&
        s.artist.toLowerCase() === nextQueueItem.songArtist.toLowerCase()
      );
    }

    if (!fullSong) {
      safeAlert(tFn('queueScreen.songNotFound').replace('{song}', nextQueueItem.songTitle));
      // Mark as completed so it doesn't block the queue
      try {
        await fetch('/api/mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'queuecompleted', payload: { itemId: nextQueueItem.id } }),
        });
      // eslint-disable-next-line no-console
      } catch (error) { console.debug('[ResultsScreen] queuecompleted (song not found) failed:', error); }
      setNextQueueItem(null);
      return;
    }

    // CRITICAL FIX: Pre-resolve lyrics + URLs before setting the song.
    // Without this, the song may lack audioUrl/lyrics → watchdog fires.
    try {
      const withLyrics = await getSongByIdWithLyrics(fullSong.id) || fullSong;
      fullSong = await ensureSongUrls(withLyrics);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[ResultsScreen] Failed to prepare song:', err);
    }

    // After URL resolution, check if the song has playable media.
    // Remote video sources (streaming-platform URLs) count as playable —
    // streaming-only songs (AllKaraoke concept) have no local media file.
    const hasStreamSource = !!(
      fullSong.videoBackground || fullSong.youtubeUrl || fullSong.dailymotionUrl ||
      fullSong.vimeoUrl || fullSong.rutubeUrl || fullSong.vkVideoUrl ||
      fullSong.bilibiliUrl || fullSong.nicovideoUrl
    );
    const hasMedia = fullSong.audioUrl || fullSong.videoUrl || fullSong.relativeVideoPath || fullSong.relativeAudioPath || hasStreamSource;
    if (!hasMedia) {
      // eslint-disable-next-line no-console
      console.warn('[ResultsScreen] No playable media for song:', fullSong.title, '- skipping');
      safeAlert(tFn('queueScreen.noMediaSkip').replace('{song}', fullSong.title));
      try {
        await fetch('/api/mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'queuecompleted', payload: { itemId: nextQueueItem.id } }),
        });
      // eslint-disable-next-line no-console
      } catch (error) { console.debug('[ResultsScreen] queuecompleted (no media) failed:', error); }
      setNextQueueItem(null);
      return;
    }

    // Mark as playing
    try {
      await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'markplaying',
          payload: { itemId: nextQueueItem.id },
        }),
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[ResultsScreen] markPlaying failed:', error);
    }

    // Check if a party game mode is currently active
    const currentMode = useGameStore.getState().gameState.gameMode;

    if (currentMode === 'pass-the-mic' && party.passTheMicPlayers?.length > 0) {
      // Generate segments for pass-the-mic and launch game
      const segmentDuration = party.passTheMicSettings?.segmentDuration || 30;
      const segmentCount = Math.ceil(fullSong.duration / (segmentDuration * 1000));
      const segments: PtmSegment[] = [];
      for (let i = 0; i < segmentCount; i++) {
        segments.push({
          startTime: i * segmentDuration * 1000,
          endTime: Math.min((i + 1) * segmentDuration * 1000, fullSong.duration),
          playerId: null,
        });
      }
      party.setPassTheMicSegments(segments);
      party.setPassTheMicSong(fullSong);
      setSong(fullSong);
      onPlayAgain();
      return;
    }

    if (currentMode === 'companion-singalong' && party.cptmPlayers?.length > 0) {
      party.setCptmSong(fullSong);
      setSong(fullSong);
      onPlayAgain();
      return;
    }

    // Standard: set up game and navigate
    setSong(fullSong);
    if (nextQueueItem.gameMode === 'duel') {
      setGameMode('duel');
    } else if (nextQueueItem.gameMode === 'duet') {
      setGameMode('duet');
    } else {
      setGameMode('standard');
    }

    // R95/1: Spielerliste leeren (wie alle Startpfade) und BEIDE Spieler
    // eines Duell-/Duett-Queue-Items übernehmen — vorher wurde nur das
    // aktive Profil hinzugefügt, der Partner fiel unter den Tisch und die
    // P2-Anzeige fiel auf generische Namen zurück.
    useGameStore.getState().setPlayers([]);
    if (activeProfileId) {
      const profile = profiles.find(p => p.id === activeProfileId);
      if (profile) {
        addPlayer(profile);
      }
    }
    const partnerId = nextQueueItem.partnerId;
    if (partnerId) {
      const partnerProfile = profiles.find(p => p.id === partnerId);
      if (partnerProfile) addPlayer(partnerProfile);
    }

    onPlayAgain();
  }, [nextQueueItem, activeProfileId, profiles, party, setSong, setGameMode, addPlayer, onPlayAgain]);

  return { nextQueueItem, handlePlayFromQueue };
}
