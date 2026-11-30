'use client';

/**
 * Desktop-side Socket.IO pitch feed (singleton).
 *
 * Owns ONE dedicated Socket.IO connection that subscribes to live companion
 * pitch pushes via 'host:pitch-subscribe'. It deliberately NEVER registers as
 * the command host ('host:register') so it can never steal command routing
 * from use-remote-control / use-global-remote-control.
 *
 * Data flow:
 *   Phone (YIN @ ~30 Hz) ──companion:pitch──► Socket.IO server
 *        └─ writes latestPitchData (same store the HTTP batch writes to —
 *           HTTP-polling consumers keep working as automatic fallback)
 *   Server ──pitch──► this feed ──► subscribers (game modes)
 *
 * Consumers subscribe via subscribePitchFeed() and treat the HTTP polling
 * they already have as a watchdog fallback: skip fetching while socket
 * frames arrive fresh (< 400 ms).
 */

import { io, Socket } from 'socket.io-client';
import { perfDiag } from '@/lib/game/perf-diagnostics';

// ─── Types ───

/** One pitch frame as pushed by a companion phone (same shape the HTTP
 *  batch_pitch handler stores in latestPitchData). */
export interface SocketPitchFrame {
  frequency: number | null;
  note: number | null;
  clarity: number;
  volume: number;
  timestamp: number;
}

/** Push event delivered to subscribers — mirrors the getpitch HTTP entry
 *  shape { clientId, code, data, profile } for easy consumer adaptation.
 *  R60: profile is the SLIM server push ({id, name, color}) — the full
 *  profile (incl. avatar data URL) is never attached to the 30 Hz frames
 *  (perf fix); consumers match by profile.id / clientId only. */
export interface SocketPitchEvent {
  clientId: string;
  code: string;
  data: SocketPitchFrame;
  profile: { id: string; name?: string; color?: string } | null;
}

/** 6.2: one ABSOLUTE BR score push from a phone (socket 'br-score' event,
 *  same shape the HTTP br_score handler relays). Consumers match by
 *  profile.id — BR player ids ARE profile ids. */
export interface SocketBrScoreEvent {
  clientId: string;
  code: string;
  data: {
    roundKey: string;
    score: number;
    hitRate: number;
    ts: number;
  };
  profile: { id: string; name?: string; color?: string } | null;
}

type PitchFeedListener = (event: SocketPitchEvent) => void;
type BrScoreListener = (event: SocketBrScoreEvent) => void;

interface PitchFeedState {
  socket: Socket;
  listeners: Set<PitchFeedListener>;
  /** Latest event per clientId (for freshness checks / catch-up reads). */
  latest: Map<string, SocketPitchEvent>;
  /** 6.2: subscribers of the phone-side BR score pushes. */
  brScoreListeners: Set<BrScoreListener>;
}

// globalThis guard: in Next.js dev mode the module can be evaluated through
// separate module graphs — the singleton must stay unique (same pattern as
// socketio-events.ts / mobile-state.ts).
const globalWithFeed = globalThis as typeof globalThis & {
  __karaokePitchFeed?: PitchFeedState;
};

/** Create (or return) the singleton feed. The socket connects lazily on the
 *  first subscribePitchFeed() call and stays alive for the app's lifetime. */
function getPitchFeed(): PitchFeedState {
  if (globalWithFeed.__karaokePitchFeed) return globalWithFeed.__karaokePitchFeed;

  const socket = io(typeof window !== 'undefined' ? window.location.origin : '', {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
  });

  const feed: PitchFeedState = {
    socket,
    listeners: new Set<PitchFeedListener>(),
    latest: new Map<string, SocketPitchEvent>(),
    brScoreListeners: new Set<BrScoreListener>(),
  };

  socket.on('connect', () => {
    // (Re-)subscribe to pitch pushes. After a reconnect the server has a new
    // socket instance without our subscription, so this must run every time.
    socket.emit('host:pitch-subscribe');
  });

  socket.on('pitch', (event: SocketPitchEvent) => {
    if (!event || typeof event.clientId !== 'string' || !event.data) return;
    // R119 — diagnostics: incoming push frames (counted in the Shift+F9
    // report — separates real push activity from any pull fallback).
    perfDiag.bump('socketPitch');
    feed.latest.set(event.clientId, event);
    for (const listener of feed.listeners) {
      try {
        listener(event);
      } catch {
        // A broken listener must never take down the feed or other listeners.
      }
    }
  });

  // 6.2: phone-side BR score pushes (absolute scores). Same listener-safety
  // pattern as the pitch events.
  socket.on('br-score', (event: SocketBrScoreEvent) => {
    if (!event || typeof event.clientId !== 'string' || !event.data) return;
    for (const listener of feed.brScoreListeners) {
      try {
        listener(event);
      } catch {
        // A broken listener must never take down the feed or other listeners.
      }
    }
  });

  globalWithFeed.__karaokePitchFeed = feed;
  return feed;
}

// ─── Public API ───

/** Subscribe to live companion pitch pushes. Returns an unsubscribe function. */
export function subscribePitchFeed(listener: PitchFeedListener): () => void {
  const feed = getPitchFeed();
  feed.listeners.add(listener);
  return () => {
    feed.listeners.delete(listener);
  };
}

/** 6.2: subscribe to live phone-side BR score pushes ('br-score' events on
 *  the same feed socket). Returns an unsubscribe function. */
export function subscribeBrScoreFeed(listener: BrScoreListener): () => void {
  const feed = getPitchFeed();
  feed.brScoreListeners.add(listener);
  return () => {
    feed.brScoreListeners.delete(listener);
  };
}

/** Latest pushed event for a clientId (null if none arrived yet). */
export function getLatestSocketPitch(clientId: string): SocketPitchEvent | null {
  return globalWithFeed.__karaokePitchFeed?.latest.get(clientId) ?? null;
}

/** Whether the pitch feed socket is currently connected. */
export function isPitchFeedConnected(): boolean {
  return globalWithFeed.__karaokePitchFeed?.socket.connected ?? false;
}
