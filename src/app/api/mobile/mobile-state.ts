import { NextRequest } from 'next/server';
import { generateCode, COMPANION_CODE_CHARS } from '@/lib/utils';
import { getClientIp } from '@/lib/rate-limiter';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { networkInterfaces } from 'os';
import { readDomainState, getLeBundle } from '@/lib/server/https-domain';
import type { MobileClient, PitchData, MobileProfile, QueueItem, RemoteControlState, MobileGameState, GameResults, SongSummary, HostProfile } from './mobile-types';

// ===================== ADMIN PIN AUTH =====================
// Configurable game PIN for protecting privileged endpoints.
// Set via environment variable GAME_PIN.
// If no PIN is configured, all requests are allowed (backward compatible).
const adminPin: string | null = process.env.GAME_PIN || null;

// ===================== HOST (DESKTOP) REQUEST DETECTION =====================
// The desktop app (Tauri webview / local browser) reaches this server via
// loopback, companion phones connect via LAN IP. server.ts strips any
// client-supplied 'x-karaoke-tcp-addr' header and injects the REAL TCP peer
// address, so this check cannot be spoofed from the network. Host requests
// are exempt from the PIN: GAME_PIN protects privileged endpoints from
// COMPANIONS, never from the host itself (R36 — previously every desktop
// push like assigncharacter/gamestate/sethostprofiles failed with GAME_PIN
// set, because nobody sends the pin header).
// Fail-closed: requests without the header (e.g. when running `next dev`
// directly without server.ts) are NOT treated as host.
const LOOPBACK_TCP_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isHostRequest(req: NextRequest): boolean {
  const tcpAddr = req.headers.get('x-karaoke-tcp-addr');
  return !!tcpAddr && LOOPBACK_TCP_ADDRS.has(tcpAddr);
}

// ===================== BRUTE-FORCE PIN PROTECTION =====================
// Tracks failed PIN attempts per IP with timestamps.
// If an IP has more than 5 failed attempts in 60 seconds,
// PIN auth is blocked for that IP for 5 minutes.
const MAX_PIN_FAILURES = 5;
const PIN_FAILURE_WINDOW_MS = 60 * 1000;      // 60 seconds
const PIN_BLOCK_DURATION_MS = 5 * 60 * 1000;   // 5 minutes

const failedPinAttempts: Map<string, number[]> = new Map();

function isIpBlocked(ip: string): boolean {
  const attempts = failedPinAttempts.get(ip);
  if (!attempts) return false;

  const now = Date.now();

  // Clean up old entries beyond block duration
  const active = attempts.filter(t => now - t < PIN_BLOCK_DURATION_MS);
  if (active.length === 0) {
    failedPinAttempts.delete(ip);
    return false;
  }
  if (active.length !== attempts.length) {
    failedPinAttempts.set(ip, active);
  }

  // Check if there are more than MAX_PIN_FAILURES in the rolling window
  const recentCount = active.filter(t => now - t < PIN_FAILURE_WINDOW_MS).length;
  return recentCount >= MAX_PIN_FAILURES;
}

function recordFailedPinAttempt(ip: string): void {
  const attempts = failedPinAttempts.get(ip) || [];
  attempts.push(Date.now());
  failedPinAttempts.set(ip, attempts);
}

function clearFailedPinAttempts(ip: string): void {
  failedPinAttempts.delete(ip);
}

/**
 * Check if a request is authorized for privileged actions.
 * Returns true if authorized, false if not.
 * - If no PIN is configured, always returns true (backward compatible).
 * - Host requests (loopback TCP peer, see isHostRequest) are always allowed.
 * - Checks for 'pin' header or 'pin' query parameter.
 * - Includes brute-force protection: blocks IPs with >5 failures in 60s for 5 minutes.
 */
export function requireAuth(req: NextRequest): boolean {
  if (!adminPin) return true; // No PIN configured → allow all
  if (isHostRequest(req)) return true; // Host machine (desktop app) → always trusted (R36)

  const ip = getClientIp(req);

  // Brute-force protection check
  if (isIpBlocked(ip)) return false;

  const headerPin = req.headers.get('pin');
  const queryPin = req.nextUrl.searchParams.get('pin');
  const providedPin = headerPin || queryPin;

  if (providedPin === adminPin) {
    clearFailedPinAttempts(ip);
    return true;
  }

  recordFailedPinAttempt(ip);
  return false;
}

