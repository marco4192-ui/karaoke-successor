'use client';

import { useState, useEffect, useCallback } from 'react';
import { applyTheme, getStoredTheme, DEFAULT_THEME } from '@/lib/game/themes';
import { preloadLibrary } from '@/lib/game/library-preload';
import { ensureMicDeviceWatch } from '@/lib/audio/mic-device-resolver';
import { initCompanionHttpsInfo } from '@/lib/qr-code';

/** Shared browser fullscreen helper (Escape exits — unavoidable with browser API) */
function toggleBrowserFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

/**
 * Enter fullscreen preferring Tauri native API.
 * Exported so other components (auto-fullscreen, exit button) can reuse it.
 */
export async function enterFullscreen() {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      const isFs = await win.isFullscreen();
      if (!isFs) await win.setFullscreen(true);
      return;
    } catch {
      // Fall through to browser API
    }
  }
  if (!document.fullscreenElement) {
    await document.documentElement.requestFullscreen().catch(() => {});
  }
}

/**
 * Exit fullscreen preferring Tauri native API.
 */
export async function exitFullscreen() {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      const isFs = await win.isFullscreen();
      if (isFs) await win.setFullscreen(false);
      return;
    } catch {
      // Fall through to browser API
    }
  }
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  }
}

/**
 * Encapsulates all app-level initialization effects that run on mount
 * and a few reactive effects (fullscreen tracking, theme sync, etc.).
 *
 * Returns `isMounted` (for Tauri hydration guard) and `isFullscreen` /
 * `toggleFullscreen` (for the navbar and fullscreen exit button).
 */
