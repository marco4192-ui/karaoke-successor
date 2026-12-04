// POST handlers for desktop-driven state sync: 'gamestate' (2s game feed
// with single-writer election) and 'settingssnapshot' (push-on-change
// settings mirror).
import { mobileEvents, EVENTS } from '@/lib/socketio-events';
import {
  mobileClients,
  latestPitchData,
  mutableState,
  tournamentVoteRegistry,
  GAMESTATE_WRITER_TTL,
  requireAuthOrRemoteHolder,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleGamestate(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId, senderId } = ctx;
  // PC updates game state for mobile clients to see
  // Auth: require admin PIN or current remote control holder
  if (!requireAuthOrRemoteHolder(request, clientId)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN or hold remote control.' }, { status: 401 });
  }

  // R27: Single-writer election — while another desktop instance is
  // actively posting gamestate (fresh within TTL), reject this writer
  // with 409 instead of letting both instances overwrite each other
  // every 2 s (which made companion mirror views remount cyclically).
  // The losing desktop pauses its sync loop and shows a toast.
  // Posts without a senderId (stale pre-R27 desktop tabs) map to the
  // shared 'legacy' identity so they also participate — a legacy tab
  // then competes with (and defers to / owns against) new instances
  // instead of silently corrupting the feed for everyone.
  // NOTE: `??=` self-heals dev hot-reloads — the shared mutableState
  // container survives module reloads and may predate this key.
  const writer = (mutableState.gamestateWriter ??= { id: null, lastAt: 0 });
  const effectiveSenderId = typeof senderId === 'string' && senderId ? senderId : 'legacy';
  const writerFresh = writer.id !== null && Date.now() - writer.lastAt < GAMESTATE_WRITER_TTL;
  if (writerFresh && writer.id !== effectiveSenderId) {
    return Response.json(
      { success: false, conflict: true, message: 'Another desktop window is currently syncing gamestate.' },
      { status: 409 },
    );
  }
  writer.id = effectiveSenderId;
  writer.lastAt = Date.now();

  const gsPayload = payload as typeof mutableState.gameState;
  const rawPayload = payload as Record<string, unknown>;
  // Clear tournament vote dedup when matchId changes
  if (gsPayload.tournamentMatchId !== mutableState.gameState.tournamentMatchId) {
    tournamentVoteRegistry.clear();
  }

  // R60 — FLASH-FIX (Server-Seite): `currentScreen: null` darf den
  // zuletzt bekannten Screen NIEMALS löschen. Per-Hook-Syncs posten
  // historisch null (statt den Key wegzulassen), während der Master-
  // Sync den echten Screen postet — der Merge ließ das null über-
  // schreiben und nicht-steuernde Companions flackerten alle 2s
  // zwischen Spiel-Mirror und Menü. Ein null/undefined wird hier
  // entfernt (= Schlüssel bleibt unangetastet); nur ein echter
  // String-Wert überschreibt.
  if (rawPayload.currentScreen === null || rawPayload.currentScreen === undefined) {
    delete rawPayload.currentScreen;
  }

  // R33/P5/P6 (BACKWARD COMPAT): Older desktop builds embedded a settings
  // snapshot (localStorage values + webcam config + default difficulty)
  // in their 2s gamestate POST. Extract it BEFORE merging (it is NOT
  // part of MobileGameState) so the companion Settings mirror can read
  // real desktop values via GET action=settingssnapshot. Current
  // desktops use the dedicated POST type:'settingssnapshot' push-on-
  // change instead — this path only serves stale tabs.
  if (rawPayload.settingsSnapshot && typeof rawPayload.settingsSnapshot === 'object') {
    const snap = rawPayload.settingsSnapshot as {
      values?: Record<string, string>;
      webcam?: Record<string, unknown> | null;
      defaultDifficulty?: string;
    };
    mutableState.settingsSnapshot = {
      values: snap.values && typeof snap.values === 'object' ? snap.values : {},
      webcam: snap.webcam ?? null,
      defaultDifficulty: snap.defaultDifficulty,
      updatedAt: Date.now(),
    };
    // Do NOT leak the snapshot into the companion gamestate
    delete rawPayload.settingsSnapshot;
  }

  mutableState.gameState = { ...mutableState.gameState, ...gsPayload };

  // Notify Socket.IO server to push gamestate to all companions
  mobileEvents.emit(EVENTS.GAMESTATE_UPDATE, {
    gameState: {
      ...mutableState.gameState,
      queueLength: mutableState.songQueue.filter(q => q.status === 'pending').length,
    },
  });

  // If song ended, notify all clients and clear pitch data
  if (gsPayload.songEnded) {
    latestPitchData.clear();
    mobileClients.forEach((client) => {
      client.pitchData = null;
    });
  }

  return Response.json({ success: true, updated: true });
}

// R33/P16+: Desktop pushes the settings snapshot ON CHANGE only (no
// more 2s gamestate embedding — that wasted ~1 KB+ every 2 s without
// any change). Stored for GET action=settingssnapshot pulls and, when
// actually changed, broadcast to all connected companions via
// Socket.IO so open Settings mirrors update instantly.
export async function handleSettingsSnapshot(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  if (!requireAuthOrRemoteHolder(request, clientId)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN or hold remote control.' }, { status: 401 });
  }
  const snapPayload = (payload as { snapshot?: Record<string, unknown> }).snapshot;
  if (!snapPayload || typeof snapPayload !== 'object') {
    return Response.json({ success: false, message: 'Invalid settings snapshot payload' }, { status: 400 });
  }
  const values = (snapPayload.values && typeof snapPayload.values === 'object')
    ? snapPayload.values as Record<string, string>
    : {};
  const webcam = (snapPayload.webcam && typeof snapPayload.webcam === 'object')
    ? snapPayload.webcam as Record<string, unknown>
    : null;
  const defaultDifficulty = typeof snapPayload.defaultDifficulty === 'string'
    ? snapPayload.defaultDifficulty
    : undefined;

  // Change detection — only broadcast when the snapshot actually
  // differs (keep-alive re-pushes from the desktop don't spam companions).
  const prev = mutableState.settingsSnapshot;
  const keyOf = (v: Record<string, string> | undefined, w: Record<string, unknown> | null | undefined, d: string | undefined) =>
    JSON.stringify({ v: v ?? {}, w: w ?? null, d: d ?? null });
  const changed = !prev
    || keyOf(prev.values, prev.webcam, prev.defaultDifficulty) !== keyOf(values, webcam, defaultDifficulty);

  mutableState.settingsSnapshot = { values, webcam, defaultDifficulty, updatedAt: Date.now() };

  if (changed) {
    mobileEvents.emit(EVENTS.SETTINGS_SNAPSHOT, { snapshot: mutableState.settingsSnapshot });
  }
  return Response.json({ success: true, changed });
}