/**
 * Check if a request is authorized for gamestate mutations.
 * Allows if: admin PIN is correct OR clientId holds the remote control lock.
 */
export function requireAuthOrRemoteHolder(req: NextRequest, clientId: string | undefined): boolean {
  if (requireAuth(req)) return true;
  if (!clientId) return false;
  return mutableState.remoteControlState.lockedBy === clientId;
}

// ===================== MAX CLIENTS =====================
export const MAX_CLIENTS = 50;

// ===================== BOUND CONSTANTS =====================
export const MAX_JUKEBOX_PER_CLIENT = 20;
export const MAX_TOURNAMENT_VOTES = 500;

// ===================== PERSISTENT PROFILE CLEANUP =====================
// Periodically clean up persistentProfileByIp entries older than 24 hours
let persistentProfileCleanupTimer: ReturnType<typeof setInterval> | null = null;
if (typeof globalThis !== 'undefined') {
  persistentProfileCleanupTimer = setInterval(() => {
    const now = Date.now();
    const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
    for (const [ip, entry] of persistentProfileByIp) {
      if (now - entry.storedAt > TTL_MS) {
        persistentProfileByIp.delete(ip);
      }
    }
  }, 60 * 60 * 1000); // Check every hour
  // Store for HMR cleanup
  const originals = globalThis as Record<string, unknown>;
  originals.__persistentProfileCleanup = () => {
    if (persistentProfileCleanupTimer) clearInterval(persistentProfileCleanupTimer);
  };
}

// ===================== VOTE DEDUPLICATION REGISTRY =====================
// Tracks "clientId:matchId" pairs to prevent duplicate tournament votes
export const tournamentVoteRegistry: Set<string> = new Set();

// ===================== 6.2: BR PHONE-SIDE SCORING STATE =====================

/** Note tuple pushed to phones for local BR scoring:
 *  [startMs, durationMs, midiPitch, flags] — flags bit 1 = golden note. */
export type BrRoundNoteTuple = [number, number, number, number?];

/** The CURRENT Battle-Royale round's note + timing data (6.2). Written once
 *  per round (and per medley snippet — the roundKey differs) by the desktop
 *  (POST type 'br-round-notes'), pulled by phones via GET action=brnotes. */
export interface BrRoundNotesState {
  roundKey: string;
  songId: string;
  /** Windowed notes of the current song/snippet, sorted by startMs. */
  notes: BrRoundNoteTuple[];
  /** Audio element position (ms) when playback of this round started. */
  startAudioMs: number;
  /** Date.now() (desktop clock) when playback of this round started. */
  roundStartClock: number;
  /** Scoring normalization mirroring the desktop tick pipeline. */
  scoring: {
    maxPoints: number;
    /** Points per millisecond of on-pitch singing (normal notes). */
    pointsPerMs: number;
    /** Points per millisecond for golden notes (2× pool when present). */
    goldenPointsPerMs: number;
    /** Pitch tolerance in semitones used for the phone-side hit gate. */
    tolerance: number;
  };
  updatedAt: number;
}

/** Latest ABSOLUTE BR score pushed by a phone (6.2), keyed by clientId. */
export interface BrScoreEntry {
  profileId: string | null;
  roundKey: string;
  score: number;
  hitRate: number;
  ts: number;
}


// ===================== GLOBAL STATE =====================
// Shared state for mobile clients (in-memory, resets on server restart).
//
// NOTE: Next.js dev mode (and standalone builds) load route handlers and the
// custom server (server.ts → socketio-server) through SEPARATE module graphs.
// Plain module-level state would exist once per graph — the Socket.IO server
// would push STALE state to companions while the API routes keep updating
// their own copy. Anchoring the container on globalThis guarantees ONE
// shared instance across all module graphs in the same Node.js process.

