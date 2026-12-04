'use client';

import { useCallback, useEffect, useState } from 'react';

// ── Shared video-input device registry ──
// WebcamSettingsPanel / WebcamQuickControls previously each created an
// independent useWebcamBackground() instance just to read the camera list —
// their lists could diverge from the active WebcamBackground (stale entries,
// empty labels before permission, no hot-plug updates). This module-level
// store gives every consumer the SAME list: enumerated once, kept fresh via
// the `devicechange` event, and updated for all subscribers whenever any
// instance refreshes (e.g. after the WebcamBackground gains permission and
// device labels become available).

let cachedDevices: MediaDeviceInfo[] = [];
const listeners = new Set<() => void>();
let listenerAttached = false;

function devicesSignature(list: MediaDeviceInfo[]): string {
  return list.map(d => `${d.deviceId}:${d.label}:${d.kind}`).join('|');
}

function notify(): void {
  for (const listener of listeners) listener();
}

async function enumerateVideoInputs(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const deviceList = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = deviceList.filter(d => d.kind === 'videoinput');
    // Only notify when the observable list actually changed (id/label/kind).
    if (devicesSignature(videoDevices) !== devicesSignature(cachedDevices)) {
      cachedDevices = videoDevices;
      notify();
    }
  } catch {
    // Enumeration can fail on insecure contexts — keep the previous list.
  }
}

function ensureDeviceChangeListener(): void {
  if (listenerAttached || typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
  listenerAttached = true;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    void enumerateVideoInputs();
  });
}

/**
 * Shared camera device list. All mounted consumers see the same list and
 * stay in sync (hot-plug via `devicechange`, label updates after permission).
 */
export function useVideoInputDevices(): {
  devices: MediaDeviceInfo[];
  refreshDevices: () => Promise<void>;
} {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>(cachedDevices);

  useEffect(() => {
    const update = () => setDevices(cachedDevices);
    listeners.add(update);
    ensureDeviceChangeListener();
    // Initial enumeration for the first consumer (and catch-up for later ones).
    void enumerateVideoInputs();
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);

  const refreshDevices = useCallback(async () => {
    await enumerateVideoInputs();
  }, []);

  return { devices, refreshDevices };
}
