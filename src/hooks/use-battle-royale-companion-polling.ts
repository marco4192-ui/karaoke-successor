'use client';

import { useRef, useEffect, useMemo } from 'react';
import { BattleRoyaleGame, BattleRoyalePlayer } from '@/lib/game/battle-royale';
import { subscribePitchFeed, isPitchFeedConnected } from '@/lib/socketio/socketio-pitch-feed';

interface CompanionPitchEntry {
  note: number | null;
  frequency: number | null;
  accuracy: number;
  /** Timestamp when this pitch was last updated from the companion API */
  lastUpdated: number;
}

interface UseBattleRoyaleCompanionPollingParams {
  gameStatus: BattleRoyaleGame['status'];
  players: BattleRoyalePlayer[];
}

interface UseBattleRoyaleCompanionPollingReturn {
  companionPitchCacheRef: React.RefObject<Map<string, CompanionPitchEntry>>;
}

/** Maximum age (ms) before a cached pitch is considered stale and evicted. */
const STALE_PITCH_MS = 1000; // 5 poll cycles at 200ms interval

/** R120: liveness probe cadence while the desktop's pitch-feed socket is
 *  connected. With the server-side relay (batch_pitch frames are pushed
 *  into the pitch feed too), a connected socket means every phone frame —
 *  regardless of the phone's own transport — arrives as a push event. The
 *  HTTP poll is then just a safety-net probe: one fetch per 2 s instead of
 *  the old fixed 5 Hz pull ("Pull-Logik entfernen", user report). */
const BR_PROBE_MS = 2000;

/**
 * Polls companion app pitch data during gameplay.
 * Companion apps detect pitch on-device and submit via /api/mobile (type
 * 'pitch' / 'batch_pitch'). We poll their results here and cache them for the
 * scoring game loop.
 *
 * Item 8.1 FIX: the getpitch response entries are shaped
 * `{ clientId, code, data: PitchData, profile }` (same as CPTM's
 * useCompanionPitchPolling). The old implementation read `entry.note`
 * (undefined — note is nested in `entry.data`) and keyed the cache by
 * connection code, so companion pitch NEVER reached BR scoring. The cache is
 * now keyed by PROFILE ID — BR player ids are profile ids in both entry
 * paths (unified party setup + standalone BR setup), so the scoring loop can
 * simply look up `cache.get(player.id)`.
 *
 * Polls at 200ms interval (5 polls/sec) — sufficient since scoring only
 * evaluates every 100ms (TICK_INTERVAL). Uses AbortController to cancel
 * in-flight requests on cleanup.
 *
 * Cached pitches have a 1-second grace period before eviction to tolerate
 * occasional missed poll cycles from companions with slower connections.
 */