/** Mutable state container — allows importing modules to reassign properties */
function createMutableState() {
  return {
    // Game state to sync to mobile clients
    gameState: {
      currentSong: null,
      isPlaying: false,
      currentTime: 0,
      songEnded: false,
      isAdPlaying: false,
      gameMode: null,
      singalongTurn: null,
      cptmTurn: null,
      tournamentMatchId: null,
      companionScores: null,
      currentScreen: undefined,
      partyGameMode: null,
    } as MobileGameState,

    // Queue for song requests from mobile clients
    songQueue: [] as QueueItem[],

    // R39/P7: Desktop-locale Queue (zustand) — der Desktop spiegelt seine
    // lokale Warteschlange hierher (POST syncdesktopqueue), damit die
    // Companion-Queue die GESAMTE Warteschlange zeigt (wie die Haupt-App),
    // nicht nur die Handy-Wünsche. Desktop-Einträge tragen isDesktop: true
    // und werden von den Desktop-Konsumenten (queue-screen,
    // use-queue-next-song) herausgefiltert, um Doppel anzuzeigen zu vermeiden.
    desktopQueue: [] as Array<QueueItem & { isDesktop?: true }>,

    // Jukebox wishlist
    jukeboxWishlist: [] as QueueItem[],

    // Game results for social features
    lastGameResults: null as GameResults | null,

    // Remote Control State - Only ONE client can have control at a time
    remoteControlState: {
      lockedBy: null,
      lockedByName: null,
      lockedAt: null,
      pendingCommands: [],
    } as RemoteControlState,

    // Song Library - Cached songs from main app for companion clients
    songLibrary: [] as SongSummary[],

    // R33/P5/P6: Desktop settings snapshot (localStorage values + webcam
    // config) pushed inside the 2s gamestate POST. Companions read it via
    // GET action=settingssnapshot so their Settings mirror shows REAL desktop
    // values instead of hardcoded defaults.
    settingsSnapshot: null as null | {
      values: Record<string, string>;
      webcam: Record<string, unknown> | null;
      defaultDifficulty?: string;
      updatedAt: number;
    },

    // R33/P13: Mini cover thumbnails (96px JPEG data-URLs) keyed by songId.
    // Uploaded by the desktop (use-song-library-sync), served to companions
    // via GET action=songcover&songId=… as image/jpeg.
    songCovers: {} as Record<string, string>,

    // R39/P2: Server-side proxy cache for REMOTE covers (http/https from the
    // song library). The desktop's canvas thumbnail generation fails for
    // CORS-tainted remote images — the server fetches them itself (Node has
    // no CORS) and serves them same-origin to the companion app. Entries:
    // raw bytes + content-type, TTL 24 h, capped at 300 songs.
    remoteCoverCache: new Map<string, { buf: Buffer; type: string; at: number }>(),

    // R33/P10: Top-100 local highscores pushed by the desktop.
    highscores: [] as Array<Record<string, unknown>>,

    // R33/P12: Daily-Challenge snapshots per profile (slots/weekly/streak/
    // badges/level) pushed by the desktop for the companion Daily mirror.
    dailyByProfile: {} as Record<string, unknown>,

    // R33/P8: Jukebox mirror state (filters, pool, shuffle, repeat, …)
    // pushed by useJukebox on every relevant change.
    jukeboxState: null as unknown as Record<string, unknown> | null,

    // Host Profiles - Characters from main app for companion to choose from
    // (Cannot use localStorage in API route - must store in server memory)
    hostProfiles: [] as HostProfile[],

    // #10 Tournament crowd votes from companion spectators
    tournamentCrowdVotes: [] as Array<{
      clientId: string;
      profileId: string | null;
      profileName: string;
      matchId: string;
      playerSide: 1 | 2;
      timestamp: number;
    }>,

    // F19: Pending duel/duet requests — stored so the partner's companion can poll
    pendingDuelRequests: [] as Array<{
      fromClientId: string;
      fromProfileName: string;
      targetClientId: string;
      songTitle: string;
      gameMode: 'duel' | 'duet';
      timestamp: number;
    }>,

    // F4: In-game chat messages between companion and host
    // challenge field: when set, this message is a song challenge with accept button
    chatMessages: [] as Array<{
      id: string;
      from: string;
      fromName: string;
      text: string;
      timestamp: number;
      isHost: boolean;
      challenge?: {
        songId: string;
        songTitle: string;
        songArtist: string;
        challengerClientId: string;
        challengerName: string;
        // R94-4: challenger's profile id + chosen singing device — previously
        // dropped, so the duel queue item got neither the profile (P1 fell
        // back to companionCode → no profile match for pitch routing/stats)
        // nor the device (challenger always landed on the desktop mic).
        challengerProfileId?: string | null;
        challengerMicSource?: 'companion' | 'microphone';
        challengerMicId?: string;
        challengerMicName?: string;
        accepted: boolean;
        acceptedBy: string | null;
        acceptedByName: string | null;
      };
    }>,

    // Companion Playlist-Sync: Desktop speichert Playlists hier,
    // damit Companion sie lesen kann (localStorage nicht im API-Route verfuegbar)
    playlists: [] as Array<{ id: string; name: string; isSystem?: boolean }>,

    // R27: Single-writer election for 'gamestate' POSTs. Two concurrently
    // running desktop instances (e.g. app window + leftover browser tab)
    // otherwise fight over mutableState.gameState every 2 s — the companion
    // mirror view flip-flops between both screens (= cyclic remount).
    // First sender owns the feed; others get 409 while the owner is fresh
    // (posted within GAMESTATE_WRITER_TTL ms).
    gamestateWriter: {
      id: null as string | null,
      lastAt: 0,
    },

    // 6.2: BR phone-side scoring — current round notes (desktop push) and
    // the latest absolute phone scores (keyed by clientId). Both are read by
    // the brnotes/brscores GET handlers.
    brRoundNotes: null as BrRoundNotesState | null,
    latestBrScores: new Map<string, BrScoreEntry>(),
  };
}

