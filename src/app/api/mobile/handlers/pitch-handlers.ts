// POST handlers for the pitch family: 'pitch' (single frame, legacy path)
// and 'batch_pitch' (batched frames, HTTP fallback while the phone's own
// socket is down).
import type { PitchData } from '../mobile-types';
import {
  mobileClients,
  latestPitchData,
  relayPitchToFeedSockets,
} from '../mobile-state';
import type { HandlerContext } from './types';

export async function handlePitch(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Mobile client sends pitch data
  const pitchPayload = payload as PitchData;
  // Input validation: frequency 20-2000 Hz, clarity 0-1, volume 0-1
  if (pitchPayload.frequency !== null && pitchPayload.frequency !== undefined) {
    if (typeof pitchPayload.frequency !== 'number' || pitchPayload.frequency < 20 || pitchPayload.frequency > 2000) {
      return Response.json({ success: false, message: 'Invalid frequency (must be 20-2000 Hz)' }, { status: 400 });
    }
  }
  if (typeof pitchPayload.clarity !== 'number' || pitchPayload.clarity < 0 || pitchPayload.clarity > 1) {
    return Response.json({ success: false, message: 'Invalid clarity (must be 0-1)' }, { status: 400 });
  }
  if (typeof pitchPayload.volume !== 'number' || pitchPayload.volume < 0 || pitchPayload.volume > 1) {
    return Response.json({ success: false, message: 'Invalid volume (must be 0-1)' }, { status: 400 });
  }
  if (clientId) {
    const client = mobileClients.get(clientId);
    if (!client) return Response.json({ success: true, received: true });
    client.lastActivity = Date.now();
    // R94-5 parity with batch_pitch: stamp the SERVER receive time
    // (phone clocks can skew) so desktop TTL checks stay reliable.
    const stamped = { ...pitchPayload, timestamp: Date.now() };
    client.pitchData = stamped;
    mobileClients.set(clientId, client);
    latestPitchData.set(clientId, stamped);
    // R120: relay into the desktop's pitch-feed sockets — a phone that
    // sends via HTTP (single-frame legacy path) still reaches the host
    // as a PUSH event; no desktop watchdog needs to poll for it.
    relayPitchToFeedSockets({
      clientId,
      code: client.connectionCode,
      data: stamped,
      profile: client.profile
        ? { id: client.profile.id, name: client.profile.name, color: client.profile.color }
        : null,
    });
  }
  return Response.json({ success: true, received: true });
}

export async function handleBatchPitch(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { clientId } = ctx;
  // Batch pitch upload: receives multiple pitch frames in one request.
  // Stores only the LAST frame in latestPitchData (for the 10Hz host polling).
  const batchPayload = payload as { frames: PitchData[] };

  // Validate payload shape
  if (!Array.isArray(batchPayload.frames) || batchPayload.frames.length === 0) {
    return Response.json({ success: false, message: 'batch_pitch requires a non-empty frames array' }, { status: 400 });
  }
  if (batchPayload.frames.length > 20) {
    return Response.json({ success: false, message: 'batch_pitch max 20 frames per request' }, { status: 400 });
  }

  // Validate each frame (same rules as single pitch)
  for (const frame of batchPayload.frames) {
    if (frame.frequency !== null && frame.frequency !== undefined) {
      if (typeof frame.frequency !== 'number' || frame.frequency < 20 || frame.frequency > 2000) {
        return Response.json({ success: false, message: 'Invalid frequency in batch frame (must be 20-2000 Hz)' }, { status: 400 });
      }
    }
    if (typeof frame.clarity !== 'number' || frame.clarity < 0 || frame.clarity > 1) {
      return Response.json({ success: false, message: 'Invalid clarity in batch frame (must be 0-1)' }, { status: 400 });
    }
    if (typeof frame.volume !== 'number' || frame.volume < 0 || frame.volume > 1) {
      return Response.json({ success: false, message: 'Invalid volume in batch frame (must be 0-1)' }, { status: 400 });
    }
  }

  if (clientId) {
    const client = mobileClients.get(clientId);
    if (!client) return Response.json({ success: true, received: true, frameCount: 0 });
    client.lastActivity = Date.now();

    // Store only the last frame — this is what the host polls via latestPitchData
    // R94-5: stamp the SERVER receive time (phone clocks can skew) so
    // the desktop's stale-frame TTL compares against a reliable clock.
    const lastFrame = { ...batchPayload.frames[batchPayload.frames.length - 1], timestamp: Date.now() };
    client.pitchData = lastFrame;
    mobileClients.set(clientId, client);
    latestPitchData.set(clientId, lastFrame);

    // R120 — PULL → PUSH: the phone only batches over HTTP because its
    // OWN socket is down (standby / network flap). Relay the frame into
    // the desktop's pitch-feed sockets so it arrives as a PUSH event:
    // while the desktop's pitch socket is connected, NO watchdog needs
    // to HTTP-poll at all — push and pull can never run in parallel
    // again, and a fallback phone no longer produces a 5-10 Hz pull
    // stream for the rest of the song. (The store write above stays —
    // it is the catch-up snapshot for consumers whose socket is down.)
    relayPitchToFeedSockets({
      clientId,
      code: client.connectionCode,
      data: lastFrame,
      profile: client.profile
        ? { id: client.profile.id, name: client.profile.name, color: client.profile.color }
        : null,
    });
  }
  return Response.json({ success: true, received: true, frameCount: batchPayload.frames.length });
}
