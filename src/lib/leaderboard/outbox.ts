/**
 * R69: Score upload outbox — offline resilience for online leaderboard
 * submissions.
 *
 * Before R69 a failed score upload (server down, flaky network) simply
 * showed an error and the score was LOST for the online board. This module
 * queues the complete submission (payload + proof inputs) in localStorage
 * and retries:
 *   - when the next game ends (the post-game processing flushes first), and
 *   - when the browser window regains focus (throttled to 60 s).
 *
 * The anti-cheat proof is REBUILT at flush time (fresh proof_ts — the
 * server's 5-minute proof window measures when the proof was generated,
 * not when the game happened; the same is true for live uploads). The
 * per-note chain inputs are stored alongside so a queued retry produces
 * the same chain root as a live submission would have.
 *
 * Flush strategy: FIFO, one entry at a time, STOP on the first failure
 * (the server is probably unreachable — hammering the remaining entries
 * would only burn the rate limit). Entries die after 5 attempts or 48 h.
 *
 * Privacy: entries are only enqueued after the user gave leaderboard
 * consent, and are removed when the online profile is deleted (GDPR).
 */

import { getItem, setItem, removeItem, StorageKeys } from '@/lib/storage';
import type {
  SubmitScorePayload,
  NoteProofEntry,
  ScoringMetaForProof,
} from './types';

/** Max queued submissions (drop-oldest at capacity). */
const MAX_ENTRIES = 20;
/** Entries older than this are dropped at the next prune (score relevance). */
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
/** Drop an entry after this many failed flush attempts. */
const MAX_ATTEMPTS = 5;
/** Cap stored per-note chain inputs per entry (matches collector generously). */
const MAX_STORED_NOTES = 2000;
/** Minimum distance between focus-triggered flushes. */
const FOCUS_FLUSH_THROTTLE_MS = 60_000;
/** Delay of the app-start flush (lets the app settle first). */
const STARTUP_FLUSH_DELAY_MS = 6_000;

/** Everything needed to rebuild + submit the score later. */
export interface OutboxEntry {
  queuedAt: number;
  attempts: number;
  /** The score payload WITHOUT the proof (rebuilt at flush time). */
  payload: Omit<SubmitScorePayload, 'proof'>;
  /** Inputs for generateProofPackage at flush time (absent → flush submits
   *  without a proof, e.g. party-scale submissions). */
  proofInputs?: {
    scoringMeta: ScoringMetaForProof;
    noteResults: NoteProofEntry[];
  };
  /** Bugfix „Scores wurden nicht online gespeichert“: Minimaldaten zur
   * (Nach-)Registrierung des Profils, falls beim Enqueue noch keine sync_code
   * vorlag (z.B. weil der Leaderboard-Server beim ersten Upload nicht
   * erreichbar war). Der Flush registriert dann selbst nach. */
  registration?: {
    name: string;
    color: string;
    country: string | null;
    showOnLeaderboard: boolean;
    showCountry: boolean;
  };
}

/**
 * Thrown by submitScore when a failed submission was queued for retry —
 * lets the UI distinguish "lost" from "will be retried".
 */
export class OfflineQueuedError extends Error {
  constructor() {
    super('Score queued for retry (offline outbox)');
    this.name = 'OfflineQueuedError';
  }
}

function readFile(): Array<OutboxEntry> {
  try {
    const raw = getItem(StorageKeys.SCORE_OUTBOX);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<{ entries: Array<OutboxEntry> }> | null;
    if (!parsed || !Array.isArray(parsed.entries)) return [];
    // Bugfix: früher wurden Einträge OHNE proofInputs beim Lesen still verworfen
    // (proofInputs ist laut Interface optional — Einreichungen ohne Proof
    // verschwanden damit sang- und klanglos aus der Queue).
    return parsed.entries.filter(e => e && e.payload);
  } catch {
    return [];
  }
}

function writeFile(entries: Array<OutboxEntry>): void {
  try {
    if (entries.length === 0) {
      removeItem(StorageKeys.SCORE_OUTBOX);
    } else {
      setItem(StorageKeys.SCORE_OUTBOX, JSON.stringify({ entries }));
    }
  } catch { /* quota errors are non-critical — drop silently */ }
}

function prune(entries: Array<OutboxEntry>): Array<OutboxEntry> {
  const now = Date.now();
  return entries.filter(e => now - e.queuedAt < MAX_AGE_MS && e.attempts < MAX_ATTEMPTS);
}

/** True when an equivalent submission is already queued. */
function isDuplicate(entries: Array<OutboxEntry>, payload: OutboxEntry['payload']): boolean {
  return entries.some(e =>
    e.payload.profile_uid === payload.profile_uid
    && e.payload.song_hash === payload.song_hash
    && e.payload.game_type === payload.game_type
    && e.payload.score === payload.score,
  );
}