/** R27: How long a gamestate writer stays "fresh" (owner) without posting.
 * The desktop sync loop posts every 2 s, so 5 s covers two missed beats. */
export const GAMESTATE_WRITER_TTL = 5000;

type MutableState = ReturnType<typeof createMutableState>;

/** R120: push shape relayed into the desktop's pitch-feed sockets.
 *  Identical to the Socket.IO 'pitch' event the phone's direct pushes
 *  produce — consumers cannot tell the transports apart (by design). */
export interface PitchFeedPush {
  clientId: string;
  code: string;
  data: PitchData;
  profile: Pick<MobileProfile, 'id' | 'name' | 'color'> | null;
}

interface MobileSharedState {
  mobileClients: Map<string, MobileClient>;
  connectionCodes: Map<string, string>;
  profileToClient: Map<string, string>;
  persistentProfileByIp: Map<string, { profile: MobileProfile; storedAt: number }>;
  latestPitchData: Map<string, PitchData>;
  mutableState: MutableState;
  /** R120: relay hook — registered by the Socket.IO server at boot. The HTTP
   *  pitch handlers (batch_pitch / pitch) push phone frames through it into
   *  the desktop's pitch-feed sockets, so frames that arrive over HTTP
   *  transport STILL reach the host as PUSH events. Result: the desktop's
   *  pull watchdogs become pure liveness probes — while the desktop's pitch
   *  socket is connected there is no periodic HTTP pull at all, no matter
   *  which transport the phone itself uses. */
  pitchFeedRelay: ((push: PitchFeedPush) => void) | null;
  /** 6.2: relay hook for phone-side BR scores (same pattern as
   *  pitchFeedRelay) — HTTP br_score POSTs are pushed into the desktop's
   *  br-score feed sockets as 'br-score' events. */
  brScoreFeedRelay: ((push: BrScoreFeedPush) => void) | null;
}

