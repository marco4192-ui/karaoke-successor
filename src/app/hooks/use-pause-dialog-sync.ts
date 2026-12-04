'use client';

// Pause-dialog sync cluster — extracted verbatim from src/app/karaoke-app.tsx
// (R131 / Task A3). The block consisted of:
//   1. the local activeDialog mirror state synced from party.pauseDialogAction,
//   2. the Item-13 effect (push dialog changes to companions IMMEDIATELY), and
//   3. the Item-14 effect (clear a stale 'party-leave' once the party is over).
// The hook is called at exactly the position where the useState/effect block
// sat in the component body, so the global hook-call order (and with it the
// effect execution order) is unchanged: mirror → push → clear run in the same
// relative order as before, before the autoPlayNext reset effect that follows
// in karaoke-app.
//
// Ordering semantics (why this extraction is safe):
// - The mirror effect only writes the local activeDialog leaf state that the
//   JSX dialogs read; nothing else depends on its position.
// - The push effect reads syncScreenRef via a ref (assigned later by
//   useCompanionScreenSync) — ref reads are position-independent.
// - The clear effect calls the zustand action; in the same commit both the
//   push and the clear effect see the SAME closure value of
//   pauseDialogAction, so swapping their relative order produces identical
//   observable behavior (push happens for the old value, the store update
//   triggers a re-render, the push effect then runs again for null).

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { PartyStore, PauseDialogAction } from '@/lib/game/party-store';

export function usePauseDialogSync(params: {
  party: PartyStore;
  /** Direct party-active computation (Bug 12) — NOT the navigation guard's latched flag */
  isPartyActiveDirect: boolean;
  /** Ref to the 2s companion sync function (assigned by useCompanionScreenSync) */
  syncScreenRef: RefObject<(() => Promise<void>) | null>;
}): { activeDialog: PauseDialogAction } {
  const { party, isPartyActiveDirect, syncScreenRef } = params;

  // ── Pause / Leave dialog state (driven by party store) ──
  const [activeDialog, setActiveDialog] = useState<PauseDialogAction>(null);

  useEffect(() => {
    setActiveDialog(party.pauseDialogAction);
  }, [party.pauseDialogAction]);

  // ── Item 13: push dialog changes to companions IMMEDIATELY ──
  // The 2s sync interval is too slow and can miss short open/close windows:
  // whenever the leave/pause dialog opens or closes on the desktop, fire an
  // out-of-band gamestate push (HTTP + Socket.IO broadcast, includes
  // desktopDialog) plus the dedicated desktop-dialog Socket.IO event so the
  // (controlling) companion mirrors the dialog instantly. Only fires on
  // actual value changes — no request spam.
  const pauseDialogAction = party.pauseDialogAction;
  const prevDialogActionRef = useRef<PauseDialogAction>(pauseDialogAction);
  useEffect(() => {
    const prev = prevDialogActionRef.current;
    prevDialogActionRef.current = pauseDialogAction;
    if (prev === pauseDialogAction) return; // only actual changes
    // 'song-end-early' is a desktop-internal CPTM signal — not mirrored.
    const isMirrored = (a: PauseDialogAction) => a === 'party-leave' || a === 'song-pause';
    if (!isMirrored(prev) && !isMirrored(pauseDialogAction)) return;
    // Dedicated instant Socket.IO channel (companion 'desktop-dialog' event)
    window.dispatchEvent(new CustomEvent('desktop-dialog-change', {
      detail: { dialog: pauseDialogAction },
    }));
    // Full gamestate push (reads fresh state internally — safe to re-call)
    void syncScreenRef.current?.();
  }, [pauseDialogAction, syncScreenRef]);

  // ── Item 14: never keep the leave dialog once the party mode is over ──
  // A stale pauseDialogAction='party-leave' (e.g. resetPartyState was blocked
  // by the medley/CPTM safety net) would re-open the leave dialog and push it
  // to companions although the party is no longer active. Clear it instead.
  // Bug 12: uses the DIRECT party-active check (not the navigation guard's
  // latched flag) so the dialog can never be dropped while a party game is
  // still genuinely active.
  useEffect(() => {
    if (!isPartyActiveDirect && party.pauseDialogAction === 'party-leave') {
      party.setPauseDialogAction(null);
    }
  }, [isPartyActiveDirect, party.pauseDialogAction, party.setPauseDialogAction]);

  return { activeDialog };
}
