// POST handlers for Battle-Royale (6.2): 'br-round-notes' (desktop pushes
// the round's notes + scoring), 'br_score' (phone pushes its ABSOLUTE local
// score) and 'br-singing' (desktop pushes live singing feedback).
import { mobileEvents, EVENTS } from '@/lib/socketio-events';
import {
  mobileClients,
  mutableState,
  getLatestBrScores,
  requireAuthOrRemoteHolder,
  relayBrScoreToFeedSockets,
  type BrRoundNoteTuple,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleBrRoundNotes(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  // 6.2: the desktop pushes the CURRENT round's windowed notes + scoring
  // normalization + play anchor once per round (and per medley snippet —
  // the roundKey differs). Phones pull it via GET action=brnotes and
  // evaluate pitch locally (use-mobile-br-scoring).
  if (!requireAuthOrRemoteHolder(request, clientId)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN or hold remote control.' }, { status: 401 });
  }
  const rnPayload = payload as {
    roundKey?: unknown;
    songId?: unknown;
    notes?: unknown;
    startAudioMs?: unknown;
    roundStartClock?: unknown;
    scoring?: {
      maxPoints?: unknown;
      pointsPerMs?: unknown;
      goldenPointsPerMs?: unknown;
      tolerance?: unknown;
    };
  };
  if (typeof rnPayload.roundKey !== 'string' || !rnPayload.roundKey || rnPayload.roundKey.length > 128) {
    return Response.json({ success: false, message: 'Invalid roundKey' }, { status: 400 });
  }
  if (typeof rnPayload.songId !== 'string' || rnPayload.songId.length > 128) {
    return Response.json({ success: false, message: 'Invalid songId' }, { status: 400 });
  }
  if (!Array.isArray(rnPayload.notes) || rnPayload.notes.length > 6000) {
    return Response.json({ success: false, message: 'Invalid notes (max 6000 tuples)' }, { status: 400 });
  }
  // Validate + clamp every note tuple: [startMs, durationMs, pitch, flags?]
  const notes: BrRoundNoteTuple[] = [];
  for (const raw of rnPayload.notes) {
    if (!Array.isArray(raw) || raw.length < 3) {
      return Response.json({ success: false, message: 'Invalid note tuple' }, { status: 400 });
    }
    const [s, d, p, f] = raw as [unknown, unknown, unknown, unknown];
    if (
      typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s > 36_000_000 ||
      typeof d !== 'number' || !Number.isFinite(d) || d < 0 || d > 600_000 ||
      typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 127
    ) {
      return Response.json({ success: false, message: 'Invalid note tuple values' }, { status: 400 });
    }
    notes.push(f === 1 ? [s, d, p, 1] : [s, d, p]);
  }
  const startAudioMs = typeof rnPayload.startAudioMs === 'number' && Number.isFinite(rnPayload.startAudioMs)
    ? Math.max(0, Math.min(36_000_000, rnPayload.startAudioMs)) : 0;
  const roundStartClock = typeof rnPayload.roundStartClock === 'number' && Number.isFinite(rnPayload.roundStartClock)
    ? Math.max(0, rnPayload.roundStartClock) : Date.now();
  const sc = rnPayload.scoring ?? {};
  const clampPos = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
  // maxPoints is informational (the desktop's per-round tick pool, can
  // be thousands) — clamped to the same range as a pushed score, not
  // to the small rates below.
  const clampBig = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(10_000_000, v)) : 0;
  const scoring = {
    maxPoints: clampBig(sc.maxPoints),
    pointsPerMs: clampPos(sc.pointsPerMs),
    goldenPointsPerMs: clampPos(sc.goldenPointsPerMs) || clampPos(sc.pointsPerMs),
    tolerance: typeof sc.tolerance === 'number' && Number.isFinite(sc.tolerance)
      ? Math.max(0.5, Math.min(6, sc.tolerance)) : 1,
  };

  mutableState.brRoundNotes = {
    roundKey: rnPayload.roundKey,
    songId: rnPayload.songId,
    notes,
    startAudioMs,
    roundStartClock,
    scoring,
    updatedAt: Date.now(),
  };
  return Response.json({ success: true, stored: true, noteCount: notes.length });
}

