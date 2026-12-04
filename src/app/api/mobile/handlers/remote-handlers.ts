// POST handlers for remote control: remote_acquire, remote_release,
// remote_command (with R33 CONTROL/PARTICIPATION gate), setAdPlaying and
// skipAd.
import type { RemoteCommand } from '../mobile-types';
import { mobileEvents, EVENTS } from '@/lib/socketio-events';
import {
  mobileClients,
  mutableState,
  requireAuth,
} from '../mobile-state';
import { isControlCommand } from './classification';
import type { HandlerContext } from './types';

export async function handleRemoteAcquire(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Acquire remote control lock
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  const acquireClient = mobileClients.get(clientId);
  if (!acquireClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  // Check if already locked by someone else
  if (mutableState.remoteControlState.lockedBy && mutableState.remoteControlState.lockedBy !== clientId) {
    return Response.json({
      success: false,
      message: 'Remote control is already taken by another device',
      lockedBy: mutableState.remoteControlState.lockedByName,
    }, { status: 403 });
  }

  // Acquire lock
  mutableState.remoteControlState.lockedBy = clientId;
  mutableState.remoteControlState.lockedByName = acquireClient.profile?.name || acquireClient.name;
  mutableState.remoteControlState.lockedAt = Date.now();
  acquireClient.hasRemoteControl = true;
  mobileClients.set(clientId, acquireClient);

  return Response.json({
    success: true,
    message: 'Remote control acquired',
    remoteControl: {
      lockedBy: clientId,
      lockedByName: mutableState.remoteControlState.lockedByName,
      lockedAt: mutableState.remoteControlState.lockedAt,
    },
  });
}

export async function handleRemoteRelease(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Release remote control lock
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  // Can only release if we have the lock
  if (mutableState.remoteControlState.lockedBy !== clientId) {
    return Response.json({
      success: false,
      message: 'You do not have remote control',
    }, { status: 403 });
  }

  const releaseClient = mobileClients.get(clientId);
  if (!releaseClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  releaseClient.hasRemoteControl = false;
  mobileClients.set(clientId, releaseClient);

  mutableState.remoteControlState.lockedBy = null;
  mutableState.remoteControlState.lockedByName = null;
  mutableState.remoteControlState.lockedAt = null;
  mutableState.remoteControlState.pendingCommands = [];

  return Response.json({
    success: true,
    message: 'Remote control released',
  });
}

export async function handleRemoteCommand(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Send a remote control command
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  const commandPayload = payload as { command: RemoteCommand['type']; data?: unknown };
  const commandClient = mobileClients.get(clientId);
  if (!commandClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  // R33/P1+P14: Remote control is EXPLICIT now. The silent auto-acquire
  // is gone — desktop-driving (CONTROL) commands are only accepted from
  // the client that holds the remote lock ("Take Control"). Everyone
  // else gets 403. PARTICIPATION commands (party song picks, votes,
  // pause requests, party-leave flow) stay open to all companions so
  // non-controlling players can still take part in party games, fill
  // the queue (type:'queue' POST, unaffected) and use the chat.
  const holdsLock = mutableState.remoteControlState.lockedBy === clientId;
  if (!holdsLock && isControlCommand(String(commandPayload.command))) {
    return Response.json({
      success: false,
      message: 'Remote control is not held — take control first',
      requiresControl: true,
    }, { status: 403 });
  }

  // Add command to pending queue for main app to pick up
  const newCommand: RemoteCommand = {
    type: commandPayload.command,
    data: commandPayload.data,
    timestamp: Date.now(),
    fromClientId: clientId,
    fromClientName: commandClient.profile?.name || commandClient.name,
  };

  mutableState.remoteControlState.pendingCommands.push(newCommand);

  // Forward to the desktop host via Socket.IO — the desktop stops
  // HTTP-polling getcommands while its WebSocket is connected, so the
  // queued command would otherwise sit unseen in the pending queue.
  mobileEvents.emit(EVENTS.REMOTE_COMMAND, { command: newCommand });

  return Response.json({
    success: true,
    message: 'Command queued',
    command: newCommand,
  });
}

export async function handleSetAdPlaying(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Set ad playing state (from main app)
  // Auth: require admin PIN
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const adPayload = payload as { isAdPlaying: boolean };
  mutableState.gameState.isAdPlaying = adPayload.isAdPlaying;
  return Response.json({ success: true, isAdPlaying: mutableState.gameState.isAdPlaying });
}

export async function handleSkipAd(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Request to skip ad (from mobile client)
  // This will be picked up by the main app polling for commands
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  const skipAdClient = mobileClients.get(clientId);
  if (!skipAdClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  // Add skip command to pending queue
  const skipCommand: RemoteCommand = {
    type: 'skip',
    timestamp: Date.now(),
    fromClientId: clientId,
    fromClientName: skipAdClient.profile?.name || skipAdClient.name,
  };

  mutableState.remoteControlState.pendingCommands.push(skipCommand);

  return Response.json({
    success: true,
    message: 'Skip ad command sent',
  });
}