const globalWithShared = globalThis as typeof globalThis & {
  __karaokeMobileShared?: MobileSharedState;
  /** R52: HTTPS-Port des Standalone-Servers (Tauri-Produktion). Der
   *  standalone-server.js setzt den Wert beim Boot, sobald das Self-Signed-
   *  Zertifikat geladen und der HTTPS-Listener aktiv ist. Gleiche Prozess-
   *  Garantie wie __karaokeMobileShared: API-Routes und Socket.IO-Server
   *  teilen sich das globalThis des Serverprozesses. */
  __karaokeHttpsPort?: number;
  /** R54: Root-CA-Zertifikat (PEM) des HTTPS-Listeners. server.ts /
   *  standalone-server.js veröffentlichen die CA beim Boot — der Download-
   *  Endpunkt (/api/mobile?action=ca-cert) reicht sie an Handys weiter,
   * damit die HTTPS-Verbindung ohne Browser-Warnung nutzbar wird. */
  __karaokeCaCertPem?: string;
  /** R55: DuckDNS-Domain (echtes Let's-Encrypt-Zertifikat) oder null. */
  __karaokeHttpsDomain?: string | null;
  /** R55: Aktive Zertifikats-Quelle des HTTPS-Listeners. */
  __karaokeHttpsCertSource?: 'letsencrypt' | 'local-ca' | null;
  /** R55: Ablaufdatum des LE-Zertifikats (ISO 8601) oder null. */
  __karaokeHttpsCertExpiresAt?: string | null;
};
const shared: MobileSharedState = globalWithShared.__karaokeMobileShared ?? {
  mobileClients: new Map<string, MobileClient>(),
  connectionCodes: new Map<string, string>(),
  profileToClient: new Map<string, string>(),
  persistentProfileByIp: new Map<string, { profile: MobileProfile; storedAt: number }>(),
  latestPitchData: new Map<string, PitchData>(),
  mutableState: createMutableState(),
  pitchFeedRelay: null,
  brScoreFeedRelay: null,
};
globalWithShared.__karaokeMobileShared = shared;

/** R120: register the pitch-feed relay (called once by initSocketIO — the
 *  Socket.IO server owns the pitch-feed sockets and knows how to emit). */
export function setPitchFeedRelay(relay: ((push: PitchFeedPush) => void) | null): void {
  shared.pitchFeedRelay = relay;
}

/** R120: push one phone frame into the desktop's pitch-feed sockets. No-op
 *  until the Socket.IO server registered its relay (e.g. during the very
 *  first boot ticks) — the HTTP store keeps the frame as before. */
export function relayPitchToFeedSockets(push: PitchFeedPush): void {
  try {
    shared.pitchFeedRelay?.(push);
  } catch {
    // A broken pitch-feed socket must never break the HTTP handler.
  }
}

/** 6.2: push shape relayed into the desktop's br-score feed sockets —
 *  identical to the Socket.IO 'br-score' event the phone's direct pushes
 *  produce (mirrors PitchFeedPush). */
export interface BrScoreFeedPush {
  clientId: string;
  code: string;
  data: {
    roundKey: string;
    score: number;
    hitRate: number;
    ts: number;
  };
  profile: Pick<MobileProfile, 'id' | 'name' | 'color'> | null;
}

/** 6.2: register the br-score relay (called once by initSocketIO). */
export function setBrScoreRelay(relay: ((push: BrScoreFeedPush) => void) | null): void {
  shared.brScoreFeedRelay = relay;
}

/** 6.2: push one phone BR score into the desktop's br-score feed sockets. */
export function relayBrScoreToFeedSockets(push: BrScoreFeedPush): void {
  try {
    shared.brScoreFeedRelay?.(push);
  } catch {
    // A broken feed socket must never break the HTTP handler.
  }
}

/** 6.2: latest BR score map with HMR self-heal — the shared mutableState
 *  container can predate a hot reload that added the key, so lazily (re)create
 *  it (same pattern as the gamestateWriter `??=` self-heal). */
export function getLatestBrScores(): Map<string, BrScoreEntry> {
  if (!mutableState.latestBrScores) {
    mutableState.latestBrScores = new Map<string, BrScoreEntry>();
  }
  return mutableState.latestBrScores;
}

