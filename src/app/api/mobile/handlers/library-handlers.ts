// POST handlers for the song library & profile data the desktop pushes:
// profile, setplaylists, setsongs, songcovers, highscores, dailystate,
// playlist_add and playlist_create_add.
import type { MobileProfile, RemoteCommand } from '../mobile-types';
import { saveCoverToDisk } from '@/lib/server/companion-cover-store';
import {
  mobileClients,
  profileToClient,
  mutableState,
  removeClient,
  requireAuth,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleProfile(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Update profile for a client
  if (clientId) {
    const profilePayload = payload as MobileProfile;
    // Input validation: name max 50 chars, color must be hex format
    if (!profilePayload.name || typeof profilePayload.name !== 'string' || profilePayload.name.length > 50) {
      return Response.json({ success: false, message: 'Invalid name (max 50 characters)' }, { status: 400 });
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(profilePayload.color || '')) {
      return Response.json({ success: false, message: 'Invalid color (must be hex format #RRGGBB)' }, { status: 400 });
    }
    const client = mobileClients.get(clientId);
    if (!client) return Response.json({ success: false, message: 'Client not found' }, { status: 404 });

    // Check for duplicate profile (different client using same profile)
    const duplicateClientId = profileToClient.get(profilePayload.id);
    if (duplicateClientId && duplicateClientId !== clientId) {
      // Terminate old connection (with full cleanup)
      removeClient(duplicateClientId, { purgeQueue: true });
    }

    client.profile = profilePayload;
    client.name = profilePayload.name;
    mobileClients.set(clientId, client);
    profileToClient.set(profilePayload.id, clientId);

    return Response.json({
      success: true,
      profile: profilePayload,
      connectionCode: client.connectionCode,
    });
  }
  return Response.json({ success: false, message: 'Client not found' }, { status: 404 });
}

export async function handleSetPlaylists(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Desktop synchronisiert Playlists an den Server (wie sethostprofiles)
  // Auth required: kommt von der Desktop-App
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  {
    const playlistsPayload = payload as Array<{ id: string; name: string; isSystem?: boolean }>;
    if (Array.isArray(playlistsPayload)) {
      mutableState.playlists = playlistsPayload;
      return Response.json({
        success: true,
        message: 'Playlists updated',
        count: mutableState.playlists.length,
      });
    }
    return Response.json({ success: false, message: 'Invalid playlists payload' }, { status: 400 });
  }
}

export async function handleSetSongs(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Main app syncs its song library for companion clients
  // Auth required: this is a privileged admin action
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const songsPayload = payload as Array<{
    id: string;
    title: string;
    artist: string;
    duration: number;
    genre?: string;
    language?: string;
    year?: number;
    coverImage?: string;
  }>;

  if (Array.isArray(songsPayload)) {
    mutableState.songLibrary = songsPayload;
    return Response.json({
      success: true,
      message: 'Song library updated',
      count: mutableState.songLibrary.length,
    });
  }
  return Response.json({ success: false, message: 'Invalid songs payload' }, { status: 400 });
}

// R33/P13: Desktop uploads mini cover thumbnails (96px JPEG data-URLs)
// for the companion library. Merged into the server-side cover cache —
// companions load them via GET action=songcover&songId=…
export async function handleSongCovers(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const coversPayload = payload as { covers?: Record<string, string> };
  if (coversPayload?.covers && typeof coversPayload.covers === 'object') {
    // R53: 400 → 2000 — der Desktop-Drain lädt jetzt das GESAMTE Backlog
    // in Chunks von 72; der alte Cut sorgte dafür, dass große POSTs
    // stillschweigend abgeschnitten wurden (fehlende Thumbnails).
    const entries = Object.entries(coversPayload.covers).slice(0, 2000);
    for (const [songId, dataUrl] of entries) {
      if (typeof songId === 'string' && typeof dataUrl === 'string'
        && dataUrl.startsWith('data:image/') && dataUrl.length < 60000) {
        mutableState.songCovers[songId] = dataUrl;
        // R53: Disk-Persistenz — überlebt Server-Restarts (Best-Effort).
        const m = /^data:(image\/[a-zA-Z+]+);base64,([\s\S]*)$/.exec(dataUrl);
        if (m) {
          saveCoverToDisk(songId, Buffer.from(m[2], 'base64'), m[1]);
        }
      }
    }
    // R53: Cap 600 → 3000 — bei Bibliotheken > 600 Songs warf der Server
    // neu hochgeladene Covers direkt wieder weg (mit Disk-Store ist der
    // Speicher-Fußabdruck ~4KB/Cover unkritisch).
    const coverIds = Object.keys(mutableState.songCovers);
    if (coverIds.length > 3000) {
      for (const id of coverIds.slice(0, coverIds.length - 3000)) {
        delete mutableState.songCovers[id];
      }
    }
    return Response.json({ success: true, message: 'Covers updated', count: entries.length });
  }
  return Response.json({ success: false, message: 'Invalid covers payload' }, { status: 400 });
}

// R33/P10: Desktop pushes the top-100 local highscores for the
// companion Highscores mirror (own-scores view).
export async function handleHighscores(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const hsPayload = payload as { entries?: Array<Record<string, unknown>> };
  if (Array.isArray(hsPayload?.entries)) {
    mutableState.highscores = hsPayload.entries.slice(0, 100);
    return Response.json({ success: true, count: mutableState.highscores.length });
  }
  return Response.json({ success: false, message: 'Invalid highscores payload' }, { status: 400 });
}

// R33/P12: Desktop pushes Daily-Challenge snapshots per profile
// (slots, weekly, streak, badges, level) for the companion Daily mirror.
export async function handleDailyState(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const dailyPayload = payload as { daily?: Record<string, unknown> };
  if (dailyPayload?.daily && typeof dailyPayload.daily === 'object') {
    mutableState.dailyByProfile = dailyPayload.daily;
    return Response.json({ success: true, count: Object.keys(dailyPayload.daily).length });
  }
  return Response.json({ success: false, message: 'Invalid daily payload' }, { status: 400 });
}

// Companion Playlist: Speichere pending Playlist-Operation in mutableState.
// Der Desktop liest diese via getcommands-Polling und fuehrt
// die eigentliche localStorage-Operation aus.
export async function handlePlaylistAdd(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }
  const plAddPayload = payload as { playlistId: string; songId: string };
  if (!plAddPayload.playlistId || !plAddPayload.songId) {
    return Response.json({ success: false, message: 'Missing playlistId or songId' }, { status: 400 });
  }
  // Als remote command speichern, damit der Desktop es verarbeitet
  const plCommand: RemoteCommand = {
    type: 'add_to_playlist',
    data: { playlistId: plAddPayload.playlistId, songId: plAddPayload.songId },
    timestamp: Date.now(),
    fromClientId: clientId,
    fromClientName: mobileClients.get(clientId)?.profile?.name || mobileClients.get(clientId)?.name || 'Companion',
  };
  mutableState.remoteControlState.pendingCommands.push(plCommand);
  return Response.json({ success: true, message: 'Song wird zur Playlist hinzugefuegt' });
}

// Companion Playlist: Neue Playlist erstellen und Song hinzufuegen
export async function handlePlaylistCreateAdd(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }
  const plCreatePayload = payload as { name: string; songId: string };
  if (!plCreatePayload.name || !plCreatePayload.songId) {
    return Response.json({ success: false, message: 'Missing name or songId' }, { status: 400 });
  }
  const plCommand: RemoteCommand = {
    type: 'create_and_add_to_playlist',
    data: { name: plCreatePayload.name, songId: plCreatePayload.songId },
    timestamp: Date.now(),
    fromClientId: clientId,
    fromClientName: mobileClients.get(clientId)?.profile?.name || mobileClients.get(clientId)?.name || 'Companion',
  };
  mutableState.remoteControlState.pendingCommands.push(plCommand);
  return Response.json({ success: true, message: 'Playlist wird erstellt' });
}