export function useAppEffects() {
  const [isMounted, setIsMounted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Mark as client-side mounted (Tauri hydration guard)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional state sync
    setIsMounted(true);
  }, []);

  // R52/R55/R60-D — HTTPS-Infos des Servers (Port + DuckDNS-Domain +
  // Zertifikats-Quelle) einmalig beim App-Boot ziehen. Im Produktions-Bundle
  // läuft ein HTTPS-Listener (nötig für die Handy-Mikrofon-Freigabe —
  // getUserMedia ist auf http://<LAN-IP> blockiert); im Dev-Betrieb bleibt
  // der Port null. Seit R60-D ist der Cache REAKTIV: QR-Komponenten
  // subscriben via useCompanionHttpsInfo() und rendern neu, sobald diese
  // asynchrone Antwort den Cache füllt — der QR springt dann automatisch
  // von der IP- auf die DuckDNS-Domain-URL um.
  useEffect(() => {
    initCompanionHttpsInfo().catch(() => { /* non-critical */ });
  }, []);

  // Load custom songs from IndexedDB on mount.
  // R84 (user point 2): PRELOAD the whole library right after — the heavy
  // part of the first Library visit (cover URL restore from disk/IndexedDB
  // for every song) now runs in the background while the user is still on
  // the home screen. The R41 snapshot makes the later LibraryScreen mount
  // hit the fast path (instant board, covers already alive) instead of
  // loading on first visit.
  // R87: funneled through the shared coordinator — the title screen triggers
  // the SAME preload the moment it appears (user request: "load the library
  // when the opener starts"), so both callers share one deduplicated run
  // instead of racing the IndexedDB work twice.
  useEffect(() => {
    preloadLibrary().catch(() => { /* already warned inside the coordinator */ });
  }, []);

  // ── Legacy-Avatar-Migration (Fix „Profilbild blockiert das Spiel") ──
  // Vor dem Upload-Fix landeten VOLLAUFLÖSENDE Fotos (5–15 MB base64) im
  // Store; sie werden in JEDEM persistierten Store-Write serialisiert und
  // zusätzlich in jeden Highscore-Eintrag kopiert → Freeze bei jedem
  // Store-Update + LocalStorage-Quota-Überschreitung. Diese Migration
  // komprimiert bestehende Riesen-Avatare EINMALIG im Hintergrund nach
  // (asynchron, nach dem App-Boot, dedupliziert über alle Einträge).
  // Nach dem Durchlauf sind alle Avatare klein — der Check ist danach ein
  // schneller No-Op.
  useEffect(() => {
    let cancelled = false;
    const migrateOversizedAvatars = async () => {
      try {
        const { compressAvatarDataUrl, isOversizedAvatar } = await import('@/lib/profile/avatar');
        const { useGameStore } = await import('@/lib/game/store');

        // Collect every UNIQUE oversized avatar data URL (profiles + the
        // per-highscore copies) — each is compressed exactly once.
        const oversized = new Set<string>();
        const { profiles, highscores } = useGameStore.getState();
        for (const p of profiles) {
          if (isOversizedAvatar(p.avatar)) oversized.add(p.avatar);
        }
        for (const h of highscores) {
          if (isOversizedAvatar(h.playerAvatar)) oversized.add(h.playerAvatar);
        }
        if (oversized.size === 0) return; // nothing to do (the normal case)

        const compressed = new Map<string, string>();
        await Promise.all([...oversized].map(async (url) => {
          const small = await compressAvatarDataUrl(url);
          if (small) compressed.set(url, small);
        }));
        if (cancelled || compressed.size === 0) return;

        // Profiles → updateProfile (persists via the normal store write).
        for (const p of useGameStore.getState().profiles) {
          const small = p.avatar ? compressed.get(p.avatar) : undefined;
          if (small) useGameStore.getState().updateProfile(p.id, { avatar: small });
        }
        // Highscores → single bulk setState (one persist write).
        let hsChanged = false;
        const nextHighscores = useGameStore.getState().highscores.map(h => {
          const small = h.playerAvatar ? compressed.get(h.playerAvatar) : undefined;
          if (small) {
            hsChanged = true;
            return { ...h, playerAvatar: small };
          }
          return h;
        });
        if (hsChanged) {
          useGameStore.setState((_s) => ({ highscores: nextHighscores }));
        }
      } catch { /* non-critical — retried on the next app start */ }
    };
    // Let the app settle first — this is strictly background work.
    const timer = setTimeout(() => { void migrateOversizedAvatars(); }, 8000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // R41/P10: Central mic-device watcher — bind the devicechange listener
  // early and run ONE startup prune of MULTI_MIC_CONFIG so entries for
  // devices that disappeared while the app was closed are gone before any
  // mic picker (party/mode setup, song-start modal, companion push) reads
  // the config. Every later hotplug re-prunes via the same listener.
  useEffect(() => {
    ensureMicDeviceWatch();
  }, []);

  // Apply stored theme on app start + listen for runtime changes.
  // R88: without a stored preference the official AfterTen brand theme is
  // applied as the default (applyTheme then persists that choice, so the
  // settings picker stays the single source of truth from here on).
  useEffect(() => {
    applyTheme(getStoredTheme() ?? DEFAULT_THEME);

    const handleThemeChange = () => {
      const theme = getStoredTheme();
      if (theme) {
        applyTheme(theme);
      }
    };

    // Both event names are registered for backward compatibility:
    // "themeChange" is the original event name; "themeChanged" was added later.
    // The Tauri backend may dispatch either depending on the version.
    window.addEventListener('themeChanged', handleThemeChange);
    window.addEventListener('themeChange', handleThemeChange);

    return () => {
      window.removeEventListener('themeChanged', handleThemeChange);
      window.removeEventListener('themeChange', handleThemeChange);
    };
  }, []);

  // Redirect ?mobile=1 to /mobile companion app route
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mobile') !== null) {
      const profile = params.get('profile');
      const targetUrl = profile ? `/mobile?profile=${encodeURIComponent(profile)}` : '/mobile';
      window.location.replace(targetUrl);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    // Prefer Tauri native fullscreen — it does NOT exit on Escape,
    // unlike the browser Fullscreen API which has hardcoded Escape-to-exit.
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        win.isFullscreen().then(isFs => {
          win.setFullscreen(!isFs).catch(() => {});
        }).catch(() => {
          toggleBrowserFullscreen();
        });
      }).catch(() => {
        toggleBrowserFullscreen();
      });
      return;
    }
    toggleBrowserFullscreen();
  }, []);

  // Track fullscreen state from both Tauri and browser sources
  useEffect(() => {
    // Browser fullscreen change
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    // Tauri fullscreen change (if available) — use v2 API via dynamic import
    let tauriUnlisten: (() => void) | null = null;
    let aborted = false;
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
        if (aborted) return;
        getCurrentWindow().onResized(() => {
          getCurrentWindow().isFullscreen().then((isFs: boolean) => {
            if (aborted) return;
            setIsFullscreen(isFs);
          }).catch(() => {});
        }).then((unlisten: () => void) => {
          tauriUnlisten = unlisten;
        }).catch(() => {});
      }).catch(() => {});
    }

    return () => {
      aborted = true;
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      tauriUnlisten?.();
    };
  }, []);

  return {
    isMounted,
    isFullscreen,
    toggleFullscreen,
  } as const;
}