/**
 * R52: HTTPS-Port für die Companion-Verbindung (Produktions-Build mit
 * Self-Signed-Zertifikat) oder null im Dev-/Plain-HTTP-Betrieb.
 *
 * Hintergrund: getUserMedia (Handy-Mikrofon für „Companion als Mic") ist in
 * Browsern auf unsicheren Ursprüngen BLOCKIERT — http://<LAN-IP>:3000 vom
 * Handy aus ist immer insecure (nur localhost gilt als sicher). Der
 * Standalone-Server öffnet daher zusätzlich einen HTTPS-Listener (Default
 * 3443); die QR-/Verbindungs-URLs bauen darauf auf, damit das Mikrofon auf
 * dem Handy überhaupt freigegeben werden kann.
 */
export function getHttpsPort(): number | null {
  const p = globalWithShared.__karaokeHttpsPort;
  return typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 65536 ? p : null;
}

/**
 * R54: Root-CA-Zertifikat (PEM) für den einmaligen Download auf Handys.
 *
 * Nach der Installation der CA (Android: Zertifikat installieren; iOS:
 * Profil + Vertrauens-Einstellung) vertraut der Browser der HTTPS-Verbindung
 * des Karaoke-Servers dauerhaft — die Zertifikats-Warnung beim ersten
 * Aufruf bleibt komplett aus, auch nach IP-Wechseln (der Leaf wird dann nur
 * von derselben CA neu signiert). Fallback: direkter Platten-Zugriff, falls
 * der Server-Bootstrap das globalThis noch nicht gesetzt hat.
 */
export function getCaCertPem(): string | null {
  const pem = globalWithShared.__karaokeCaCertPem;
  if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) return pem;
  try {
    const dir = process.env.KARAOKE_CERTS_DIR || join(process.cwd(), 'certs');
    const p = join(dir, 'ca-cert.pem');
    if (existsSync(p)) {
      const fromDisk = readFileSync(p, 'utf8');
      if (fromDisk.includes('BEGIN CERTIFICATE')) return fromDisk;
    }
  } catch {
    // Platten-Fallback nicht möglich (untypisch) → null
  }
  return null;
}

// ===================== R55: DUCKDNS / LET'S-ENCRYPT-STATUS =====================

export interface HttpsDomainInfo {
  /** Konfigurierte DuckDNS-Domain (z. B. mein-karaoke.duckdns.org) oder null. */
  httpsDomain: string | null;
  /** Aktive Zertifikats-Quelle des HTTPS-Listeners ('letsencrypt' = echt,
   *  'local-ca' = R54-Rückfallebene, null = kein HTTPS-Listener). */
  httpsCertSource: 'letsencrypt' | 'local-ca' | null;
  /** Ablaufdatum des LE-Zertifikats (ISO 8601) oder null. */
  httpsCertExpiresAt: string | null;
}

/**
 * R55: HTTPS-Domain/Zertifikats-Info für die status-API.
 * Primär die globalThis-Globals (server.ts/standalone-server setzen sie beim
 * Boot und bei jedem Zertifikats-Wechsel); Fallback: direkt vom Modul lesen
 * (Dev ohne Custom-Server — dann liefert der Disk-State trotzdem die Wahrheit,
 * der Listener läuft in dem Fall ohnehin nicht in diesem Prozess).
 */
export function getHttpsDomainInfo(): HttpsDomainInfo {
  const source = globalWithShared.__karaokeHttpsCertSource ?? null;
  const domainGlobal = globalWithShared.__karaokeHttpsDomain;
  if (source !== null || typeof domainGlobal === 'string') {
    return {
      httpsDomain: typeof domainGlobal === 'string' && domainGlobal ? domainGlobal : null,
      httpsCertSource: source,
      httpsCertExpiresAt: globalWithShared.__karaokeHttpsCertExpiresAt ?? null,
    };
  }
  // Fallback: Disk-State (setzt keine 'local-ca'-Aussage über den Listener —
  // nur die Domain-Infos, wenn LE aktiv ist).
  try {
    const state = readDomainState();
    const bundle = getLeBundle();
    if (state && bundle) {
      return {
        httpsDomain: state.domain,
        httpsCertSource: 'letsencrypt',
        httpsCertExpiresAt: bundle.expiresAt,
      };
    }
  } catch { /* Disk-Status unlesbar — null-Infos sind harmlos */ }
  return { httpsDomain: null, httpsCertSource: null, httpsCertExpiresAt: null };
}

