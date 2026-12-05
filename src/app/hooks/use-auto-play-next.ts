'use client';

// Ctrl-Q auto-play-next flag — extracted verbatim from src/app/karaoke-app.tsx
// (R131 / Task A3): the `autoPlayNext` useState plus the reset logic
// whenever the user navigates away from the queue screen. Implemented via
// the official React "adjust state during render" pattern (no effect):
// React discards the render output and re-renders immediately, so no
// cascading render is committed.

import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Screen } from '@/types/screens';

export function useAutoPlayNextFlag(screen: Screen): {
  autoPlayNext: boolean;
  setAutoPlayNext: Dispatch<SetStateAction<boolean>>;
} {
  // ── Ctrl-Q: flag to auto-play first queue item ──
  const [autoPlayNext, setAutoPlayNext] = useState(false);

  // Reset autoPlayNext when navigating away from queue screen.
  // Adjust-during-render (guarded by the previous screen) instead of an
  // effect — no cascading render, runs before anything is committed.
  const [prevScreen, setPrevScreen] = useState(screen);
  if (screen !== prevScreen) {
    setPrevScreen(screen);
    if (screen !== 'queue') setAutoPlayNext(false);
  }

  return { autoPlayNext, setAutoPlayNext };
}
