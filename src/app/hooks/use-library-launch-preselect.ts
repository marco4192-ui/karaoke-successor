'use client';

// Home "Singen" launcher preselect — extracted from src/app/karaoke-app.tsx
// (Task 2-d split). Hook order inside matches the original component body
// exactly: useState → useCallback → (adjust-during-render instead of
// the original useEffect).

import { useState, useCallback } from 'react';
import type { Screen } from '@/types/screens';

export function useLibraryLaunchPreselect(
  screen: Screen,
  setScreen: (_s: Screen) => void,
) {
  // ── Home "Singen" launcher: preselected start mode for the Library ──
  // Set by the Single/Duell/Duett chips on the home screen, consumed by
  // LibraryScreen when it mounts (session-scoped: stays for the whole
  // library visit, cleared once the user leaves the library again).
  // Deliberately NOT stored via setGameMode — the store gameMode has
  // side effects in abort paths; this transient prop is side-effect free.
  const [libraryPreselect, setLibraryPreselect] = useState<'single' | 'duel' | 'duet' | null>(null);
  const handleLaunchMode = useCallback((_mode: 'single' | 'duel' | 'duet') => {
    setLibraryPreselect(_mode);
    setScreen('library');
  }, [setScreen]);

  // Clear the preselect once the user leaves the library again.
  // Adjust-during-render (guarded by the previous screen) instead of an
  // effect — no cascading render, runs before anything is committed.
  const [prevScreen, setPrevScreen] = useState(screen);
  if (screen !== prevScreen) {
    setPrevScreen(screen);
    if (screen !== 'library' && libraryPreselect) setLibraryPreselect(null);
  }

  return { libraryPreselect, handleLaunchMode } as const;
}
