'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import { io, Socket } from 'socket.io-client';
import { StorageKeys, setItem, removeItem, getString } from '@/lib/storage';
import type { MobileProfile, GameState, DesktopSettingsSnapshot } from '@/components/screens/mobile/mobile-types';
import type { BrSingingEvent } from '@/lib/socketio-events';

interface UseMobileConnectionCallbacks {
  onProfileLoaded: (_profile: MobileProfile) => void;
  onProfileFieldsLoaded: (_name: string, _color: string, _avatar: string | null) => void;
  onGameStateUpdate: (_gameState: GameState) => void;
  onError: (_error: string) => void;
  onSongEnd: () => void;
  /** Live Battle-Royale singing feedback pushed by the desktop (~2 Hz,
   *  only while a BR round is playing). Optional — unused callbacks are fine. */
  onBrSinging?: (_data: BrSingingEvent) => void;
  /** R34: the desktop assigned/cleared THIS phone's profile server-side
   *  (party setup assign panel, settings, name-dedup rebind). The phone
   *  adopts the profile instantly so it sings as the right player. */
  onProfileAssigned?: (_profile: MobileProfile | null) => void;
  /** R35: the server lost this phone's client record (5-min inactivity purge
   *  while the phone was in standby) and just recreated it from the socket
   *  register/heartbeat. The profile claim was purged with the record — the
   *  phone should re-claim its local profile so the desktop recognizes it
   *  as "via Companion" connected again. */
  onClientRestored?: () => void;
}

interface RawGameState {
  currentSong?: GameState['currentSong'];
  isPlaying?: boolean;
  songEnded?: boolean;
  queueLength?: number;
  isAdPlaying?: boolean;
  gameMode?: string | null;
  singalongTurn?: GameState['singalongTurn'];
  cptmTurn?: GameState['cptmTurn'];
  tournamentMatchId?: string | null;
  companionScores?: GameState['companionScores'];
  currentScreen?: string;
  partyGameMode?: string | null;
  partySetupState?: GameState['partySetupState'];
  votingSongs?: GameState['votingSongs'];
  partyLibrarySong?: GameState['partyLibrarySong'];
  isPartyModeActive?: boolean;
  desktopDialog?: GameState['desktopDialog'];
  pauseInitiator?: string | null;
  ptmPhase?: GameState['ptmPhase'];
  ptmIntroData?: GameState['ptmIntroData'];
  brGameData?: GameState['brGameData'];
  medleyGameData?: GameState['medleyGameData'];
  tournamentBracketData?: GameState['tournamentBracketData'];
  viralSongIds?: string[];
  mottoParty?: GameState['mottoParty'];
  difficulty?: 'easy' | 'medium' | 'hard';
  recentParties?: GameState['recentParties'];
  // R52 — Standard-Spiele mit Companion-Eingabequelle: Die 2-Pusher des
  // Desktops liefern players (Profil-IDs) + deviceAssignment mit. Ohne diese
  // Felder weiß das Handy nie, dass es selbst singen soll (Auto-Sing-Bedingung
  // isStandardCompanionSinger blieb für immer false → Mikro startete nie).
  players?: GameState['players'];
  deviceAssignment?: GameState['deviceAssignment'];
  // R110 (user point 5): die Liste der Desktop-Mikrofone — der Desktop pusht
  // sie seit jeher im 2s-Gamestate-Push, aber parseGameState ließ das Feld
  // weg. Dadurch konnte die Companion-App (Duell-Gegner-Auswahl, Chat-
  // Challenge-Accept) NIEMALS ein bestimmtes Mikrofon anbieten — nur die
  // generische Auswahl Companion vs. Mikrofon (auto).
  availableMics?: GameState['availableMics'];
}

