// POST handlers for song challenges: song_challenge (companion posts a
// challenge to chat), accept_challenge (companion accepts) and
// accept_challenge_host (desktop accepts with a selected profile).
import type { QueueItem } from '../mobile-types';
import {
  mobileClients,
  mutableState,
  requireAuth,
} from '../mobile-state';
import type { HandlerContext } from './types';

// Song Challenge: post a challenge message to chat
export async function handleSongChallenge(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }
  const chPayload = payload as {
    songId: string;
    songTitle: string;
    songArtist: string;
    // R94-4: the challenger's chosen singing device (from the overlay
    // DevicePicker) — previously dropped here.
    challengerMicSource?: 'companion' | 'microphone';
    challengerMicId?: string;
    challengerMicName?: string;
  };
  const chClient = mobileClients.get(clientId);
  if (!chClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  if (!chPayload.songTitle || !chPayload.songArtist) {
    return Response.json({ success: false, message: 'Missing song info' }, { status: 400 });
  }

  const chName = chClient.profile?.name || chClient.name;
  const chMsg = {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    from: clientId,
    fromName: chName,
    text: `${chName} sucht einen Gegner für "${chPayload.songTitle}" von ${chPayload.songArtist}!`,
    timestamp: Date.now(),
    isHost: false,
    challenge: {
      songId: chPayload.songId,
      songTitle: chPayload.songTitle,
      songArtist: chPayload.songArtist,
      challengerClientId: clientId,
      challengerName: chName,
      // R94-4: real profile id (the companion carries it since R93g) +
      // the chosen singing device — both flow into the duel queue item
      // on accept so P1 keeps profile identity + companion pitch routing.
      challengerProfileId: chClient.profile?.id ?? null,
      challengerMicSource: chPayload.challengerMicSource,
      challengerMicId: chPayload.challengerMicId,
      challengerMicName: chPayload.challengerMicName,
      accepted: false,
      acceptedBy: null,
      acceptedByName: null,
    },
  };

  mutableState.chatMessages.push(chMsg);
  if (mutableState.chatMessages.length > 100) {
    mutableState.chatMessages = mutableState.chatMessages.slice(-100);
  }
  chClient.lastActivity = Date.now();
  mobileClients.set(clientId, chClient);

  return Response.json({ success: true, message: 'Challenge sent' });
}