export async function handleBrScore(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // 6.2: a phone pushes its ABSOLUTE local BR score (idempotent against
  // dropped packets — the desktop sets, not adds). Stored per clientId
  // for the brscores GET fallback AND relayed into the desktop's
  // br-score feed sockets as a push event (mirror of batch_pitch).
  const bsPayload = payload as { roundKey?: unknown; score?: unknown; hitRate?: unknown };
  if (typeof bsPayload.roundKey !== 'string' || !bsPayload.roundKey || bsPayload.roundKey.length > 128) {
    return Response.json({ success: false, message: 'Invalid roundKey' }, { status: 400 });
  }
  if (typeof bsPayload.score !== 'number' || !Number.isFinite(bsPayload.score) || bsPayload.score < 0 || bsPayload.score > 10_000_000) {
    return Response.json({ success: false, message: 'Invalid score' }, { status: 400 });
  }
  const hitRate = typeof bsPayload.hitRate === 'number' && Number.isFinite(bsPayload.hitRate)
    ? Math.max(0, Math.min(1, bsPayload.hitRate)) : 0;

  if (clientId) {
    const client = mobileClients.get(clientId);
    if (client) {
      client.lastActivity = Date.now();
      const entry = {
        profileId: client.profile ? client.profile.id : null,
        roundKey: bsPayload.roundKey as string,
        score: bsPayload.score as number,
        hitRate,
        ts: Date.now(),
      };
      getLatestBrScores().set(clientId, entry);
      // Push into the desktop's br-score feed sockets — a phone whose
      // own socket is down (HTTP fallback) still reaches the host as a
      // PUSH event; the desktop's HTTP poll stays a liveness probe.
      relayBrScoreToFeedSockets({
        clientId,
        code: client.connectionCode,
        data: { roundKey: entry.roundKey, score: entry.score, hitRate: entry.hitRate, ts: entry.ts },
        profile: client.profile
          ? { id: client.profile.id, name: client.profile.name, color: client.profile.color }
          : null,
      });
    }
  }
  return Response.json({ success: true, received: true });
}

export async function handleBrSinging(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  // Desktop pushes live Battle-Royale singing feedback (per-player
  // pitch/hit/miss monitor, ~2 Hz) → broadcast to companions.
  // Ephemeral: nothing is stored, only forwarded via Socket.IO.
  if (!requireAuthOrRemoteHolder(request, clientId)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN or hold remote control.' }, { status: 401 });
  }
  const brPayload = payload as { players?: unknown };
  // Validate + clamp: must be an array of at most 12 player entries
  // with sane scalar fields (protects the companions from bad host data).
  if (!Array.isArray(brPayload.players)) {
    return Response.json({ success: false, message: 'Invalid payload (players array expected)' }, { status: 400 });
  }
  const players = brPayload.players.slice(0, 12).map((raw) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    const clampNum = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(-1e4, Math.min(1e4, v)) : null;
    return {
      id: typeof p.id === 'string' ? p.id.slice(0, 64) : '',
      name: typeof p.name === 'string' ? p.name.slice(0, 50) : '?',
      color: typeof p.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(p.color) ? p.color : '#94a3b8',
      singing: p.singing === true,
      sungNote: clampNum(p.sungNote),
      targetNote: clampNum(p.targetNote),
      hitRate: typeof p.hitRate === 'number' && Number.isFinite(p.hitRate) ? Math.max(0, Math.min(1, p.hitRate)) : 0,
      streak: typeof p.streak === 'number' && Number.isFinite(p.streak) ? Math.max(0, Math.min(999, Math.round(p.streak))) : 0,
    };
  });
  mobileEvents.emit(EVENTS.BR_SINGING_UPDATE, { players, serverTime: Date.now() });
  return Response.json({ success: true, forwarded: players.length });
}