function parseGameState(raw: RawGameState): GameState {
  return {
    currentSong: raw.currentSong ?? null,
    isPlaying: raw.isPlaying ?? false,
    songEnded: raw.songEnded ?? false,
    queueLength: raw.queueLength ?? 0,
    isAdPlaying: raw.isAdPlaying ?? false,
    gameMode: (raw.gameMode as GameState['gameMode']) ?? null,
    singalongTurn: raw.singalongTurn ?? null,
    cptmTurn: raw.cptmTurn ?? null,
    tournamentMatchId: raw.tournamentMatchId ?? null,
    companionScores: raw.companionScores ?? null,
    currentScreen: raw.currentScreen,
    partyGameMode: raw.partyGameMode ?? null,
    partySetupState: raw.partySetupState ?? null,
    votingSongs: raw.votingSongs,
    partyLibrarySong: raw.partyLibrarySong ?? null,
    isPartyModeActive: raw.isPartyModeActive,
    desktopDialog: raw.desktopDialog ?? null,
    pauseInitiator: raw.pauseInitiator ?? null,
    ptmPhase: raw.ptmPhase ?? null,
    ptmIntroData: raw.ptmIntroData ?? null,
    brGameData: raw.brGameData ?? null,
    medleyGameData: raw.medleyGameData ?? null,
    tournamentBracketData: raw.tournamentBracketData ?? null,
    viralSongIds: raw.viralSongIds ?? [],
    mottoParty: raw.mottoParty ?? null,
    difficulty: raw.difficulty ?? 'medium',
    recentParties: raw.recentParties ?? undefined,
    // R52 — Auto-Sing für Standard-Spiele (P1/P2 via Companion): beide Felder
    // kommen im Merge des 2s-Pushes an; undefined = Standard-Spiel ohne
    // Companion-Eingabe (die Auto-Sing-Bedingung bleibt false).
    players: raw.players ?? null,
    deviceAssignment: raw.deviceAssignment ?? null,
    // R110 (user point 5): Desktop-Mikrofone durchreichen (vorher gedroppt
    // → DevicePicker auf dem Handy zeigte nie die Mikrofon-Auswahl)
    availableMics: raw.availableMics ?? [],
  };
}

const INITIAL_GAME_STATE: GameState = {
  currentSong: null,
  isPlaying: false,
  songEnded: false,
  queueLength: 0,
  isAdPlaying: false,
  gameMode: null,
  singalongTurn: null,
  cptmTurn: null,
  tournamentMatchId: null,
  companionScores: null,
  currentScreen: undefined,
  partyGameMode: null,
  partySetupState: null,
  ptmPhase: null,
  ptmIntroData: null,
  medleyGameData: null,
  viralSongIds: [],
  mottoParty: null,
  difficulty: 'medium',
};

