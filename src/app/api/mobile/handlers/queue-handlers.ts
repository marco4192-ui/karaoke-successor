// POST handlers for the companion song queue: queue, reorderqueue,
// removequeue, clearqueue, syncdesktopqueue, markplaying, completeplaying,
// queuecompleted and results.
import type { QueueItem } from '../mobile-types';
import {
  mobileClients,
  mutableState,
  requireAuth,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleQueue(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Add song to queue (with max 3 per companion limit)
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  const queuePayload = payload as {
    songId: string;
    songTitle: string;
    songArtist: string;
    playerId?: string;
    playerName?: string;
    partnerId?: string;
    partnerName?: string;
    gameMode?: 'single' | 'duel' | 'duet';
    difficulty?: 'easy' | 'medium' | 'hard';
    playerMicSource?: 'companion' | 'microphone';
    partnerMicSource?: 'companion' | 'microphone';
    playerMicId?: string;
    partnerMicId?: string;
    playerMicName?: string;
    partnerMicName?: string;
    duetPartsSwapped?: boolean;
  };
  // Input validation: songTitle and songArtist max 200 chars
  if (!queuePayload.songTitle || typeof queuePayload.songTitle !== 'string' || queuePayload.songTitle.length > 200) {
    return Response.json({ success: false, message: 'Invalid song title (max 200 characters)' }, { status: 400 });
  }
  if (!queuePayload.songArtist || typeof queuePayload.songArtist !== 'string' || queuePayload.songArtist.length > 200) {
    return Response.json({ success: false, message: 'Invalid song artist (max 200 characters)' }, { status: 400 });
  }
  const clientForQueue = mobileClients.get(clientId);
  if (!clientForQueue) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  // Check queue limit (max 3 pending songs per companion)
  const clientPendingCount = mutableState.songQueue.filter(
    q => q.companionCode === clientForQueue.connectionCode && q.status === 'pending'
  ).length;

  if (clientPendingCount >= 3) {
    return Response.json({
      success: false,
      message: 'Maximum 3 songs in queue per companion',
      queueFull: true,
      currentCount: clientPendingCount,
    }, { status: 400 });
  }

  // Validate required partner for duel/duet mode
  if ((queuePayload.gameMode === 'duel' || queuePayload.gameMode === 'duet') && !queuePayload.partnerId) {
    return Response.json({
      success: false,
      message: 'Duel/Duet requires an opponent. Please select an opponent or start a challenge.',
    }, { status: 400 });
  }

  // Validate partner exists for duel/duet mode
  if ((queuePayload.gameMode === 'duel' || queuePayload.gameMode === 'duet') && queuePayload.partnerId) {
    // Look up partner by connection code or profile ID
    let partnerFound = false;
    let partnerClientId: string | null = null;

    mobileClients.forEach((client) => {
      if (client.id === clientId) return; // Skip self
      if (client.connectionCode === queuePayload.partnerId ||
          client.profile?.id === queuePayload.partnerId) {
        partnerFound = true;
        partnerClientId = client.id;
      }
    });

    if (!partnerFound && queuePayload.partnerId) {
      // Partner might be a host profile not yet adopted — allow it
      // (the main app will match it when starting the game)
      const isHostProfile = mutableState.hostProfiles.some(
        (hp) => hp.id === queuePayload.partnerId
      );
      if (!isHostProfile) {
        return Response.json({
          success: false,
          message: 'Selected opponent is no longer connected',
        }, { status: 400 });
      }
    }

    // F19: Store pending duel request so the partner's companion can poll it
    if (partnerClientId && clientForQueue.profile) {
      mutableState.pendingDuelRequests = mutableState.pendingDuelRequests || [];
      // Remove any existing pending request to the same partner
      mutableState.pendingDuelRequests = mutableState.pendingDuelRequests.filter(
        (r: { targetClientId: string }) => r.targetClientId !== partnerClientId
      );
      mutableState.pendingDuelRequests.push({
        fromClientId: clientId,
        fromProfileName: clientForQueue.profile.name,
        targetClientId: partnerClientId,
        songTitle: queuePayload.songTitle,
        gameMode: queuePayload.gameMode || 'duel',
        timestamp: Date.now(),
      });
    }
  }

  const queueItem: QueueItem = {
    id: `queue-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    songId: queuePayload.songId,
    songTitle: queuePayload.songTitle,
    songArtist: queuePayload.songArtist,
    addedBy: clientForQueue.profile?.name || clientForQueue.name,
    addedAt: Date.now(),
    companionCode: clientForQueue.connectionCode,
    status: 'pending',
    playerId: queuePayload.playerId || clientForQueue.profile?.id,
    playerName: queuePayload.playerName || clientForQueue.profile?.name,
    partnerId: queuePayload.partnerId,
    partnerName: queuePayload.partnerName,
    gameMode: queuePayload.gameMode || 'single',
    difficulty: queuePayload.difficulty,
    playerMicSource: queuePayload.playerMicSource,
    partnerMicSource: queuePayload.partnerMicSource,
    // R39/P4: gewähltes Desktop-Mikrofon (Konfig-ID + Anzeigename) —
    // der Desktop löst die ID beim Start auf (resolveMicDeviceId).
    playerMicId: queuePayload.playerMicId,
    partnerMicId: queuePayload.partnerMicId,
    playerMicName: queuePayload.playerMicName,
    partnerMicName: queuePayload.partnerMicName,
    duetPartsSwapped: queuePayload.duetPartsSwapped,
  };

  mutableState.songQueue.push(queueItem);
  clientForQueue.queueCount = clientPendingCount + 1;
  mobileClients.set(clientId, clientForQueue);

  return Response.json({
    success: true,
    queueItem,
    queue: mutableState.songQueue.filter(q => q.status !== 'completed'),
    message: 'Song added to queue',
    slotsRemaining: 3 - clientForQueue.queueCount,
  });
}

export async function handleReorderQueue(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  // Reorder pending queue items.
  // R39/P7: The remote-lock holder (controlling companion) may reorder
  // ALL pending items (full-queue drag&drop on the phone, main-app
  // parity); everyone else can still reorder only their OWN items.
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 401 });
  }
  const reorderPayload = payload as { orderedIds: string[] };
  const reorderClient = mobileClients.get(clientId);
  if (!reorderClient) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 401 });
  }

  if (!Array.isArray(reorderPayload.orderedIds) || reorderPayload.orderedIds.length === 0) {
    return Response.json({ success: false, message: 'Invalid ordered IDs' }, { status: 400 });
  }

  // R39/P7: Remote-lock holders reorder across ALL pending items; the
  // desktop host (auth) too.
  const reorderHoldsLock = mutableState.remoteControlState.lockedBy === clientId;
  const reorderAll = reorderHoldsLock || requireAuth(request);

  // Get all pending items belonging to this user
  const userPendingItems = reorderAll
    ? mutableState.songQueue.filter(q => q.status === 'pending')
    : mutableState.songQueue.filter(
      q => q.companionCode === reorderClient.connectionCode && q.status === 'pending'
    );

  // Verify all orderedIds belong to the allowed set and are pending
  const userPendingIds = new Set(userPendingItems.map(q => q.id));
  for (const id of reorderPayload.orderedIds) {
    if (!userPendingIds.has(id)) {
      return Response.json({ success: false, message: reorderAll ? 'Unknown or non-pending item' : 'Cannot reorder items that are not yours' }, { status: 403 });
    }
  }

  // Rebuild the global queue: keep non-user items in place, reorder user's items
  const orderedSet = new Set(reorderPayload.orderedIds);
  const reorderedUserItems = reorderPayload.orderedIds
    .map(id => mutableState.songQueue.find(q => q.id === id))
    .filter(Boolean) as typeof mutableState.songQueue;

  // Build new queue: insert reordered items where the first user item was
  const newQueue: typeof mutableState.songQueue = [];
  let userItemsInserted = false;

  for (const item of mutableState.songQueue) {
    if (orderedSet.has(item.id)) {
      if (!userItemsInserted) {
        newQueue.push(...reorderedUserItems);
        userItemsInserted = true;
      }
      // Skip — already inserted in new order
    } else {
      newQueue.push(item);
    }
  }

  mutableState.songQueue = newQueue;

  return Response.json({
    success: true,
    message: 'Queue reordered',
    queue: mutableState.songQueue.filter(q => q.status !== 'completed'),
  });
}

export async function handleRemoveQueue(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  // Remove song from queue — the creator (matching companionCode) can
  // always remove their own items. R39/P7: the remote-lock holder
  // (controlling companion) may remove ANY pending item — the ✕-buttons
  // on the phone previously did nothing for songs wished by others,
  // although the queue view (main-app parity) shows them all.
  const removePayload = payload as { itemId: string };
  const requestingClient = mobileClients.get(clientId);
  if (!requestingClient) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 401 });
  }
  const itemIndex = mutableState.songQueue.findIndex(q => q.id === removePayload.itemId);

  if (itemIndex !== -1) {
    const item = mutableState.songQueue[itemIndex];
    // Ownership check: own songs always; other songs only with the
    // remote lock (or desktop host auth).
    const removeOwnsItem = item.companionCode === requestingClient.connectionCode;
    const removeHoldsLock = mutableState.remoteControlState.lockedBy === clientId;
    if (!removeOwnsItem && !removeHoldsLock && !requireAuth(request)) {
      return Response.json({ success: false, message: 'You can only remove your own songs' }, { status: 403 });
    }
    // Don't allow removing a song that is currently playing
    if (item.status === 'playing') {
      return Response.json({ success: false, message: 'Cannot remove a song that is currently playing' }, { status: 400 });
    }
    if (removeOwnsItem && requestingClient.queueCount > 0) {
      requestingClient.queueCount--;
      mobileClients.set(clientId, requestingClient);
    }
    mutableState.songQueue.splice(itemIndex, 1);
    return Response.json({ success: true, message: 'Song removed from queue' });
  }
  return Response.json({ success: false, message: 'Item not found' }, { status: 404 });
}

export async function handleClearQueue(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { request, clientId } = ctx;
  // R39/P7: Clear the ENTIRE companion queue (all pending items, all
  // requesters). Called by the desktop's Clear-All (host auth) and by
  // the controlling companion (remote lock). Playing items keep their
  // status (the running song is not aborted by a queue clear).
  const clearClient = mobileClients.get(clientId);
  const clearAuthorized = requireAuth(request)
    || (clientId && clearClient && mutableState.remoteControlState.lockedBy === clientId);
  if (!clearAuthorized) {
    return Response.json({ success: false, message: 'Remote control is not held — take control first' }, { status: 403 });
  }
  const clearedCount = mutableState.songQueue.filter(q => q.status === 'pending').length;
  // Reset every companion's queue counter (their pending songs are gone)
  for (const [cId, client] of mobileClients.entries()) {
    if (client.queueCount > 0) {
      client.queueCount = 0;
      mobileClients.set(cId, client);
    }
  }
  mutableState.songQueue = mutableState.songQueue.filter(q => q.status === 'playing');
  // R39/P7: Desktop-local entries are cleared as well — Clear All means
  // the whole queue (the desktop clears its zustand queue itself via
  // the remote-queue-clear event; this keeps both sides consistent).
  mutableState.desktopQueue = [];
  return Response.json({ success: true, message: 'Queue cleared', clearedCount });
}

export async function handleSyncDesktopQueue(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // R39/P7: The desktop mirrors its local (zustand) queue here so the
  // companion queue view can show the FULL queue (main-app parity).
  // Host auth only — companions never write this.
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const syncPayload = payload as { items?: Array<{
    id: string;
    songId: string;
    songTitle: string;
    songArtist: string;
    playerName?: string;
    partnerName?: string;
    gameMode?: 'single' | 'duel' | 'duet';
    status?: string;
    addedAt?: number;
    playerMicSource?: 'companion' | 'microphone';
    partnerMicSource?: 'companion' | 'microphone';
    playerMicName?: string;
    partnerMicName?: string;
  }> };
  if (!Array.isArray(syncPayload.items)) {
    return Response.json({ success: false, message: 'Invalid items' }, { status: 400 });
  }
  mutableState.desktopQueue = syncPayload.items
    .filter(it => it && typeof it.id === 'string' && typeof it.songId === 'string')
    .slice(0, 100)
    .map(it => ({
      id: it.id,
      songId: it.songId,
      songTitle: it.songTitle || '',
      songArtist: it.songArtist || '',
      addedBy: it.playerName || 'Desktop',
      addedAt: typeof it.addedAt === 'number' ? it.addedAt : Date.now(),
      companionCode: 'desktop',
      status: (it.status === 'playing' ? 'playing' : 'pending') as 'pending' | 'playing',
      playerId: undefined,
      playerName: it.playerName,
      partnerName: it.partnerName,
      gameMode: it.gameMode,
      playerMicSource: it.playerMicSource,
      partnerMicSource: it.partnerMicSource,
      playerMicName: it.playerMicName,
      partnerMicName: it.partnerMicName,
      isDesktop: true as const,
    }));
  return Response.json({ success: true, count: mutableState.desktopQueue.length });
}

export async function handleMarkPlaying(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Mark a song as currently playing (called by main app or queue screen)
  // Auth: require admin PIN
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const playingPayload = payload as { itemId: string };
  const playingItem = mutableState.songQueue.find(q => q.id === playingPayload.itemId);

  if (playingItem) {
    // R51/Bug10 — Mark all other 'playing' items as COMPLETED (they
    // were played!) instead of flipping them back to 'pending', which
    // kept finished songs alive in the companion queue forever. Also
    // decrement the adding companion's queueCount (frees a slot), the
    // same way 'queuecompleted' does.
    mutableState.songQueue.forEach(q => {
      if (q.status === 'playing' && q.id !== playingItem.id) {
        q.status = 'completed';
        const client = Array.from(mobileClients.values()).find(
          c => c.connectionCode === q.companionCode
        );
        if (client && client.queueCount > 0) {
          client.queueCount--;
          mobileClients.set(client.id, client);
        }
      }
    });

    playingItem.status = 'playing';

    return Response.json({
      success: true,
      message: 'Song marked as playing',
      item: playingItem,
    });
  }
  return Response.json({ success: false, message: 'Item not found' }, { status: 404 });
}

export async function handleCompletePlaying(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { request } = ctx;
  // R51/Bug10 — Song abgebrochen oder beendet: ALLE aktuell 'playing'-
  // Items der Server-Queue abschließen. Der Desktop kennt die itemId
  // beim Abbruch (Pause-Dialog) nicht unbedingt — diese Aktion ist
  // idempotent und braucht keine itemId. Bisher blieb ein abgebrochener
  // Song in der Companion-Queue ewig als "Läuft" stehen.
  // Auth: require admin PIN (host requests are always trusted)
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  let completed = 0;
  mutableState.songQueue.forEach(q => {
    if (q.status === 'playing') {
      q.status = 'completed';
      completed++;
      const client = Array.from(mobileClients.values()).find(
        c => c.connectionCode === q.companionCode
      );
      if (client && client.queueCount > 0) {
        client.queueCount--;
        mobileClients.set(client.id, client);
      }
    }
  });
  return Response.json({ success: true, completed });
}

export async function handleQueueCompleted(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Mark a song as completed (called by main app)
  // Auth: require admin PIN
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const completedPayload = payload as { itemId: string };
  const completedItem = mutableState.songQueue.find(q => q.id === completedPayload.itemId);

  if (completedItem) {
    completedItem.status = 'completed';

    // Update companion's queue count
    const completedClient = Array.from(mobileClients.values()).find(
      c => c.connectionCode === completedItem.companionCode
    );
    if (completedClient && completedClient.queueCount > 0) {
      completedClient.queueCount--;
      mobileClients.set(completedClient.id, completedClient);
    }

    return Response.json({ success: true, message: 'Song marked as completed' });
  }
  return Response.json({ success: false, message: 'Item not found' }, { status: 404 });
}

export async function handleResults(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // Store game results for social features
  // Auth: require admin PIN
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  mutableState.lastGameResults = payload as typeof mutableState.lastGameResults;
  return Response.json({ success: true, message: 'Results stored' });
}