export function useBattleRoyaleCompanionPolling({
  gameStatus,
  players,
}: UseBattleRoyaleCompanionPollingParams): UseBattleRoyaleCompanionPollingReturn {
  const companionPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const companionPitchCacheRef = useRef<Map<string, CompanionPitchEntry>>(new Map());
  const playersRef = useRef(players);
  useEffect(() => { playersRef.current = players; }, [players]);

  // Fix 18: number of ACTIVE (non-eliminated) companion players. Used as an
  // effect dependency below so polling stops/restarts when the active set
  // changes (eliminations mid-run) instead of only reacting to gameStatus.
  const activeCompanionCount = useMemo(
    () => players.filter(p => p.playerType === 'companion' && !p.eliminated).length,
    [players],
  );

  useEffect(() => {
    // Clear stale cache when game status changes
    companionPitchCacheRef.current.clear();

    if (gameStatus !== 'playing') {
      if (companionPollRef.current) {
        clearInterval(companionPollRef.current);
        companionPollRef.current = null;
      }
      return;
    }

    if (activeCompanionCount === 0) return;

    let abortController: AbortController | null = null;

    // ── Socket.IO pitch feed (preferred): instant per-profile pushes ──
    // Updates the same cache the HTTP poll fills, honoring Fix 18 (only
    // ACTIVE, non-eliminated players get cached). The poll below remains as
    // fallback watchdog + stale eviction — fetching is skipped while socket
    // frames arrive fresh (< 400 ms).
    let lastSocketPitchAt = 0;
    let lastProbeAt = 0;
    const unsubPitchFeed = subscribePitchFeed((event) => {
      const profileId = event.profile?.id;
      const d = event.data;
      if (!profileId || !d) return;

      // Fix 18 parity: re-filter active companions at event time
      const activeCompanionIds = new Set(
        playersRef.current
          .filter(p => p.playerType === 'companion' && !p.eliminated)
          .map(p => p.id),
      );
      if (!activeCompanionIds.has(profileId)) return;

      lastSocketPitchAt = Date.now();
      companionPitchCacheRef.current.set(profileId, {
        note: d.note ?? null,
        frequency: d.frequency ?? null,
        accuracy: 0,
        lastUpdated: Date.now(),
      });
    });

    // R120: stale eviction must run on EVERY tick (200 ms) independent of
    // whether this tick fetches — a probe-paced tick still has to evict
    // entries that went silent as fast as the old fixed poll did.
    const evictStale = () => {
      const now = Date.now();
      const activeCompanionIds = new Set(
        playersRef.current
          .filter(p => p.playerType === 'companion' && !p.eliminated)
          .map(p => p.id),
      );
      for (const [cachedId, cachedEntry] of companionPitchCacheRef.current.entries()) {
        if (
          !activeCompanionIds.has(cachedId) ||
          (now - cachedEntry.lastUpdated) > STALE_PITCH_MS
        ) {
          companionPitchCacheRef.current.delete(cachedId);
        }
      }
    };

    const pollCompanionPitch = async () => {
      // Watchdog: skip the HTTP fetch while the socket feed is fresh
      if (Date.now() - lastSocketPitchAt < 400) {
        evictStale();
        return;
      }
      // R120: socket connected → liveness PROBE cadence (relay delivers the
      // data as pushes; the fetch only proves the feed still works). Socket
      // down → the 200 ms fallback pull is the only data path.
      if (isPitchFeedConnected()) {
        const now = Date.now();
        if (now - lastProbeAt < BR_PROBE_MS) {
          evictStale();
          return;
        }
        lastProbeAt = now;
      }
      // Cancel any in-flight request
      if (abortController) abortController.abort();
      abortController = new AbortController();

      // Fix 18: re-filter the active (non-eliminated) companion players on
      // EVERY poll iteration (reads the current players from the ref) so
      // eliminated players' phones are no longer polled/cached mid-run.
      const activeCompanionIds = new Set(
        playersRef.current
          .filter(p => p.playerType === 'companion' && !p.eliminated)
          .map(p => p.id),
      );
      if (activeCompanionIds.size === 0) return;

      try {
        const res = await fetch('/api/mobile?action=getpitch', {
          signal: abortController.signal,
        });
        if (!res.ok) return;
        const data = await res.json();

        // data is expected to be { success: true, pitches: [...] } — extract the pitches array
        const pitchEntries = Array.isArray(data?.pitches) ? data.pitches : [];

        const now = Date.now();

        // Build the set of active profile ids from the response.
        // Each entry: { clientId, code, data: PitchData, profile: MobileProfile | null }
        const activeProfileIds = new Set<string>();
        for (const entry of pitchEntries) {
          const profileId: string | undefined = entry?.profile?.id;
          const pitchData = entry?.data;
          if (!profileId || !pitchData) continue;

          activeProfileIds.add(profileId);
          // Fix 18: only cache pitches for ACTIVE (non-eliminated) players —
          // eliminated companions keep streaming on their phones, but their
          // pitch no longer updates the scoring cache.
          if (!activeCompanionIds.has(profileId)) continue;

          companionPitchCacheRef.current.set(profileId, {
            note: pitchData.note ?? null,
            frequency: pitchData.frequency ?? null,
            accuracy: pitchData.accuracy || 0,
            lastUpdated: now,
          });
        }

        // R120: stale eviction (every tick — see evictStale). Entries that
        // were just refreshed by this response carry lastUpdated = now and
        // survive; everything else older than the grace period is evicted.
        evictStale();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // Silently ignore polling errors (companion API may not be available)
      }
    };

    // Poll every 200ms (fetches are probe-gated while the socket is up —
    // see pollCompanionPitch — and run at full 200 ms only when the desktop
    // socket is down, where the pull is the only data path)
    pollCompanionPitch();
    companionPollRef.current = setInterval(pollCompanionPitch, 200);

    return () => {
      unsubPitchFeed();
      if (companionPollRef.current) {
        clearInterval(companionPollRef.current);
        companionPollRef.current = null;
      }
      if (abortController) abortController.abort();
    };
  }, [gameStatus, activeCompanionCount]);

  return { companionPitchCacheRef };
}
