'use client';

// Scroll-reset on screen change — extracted from src/app/karaoke-app.tsx
// (Task 2-d split). Hook order inside matches the original component body
// exactly: useRef → useEffect.

import { useEffect, useRef } from 'react';
import type { Screen } from '@/types/screens';

export function useScrollResetOnScreenChange(screen: Screen): void {
  // ── Scroll-reset on screen change ──
  // Screen switches are client-side state changes (not route navigations), so the
  // browser preserves the scroll offset of the previous screen. Without a reset,
  // content starts hidden behind the sticky navbar and elements become unclickable
  // (clicks land on the navbar overlay). Games run in fixed full-viewport layouts,
  // so resetting to top is always safe.
  // EXCEPTION: the song-voting overlay is rendered ON TOP of the (still mounted)
  // party setup screen — entering it and returning from it (pick or cancel) must
  // PRESERVE the scroll position, so the user lands exactly where they were
  // (e.g. at the song-selection method tiles) instead of the player grid.
  const prevScreenRef = useRef<Screen | null>(null);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    if (screen === 'song-voting') return; // overlay on top — keep scroll
    if (prev === 'song-voting' && screen === 'party-setup') return; // back from overlay
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [screen]);
}
