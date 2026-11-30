/**
 * 6.2 — Battle Royale round-timing sync bridge (desktop → phone).
 *
 * The master gamestate sync in karaoke-app.tsx builds the companion
 * `brGameData` payload from the party STORE, which has no access to the BR
 * hook's live <audio> element. This module is the same bridge the Medley
 * Contest uses (medley-sync.ts): the BR hook (use-battle-royale-game) writes
 * a small snapshot, and the master sync embeds it into brGameData so every
 * phone can re-anchor its song position twice per second:
 *
 *   songPos = currentAudioMs + (desktopNow − currentClock)
 *
 * where desktopNow = Date.now() + clockOffset (calibrated on the phone via
 * action=servertime). roundKey/startAudioMs/roundStartClock are the round
 * anchor written once when the round's audio actually starts playing.
 *
 * Plain module-level state is fine here: like medley-sync, BOTH the writer
 * (BR hook) and the reader (master sync) live in the same client module
 * graph, and a dev hot-reload simply resets the snapshot (the next round
 * start or the 1 s updater refills it within a second).
 */

export interface BrRoundTimingSync {
  /** Unique per round AND per medley snippet: `${songId}#${roundNumber}#${startedAtMs}`. */
  roundKey: string;
  /** Audio position (ms) when playback of this round started. */
  startAudioMs: number;
  /** Date.now() (desktop clock) when playback of this round started. */
  roundStartClock: number;
  /** Latest audio element position (ms) — refreshed ~1×/s while playing. */
  currentAudioMs: number;
  /** Desktop Date.now() at the moment currentAudioMs was read. */
  currentClock: number;
}

let snapshot: BrRoundTimingSync | null = null;

/** The BR hook stores the current round's timing anchor + live position. */
export function setBrRoundTimingSync(next: BrRoundTimingSync): void {
  snapshot = next;
}

/** Master sync reads it when building brGameData (null when BR is inactive). */
export function getBrRoundTimingSync(): BrRoundTimingSync | null {
  return snapshot;
}

/** Round end / party leave / hook unmount — the phone falls back to the
 *  brnotes round anchor and stops re-anchoring. */
export function clearBrRoundTimingSync(): void {
  snapshot = null;
}