/**
 * R110 (user point 2): the server's OWN LAN IPv4 addresses (all non-internal
 * interfaces). Exposed via the `status` action so QR-code clients can
 * cross-check the locally detected IP (Tauri UDP route trick / WebRTC can
 * return a VPN or virtual-adapter address that phones cannot reach — the
 * classic "QR links to a dead address" report). Computing this on the server
 * side reflects exactly what the HTTP/HTTPS listeners are bound to.
 */
export function getServerLanIps(): string[] {
  try {
    const out: string[] = [];
    for (const nets of Object.values(networkInterfaces())) {
      if (!nets) continue;
      for (const net of nets) {
        if (net.family === 'IPv4' && !net.internal) out.push(net.address);
      }
    }
    // Prefer classic private ranges first (192.168., 10., 172.16-31.) —
    // these are the addresses phones can actually dial in a home network.
    const isPrivate = (ip: string) =>
      ip.startsWith('192.168.') || ip.startsWith('10.') ||
      (/^172\.(1[6-9]|2\d|3[01])\./.test(ip));
    return [...out.filter(isPrivate), ...out.filter(ip => !isPrivate(ip))];
  } catch {
    return [];
  }
}

export const mobileClients: Map<string, MobileClient> = shared.mobileClients;
export const connectionCodes: Map<string, string> = shared.connectionCodes; // code -> clientId
export const profileToClient: Map<string, string> = shared.profileToClient; // profileId -> clientId (for duplicate detection)

// Persistent profile by IP — survives client cleanup so profiles can be restored
// after long standby periods where the server cleaned up the client session.
// Keyed by IP, stores the last known profile for each IP address.
export const persistentProfileByIp: Map<string, { profile: MobileProfile; storedAt: number }> = shared.persistentProfileByIp;

// Latest pitch data from all clients (for PC to poll)
export const latestPitchData: Map<string, PitchData> = shared.latestPitchData;

// Shared mutable state — one instance across API routes + Socket.IO server
export const mutableState: MutableState = shared.mutableState;

export function generateConnectionCode(): string {
  return generateCode(4, COMPANION_CODE_CHARS);
}

export function getUniqueConnectionCode(): string {
  let code = generateConnectionCode();
  let attempts = 0;
  while (connectionCodes.has(code) && attempts < 100) {
    code = generateConnectionCode();
    attempts++;
  }
  return code;
}

// ===================== CLIENT REGISTRATION =====================
/**
 * Register a new mobile client with connection limit enforcement.
 * Returns an error string if the limit is reached, or null on success.
 */
export function registerClient(clientId: string, client: MobileClient): string | null {
  if (mobileClients.size >= MAX_CLIENTS) {
    return `Maximum client limit (${MAX_CLIENTS}) reached. Try again later.`;
  }
  mobileClients.set(clientId, client);
  return null;
}

// ===================== CLIENT CLEANUP =====================
// Single source of truth for removing a client from all state stores.
// Fixes: missing profileToClient.delete, missing remoteControlState reset,
// missing songQueue purge that were inconsistent across 5 call sites.
export interface RemoveClientOptions {
  purgeQueue?: boolean;       // remove their songs from songQueue
  persistProfile?: boolean;   // save profile to persistentProfileByIp (for inactive cleanup)
}

export function removeClient(
  clientId: string,
  options: RemoveClientOptions = {}
): MobileClient | null {
  const client = mobileClients.get(clientId);
  if (!client) return null;

  // Persist profile before cleanup (for inactive timeout)
  if (options.persistProfile && client.profile && client.clientIp) {
    persistentProfileByIp.set(client.clientIp, { profile: client.profile, storedAt: Date.now() });
  }

  // Remove from all index maps
  connectionCodes.delete(client.connectionCode);
  if (client.profile) {
    profileToClient.delete(client.profile.id);
  }
  mobileClients.delete(clientId);
  latestPitchData.delete(clientId);

  // Release remote control if this client held it
  if (mutableState.remoteControlState.lockedBy === clientId) {
    mutableState.remoteControlState = { lockedBy: null, lockedByName: null, lockedAt: null, pendingCommands: [] };
  }

  // Optionally purge queue
  if (options.purgeQueue) {
    mutableState.songQueue = mutableState.songQueue.filter(q => q.companionCode !== client.connectionCode);
  }

  return client;
}

