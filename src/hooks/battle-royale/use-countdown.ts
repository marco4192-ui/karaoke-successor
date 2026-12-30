'use client';

/**
 * Countdown state (V3) for Battle Royale round transitions. Extracted from
 * use-battle-royale-game.ts (R4) — logic byte-identical.
 */
import { useEffect, useRef, useState } from 'react';
import type { BattleRoyaleGame } from '@/lib/game/battle-royale';

interface UseBattleRoyaleCountdownParams {
  game: BattleRoyaleGame;
  onUpdateGame: (_game: BattleRoyaleGame) => void;
  mountedRef: React.RefObject<boolean>;
}

interface UseBattleRoyaleCountdownReturn {
  countdown: number;
  /** Indirection ref that is kept in sync with the round handlers' gameRef. */
  gameRefRef: React.RefObject<{ current: BattleRoyaleGame }>;
}

export function useBattleRoyaleCountdown({ game, onUpdateGame, mountedRef }: UseBattleRoyaleCountdownParams): UseBattleRoyaleCountdownReturn {
  // ── Countdown state (V3) ───────────────────────────────────────────
  // DO-NOT-CHANGE: countdown is derived synchronously from game.status to avoid
  // a one-frame gap where game.status='countdown' but countdown=0 (from stale useState).
  // This gap caused the raw PlayingView (with pause overlay) to flash briefly during
  // round transitions before the countdown overlay could cover it.
  const targetCountdown = game.status === 'countdown' ? game.settings.countdownDuration : 0;
  const [countdown, setCountdown] = useState(targetCountdown);
  // Zielwert-Änderung direkt beim Render übernehmen (offizielles Muster statt
  // Effekt — schließt die Ein-Frame-Lücke zusätzlich komplett).
  const [syncedTarget, setSyncedTarget] = useState(targetCountdown);
  if (syncedTarget !== targetCountdown) {
    setSyncedTarget(targetCountdown);
    setCountdown(targetCountdown);
  }
  const gameRefRef = useRef<{ current: BattleRoyaleGame }>({ current: game } as { current: BattleRoyaleGame });
  // gameRef is provided by round handlers below, but we need a placeholder here

  // onUpdateGame als Latest-Ref: der 1-s-Timer soll nicht bei jeder Identitäts-
  // Änderung des Parent-Callbacks ab- und neu angemeldet werden (Timer-Reset).
  const onUpdateGameRef = useRef(onUpdateGame);
  useEffect(() => {
    onUpdateGameRef.current = onUpdateGame;
  }, [onUpdateGame]);

  useEffect(() => {
    if (countdown <= 0 || game.status !== 'countdown') return;
    const timer = setTimeout(() => {
      if (!mountedRef.current) return;
      const next = countdown - 1;
      if (next <= 0) {
        onUpdateGameRef.current({ ...gameRefRef.current.current, status: 'playing' });
      }
      setCountdown(next);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, game.status, mountedRef]);

  return { countdown, gameRefRef };
}
