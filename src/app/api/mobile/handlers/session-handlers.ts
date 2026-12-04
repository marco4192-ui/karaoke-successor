// POST handlers for the connection/session lifecycle:
// register, command, sync, assigncharacter, heartbeat, sethostprofiles.
import { mobileEvents, EVENTS } from '@/lib/socketio-events';
import type { MobileClient, MobileProfile } from '../mobile-types';
import {
  mobileClients,
  connectionCodes,
  profileToClient,
  mutableState,
  getUniqueConnectionCode,
  registerClient,
  removeClient,
  requireAuth,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleRegister(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  const newClientId = `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  const connectionCode = getUniqueConnectionCode();
  const regPayload = payload as { type?: string; name?: string; profile?: MobileProfile };

  // Check for duplicate profile
  if (regPayload.profile) {
    const existingClientId = profileToClient.get(regPayload.profile.id);
    if (existingClientId) {
      // Terminate old connection (with full cleanup)
      removeClient(existingClientId, { purgeQueue: true });
    }
  }

  const newClient: MobileClient = {
    id: newClientId,
    connectionCode,
    type: (regPayload.type as 'microphone' | 'remote' | 'viewer') || 'microphone',
    name: regPayload.name || regPayload.profile?.name || 'Mobile Device',
    connected: Date.now(),
    lastActivity: Date.now(),
    pitchData: null,
    profile: regPayload.profile || null,
    queueCount: 0,
    hasRemoteControl: false,
    clientIp: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || undefined,
  };

  // Check max client limit before registering
  const regError = registerClient(newClientId, newClient);
  if (regError) {
    return Response.json({ success: false, message: regError }, { status: 503 });
  }
  connectionCodes.set(connectionCode, newClientId);

  if (regPayload.profile) {
    profileToClient.set(regPayload.profile.id, newClientId);
  }

  return Response.json({
    success: true,
    clientId: newClientId,
    connectionCode,
    message: 'Registered successfully',
    gameState: mutableState.gameState,
  });
}

export async function handleCommand(_ctx: HandlerContext, payload: unknown): Promise<Response> {
  const cmdPayload = payload as { command: string; data?: unknown };
  return Response.json({ success: true, executed: cmdPayload.command });
}

export async function handleSync(_ctx: HandlerContext, _payload: unknown): Promise<Response> {
  return Response.json({
    success: true,
    state: mutableState.gameState,
  });
}

export async function handleAssignCharacter(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Assign a character profile to a companion (called from settings)
  // R34: ALSO called from the party setup's assign panel to bind a
  // connected-but-unclaimed device to a player.
  // Auth required: this is a privileged admin action
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  {
    const assignPayload = payload as { targetClientId: string; profile: MobileProfile | null };
    const targetClientId = assignPayload.targetClientId;

    if (targetClientId) {
      const targetClient = mobileClients.get(targetClientId);
      if (!targetClient) return Response.json({ success: false, message: 'Client not found' }, { status: 404 });

      // R34: keep the "one profile = one device" invariant — if ANOTHER
      // client still holds the profile we're about to assign, clear it
      // there (the phone flow kicks duplicates; clearing is the gentler
      // desktop-side equivalent: the other device becomes available
      // again instead of being disconnected).
      if (assignPayload.profile?.id) {
        const duplicateClientId = profileToClient.get(assignPayload.profile.id);
        if (duplicateClientId && duplicateClientId !== targetClientId) {
          const duplicateClient = mobileClients.get(duplicateClientId);
          if (duplicateClient?.profile) {
            profileToClient.delete(duplicateClient.profile.id);
            duplicateClient.profile = null;
            duplicateClient.name = 'Mobile Device';
            mobileClients.set(duplicateClientId, duplicateClient);
            // Tell the losing phone its profile was cleared
            mobileEvents.emit(EVENTS.PROFILE_ASSIGNED, {
              clientId: duplicateClientId,
              profile: null,
            });
          }
        }
      }

      // Clear old profile mapping
      if (targetClient.profile) {
        profileToClient.delete(targetClient.profile.id);
      }

      // Set new profile
      targetClient.profile = assignPayload.profile;
      if (assignPayload.profile) {
        targetClient.name = assignPayload.profile.name;
        profileToClient.set(assignPayload.profile.id, targetClientId);
      } else {
        targetClient.name = 'Mobile Device';
      }

      mobileClients.set(targetClientId, targetClient);

      // R34: notify the phone instantly (Socket.IO) so it adopts the
      // assigned profile without waiting for its reconcile poll.
      mobileEvents.emit(EVENTS.PROFILE_ASSIGNED, {
        clientId: targetClientId,
        profile: targetClient.profile,
      });

      return Response.json({
        success: true,
        message: assignPayload.profile
          ? `Character "${assignPayload.profile.name}" assigned to companion`
          : 'Character removed from companion',
        client: {
          id: targetClient.id,
          connectionCode: targetClient.connectionCode,
          name: targetClient.name,
          profile: targetClient.profile,
        },
      });
    }
    return Response.json({ success: false, message: 'Client not found' }, { status: 404 });
  }
}

export async function handleHeartbeat(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Keep connection alive
  if (clientId) {
    const client = mobileClients.get(clientId);
    if (!client) return Response.json({ success: false, message: 'Client not found' }, { status: 404 });
    client.lastActivity = Date.now();
    mobileClients.set(clientId, client);
    return Response.json({ success: true, timestamp: Date.now() });
  }
  return Response.json({ success: false, message: 'Client not found' }, { status: 404 });
}

export async function handleSetHostProfiles(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Main app syncs its character profiles for companion to choose from
  // Auth: require admin PIN
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  {
    const profilesPayload = payload as Array<{
      id: string;
      name: string;
      avatar?: string;
      color: string;
      createdAt: number;
      isActive?: boolean;
    }>;
    if (Array.isArray(profilesPayload)) {
      mutableState.hostProfiles = profilesPayload;
      return Response.json({
        success: true,
        message: 'Host profiles updated',
        count: mutableState.hostProfiles.length,
      });
    }
    return Response.json({ success: false, message: 'Invalid profiles payload' }, { status: 400 });
  }
}
