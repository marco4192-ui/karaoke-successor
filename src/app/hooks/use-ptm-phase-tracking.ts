'use client';

// PTM/CPTM game-phase tracking for the companion intro mirror — extracted
// from src/app/karaoke-app.tsx (Task 2-d split). Hook order inside matches
// the original component body exactly: useState → useEffect → useRef →
// useLayoutEffect. Returns ptmPhase + isPartyGameScreen for the 2s companion
// screen sync.

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import type { Screen } from '@/types/screens';

export function usePtmPhaseTracking(screen: Screen) {
  // ── Track PTM/CPTM game phase for companion intro screen ──
  const [ptmPhase, setPtmPhase] = useState<string | null>(null);

  // Listen for explicit phase changes dispatched by the game hook
  useEffect(() => {
    const handlePhaseChange = (e: Event) => {
      const { phase } = (e as CustomEvent).detail || {};
      // eslint-disable-next-line no-console
      console.log('[PTM-Phase] Event received: phase=%s, screen=%s', phase, screen);
      setPtmPhase(phase || null);
    };
    window.addEventListener('ptm-phase-changed', handlePhaseChange);
    return () => window.removeEventListener('ptm-phase-changed', handlePhaseChange);
  }, [screen]);

  // When entering a party game screen (PTM/CPTM/Medley/Battle/Competitive/RateMySong),
  // ensure 'intro' phase is set SYNCHRONOUSLY before the sync loop fires.
  // Using useLayoutEffect guarantees ptmPhase='intro' is available in the same
  // render's sync useEffect, eliminating the one-POST timing gap where
  // the companion would see ptmPhase=null.
  const isPartyGameScreen = screen === 'pass-the-mic-game'
    || screen === 'companion-singalong-game'
    || screen === 'medley-game'
    || screen === 'battle-royale-game'
    || screen === 'tournament-game'
    || screen === 'missing-words-game'
    || screen === 'blind-game'
    || screen === 'rate-my-song-game';
  // Track the last party game screen so a phase left over from a PREVIOUS
  // game (e.g. 'song-results' from RMS, which never dispatches its own phase
  // events) is reset — otherwise the companion mirror would show the generic
  // game view instead of the mode starting screen (user request item 5).
  const lastPartyGameScreenRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (isPartyGameScreen) {
      const isScreenChange = lastPartyGameScreenRef.current !== screen;
      lastPartyGameScreenRef.current = screen;
      setPtmPhase(prev => {
        // New game (screen changed): every mode starts with the starting
        // screen → always reset to 'intro' so the companion mirrors it.
        // Same screen: only fill null (don't overwrite 'countdown' etc.).
        if (isScreenChange || prev === null) {
          if (prev !== 'intro') {
            // eslint-disable-next-line no-console
            console.log('[Party-Phase] Safety net (sync): resetting to intro (was %s), screen=%s', prev, screen);
            return 'intro';
          }
          return prev;
        }
        return prev;
      });
    } else {
      lastPartyGameScreenRef.current = null;
      setPtmPhase(null);
    }
  }, [screen, isPartyGameScreen]);

  return { ptmPhase, isPartyGameScreen } as const;
}