/** Queue a failed submission (drop-oldest at capacity, deduplicated). */
export function enqueueScore(entry: Omit<OutboxEntry, 'queuedAt' | 'attempts'>): void {
  try {
    let entries = prune(readFile());
    if (isDuplicate(entries, entry.payload)) return;
    entries.push({
      ...entry,
      ...(entry.proofInputs ? {
        proofInputs: {
          scoringMeta: entry.proofInputs.scoringMeta,
          // Cap the stored note chain to keep localStorage usage bounded.
          noteResults: entry.proofInputs.noteResults.slice(0, MAX_STORED_NOTES),
        },
      } : {}),
      queuedAt: Date.now(),
      attempts: 0,
    });
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
    writeFile(entries);
  } catch { /* non-critical */ }
}

/** Remove every queued submission of a profile (GDPR delete / opt-out). */
export function clearScoreOutboxForProfile(profileUid: string): void {
  try {
    writeFile(readFile().filter(e => e.payload.profile_uid !== profileUid));
  } catch { /* non-critical */ }
}

/** R85: queued submission count for ONE profile — the sign-out dialog shows
 *  this before removing a profile from the device (pending party scores
 *  would be lost if we just dropped the queue). */
export function scoreOutboxSizeForProfile(profileUid: string): number {
  try {
    return prune(readFile()).filter(e => e.payload.profile_uid === profileUid).length;
  } catch {
    return 0;
  }
}

/** Current queue length (for UI/debugging). */
export function scoreOutboxSize(): number {
  return prune(readFile()).length;
}

/** Serializes flushes — a game-end flush and a focus flush must not race. */
let flushPromise: Promise<void> | null = null;

/** True when the error looks like a "profile not found" server response. */
function isProfileNotFound(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : '';
  return /HTTP 404|not found|nicht gefunden/i.test(msg);
}

/** Registration body for a queued entry — prefers the stored snapshot, falls
 * back to the LOCAL profile (by syncUid/id) so name/color/privacy stay
 * current even for entries queued without a snapshot. */