// Accept Challenge: creates a duel queue entry with challenger + acceptor
export async function handleAcceptChallenge(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }
  const acPayload = payload as {
    messageId: string;
    // R94-4.2: the acceptor's chosen singing device (dropdown in the
    // challenge card) — 'companion' (this phone) or a desktop mic.
    acceptorMicSource?: 'companion' | 'microphone';
    acceptorMicId?: string;
    acceptorMicName?: string;
  };
  const acClient = mobileClients.get(clientId);
  if (!acClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  if (!acPayload.messageId) {
    return Response.json({ success: false, message: 'Missing messageId' }, { status: 400 });
  }

  // Find the challenge message
  const chMsgIdx = mutableState.chatMessages.findIndex(
    (m) => m.id === acPayload.messageId && m.challenge && !m.challenge.accepted
  );
  if (chMsgIdx === -1) {
    return Response.json({ success: false, message: 'Challenge not found or already accepted' }, { status: 400 });
  }

  const chMsgData = mutableState.chatMessages[chMsgIdx];
  if (!chMsgData.challenge) {
    return Response.json({ success: false, message: 'Invalid challenge' }, { status: 400 });
  }

  // Don't accept own challenge
  if (chMsgData.challenge.challengerClientId === clientId) {
    return Response.json({ success: false, message: 'Cannot accept your own challenge' }, { status: 400 });
  }

  const acceptorName = acClient.profile?.name || acClient.name;

  // Mark challenge as accepted
  chMsgData.challenge.accepted = true;
  chMsgData.challenge.acceptedBy = clientId;
  chMsgData.challenge.acceptedByName = acceptorName;
  mutableState.chatMessages[chMsgIdx] = chMsgData;

  // Find challenger client for queue entry
  const challengerClient = mobileClients.get(chMsgData.challenge.challengerClientId);

  // Create ONE duel queue entry (challenger vs acceptor)
  // R94-3: inherit the desktop's CURRENT difficulty (2s gamestate push)
  // instead of hardcoding 'medium' — playing the challenge must not
  // silently reset the user's global difficulty setting.
  const baseQueueItem = {
    songId: chMsgData.challenge.songId,
    songTitle: chMsgData.challenge.songTitle,
    songArtist: chMsgData.challenge.songArtist,
    gameMode: 'duel' as const,
    difficulty: mutableState.gameState.difficulty ?? ('medium' as const),
    status: 'pending' as const,
    addedAt: Date.now(),
  };

  // Single queue entry representing the duel match
  // R94-4: carry the challenger's REAL profile id (was: only the
  // companionCode → the desktop couldn't match a profile, breaking
  // companion-pitch routing and profile stats) plus BOTH singing
  // devices: the challenger's choice from the challenge, the
  // acceptor's choice from the accept dropdown.
  const duelQueueItem: QueueItem = {
    ...baseQueueItem,
    id: `queue-challenge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    addedBy: chMsgData.challenge.challengerName,
    companionCode: challengerClient?.connectionCode || '',
    playerId: chMsgData.challenge.challengerProfileId || undefined,
    playerName: chMsgData.challenge.challengerName,
    partnerId: acClient.profile?.id || clientId,
    partnerName: acceptorName,
    playerMicSource: chMsgData.challenge.challengerMicSource,
    playerMicId: chMsgData.challenge.challengerMicId,
    playerMicName: chMsgData.challenge.challengerMicName,
    partnerMicSource: acPayload.acceptorMicSource,
    partnerMicId: acPayload.acceptorMicId,
    partnerMicName: acPayload.acceptorMicName,
  };

  mutableState.songQueue.push(duelQueueItem);

  // Post acceptance message to chat
  const acceptMsg = {
    id: `chat-${Date.now()}-accept-${Math.random().toString(36).slice(2, 11)}`,
    from: clientId,
    fromName: acceptorName,
    text: `${acceptorName} hat die Herausforderung von ${chMsgData.challenge.challengerName} angenommen! Song wird der Queue hinzugefügt.`,
    timestamp: Date.now(),
    isHost: false,
  };
  mutableState.chatMessages.push(acceptMsg);
  if (mutableState.chatMessages.length > 100) {
    mutableState.chatMessages = mutableState.chatMessages.slice(-100);
  }

  return Response.json({ success: true, message: 'Challenge accepted, song queued!' });
}

// Accept Challenge from HOST (desktop): uses selected profile identity
export async function handleAcceptChallengeHost(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const achPayload = payload as {
    messageId: string;
    profileId: string;
    profileName: string;
    // R94-4.2: the acceptor's chosen singing device (dropdown next to
    // the player selector) — desktop mic or companion app.
    acceptorMicSource?: 'companion' | 'microphone';
    acceptorMicId?: string;
    acceptorMicName?: string;
  };
  if (!achPayload.messageId || !achPayload.profileId || !achPayload.profileName) {
    return Response.json({ success: false, message: 'Missing data' }, { status: 400 });
  }

  // Find the challenge message
  const achMsgIdx = mutableState.chatMessages.findIndex(
    (m) => m.id === achPayload.messageId && m.challenge && !m.challenge.accepted
  );
  if (achMsgIdx === -1) {
    return Response.json({ success: false, message: 'Challenge not found or already accepted' }, { status: 400 });
  }

  const achMsgData = mutableState.chatMessages[achMsgIdx];
  if (!achMsgData.challenge) {
    return Response.json({ success: false, message: 'Invalid challenge' }, { status: 400 });
  }

  // Don't accept own challenge (host challenged with a profile, can't accept with same profile)
  if (achMsgData.challenge.challengerClientId === 'host' && achPayload.profileId === achMsgData.challenge.challengerClientId) {
    return Response.json({ success: false, message: 'Cannot accept your own challenge' }, { status: 400 });
  }

  const acceptorName = achPayload.profileName;

  // Mark challenge as accepted
  achMsgData.challenge.accepted = true;
  achMsgData.challenge.acceptedBy = achPayload.profileId;
  achMsgData.challenge.acceptedByName = acceptorName;
  mutableState.chatMessages[achMsgIdx] = achMsgData;

  // Create ONE duel queue entry for the match
  // R94-3: inherit the desktop's CURRENT difficulty (see accept_challenge)
  const achBaseQueueItem = {
    songId: achMsgData.challenge.songId,
    songTitle: achMsgData.challenge.songTitle,
    songArtist: achMsgData.challenge.songArtist,
    gameMode: 'duel' as const,
    difficulty: mutableState.gameState.difficulty ?? ('medium' as const),
    status: 'pending' as const,
    addedAt: Date.now(),
  };

  const achChallengerClient = achMsgData.challenge.challengerClientId !== 'host'
    ? mobileClients.get(achMsgData.challenge.challengerClientId)
    : null;

  // Single queue entry representing the duel match
  // R94-4: challenger profile id + both singing devices (see
  // accept_challenge). For host challenges the challenger sings on a
  // desktop mic unless stated otherwise.
  const achQueueItem: QueueItem = {
    ...achBaseQueueItem,
    id: `queue-challenge-host-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    addedBy: achMsgData.challenge.challengerName,
    companionCode: achChallengerClient?.connectionCode || '',
    playerId: achMsgData.challenge.challengerProfileId || undefined,
    playerName: achMsgData.challenge.challengerName,
    partnerId: achPayload.profileId,
    partnerName: acceptorName,
    playerMicSource: achMsgData.challenge.challengerMicSource,
    playerMicId: achMsgData.challenge.challengerMicId,
    playerMicName: achMsgData.challenge.challengerMicName,
    partnerMicSource: achPayload.acceptorMicSource,
    partnerMicId: achPayload.acceptorMicId,
    partnerMicName: achPayload.acceptorMicName,
  };
  mutableState.songQueue.push(achQueueItem);

  // Post acceptance message to chat
  const achAcceptMsg = {
    id: `chat-${Date.now()}-accept-${Math.random().toString(36).slice(2, 11)}`,
    from: 'host',
    fromName: acceptorName,
    text: `${acceptorName} hat die Herausforderung von ${achMsgData.challenge.challengerName} angenommen! Song wird der Queue hinzugefuegt.`,
    timestamp: Date.now(),
    isHost: true,
  };
  mutableState.chatMessages.push(achAcceptMsg);
  if (mutableState.chatMessages.length > 100) {
    mutableState.chatMessages = mutableState.chatMessages.slice(-100);
  }

  return Response.json({ success: true, message: 'Challenge accepted from host!' });
}
