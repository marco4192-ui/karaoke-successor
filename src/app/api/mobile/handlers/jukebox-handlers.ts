// POST handlers for the jukebox: 'jukebox' (wishlist add),
// 'jukebox_wishlist_remove' and 'jukeboxstate' (desktop mirror state).
import type { QueueItem } from '../mobile-types';
import {
  mobileClients,
  mutableState,
  MAX_JUKEBOX_PER_CLIENT,
  requireAuth,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handleJukebox(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Add song to jukebox wishlist
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 400 });
  }

  const jukeboxPayload = payload as { songId: string; songTitle: string; songArtist: string; coverImage?: string; duration?: number };
  const clientForJukebox = mobileClients.get(clientId);
  if (!clientForJukebox) return Response.json({ success: false, message: 'Not connected' }, { status: 400 });

  // Enforce max 20 items per clientId
  const clientWishlistCount = mutableState.jukeboxWishlist.filter(
    q => q.companionCode === clientForJukebox.connectionCode
  ).length;
  if (clientWishlistCount >= MAX_JUKEBOX_PER_CLIENT) {
    return Response.json({
      success: false,
      message: `Maximum ${MAX_JUKEBOX_PER_CLIENT} wishlist songs per companion`,
    }, { status: 400 });
  }

  const wishlistItem: QueueItem = {
    id: `wish-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    ...jukeboxPayload,
    addedBy: clientForJukebox.profile?.name || clientForJukebox.name,
    addedAt: Date.now(),
    companionCode: clientForJukebox.connectionCode,
    status: 'pending',
  };

  mutableState.jukeboxWishlist.push(wishlistItem);

  return Response.json({
    success: true,
    wishlistItem,
    message: 'Song added to wishlist',
  });
}

export async function handleJukeboxWishlistRemove(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Remove song from jukebox wishlist — only the creator (matching companionCode) can remove
  if (!clientId) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 403 });
  }
  const removeWishPayload = payload as { itemId: string };
  const requestingWishClient = mobileClients.get(clientId);
  if (!requestingWishClient) {
    return Response.json({ success: false, message: 'Not connected' }, { status: 403 });
  }
  const wishIndex = mutableState.jukeboxWishlist.findIndex(q => q.id === removeWishPayload.itemId);

  if (wishIndex !== -1) {
    const wishItem = mutableState.jukeboxWishlist[wishIndex];
    // Ownership check: only the companion that added this song can remove it
    if (wishItem.companionCode !== requestingWishClient.connectionCode) {
      return Response.json({ success: false, message: 'You can only remove your own songs' }, { status: 403 });
    }
    mutableState.jukeboxWishlist.splice(wishIndex, 1);
    return Response.json({ success: true, message: 'Song removed from wishlist' });
  }
  return Response.json({ success: false, message: 'Item not found' }, { status: 404 });
}

// R33/P8: Desktop pushes the jukebox mirror state (filters, pool,
// shuffle, repeat, lyrics) so the companion Jukebox view is in sync.
export async function handleJukeboxState(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized. Provide correct PIN.' }, { status: 401 });
  }
  const jbPayload = payload as Record<string, unknown>;
  if (jbPayload && typeof jbPayload === 'object') {
    mutableState.jukeboxState = jbPayload;
    return Response.json({ success: true });
  }
  return Response.json({ success: false, message: 'Invalid jukebox state payload' }, { status: 400 });
}