async function resolveRegistration(entry: OutboxEntry): Promise<{
  profile_uid: string;
  display_name: string;
  color: string;
  country_code: string | null;
  show_on_board: 1 | 0;
  show_country: 1 | 0;
} | null> {
  const uid = entry.payload.profile_uid;
  if (entry.registration) {
    const r = entry.registration;
    return {
      profile_uid: uid,
      display_name: r.name,
      color: r.color,
      country_code: r.country ?? null,
      show_on_board: r.showOnLeaderboard ? 1 : 0,
      show_country: r.showCountry ? 1 : 0,
    };
  }
  try {
    const { useGameStore } = await import('@/lib/game/store');
    const profile = useGameStore.getState().profiles.find(p => (p.syncUid || p.id) === uid);
    if (!profile) return null;
    return {
      profile_uid: uid,
      display_name: profile.name,
      color: profile.color,
      country_code: profile.country ?? null,
      show_on_board: profile.privacy?.showOnLeaderboard === false ? 0 : 1,
      show_country: profile.privacy?.showCountry ? 1 : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Try to flush queued submissions (FIFO, stop on first failure). The proof
 * is rebuilt with a fresh timestamp; a still-failing entry stays queued
 * with attempts+1. Resolves when the flush round settled.
 *
 * Bugfix „Scores wurden nicht online gespeichert“: Einträge ohne sync_code
 * (Registrierung war beim Enqueue unmöglich — „Leaderboard noch nicht in der
 * App geladen“) werden jetzt beim Flush NACHREGISTRIERT; dasselbe gilt für
 * 404-Antworten (Profil serverseitig verschwunden). Der frisch erhaltene
 * Code wird ins Payload übernommen UND im lokalen Profil persistiert, damit
 * künftige Uploads ihn direkt mitführen.
 */
export function flushScoreOutbox(): Promise<void> {
  if (flushPromise) return flushPromise;
  flushPromise = (async () => {
    // Fix „Scores brauchen Minuten bis sie im Online-Leaderboard auftauchen":
    // wenn ein Flush mindestens einen Score tatsächlich auf den Server
    // gebracht hat, den Session-Cache der Global-Boards verwerfen — der
    // nächste Highscore-Besuch sieht die nachgeholten Scores sofort.
    let flushedAny = false;
    const invalidateBoards = async () => {
      try {
        const { invalidateGlobalBoardCache } = await import('@/lib/leaderboard/board-cache');
        invalidateGlobalBoardCache();
      } catch { /* non-critical */ }
    };
    try {
      const [{ leaderboardService }] = await Promise.all([
        import('@/lib/api/leaderboard-service'),
      ]);

      /** Register the entry's profile server-side; returns the fresh sync
       * code (persisted to the local profile) or null when impossible. */
      const registerFor = async (entry: OutboxEntry): Promise<string | null> => {
        const body = await resolveRegistration(entry);
        if (!body) return null;
        try {
          const profile = await leaderboardService.registerProfileRaw(body);
          const code = profile?.sync_code;
          if (!code) return null;
          // Persist the code locally so future games submit directly with it.
          try {
            const { useGameStore } = await import('@/lib/game/store');
            const store = useGameStore.getState();
            const local = store.profiles.find(p => (p.syncUid || p.id) === entry.payload.profile_uid);
            if (local && local.syncCode !== code) store.updateProfile(local.id, { syncCode: code });
          } catch { /* non-critical */ }
          return code;
        } catch {
          return null;
        }
      };

      for (let i = 0; i <= MAX_ENTRIES; i++) {
        const entries = prune(readFile());
        if (entries.length === 0) return;
        const entry = entries[0];
        const rest = entries.slice(1);

        try {
          // Missing sync_code → register NOW and attach the code.
          let syncCode: string | undefined = entry.payload.sync_code || undefined;
          if (!syncCode) {
            syncCode = (await registerFor(entry)) ?? undefined;
          }

          let proof: import('./anti-cheat-proof').ScoreProofPackage | undefined;
          if (entry.proofInputs) {
            const { generateProofPackage } = await import('@/lib/leaderboard/anti-cheat-proof');
            proof = generateProofPackage({
              scoringMeta: entry.proofInputs.scoringMeta,
              noteResults: entry.proofInputs.noteResults,
              score: entry.payload.score,
              accuracy: entry.payload.accuracy,
              maxCombo: entry.payload.max_combo,
              notesHit: entry.payload.notes_hit,
              notesMissed: entry.payload.notes_missed,
              difficulty: entry.payload.difficulty,
              fingerprintVersion: entry.payload.song_hash_v2 ? 'v2' : 'v1',
            });
          }
          const payload: typeof entry.payload & { sync_code?: string } = { ...entry.payload };
          if (syncCode) payload.sync_code = syncCode;

          try {
            await leaderboardService.submitScorePayload({ ...payload, proof });
            writeFile(rest); // flushed — drop the entry
            flushedAny = true;
          } catch (submitErr) {
            // Profile vanished server-side (fresh server, deleted profile):
            // re-register once with our identity and retry this entry.
            if (isProfileNotFound(submitErr)) {
              const code = (await registerFor(entry));
              if (code) {
                await leaderboardService.submitScorePayload({ ...payload, sync_code: code, proof });
                writeFile(rest);
                flushedAny = true;
                continue;
              }
            }
            throw submitErr;
          }
        } catch {
          // Server (still) unreachable — keep the entry with attempts+1 and
          // stop this flush round; the rest would fail the same way.
          const bumped: OutboxEntry = { ...entry, attempts: entry.attempts + 1 };
          writeFile(bumped.attempts < MAX_ATTEMPTS ? [...rest, bumped] : rest);
          return;
        }
      }
      if (flushedAny) await invalidateBoards();
    } catch {
      // Dynamic import failure or storage issue — nothing we can do; the
      // entries stay queued for the next trigger.
    }
  })();
  void flushPromise.finally(() => { flushPromise = null; });
  return flushPromise;
}

// ── Focus-triggered flushing (registered once, throttled) ──────────────

if (typeof window !== 'undefined') {
  let lastFocusFlush = 0;
  let flushScheduled = false;
  window.addEventListener('focus', () => {
    const now = Date.now();
    if (now - lastFocusFlush < FOCUS_FLUSH_THROTTLE_MS || flushScheduled) return;
    lastFocusFlush = now;
    flushScheduled = true;
    // Give the app a moment to settle before firing network requests.
    window.setTimeout(() => {
      flushScheduled = false;
      void flushScoreOutbox();
    }, 3000);
  });

  // ── App-Start-Flush ──────────────────────────────────────────────────
  // Bugfix „Online-Leaderboard noch nicht in die App geladen“: Offline
  // gequeuehte Scores wurden bisher erst beim nächsten Spielende oder nach
  // einem Fenster-Fokus-Wechsel hochgeladen. Beim App-Start (Modul-Laden)
  // wird jetzt einmalig verzögert gespült — auch wenn der Nutzer danach
  // weder weiterspielt noch das Fenster wechselt.
  window.setTimeout(() => {
    void flushScoreOutbox();
  }, STARTUP_FLUSH_DELAY_MS);
}
