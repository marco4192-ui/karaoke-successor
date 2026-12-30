import { useState, useCallback, useRef } from 'react';
import type { MedleyPlayer } from '../medley-types';
import { computeElimination } from '../medley-elimination';

// ===================== PARAMS =====================

export interface UseMedleyEliminationParams {
  isEliminationMode: boolean;
  playersRef: React.MutableRefObject<MedleyPlayer[]>;
  forceRender: () => void;
}

// ===================== RETURN =====================

export interface UseMedleyEliminationReturn {
  eliminationOrder: string[];
  finalFaceOff: boolean;
  eliminateLowestScorer: () => void;
  eliminationOrderRef: React.MutableRefObject<string[]>;
  resetFinalFaceOff: () => void;
  /** Reset elimination state for a fresh round (Next Round flow) */
  resetRound: () => void;
}

// ===================== HOOK =====================

/**
 * Feature #10: Elimination mode — track eliminated players, end game early.
 * Delegates the elimination decision to the pure `computeElimination` function.
 */
export function useMedleyElimination({
  isEliminationMode,
  playersRef,
  forceRender,
}: UseMedleyEliminationParams): UseMedleyEliminationReturn {
  const [eliminationOrder, setEliminationOrder] = useState<string[]>([]);
  const eliminationOrderRef = useRef<string[]>([]);
  const [finalFaceOff, setFinalFaceOff] = useState(false);

  // ── Feature #10: Eliminate lowest scorer (delegates to pure function) ──
  const eliminateLowestScorer = useCallback(() => {
    const result = computeElimination({
      isEliminationMode,
      players: playersRef.current,
    });
    if (!result.toEliminateId) return;

    const pIdx = playersRef.current.findIndex(p => p.id === result.toEliminateId);
    if (pIdx !== -1) {
      playersRef.current[pIdx] = { ...playersRef.current[pIdx], isEliminated: true };
      eliminationOrderRef.current = [...eliminationOrderRef.current, result.toEliminateId];
      setEliminationOrder([...eliminationOrderRef.current]);
    }

    forceRender();

    // Check if only 2 remain — trigger final face-off flag
    if (result.remainingCount === 2) {
      setFinalFaceOff(true);
    }
  }, [isEliminationMode, forceRender, playersRef]);

  const resetFinalFaceOff = useCallback(() => setFinalFaceOff(false), []);

  // ── Reset elimination state for a fresh round (Next Round flow — user item 6.2) ──
  // Revives all players and clears the elimination order; scores stay
  // cumulative across rounds (series standings).
  const resetRound = useCallback(() => {
    eliminationOrderRef.current = [];
    setEliminationOrder([]);
    setFinalFaceOff(false);
    // react-hooks/immutability: keine In-Place-Mutation der Player-Objekte
    // (Werte aus dem Hook-Argument playersRef) — stattdessen Slot-Replacement
    // mit frischen Objekten, exakt das etablierte Muster aus
    // eliminateLowestScorer (playersRef.current[pIdx] = { ...p, … }).
    // Verhalten identisch: alle Reader laufen über playersRef.current und
    // forceRender() forciert den Re-Render sofort danach.
    for (let i = 0; i < playersRef.current.length; i++) {
      const p = playersRef.current[i];
      if (p.isEliminated) playersRef.current[i] = { ...p, isEliminated: false };
    }
    forceRender();
  }, [playersRef, forceRender]);

  return {
    eliminationOrder,
    finalFaceOff,
    eliminateLowestScorer,
    eliminationOrderRef,
    resetFinalFaceOff,
    resetRound,
  };
}
