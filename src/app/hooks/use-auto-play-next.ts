'use client';

// Ctrl-Q auto-play-next flag — extracted verbatim from src/app/karaoke-app.tsx
// (R131 / Task A3): the `autoPlayNext` useState plus the effect resetting it
// whenever the user navigates away from the queue screen. The hook is called
// at the original state-declaration position; its reset effect therefore runs
// AFTER the pause-dialog sync effects and in the same relative order to all
// other effects as before.

import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Screen } from '@/types/screens';

export function useAutoPlayNextFlag(screen: Screen): {
  autoPlayNext: boolean;
  setAutoPlayNext: Dispatch<SetStateAction<boolean>>;
} {
  // ── Ctrl-Q: flag to auto-play first queue item ──
  const [autoPlayNext, setAutoPlayNext] = useState(false);

  // Reset autoPlayNext when navigating away from queue screen
  useEffect(() => {
    if (screen !== 'queue') {
      setAutoPlayNext(false);
    }
  }, [screen]);

  return { autoPlayNext, setAutoPlayNext };
}
