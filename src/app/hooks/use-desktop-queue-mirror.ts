'use client';

// R39/P7 local-queue → server mirror — extracted from src/app/karaoke-app.tsx
// (Task 2-d split). Hook order inside matches the original component body
// exactly: useRef → useEffect.

import { useEffect, useRef } from 'react';
import type { QueueItem } from '@/types/game';

export function useDesktopQueueMirror(queue: QueueItem[]): void {
  // ── R39/P7: Lokale Queue zum Server spiegeln ──
  // Der kontrollierende Companion zeigt die GESAMTE Warteschlange (wie die
  // Haupt-App) — dafür syncen wir die lokale zustand-Queue (nur ausstehende
  // Items, Song-Metadaten + Spieler) alle 2 s bzw. sofort bei Änderung via
  // POST syncdesktopqueue. Der Server merged sie in getqueue (isDesktop).
  const queueSyncRef = useRef<string>('');
  useEffect(() => {
    const items = queue
      .filter(q => q.status !== 'completed' && q.song)
      .map(q => ({
        id: q.id,
        songId: q.song.id,
        songTitle: q.song.title,
        songArtist: q.song.artist || '',
        playerName: q.playerName,
        partnerName: q.partnerName,
        gameMode: q.gameMode,
        status: q.status,
        addedAt: q.addedAt,
        playerMicSource: q.playerMicSource,
        partnerMicSource: q.partnerMicSource,
        playerMicName: q.playerMicName,
        partnerMicName: q.partnerMicName,
      }));
    const serialized = JSON.stringify(items);
    if (serialized === queueSyncRef.current) return;
    queueSyncRef.current = serialized;
    fetch('/api/mobile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'syncdesktopqueue', payload: { items } }),
    }).catch(() => { /* ignore — next queue change retries */ });
  }, [queue]);
}
