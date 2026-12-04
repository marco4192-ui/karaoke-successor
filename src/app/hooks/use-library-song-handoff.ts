'use client';

// R83/F start-song handoff from the Highscores screen — extracted from
// src/app/karaoke-app.tsx (Task 2-d split). Hook order inside matches the
// original component body exactly: useGameStore selector → selector → useEffect.

import { useEffect } from 'react';
import { useGameStore } from '@/lib/game/store';
import type { Screen } from '@/types/screens';

export function useLibrarySongHandoff(
  screen: Screen,
  setScreen: (_s: Screen) => void,
) {
  // ── R83/F: Start-song handoff from the Highscores screen ──
  // The Highscores song modal sets pendingLibrarySong ("Song starten");
  // the app shell switches to the Library, where LibraryScreen opens the
  // start dialog for the song automatically (autoStartSong prop) and
  // clears the handoff again.
  const pendingLibrarySong = useGameStore(s => s.pendingLibrarySong);
  const setPendingLibrarySong = useGameStore(s => s.setPendingLibrarySong);
  useEffect(() => {
    if (pendingLibrarySong && screen !== 'library') setScreen('library');
  }, [pendingLibrarySong, screen, setScreen]);

  return { pendingLibrarySong, setPendingLibrarySong } as const;
}