// Purge completed queue items older than 10 minutes to prevent memory bloat
export function purgeCompletedQueueItems(): void {
  const now = Date.now();
  const COMPLETED_TTL_MS = 10 * 60 * 1000; // 10 minutes
  mutableState.songQueue = mutableState.songQueue.filter(item => {
    if (item.status !== 'completed') return true;
    // Remove completed items that are older than the TTL (using addedAt as age reference)
    return (now - item.addedAt) < COMPLETED_TTL_MS;
  });
}

// Clean up inactive clients (older than 5 minutes without activity)
// Also purges old completed queue items and prunes tournament crowd votes.
export function cleanupInactiveClients() {
  const now = Date.now();
  const timeout = 5 * 60 * 1000; // 5 minutes

  const inactiveIds: string[] = [];
  mobileClients.forEach((client, clientId) => {
    if (now - client.lastActivity > timeout) {
      inactiveIds.push(clientId);
    }
  });
  // Remove outside the forEach to avoid modifying Map during iteration
  for (const id of inactiveIds) {
    removeClient(id, { persistProfile: true, purgeQueue: true });
  }

  // Periodic purge of completed queue items
  purgeCompletedQueueItems();

  // Prune tournament crowd votes to keep only the last MAX_TOURNAMENT_VOTES entries
  if (mutableState.tournamentCrowdVotes.length > MAX_TOURNAMENT_VOTES) {
    mutableState.tournamentCrowdVotes = mutableState.tournamentCrowdVotes.slice(-MAX_TOURNAMENT_VOTES);
  }

  // Purge jukebox wishlist completed items older than 10 minutes
  mutableState.jukeboxWishlist = mutableState.jukeboxWishlist.filter(item => {
    if (item.status !== 'completed') return true;
    return (now - item.addedAt) < (10 * 60 * 1000);
  });

  // Clean up stale failed PIN attempts
  const staleNow = Date.now();
  for (const [ip, attempts] of failedPinAttempts) {
    if (attempts.every(t => staleNow - t > PIN_BLOCK_DURATION_MS)) {
      failedPinAttempts.delete(ip);
    }
  }
}

// ===================== HELPER =====================
export function getQueueByCompanion(): Record<string, QueueItem[]> {
  const result: Record<string, QueueItem[]> = {};
  mutableState.songQueue.forEach(item => {
    if (!result[item.companionCode]) {
      result[item.companionCode] = [];
    }
    if (item.status !== 'completed') {
      result[item.companionCode].push(item);
    }
  });
  return result;
}

// Reset all state (used by clearall action)
export function resetAllState() {
  mobileClients.clear();
  connectionCodes.clear();
  profileToClient.clear();
  persistentProfileByIp.clear();
  latestPitchData.clear();
  tournamentVoteRegistry.clear();
  mutableState.songQueue = [];
  mutableState.jukeboxWishlist = [];
  mutableState.gameState = {
    currentSong: null,
    isPlaying: false,
    currentTime: 0,
    songEnded: false,
    isAdPlaying: false,
    gameMode: null,
    singalongTurn: null,
    cptmTurn: null,
    tournamentMatchId: null,
    companionScores: null,
    currentScreen: undefined,
    partyGameMode: null,
  };
  // Reset remote control state
  mutableState.remoteControlState = {
    lockedBy: null,
    lockedByName: null,
    lockedAt: null,
    pendingCommands: [],
  };
  // Clear tournament crowd votes
  mutableState.tournamentCrowdVotes = [];
  // Clear pending duel requests
  mutableState.pendingDuelRequests = [];
  // Clear chat messages
  mutableState.chatMessages = [];
}
