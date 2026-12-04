import { NextRequest } from 'next/server';
import type { HandlerContext } from './handlers/types';
import {
  handleRegister,
  handleCommand,
  handleSync,
  handleAssignCharacter,
  handleHeartbeat,
  handleSetHostProfiles,
} from './handlers/session-handlers';
import { handlePitch, handleBatchPitch } from './handlers/pitch-handlers';
import { handleGamestate, handleSettingsSnapshot } from './handlers/gamestate-handlers';
import {
  handleBrRoundNotes,
  handleBrScore,
  handleBrSinging,
} from './handlers/br-handlers';
import {
  handleQueue,
  handleReorderQueue,
  handleRemoveQueue,
  handleClearQueue,
  handleSyncDesktopQueue,
  handleMarkPlaying,
  handleCompletePlaying,
  handleQueueCompleted,
  handleResults,
} from './handlers/queue-handlers';
import {
  handleJukebox,
  handleJukeboxWishlistRemove,
  handleJukeboxState,
} from './handlers/jukebox-handlers';
import {
  handleRemoteAcquire,
  handleRemoteRelease,
  handleRemoteCommand,
  handleSetAdPlaying,
  handleSkipAd,
} from './handlers/remote-handlers';
import {
  handleChat,
  handleChatHost,
  handleChatHostChallenge,
  handleTournamentCrowdVote,
} from './handlers/chat-handlers';
import {
  handleSongChallenge,
  handleAcceptChallenge,
  handleAcceptChallengeHost,
} from './handlers/challenge-handlers';
import {
  handleProfile,
  handleSetPlaylists,
  handleSetSongs,
  handleSongCovers,
  handleHighscores,
  handleDailyState,
  handlePlaylistAdd,
  handlePlaylistCreateAdd,
} from './handlers/library-handlers';
import { handleHttpsDomain, handleHttpsDomainClear } from './handlers/https-handlers';

// ===================== R33 COMMAND CLASSIFICATION =====================
// Moved to ./handlers/classification.ts (PARTICIPATION_COMMANDS /
// PARTICIPATION_PREFIXES + isControlCommand) — re-exported here so the
// module's public API stays exactly the same.
export { isControlCommand } from './handlers/classification';

// ===================== POST HANDLER =====================
export async function handlePostRequest(request: NextRequest): Promise<Response> {
  try {
    const body = await request.json();
    const { type, payload, clientId, senderId } = body;

    const ctx: HandlerContext = { request, clientId, senderId };

    switch (type) {
      case 'register':
        return await handleRegister(ctx, payload);
      case 'pitch':
        return await handlePitch(ctx, payload);
      case 'batch_pitch':
        return await handleBatchPitch(ctx, payload);
      case 'command':
        return await handleCommand(ctx, payload);
      case 'sync':
        return await handleSync(ctx, payload);
      case 'gamestate':
        return await handleGamestate(ctx, payload);
      case 'settingssnapshot':
        return await handleSettingsSnapshot(ctx, payload);
      case 'br-round-notes':
        return await handleBrRoundNotes(ctx, payload);
      case 'br_score':
        return await handleBrScore(ctx, payload);
      case 'br-singing':
        return await handleBrSinging(ctx, payload);
      case 'profile':
        return await handleProfile(ctx, payload);
      case 'queue':
        return await handleQueue(ctx, payload);
      case 'reorderqueue':
        return await handleReorderQueue(ctx, payload);
      case 'removequeue':
        return await handleRemoveQueue(ctx, payload);
      case 'clearqueue':
        return await handleClearQueue(ctx, payload);
      case 'syncdesktopqueue':
        return await handleSyncDesktopQueue(ctx, payload);
      case 'markplaying':
        return await handleMarkPlaying(ctx, payload);
      case 'completeplaying':
        return await handleCompletePlaying(ctx, payload);
      case 'queuecompleted':
        return await handleQueueCompleted(ctx, payload);
      case 'jukebox':
        return await handleJukebox(ctx, payload);
      case 'jukebox_wishlist_remove':
        return await handleJukeboxWishlistRemove(ctx, payload);
      case 'results':
        return await handleResults(ctx, payload);
      case 'remote_acquire':
        return await handleRemoteAcquire(ctx, payload);
      case 'remote_release':
        return await handleRemoteRelease(ctx, payload);
      case 'remote_command':
        return await handleRemoteCommand(ctx, payload);
      case 'setAdPlaying':
        return await handleSetAdPlaying(ctx, payload);
      case 'skipAd':
        return await handleSkipAd(ctx, payload);
      case 'assigncharacter':
        return await handleAssignCharacter(ctx, payload);
      case 'heartbeat':
        return await handleHeartbeat(ctx, payload);
      case 'sethostprofiles':
        return await handleSetHostProfiles(ctx, payload);
      case 'setplaylists':
        return await handleSetPlaylists(ctx, payload);
      case 'setsongs':
        return await handleSetSongs(ctx, payload);
      case 'songcovers':
        return await handleSongCovers(ctx, payload);
      case 'highscores':
        return await handleHighscores(ctx, payload);
      case 'dailystate':
        return await handleDailyState(ctx, payload);
      case 'jukeboxstate':
        return await handleJukeboxState(ctx, payload);
      case 'chat':
        return await handleChat(ctx, payload);
      case 'chat_host':
        return await handleChatHost(ctx, payload);
      case 'chat_host_challenge':
        return await handleChatHostChallenge(ctx, payload);
      case 'tournament_crowd_vote':
        return await handleTournamentCrowdVote(ctx, payload);
      case 'song_challenge':
        return await handleSongChallenge(ctx, payload);
      case 'accept_challenge':
        return await handleAcceptChallenge(ctx, payload);
      case 'accept_challenge_host':
        return await handleAcceptChallengeHost(ctx, payload);
      case 'playlist_add':
        return await handlePlaylistAdd(ctx, payload);
      case 'playlist_create_add':
        return await handlePlaylistCreateAdd(ctx, payload);
      case 'https-domain':
        return await handleHttpsDomain(ctx, payload);
      case 'https-domain-clear':
        return await handleHttpsDomainClear(ctx, payload);
      default:
        return Response.json({ success: false, message: 'Unknown message type' }, { status: 400 });
    }
  } catch (error) {
    // ECONNRESET / aborted: client disconnected mid-request (e.g. React
    // StrictMode double-mount or navigation).  Silently ignore — not a real error.
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ECONNRESET' || code === 'ECANCELED') {
      return new Response(null, { status: 499 });
    }
    // eslint-disable-next-line no-console
    console.error('Mobile API error:', error);
    return Response.json({
      success: false,
      message: 'Invalid request body'
    }, { status: 400 });
  }
}