export function useMobileConnection(callbacks: UseMobileConnectionCallbacks) {
  // Store callbacks in refs so connect() stays stable across renders
  const callbacksRef = useRef(callbacks);
  // R136: callback ref sync after commit (react-hooks/refs) — readers are
  // the socket/HTTP event handlers (event-time).
  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  const [clientId, setClientId] = useState<string | null>(null);
  const [connectionCode, setConnectionCode] = useState<string>('');
  const [isConnected, setIsConnected] = useState(false);
  const [gameState, setGameState] = useState<GameState>(INITIAL_GAME_STATE);

  // R33/P16+: Desktop-Settings-Snapshot (Werte + Webcam-Config +
  // Standard-Schwierigkeit). Wird NICHT mehr mit dem 2s-Gamestate gepusht —
  // stattdessen zieht dieser Companion den Snapshot bei jeder (Neu-)Anmeldung
  // (GET action=settingssnapshot) und abonniert den Socket.IO-Push-on-Change
  // ('settings-snapshot'), den der Desktop nur bei tatsächlichen Änderungen
  // auslöst. Das reduziert den Traffic massiv und hält die Werte trotzdem
  // aktuell.
  const [settingsSnapshot, setSettingsSnapshot] = useState<DesktopSettingsSnapshot | null>(null);
  const loadSettingsSnapshot = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=settingssnapshot');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.snapshot && typeof data.snapshot === 'object') {
        setSettingsSnapshot(data.snapshot as DesktopSettingsSnapshot);
      }
    } catch {
      // Non-critical — the next (re)connect or push retries the pull.
    }
  }, []);

  const heartbeatIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isConnectingRef = useRef(false);
  const gameStateRef = useRef(gameState);
  // R136: mirror sync after commit (react-hooks/refs) — readers/writers are
  // the socket/HTTP event handlers (event-time); the sync converges with
  // their writes after each commit.
  useEffect(() => {
    gameStateRef.current = gameState;
  });

  // Socket.IO connection ref
  const socketRef = useRef<Socket | null>(null);
  const socketConnectedRef = useRef(false);

  // Keep isConnectedRef in sync for use in setTimeout callbacks
  const isConnectedRef = useRef(isConnected);
  useEffect(() => { isConnectedRef.current = isConnected; }, [isConnected]);

  // clientIdRef tracks the latest clientId for use in callbacks that run
  // after the component may have re-rendered (e.g. disconnect, wake-up).
  const clientIdRef = useRef(clientId);
  // R136: mirror sync after commit (react-hooks/refs) — readers are
  // event-time (wake-up/connect handlers).
  useEffect(() => {
    clientIdRef.current = clientId;
  });

  // ─── Process game state update (shared by Socket.IO and HTTP fallback) ───
  const processGameStateUpdate = useCallback((rawGameState: RawGameState) => {
    const prevSongEnded = gameStateRef.current.songEnded || false;

    const parsed = parseGameState(rawGameState);
    // Explicitly update ref so the next poll sees the latest state
    // immediately, without depending on React render timing.
    gameStateRef.current = parsed;
    setGameState(parsed);
    callbacksRef.current.onGameStateUpdate(parsed);

    const newSongEnded = parsed.songEnded || false;
    if (newSongEnded && !prevSongEnded) {
      callbacksRef.current.onSongEnd();
    }
  }, []);

  // ─── Socket.IO Connection (real-time, replaces polling) ───
  useEffect(() => {
    // Only connect Socket.IO after we have a clientId from HTTP
    if (!clientId || !isConnected) return;

    const socketUrl = typeof window !== 'undefined' ? window.location.origin : '';

    const socket = io(socketUrl, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
      timeout: 20000,
    });

    socket.on('connect', () => {
      // eslint-disable-next-line no-console
      console.log('[Socket.IO Companion] Connected:', socket.id);
      socketConnectedRef.current = true;
      // Register as companion with our clientId
      socket.emit('companion:register', { clientId });
      // R33/P16+: (Re)connect after absence — the desktop may have changed
      // settings while this phone was offline. PULL the current snapshot
      // (the server pushes changes live, but a pull heals any gap).
      loadSettingsSnapshot();
    });

    socket.on('disconnect', (reason) => {
      // eslint-disable-next-line no-console
      console.debug('[Socket.IO Companion] Disconnected:', reason);
      socketConnectedRef.current = false;
    });

    // ─── Receive game state updates via WebSocket (PUSH, no polling!) ───
    socket.on('gamestate', (data: { gameState: RawGameState }) => {
      processGameStateUpdate(data.gameState);
    });

    // ─── Receive difficulty updates ───
    socket.on('difficulty', (data: { difficulty: 'easy' | 'medium' | 'hard' }) => {
      const current = gameStateRef.current;
      const updated = { ...current, difficulty: data.difficulty };
      gameStateRef.current = updated;
      setGameState(updated);
      callbacksRef.current.onGameStateUpdate(updated);
    });

    // ─── R33/P16+: Settings snapshot — push-on-change from the desktop ───
    // Only fired when a desktop setting ACTUALLY changed (server-side change
    // detection) — no periodic traffic.
    socket.on('settings-snapshot', (data: { snapshot: DesktopSettingsSnapshot }) => {
      if (data?.snapshot && typeof data.snapshot === 'object') {
        setSettingsSnapshot(data.snapshot);
      }
    });

    // ─── Receive pause state updates ───
    socket.on('pause-state', (data: { isPaused: boolean; pauseInitiator: string | null }) => {
      const current = gameStateRef.current;
      const updated = { ...current, isPlaying: !data.isPaused, pauseInitiator: data.pauseInitiator };
      gameStateRef.current = updated;
      setGameState(updated);
      callbacksRef.current.onGameStateUpdate(updated);
    });

    // ─── Receive dialog/overlay updates ───
    socket.on('desktop-dialog', (data: { dialog: string | null; dialogData?: Record<string, unknown> }) => {
      const current = gameStateRef.current;
      const updated = { ...current, desktopDialog: data.dialog as GameState['desktopDialog'] };
      gameStateRef.current = updated;
      setGameState(updated);
      callbacksRef.current.onGameStateUpdate(updated);
    });

    // ─── Receive party-leave overlay ───
    socket.on('party-leave', (data: { show: boolean }) => {
      // Dispatch custom event for the companion UI to react
      window.dispatchEvent(new CustomEvent('socket-party-leave', { detail: data }));
    });

    // ─── Receive live Battle-Royale singing feedback (per-player pitch/hit
    // monitor pushed by the desktop while a BR round plays, ~2 Hz) ───
    socket.on('br-singing', (data: BrSingingEvent) => {
      callbacksRef.current.onBrSinging?.(data);
    });

    // ─── R34: profile assigned/cleared server-side (desktop assign panel,
    // settings, name-dedup rebind) → adopt instantly ───
    socket.on('companion:profile-assigned', (data: { profile: MobileProfile | null }) => {
      callbacksRef.current.onProfileAssigned?.(data?.profile ?? null);
    });

    // ─── R35: server recreated our purged client record (standby > 5 min) ───
    // The profile claim was lost with the record — re-claim ours so the
    // desktop shows this phone as connected again (via Companion).
    // RACE GUARD: the event carries the recreated clientId. When it arrives
    // over a STALE socket (we already reconnected under a NEW id via the
    // 404-reconcile path), re-claiming would kick the NEW client off the
    // profile (duplicate-profile removal) and trigger reconnect churn —
    // ignore events for any id other than our current one.
    socket.on('companion:client-restored', (data: { clientId?: string }) => {
      if (data?.clientId && data.clientId !== clientIdRef.current) {
        // eslint-disable-next-line no-console
        console.debug('[Socket.IO Companion] Ignoring client-restored for stale clientId', data.clientId);
        return;
      }
      // eslint-disable-next-line no-console
      console.log('[Socket.IO Companion] Client record restored by server — re-claiming profile');
      callbacksRef.current.onClientRestored?.();
    });

    // ─── Receive PTM/party-mode phase changes ───
    socket.on('ptm-phase', (data: { phase: string; introData?: Record<string, unknown> }) => {
      const current = gameStateRef.current;
      const updated = {
        ...current,
        ptmPhase: data.phase as GameState['ptmPhase'],
        // Preserve the last intro data when the event doesn't carry one —
        // some phase events (e.g. the tournament starting screen) only signal
        // the phase; the full data arrives via the periodic gamestate push.
        // Clearing it here would leave companion mirrors data-less.
        ptmIntroData: data.introData !== undefined
          ? (data.introData as GameState['ptmIntroData'])
          : (current.ptmIntroData ?? null),
      };
      gameStateRef.current = updated;
      setGameState(updated);
      callbacksRef.current.onGameStateUpdate(updated);
    });

    // Rate-limited connect_error logging: log the first error, then at most
    // once every 30s (or when the message changes) — a flaky WiFi reconnect
    // loop must not spam the companion console.
    const lastErrLog = { at: 0, msg: '' };
    socket.on('connect_error', (err) => {
      const now = Date.now();
      const msg = err?.message || 'unknown';
      if (msg !== lastErrLog.msg || now - lastErrLog.at > 30000) {
        lastErrLog.at = now;
        lastErrLog.msg = msg;
        // eslint-disable-next-line no-console
        console.debug('[Socket.IO Companion] Connection error (will keep retrying silently):', msg);
      }
    });

    socketRef.current = socket;

    // Reduce page-unload WS-close noise ("Die Verbindung wurde unterbrochen,
    // während die Seite geladen wurde"): proactively disconnect before the
    // browser kills the page. Skipped when only entering the back/forward
    // cache — the socket survives there (or reconnects via the pageshow
    // wake-up handler below).
    const handlePageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) socket.disconnect();
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      socket.disconnect();
      socketRef.current = null;
      socketConnectedRef.current = false;
    };
  }, [clientId, isConnected, processGameStateUpdate, loadSettingsSnapshot]);

  // R33/P16+: Pull the settings snapshot on EVERY (re)connect — fresh
  // companions AND phones returning after absence (HTTP reconnect path,
  // e.g. after server restart or connection-code reconnect).
  // Promise-Grenze: der Compiler verfolgt setStates durch async-Funktions-
  // körper (await ist KEINE Barriere) — im .then-Callback erlaubt.
  useEffect(() => {
    if (isConnected) {
      void Promise.resolve().then(() => { void loadSettingsSnapshot(); });
    }
  }, [isConnected, loadSettingsSnapshot]);

  // ─── HTTP Fallback: Slow polling only when Socket.IO is NOT connected ───
  // This provides resilience if WebSocket fails or isn't available.
  // Polls every 3 seconds instead of 500ms, only as a safety net.
  useEffect(() => {
    if (!isConnected) return;

    const fallbackInterval = setInterval(async () => {
      // Skip HTTP poll if Socket.IO is connected (we get push updates)
      if (socketConnectedRef.current) return;

      try {
        const response = await fetch('/api/mobile?action=gamestate');
        const data = await response.json();
        if (data.success && data.gameState) {
          processGameStateUpdate(data.gameState);
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.debug('[useMobileConnection]: fallback game state sync failed', error);
      }
    }, 3000); // 3s fallback — much slower than before, only when WS is down

    return () => clearInterval(fallbackInterval);
  }, [isConnected, processGameStateUpdate]);

  // ─── Send command via Socket.IO (for Companion → Desktop) ───
  const sendCommand = useCallback((command: { type: string; data?: unknown }) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('companion:command', {
        ...command,
        timestamp: Date.now(),
      });
    }
  }, []);

  // ─── Send pitch data via Socket.IO ───
  // Full frame (same shape as the HTTP batch_pitch payload). Returns true
  // when the frame was emitted over the socket; false when the socket is
  // down, so the caller (use-mobile-pitch-detection) can fall back to the
  // HTTP batch path.
  const sendPitch = useCallback((pitch: {
    frequency: number | null;
    note: number | null;
    clarity: number;
    volume: number;
    timestamp?: number;
  }): boolean => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('companion:pitch', pitch);
      return true;
    }
    return false;
  }, []);

  // ─── 6.2: send the local BR score via Socket.IO ───
  // Absolute round score (idempotent — the desktop SETS it). Same contract
  // as sendPitch: true when emitted, false → HTTP fallback (POST br_score).
  const sendBrScore = useCallback((payload: {
    roundKey: string;
    score: number;
    hitRate: number;
  }): boolean => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('br_score', payload);
      return true;
    }
    return false;
  }, []);

  // Internal reconnect function — bypasses the isConnecting guard.
  const reconnectInternal = useCallback(async (_isWakeUp = false) => {
    if (isConnectingRef.current) return;
    isConnectingRef.current = true;

    try {
      // Strategy 1: Reconnect via saved connection code
      const savedCode = getString(StorageKeys.CONNECTION_CODE);
      if (savedCode) {
        try {
          const r = await fetch(`/api/mobile?action=reconnect&code=${encodeURIComponent(savedCode)}`);
          const d = await r.json();
          if (d.success) {
            setClientId(d.clientId);
            setConnectionCode(savedCode);
            setIsConnected(true);
            if (d.profile) {
              callbacksRef.current.onProfileLoaded(d.profile);
              callbacksRef.current.onProfileFieldsLoaded(d.profile.name, d.profile.color, d.profile.avatar || null);
            }
            if (d.gameState) {
              processGameStateUpdate(d.gameState);
            }
            reconnectBackoffRef.current = 0;
            isConnectingRef.current = false;
            return;
          }
        } catch { /* fall through */ }
      }

      // Strategy 2: Fresh connect (server does IP-based zombie detection)
      const response = await fetch('/api/mobile?action=connect');
      const data = await response.json();
      if (data.success) {
        reconnectBackoffRef.current = 0;
        const newClientId = data.clientId;
        const newCode = data.connectionCode;
        setClientId(newClientId);
        setConnectionCode(newCode);
        setIsConnected(true);
        setItem(StorageKeys.CONNECTION_CODE, newCode);

        if (data.gameState) {
          processGameStateUpdate(data.gameState);
        }

        if (data.ipReconnected && data.profile) {
          callbacksRef.current.onProfileLoaded(data.profile);
          callbacksRef.current.onProfileFieldsLoaded(data.profile.name, data.profile.color, data.profile.avatar || null);
        } else if (!data.ipReconnected) {
          // Auto-restore profile from localStorage
          const savedProfile = getString(StorageKeys.MOBILE_PROFILE);
          if (savedProfile) {
            try {
              const profileToRestore = JSON.parse(savedProfile);
              callbacksRef.current.onProfileLoaded(profileToRestore);
              callbacksRef.current.onProfileFieldsLoaded(profileToRestore.name, profileToRestore.color, profileToRestore.avatar || null);
              // Sync profile to server
              await fetch('/api/mobile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 'profile', clientId: newClientId, payload: profileToRestore }),
              }).catch(() => {});
            // eslint-disable-next-line no-console
            } catch (error) { console.debug('[useMobileConnection]: profile restore failed', error); }
          }
        }
      } else {
        callbacksRef.current.onError('Failed to connect to server');
      }
    } catch {
      reconnectBackoffRef.current = Math.min(reconnectBackoffRef.current * 2 + 1000, 60000);
      callbacksRef.current.onError('Connection failed - is the server running?');
    } finally {
      isConnectingRef.current = false;
    }
  }, [processGameStateUpdate]);

  // Connect — idempotent, safe to call multiple times
  const connect = useCallback(async () => {
    await reconnectInternal(false);
  }, [reconnectInternal]);

  // Sync profile to server
  const syncProfile = useCallback(async (profileData: MobileProfile) => {
    if (!clientId) return;
    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'profile', clientId, payload: profileData }),
      });
      const data = await response.json();
      if (data.connectionCode) {
        setConnectionCode(data.connectionCode);
        setItem(StorageKeys.CONNECTION_CODE, data.connectionCode);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[MobileClient] Error syncing profile:', error);
    }
  }, [clientId]);

  // Cleanup heartbeat
  const cleanup = useCallback(() => {
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
  }, []);

  // Disconnect from server: call API, clear local state, prepare for fresh reconnect
  const disconnect = useCallback(async () => {
    const currentClientId = clientIdRef.current;
    // Stop Socket.IO
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
      socketConnectedRef.current = false;
    }
    // Stop heartbeat
    cleanup();
    // Notify server
    try {
      if (currentClientId) {
        await fetch(`/api/mobile?action=disconnect&clientId=${currentClientId}`);
      }
    // eslint-disable-next-line no-console
    } catch (error) { console.debug('[useMobileConnection]: disconnect API call failed', error); }
    // Clear local state
    setClientId(null);
    setConnectionCode('');
    setIsConnected(false);
    setGameState(INITIAL_GAME_STATE);
    removeItem(StorageKeys.CONNECTION_CODE);
    removeItem(StorageKeys.CLIENT_ID);
  }, [cleanup]);

  // Auto-connect on mount
  useEffect(() => {
    queueMicrotask(() => connect());
  }, [connect]);

  // Heartbeat + connection health check
  // Uses Socket.IO heartbeat when connected, falls back to HTTP
  useEffect(() => {
    if (!isConnected || !clientId) return;

    let missedHeartbeats = 0;
    const MAX_MISSED = 2;

    const sendHeartbeat = async () => {
      // Prefer Socket.IO heartbeat
      if (socketRef.current?.connected) {
        socketRef.current.emit('companion:heartbeat');
        missedHeartbeats = 0;
        return;
      }

      // Fallback: HTTP heartbeat
      try {
        const r = await fetch('/api/mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'heartbeat', clientId }),
        });
        if (r.ok) {
          missedHeartbeats = 0;
        } else {
          missedHeartbeats++;
        }
      } catch {
        missedHeartbeats++;
      }

      if (missedHeartbeats >= MAX_MISSED) {
        setIsConnected(false);
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          if (isConnectedRef.current === false) {
            reconnectInternal(true).catch(() => {});
          }
        }, reconnectBackoffRef.current);
      }
    };

    heartbeatIntervalRef.current = setInterval(sendHeartbeat, 15000);

    return () => {
      if (heartbeatIntervalRef.current) {
        clearInterval(heartbeatIntervalRef.current);
      }
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, [isConnected, clientId, reconnectInternal]);

  // Shared wake-up handler
  const wakeUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectBackoffRef = useRef<number>(0);

  const handleWakeUp = useCallback(() => {
    if (wakeUpTimerRef.current) return;
    wakeUpTimerRef.current = setTimeout(() => { wakeUpTimerRef.current = null; }, 2000);

    // Prefer Socket.IO reconnect
    if (socketRef.current && !socketRef.current.connected) {
      socketRef.current.connect();
      return;
    }

    // Fallback: HTTP heartbeat
    const currentClientId = clientIdRef.current;
    if (!currentClientId) return;
    fetch('/api/mobile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'heartbeat', clientId: currentClientId }),
    }).then((r) => {
      if (!r.ok) {
        setIsConnected(false);
        reconnectInternal(true).catch(() => {});
      }
    }).catch(() => {
      setIsConnected(false);
      reconnectInternal(true).catch(() => {});
    });
  }, [reconnectInternal]);

  // Visibility change: reconnect when phone wakes from sleep
  useEffect(() => {
    document.addEventListener('visibilitychange', handleWakeUp);
    return () => document.removeEventListener('visibilitychange', handleWakeUp);
  }, [handleWakeUp]);

  // pageshow: iOS Safari bfcache
  useEffect(() => {
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted || document.visibilityState === 'visible') {
        handleWakeUp();
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, [handleWakeUp]);

  // focus: fallback for browsers that don't fire visibilitychange reliably
  useEffect(() => {
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        handleWakeUp();
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [handleWakeUp]);

  // Clear wake-up timer on unmount
  useEffect(() => {
    return () => {
      if (wakeUpTimerRef.current) {
        clearTimeout(wakeUpTimerRef.current);
        wakeUpTimerRef.current = null;
      }
    };
  }, []);

  // R136: socketConnected is the render-safe snapshot of the event-maintained
  // socketConnectedRef (socket open/close handlers, event-time — see
  // use-ref-snapshot.ts).
  const socketConnected = useRefSnapshot(socketConnectedRef);
  return {
    clientId,
    connectionCode,
    isConnected,
    gameState,
    // R33/P16+: Desktop-Settings-Snapshot (Pull bei (Re)Connect + Push-on-Change)
    settingsSnapshot,
    loadSettingsSnapshot,
    connect,
    disconnect,
    syncProfile,
    cleanup,
    sendCommand,
    sendPitch,
    sendBrScore,
    socketConnected,
  };
}
