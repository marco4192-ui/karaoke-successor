// POST handlers for the in-game chat and crowd voting: chat, chat_host,
// chat_host_challenge and tournament_crowd_vote.
import {
  mobileClients,
  mutableState,
  requireAuth,
  MAX_TOURNAMENT_VOTES,
  tournamentVoteRegistry,
} from '../mobile-state';
import type { HandlerContext } from './types';

// F4: Companion sends a chat message
export async function handleChat(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }
  const chatPayload = payload as { text: string };
  const chatClient = mobileClients.get(clientId);
  if (!chatClient) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  const chatText = typeof chatPayload.text === 'string' ? chatPayload.text.trim() : '';
  if (!chatText || chatText.length > 200) {
    return Response.json({ success: false, message: 'Message must be 1-200 characters' }, { status: 400 });
  }

  const chatMsg = {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    from: clientId,
    fromName: chatClient.profile?.name || chatClient.name,
    text: chatText,
    timestamp: Date.now(),
    isHost: false,
  };

  mutableState.chatMessages.push(chatMsg);

  // Keep max 100 messages (FIFO)
  if (mutableState.chatMessages.length > 100) {
    mutableState.chatMessages = mutableState.chatMessages.slice(-100);
  }

  // Update activity
  chatClient.lastActivity = Date.now();
  mobileClients.set(clientId, chatClient);

  return Response.json({ success: true, message: 'Message sent' });
}

// F4: Host sends a chat message (authenticated)
export async function handleChatHost(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const hostChatPayload = payload as { text: string; fromName?: string };
  const hostChatText = typeof hostChatPayload.text === 'string' ? hostChatPayload.text.trim() : '';
  if (!hostChatText || hostChatText.length > 200) {
    return Response.json({ success: false, message: 'Message must be 1-200 characters' }, { status: 400 });
  }

  const hostChatMsg = {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    from: 'host',
    fromName: hostChatPayload.fromName || 'Host',
    text: hostChatText,
    timestamp: Date.now(),
    isHost: true,
  };

  mutableState.chatMessages.push(hostChatMsg);

  // Keep max 100 messages (FIFO)
  if (mutableState.chatMessages.length > 100) {
    mutableState.chatMessages = mutableState.chatMessages.slice(-100);
  }

  return Response.json({ success: true, message: 'Host message sent' });
}

// Desktop-Host Herausforderung: erstellt Chat-Nachricht mit Challenge-Button
export async function handleChatHostChallenge(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const chPayload = payload as {
    fromName: string;
    songId: string;
    songTitle: string;
    songArtist: string;
    gameMode: 'duel' | 'duet';
    // R94-4: challenger identity + singing device from the song-start modal
    challengerProfileId?: string;
    challengerMicSource?: 'companion' | 'microphone';
    challengerMicId?: string;
    challengerMicName?: string;
  };
  if (!chPayload.songTitle || !chPayload.songArtist || !chPayload.fromName) {
    return Response.json({ success: false, message: 'Missing data' }, { status: 400 });
  }
  const modeLabel = chPayload.gameMode === 'duet' ? 'Duett-Partner' : 'Gegner';
  const chMsg = {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    from: 'host',
    fromName: chPayload.fromName,
    text: `${chPayload.fromName} sucht einen ${modeLabel} für "${chPayload.songTitle}" von ${chPayload.songArtist}!`,
    timestamp: Date.now(),
    isHost: true,
    challenge: {
      songId: chPayload.songId,
      songTitle: chPayload.songTitle,
      songArtist: chPayload.songArtist,
      challengerClientId: 'host',
      challengerName: chPayload.fromName,
      challengerProfileId: chPayload.challengerProfileId ?? null,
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
  return Response.json({ success: true, message: 'Challenge sent' });
}

// #10 Tournament crowd vote — companion spectators vote on match results
export async function handleTournamentCrowdVote(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  const votePayload = payload as { matchId: string; playerSide: 1 | 2 };
  if (!clientId || !votePayload.matchId || (votePayload.playerSide !== 1 && votePayload.playerSide !== 2)) {
    return Response.json({ success: false, message: 'Invalid vote payload' }, { status: 400 });
  }
  // Deduplication: check if this clientId already voted for this matchId
  const voteKey = `${clientId}:${votePayload.matchId}`;
  if (tournamentVoteRegistry.has(voteKey)) {
    return Response.json({ success: false, message: 'Already voted for this match' });
  }
  // Enforce max 500 total votes (prune oldest)
  if (mutableState.tournamentCrowdVotes.length >= MAX_TOURNAMENT_VOTES) {
    mutableState.tournamentCrowdVotes = mutableState.tournamentCrowdVotes.slice(-MAX_TOURNAMENT_VOTES + 1);
  }
  // Store vote in mutable state for the main app to pick up
  const client = mobileClients.get(clientId);
  mutableState.tournamentCrowdVotes.push({
    clientId,
    profileId: client?.profile?.id || null,
    profileName: client?.profile?.name || client?.name || 'Anonymous',
    matchId: votePayload.matchId,
    playerSide: votePayload.playerSide,
    timestamp: Date.now(),
  });
  tournamentVoteRegistry.add(voteKey);
  return Response.json({ success: true, message: 'Vote recorded' });
}
