'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useGameStore } from '@/lib/game/store';
import { usePartyStore } from '@/lib/game/party-store';
import type { GameSetupResult, SelectedPlayer } from '@/components/game/unified-party-setup.types';
import { CHALLENGE_GAME_MODE_MAP } from '@/lib/game/player-progression';
import { StorageKeys, getItem, removeItem } from '@/lib/storage';
import { useGlobalKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { useCompanionStatePush } from '@/hooks/use-companion-state-push';
import { useCompanionRemoteEvents } from '@/hooks/use-companion-remote-events';
import { HomeHotkeysCard } from '@/components/home/home-hotkeys-card';
import { TourController } from '@/components/tutorial/tour-manager';
import { HelpMenu } from '@/components/tutorial/help-menu';
import { PerfDiagnosticsOverlay } from '@/components/game/perf-diagnostics-overlay';
import { useGlobalRemoteControl } from '@/hooks/use-global-remote-control';
import { useMobileClient } from '@/hooks/use-mobile-client';
import { getAllSongs } from '@/lib/game/song-library';
import { generatePtmSegments } from '@/lib/game/ptm-segments';
import { useTranslation } from '@/lib/i18n/translations';
import { useViralCharts } from '@/hooks/use-viral-charts';

// Screen type & constants (canonical source)
import type { Screen } from '@/types/screens';
import { IMMERSIVE_SCREENS } from '@/types/screens';

// Extracted hooks
import { useScreenNavigation, computePartyModeActive } from '@/hooks/use-screen-navigation';
import { useGameFlowHandlers } from '@/hooks/use-game-flow-handlers';
import { useAppEffects } from '@/hooks/use-app-effects';
import { useAutoFocus } from '@/hooks/use-roving-focus';
// Extracted hooks (Task 2-d monolith split — contiguous hook blocks moved
// verbatim into src/app/hooks/*; the hook calls below stay at the original
// positions so the global hook-call order is unchanged)
import { useLibraryLaunchPreselect } from '@/app/hooks/use-library-launch-preselect';
import { useLibrarySongHandoff } from '@/app/hooks/use-library-song-handoff';
import { useAppDataSync } from '@/app/hooks/use-appdata-sync';
import { usePtmPhaseTracking } from '@/app/hooks/use-ptm-phase-tracking';
import { useScrollResetOnScreenChange } from '@/app/hooks/use-scroll-reset-on-screen-change';
import { useDesktopChatPanel } from '@/app/hooks/use-desktop-chat-panel';
import { usePartyDialogHandlers } from '@/app/hooks/use-party-dialog-handlers';
import { useDesktopQueueMirror } from '@/app/hooks/use-desktop-queue-mirror';
import { useCompanionScreenSync } from '@/app/hooks/use-companion-screen-sync';

// Extracted dialogs
import { SongPauseDialog, PartyLeaveDialog, PartyExitConfirmDialog } from '@/components/dialogs';

// Extracted screens
import {
  HomeScreen, PartyScreen, QueueScreen, AchievementsScreen, HighscoreScreen,
  CharacterScreen, EditorScreen, OnlineMultiplayerScreen, DailyChallengeScreen,
  JukeboxScreen, MobileScreen, ResultsScreen, LibraryScreen, SettingsScreen,
  GameScreen,
} from '@/components/screens';

// Extracted components
import { NavBar, FullscreenToggleButton } from '@/components/home/navbar';
import { PartySetupSection } from '@/components/party/party-setup-section';
import { PartyGameScreens } from '@/components/party/party-game-screens';
import { OfflineBanner } from '@/components/ui/offline-banner';
import { DesktopChatNotification } from '@/components/ui/desktop-chat-notification';
import { DesktopChatPanel } from '@/components/ui/desktop-chat-panel';
// Extracted overlay (Task 2-d monolith split)
import { TournamentWinnerOverlay } from '@/app/components/tournament-winner-overlay';
// R33/P8: module-level jukebox mirror snapshot — read fresh inside the 3s
// jukebox-state push effect below (no re-render coupling).

// ===================== MAIN APP =====================
export default function AfterTenKaraoke() {
  // ── Store hooks (must be called before any conditional returns) ──
  const { gameState, setSong, setGameMode, setDifficulty, setChallengeMode, profiles, queue, resetGame, addPlayer, setResults, pauseGame, resumeGame } = useGameStore();
  const party = usePartyStore();
  const { t } = useTranslation();
  const viralCharts = useViralCharts();

  // ── Screen navigation (screen state + party-mode guard) ──
  // NOTE: the guard's isPartyModeActive flag is intentionally NOT used here —
  // see isPartyActiveDirect below (Bug 12).
  const { screen, setScreen, navigateWithGuard, pendingNavigation, setPendingNavigation, markPartyConfirmed } = useScreenNavigation(party);

  // ── Home "Singen" launcher: preselected start mode for the Library ──
  // (state + handler + reset effect extracted to src/app/hooks/use-library-launch-preselect.ts)
  const { libraryPreselect, handleLaunchMode } = useLibraryLaunchPreselect(screen, setScreen);

  // ── R83/F: Start-song handoff from the Highscores screen ──
  // (store selectors + effect extracted to src/app/hooks/use-library-song-handoff.ts)
  const { pendingLibrarySong, setPendingLibrarySong } = useLibrarySongHandoff(screen, setScreen);

  // ── R14 (user request 5) + R50 (point 5): AppData persistence ──
  // (mount effects extracted to src/app/hooks/use-appdata-sync.ts)
  useAppDataSync();

  // Tour navigation (tutorial system): direct setScreen — bypasses the party
  // guard because starting a tour is an explicit user action; the help FAB
  // is hidden on running game screens, so mid-game tour starts are impossible.
  const handleTourNavigate = useCallback((target: Screen) => { setScreen(target); }, [setScreen]);

  // Bug 12: DIRECT party-active computation from the party store state.
  // The navigation guard's isPartyModeActive flag latches to false after ONE
  // confirmed leave (partyConfirmed) even when a new party game (e.g. a
  // tournament) is running — relying on it made Escape/Abort silently wipe or
  // exit active party games. All exit guards below must use this value instead.
  const isPartyActiveDirect = computePartyModeActive(party);

  // ── App initialization effects (theme, custom songs, fullscreen, mobile redirect) ──
  const { isMounted, isFullscreen, toggleFullscreen } = useAppEffects();

  // ── Game flow handlers (tournament end, medley end, competitive end, etc.) ──
  const { handleGameEnd } = useGameFlowHandlers(
    party, gameState, { setResults, resetGame }, setScreen,
  );

  // ── Pause / Leave dialog state (driven by party store) ──
  type DialogAction = null | 'song-pause' | 'party-leave' | 'song-end-early';
  const [activeDialog, setActiveDialog] = useState<DialogAction>(null);

  // Latest syncScreen function (assigned by the 2s sync effect further below)
  // so the immediate dialog-push effect can trigger an out-of-band companion
  // sync without duplicating the POST logic.
  const syncScreenRef = useRef<(() => Promise<void>) | null>(null);

  // R27: gamestate single-writer election — when another desktop instance
  // (leftover browser tab, second window) owns the server-side gamestate
  // feed, this instance's 2s posts get 409. We then back off for a while and
  // inform the user once (repeated toasts would be spam). Retrying after the
  // backoff allows takeover when the other instance is closed.
  const syncConflictRef = useRef<{ pausedUntil: number; toastsShown: number; lastToastAt: number }>({
    pausedUntil: 0,
    toastsShown: 0,
    lastToastAt: 0,
  });

  // ── Track who initiated the pause (for companion overlay) ──
  const [pauseInitiator, setPauseInitiator] = useState<string | null>(null);

  // ── PTM/CPTM game phase tracking for the companion intro screen ──
  // (state + phase listener + intro safety-net layout effect extracted to
  // src/app/hooks/use-ptm-phase-tracking.ts)
  const { ptmPhase, isPartyGameScreen } = usePtmPhaseTracking(screen);

  // ── Scroll-reset on screen change ──
  // (ref + effect extracted to src/app/hooks/use-scroll-reset-on-screen-change.ts)
  useScrollResetOnScreenChange(screen);

  // ── Ctrl-Q: flag to auto-play first queue item ──
  const [autoPlayNext, setAutoPlayNext] = useState(false);

  // ── Tournament manual winner overlay ──
  const [showTournamentWinnerOverlay, setShowTournamentWinnerOverlay] = useState(false);

  // ── Desktop chat panel ──
  // (state + tour open/close event wiring extracted to src/app/hooks/use-desktop-chat-panel.ts)
  const { showChatPanel, setShowChatPanel } = useDesktopChatPanel();

  useEffect(() => {
    setActiveDialog(party.pauseDialogAction);
  }, [party.pauseDialogAction]);

  // ── Item 13: push dialog changes to companions IMMEDIATELY ──
  // The 2s sync interval is too slow and can miss short open/close windows:
  // whenever the leave/pause dialog opens or closes on the desktop, fire an
  // out-of-band gamestate push (HTTP + Socket.IO broadcast, includes
  // desktopDialog) plus the dedicated desktop-dialog Socket.IO event so the
  // (controlling) companion mirrors the dialog instantly. Only fires on
  // actual value changes — no request spam.
  const pauseDialogAction = party.pauseDialogAction;
  const prevDialogActionRef = useRef<DialogAction>(pauseDialogAction);
  useEffect(() => {
    const prev = prevDialogActionRef.current;
    prevDialogActionRef.current = pauseDialogAction;
    if (prev === pauseDialogAction) return; // only actual changes
    // 'song-end-early' is a desktop-internal CPTM signal — not mirrored.
    const isMirrored = (a: DialogAction) => a === 'party-leave' || a === 'song-pause';
    if (!isMirrored(prev) && !isMirrored(pauseDialogAction)) return;
    // Dedicated instant Socket.IO channel (companion 'desktop-dialog' event)
    window.dispatchEvent(new CustomEvent('desktop-dialog-change', {
      detail: { dialog: pauseDialogAction },
    }));
    // Full gamestate push (reads fresh state internally — safe to re-call)
    void syncScreenRef.current?.();
  }, [pauseDialogAction]);

  // ── Item 14: never keep the leave dialog once the party mode is over ──
  // A stale pauseDialogAction='party-leave' (e.g. resetPartyState was blocked
  // by the medley/CPTM safety net) would re-open the leave dialog and push it
  // to companions although the party is no longer active. Clear it instead.
  // Bug 12: uses the DIRECT party-active check (not the navigation guard's
  // latched flag) so the dialog can never be dropped while a party game is
  // still genuinely active.
  useEffect(() => {
    if (!isPartyActiveDirect && party.pauseDialogAction === 'party-leave') {
      party.setPauseDialogAction(null);
    }
  }, [isPartyActiveDirect, party.pauseDialogAction, party.setPauseDialogAction]);

  // Reset autoPlayNext when navigating away from queue screen
  useEffect(() => {
    if (screen !== 'queue') {
      setAutoPlayNext(false);
    }
  }, [screen]);

  // ── Dialog/abort/tournament/party-end handlers ──
  // (contiguous useCallback block extracted verbatim to
  // src/app/hooks/use-party-dialog-handlers.ts — hook positions and all
  // useCallback deps arrays unchanged)
  const {
    isTournamentMatch,
    closeDialog,
    handleResumeGame,
    handleSongAbort,
    handleTournamentRepeat,
    handleTournamentManualWinner,
    handleTournamentPickWinner,
    handleTournamentCancelWinner,
    handlePartyModeEnd,
    handlePartyLeaveBack,
  } = usePartyDialogHandlers({
    party,
    screen,
    gameState,
    isPartyActiveDirect,
    resumeGame,
    resetGame,
    setScreen,
    setGameMode,
    setSong,
    addPlayer,
    setPauseInitiator,
    setShowTournamentWinnerOverlay,
  });

  // ── Global keyboard shortcuts ──
  // Read pause state directly from the store (not from local activeDialog
  // state which lags one render behind due to useEffect syncing) so that
  // ESC/Enter handlers see the correct state immediately.
  const isPaused = party.pauseDialogAction === 'song-pause';
  const isSongPlaying = screen === 'game' || party.isSongPlaying;

  useGlobalKeyboardShortcuts({
    screen: screen as Screen,
    isFullscreen,
    // Bug 12: direct store read at event time — immune to the navigation
    // guard's partyConfirmed latch, so Escape ALWAYS shows the leave dialog
    // while a party game (tournament/PTM/CPTM/BR/medley/words/blind/RMS) is
    // actually active, and only exits immediately on genuinely non-party
    // screens.
    isPartyActive: () => computePartyModeActive(usePartyStore.getState()),
    isSongPlaying,
    isPaused,
    toggleFullscreen,
    navigateTo: (target) => navigateWithGuard(target),
    pauseGame,
    resumeGame,
    setPauseDialog: (action) => party.setPauseDialogAction(action),
    focusLibrarySearch: () => {
      navigateWithGuard('library');
      // Focus search input after navigation (small delay for render)
      setTimeout(() => {
        const searchInput = document.getElementById('song-search') as HTMLInputElement | null;
        searchInput?.focus();
      }, 100);
    },
    startRandomSong: (mode) => {
      const songs = getAllSongs();
      if (songs.length === 0) return;
      const randomSong = songs[Math.floor(Math.random() * songs.length)];
      resetGame();
      if (mode === 'duel') {
        setGameMode('duel');
      } else {
        setGameMode('standard');
      }
      setSong(randomSong);
      setScreen('game');
    },
    startQueueSong: () => {
      // Trigger the first queue item if available
      const q = useGameStore.getState().queue;
      if (q.length === 0) return;
      setAutoPlayNext(true);
      navigateWithGuard('queue');
    },
    navigateToJukebox: () => {
      navigateWithGuard('jukebox');
      // Dispatch event to auto-start jukebox after screen mounts
      setTimeout(() => window.dispatchEvent(new CustomEvent('jukebox:start')), 300);
    },
  });

  // ── R106: Companion remote-event wiring (all remote-* window listeners)
  // extracted to src/hooks/use-companion-remote-events.ts ──
  useCompanionRemoteEvents({
    screen,
    setScreen,
    navigateWithGuard,
    closeDialog,
    toggleFullscreen,
    setPauseInitiator,
    setAutoPlayNext,
  });

  // ── Mobile client sync ──
  const { syncSongLibrary } = useMobileClient({
    song: gameState.currentSong,
    isPlaying: screen === 'game',
    currentTime: gameState.currentTime,
    gameMode: gameState.gameMode,
  });

  useEffect(() => {
    syncSongLibrary();
  }, [syncSongLibrary, screen]);

  // ── R39/P7: Lokale Queue zum Server spiegeln ──
  // (ref + effect extracted to src/app/hooks/use-desktop-queue-mirror.ts)
  useDesktopQueueMirror(queue);

  // ── Sync current screen to mobile companions (every 2s) ──
  // (2s master sync loop + R27e visibility-resume effect extracted to
  // src/app/hooks/use-companion-screen-sync.ts; syncScreenRef/syncConflictRef
  // stay here and are passed in)
  useCompanionScreenSync({
    screen,
    pauseInitiator,
    ptmPhase,
    isPartyGameScreen,
    isPartyActiveDirect,
    viralSongIds: viralCharts.viralSongIds,
    t,
    syncScreenRef,
    syncConflictRef,
  });

  // ── R106: Companion state pushes (tournament bracket, settings snapshot,
  // jukebox, highscores, daily challenge, profile-toggle) — extracted to
  // src/hooks/use-companion-state-push.ts ──
  useCompanionStatePush(syncScreenRef);

  // ── Auto-focus management: focus first interactive element on screen change ──
  const mainRef = useRef<HTMLElement>(null);
  useAutoFocus(mainRef, screen);

  // ── Hydration guard for Tauri ──
  if (!isMounted) {
    return (
      <div
        className="h-screen w-full"
        style={{ background: 'linear-gradient(135deg, #0a0a1a 0%, #1a1a2e 50%, #0a0a2a 100%)' }}
        suppressHydrationWarning
      />
    );
  }

  // ── Party mode exit confirmation dialog (pending navigation guard) ──
  if (pendingNavigation) {
    return (
      <PartyExitConfirmDialog
        onStay={() => setPendingNavigation(null)}
        onLeave={() => {
          const target = pendingNavigation;
          setPendingNavigation(null);
          markPartyConfirmed();
          // Item 14: force — explicit leave confirmation must fully reset
          party.resetPartyState(true);
          resetGame();
          setGameMode('standard');
          setScreen(target);
        }}
      />
    );
  }

  // ===================== MAIN RENDER =====================
  // R28: der ?-Hilfe-Button sitzt in der Hauptmenüleiste (NavBar) — auf
  // immersiven Screens ist die NavBar ausgeblendet, dort gibt es daher
  // bewusst keinen Hilfe-Aufruf (Spiel-Screens bleiben frei von Ablenkung).

  return (
    <TourController navigate={handleTourNavigate} screen={screen}>
    <div
      className={`${IMMERSIVE_SCREENS.has(screen) || screen === 'library' ? 'h-screen overflow-hidden' : 'min-h-screen'} flex flex-col w-full text-white theme-container`}
      style={{
        background: `linear-gradient(135deg, var(--theme-background, #0a0a1a) 0%, var(--theme-background-secondary, #1a1a2e) 50%, color-mix(in srgb, var(--theme-primary, #00ffff) 15%, transparent) 100%)`,
        color: 'var(--theme-text, #ffffff)',
        fontFamily: 'var(--theme-font, Inter, sans-serif)',
      }}
    >
      <OfflineBanner />

      {/* Navigation — Hidden during immersive screens */}
      {!IMMERSIVE_SCREENS.has(screen) && (
        <NavBar
          screen={screen}
          setScreen={navigateWithGuard}
          queueLength={queue.length}
          isMounted={isMounted}
          isFullscreen={isFullscreen}
          toggleFullscreen={toggleFullscreen}
          onToggleChat={() => setShowChatPanel((v) => !v)}
        />
      )}

      {/* Fullscreen Toggle Button for immersive screens without NavBar */}
      {IMMERSIVE_SCREENS.has(screen) && screen !== 'editor' && <FullscreenToggleButton isFullscreen={isFullscreen} toggleFullscreen={toggleFullscreen} />}

      {/* Main Content */}
      <main ref={mainRef} className={`${
        IMMERSIVE_SCREENS.has(screen)
          ? 'pt-0 px-0 pb-0 w-full h-full'
          // R42: results screen gets a flex column so the one-screen layout
          // (essentials left / share box right / actions at the very bottom)
          // fills the full viewport height without scrolling.
          : screen === 'results'
            ? 'px-4 pb-4 flex-1 min-h-0 lg:flex lg:flex-col'
            : 'px-4 pb-8 flex-1 min-h-0'
      }`}>
        {screen === 'home' && (
          <>
            <HomeScreen onNavigate={setScreen} onLaunchMode={handleLaunchMode} />
            {/* R33-e (P3): Tastenkürzel-Karte — reine Anzeige-Karte unter dem
                Home-Screen; einziger Zustand ist der lokale Collapse-State
                (localStorage), KEINE Effekte/Sync-Logik. Komponente liegt
                unten am Datei-Ende (HomeHotkeysCard). */}
            <HomeHotkeysCard />
          </>
        )}
        {screen === 'library' && (
          <LibraryScreen
            partyPickActive={!!party.selectedGameMode}
            onSelectSong={(song, explicitGameMode) => {
              // Preserve the gameMode set by LibraryScreen.handleStartGame
              // (e.g. 'duel' or 'duet') across the resetGame() call.
              // IMPORTANT: Prefer explicitGameMode passed from the caller
              // over the store value to avoid timing/race conditions.
              // SAFETY NET (user report "Mode terminieren", round 2):
              // resetGame() deliberately PRESERVES the game-store gameMode —
              // so a party mode set by a start handler ('pass-the-mic',
              // 'companion-singalong', 'rate-my-song', …) survives even a
              // party.resetPartyState(true) unless the exit path ALSO called
              // setGameMode('standard'). With no active party
              // (selectedGameMode === null) such a mode is ALWAYS stale and
              // would re-route this Library pick into a broken GameScreen —
              // clamp it to 'standard'. Legit library modes ('standard',
              // 'duel', 'duet') pass through unchanged.
              const rawMode = explicitGameMode || useGameStore.getState().gameState.gameMode;
              const PARTY_ONLY_MODES = new Set([
                'pass-the-mic', 'companion-singalong', 'rate-my-song',
                'missing-words', 'blind', 'medley', 'battle-royale', 'tournament',
              ]);
              const currentMode = !party.selectedGameMode && PARTY_ONLY_MODES.has(rawMode)
                ? 'standard'
                : rawMode;

              // ── Unified party flow: picking a song from the library NEVER
              // starts the game. The song is stored and the user returns to
              // the party setup screen, where the explicit "Ready to Play"
              // button launches the mode (followed by the mode starting screen).
              if (party.selectedGameMode) {
                // ── Next-round pick (PTM/CPTM "next song" → library): return
                // DIRECTLY into the game screen (intro phase) with the same
                // players/settings — no setup detour. ──
                if (party.nextRoundPick === 'ptm') {
                  party.setNextRoundPick(null);
                  // ZOMBIE-NOTES FIX (user report, PTM + Library selection):
                  // a previous medley round left ptmMedleySnippets populated.
                  // Without this clear, the Library-picked single song ran
                  // with isMedleyMode=true — every player switch loaded
                  // another STALE snippet (notes from old songs piling up,
                  // "Zombie-Noten" that never cleared). The 'random' next-song
                  // path already clears this (party-game-screens.tsx) — the
                  // Library path is the leak.
                  party.setPtmMedleySnippets([]);
                  const playerCount = party.passTheMicPlayers?.length || 2;
                  const segments = generatePtmSegments(
                    song.duration,
                    playerCount,
                    party.passTheMicSettings?.segmentDuration,
                    song.lyrics,
                  );
                  party.setPassTheMicSegments(segments);
                  party.setPassTheMicSong(song);
                  party.setIsSongPlaying(false);
                  setScreen('pass-the-mic-game');
                  return;
                }
                if (party.nextRoundPick === 'cptm') {
                  party.setNextRoundPick(null);
                  // ZOMBIE-NOTES FIX — same leak as the PTM branch above:
                  // clear stale medley snippets from a previous round so the
                  // Library-picked CPTM song runs as a single song.
                  party.setPtmMedleySnippets([]);
                  const playerCount = party.cptmPlayers?.length || 2;
                  const segments = generatePtmSegments(
                    song.duration,
                    playerCount,
                    party.cptmSettings?.segmentDuration,
                    song.lyrics,
                  );
                  party.setCptmSegments(segments);
                  party.setCptmSong(song);
                  party.setIsSongPlaying(false);
                  setScreen('companion-singalong-game');
                  return;
                }
                party.setLibrarySelectedSong(song);
                party.setSongSelectionMethod('library');
                setScreen('party-setup');
                return;
              }

              resetGame();
              if (currentMode && currentMode !== 'standard') {
                setGameMode(currentMode);
              }
              setSong(song);
              setScreen('game');
            }}
            initialGameMode={gameState.gameMode}
            preselectMode={libraryPreselect ?? undefined}
            autoStartSong={pendingLibrarySong}
            onAutoStartConsumed={() => setPendingLibrarySong(null)}
            onNavigateToEditor={() => setScreen('editor')}
          />
        )}
        {screen === 'game' && (
          <GameScreen
            onEnd={handleGameEnd}
            onBack={handleSongAbort}
            onPause={() => {
              pauseGame();
              setPauseInitiator('Desktop');
              party.setPauseDialogAction('song-pause');
            }}
          />
        )}
        {screen === 'party' && (
          <PartyScreen
            onSelectMode={(mode) => {
              if (mode === 'online') {
                setScreen('online');
              } else {
                party.setSelectedGameMode(mode);
                setScreen('party-setup');
              }
            }}
          />
        )}

        <PartySetupSection screen={screen} setScreen={setScreen} />
        <PartyGameScreens screen={screen} setScreen={setScreen} />

        {screen === 'profile' && <CharacterScreen />}
        {screen === 'queue' && (
          <QueueScreen autoPlayNext={autoPlayNext} onPlayFromQueue={(song, gameMode, players, deviceInfo) => {
            setAutoPlayNext(false);
            resetGame();
            const activeMode = gameState.gameMode;

            if (activeMode === 'pass-the-mic' && party.passTheMicPlayers?.length > 0) {
              const playerCount = party.passTheMicPlayers.length || 2;
              // Generate initial segments (may be time-based if lyrics lack notes)
              const segments = generatePtmSegments(song.duration, playerCount, party.passTheMicSettings?.segmentDuration, song.lyrics);
              party.setPassTheMicSegments(segments);
              // Async: load lyrics with notes for score-based segment splitting
              (async () => {
                try {
                  const { ensureSongUrls } = await import('@/lib/game/song-url-restore');
                  let songWithLyrics = song;
                  if (!song.lyrics?.length || song.lyrics.every(l => l.notes.length === 0)) {
                    try {
                      const { getSongByIdWithLyrics } = await import('@/lib/game/song-library');
                      const withLyrics = await getSongByIdWithLyrics(song.id);
                      if (withLyrics?.lyrics?.length) {
                        songWithLyrics = { ...song, lyrics: withLyrics.lyrics };
                      }
                    } catch { /* non-critical */ }
                  }
                  const finalSong = await ensureSongUrls(songWithLyrics);
                  const scoreSegments = generatePtmSegments(finalSong.duration, playerCount, party.passTheMicSettings?.segmentDuration, finalSong.lyrics);
                  party.setPassTheMicSegments(scoreSegments);
                  party.setPassTheMicSong(finalSong);
                  setSong(finalSong);
                } catch {
                  // Fallback: use whatever we already have
                  party.setPassTheMicSong(song);
                  setSong(song);
                }
              })();
              return;
            }

            if (activeMode === 'companion-singalong' && party.cptmPlayers?.length > 0) {
              const segments = generatePtmSegments(song.duration, party.cptmPlayers.length || 2, undefined, song.lyrics);
              if (segments.length > 0) {
                party.setCptmSong(song);
                party.setCptmSegments(segments);
                setSong(song);
                setScreen('companion-singalong-game');
              }
              return;
            }

            setSong(song);
            setGameMode(gameMode === 'duel' || gameMode === 'duet' ? 'duel' : 'standard');
            // R51/Bug11 — Gesangs-Geräte + Difficulty des Queue-Items übernehmen
            // (bisher machte das NUR der Zweig ohne onPlayFromQueue): singt P1
            // laut Item über die Companion-App, bleibt das Desktop-Mikro
            // geschlossen und die Handy-Pitch speist P1-Scoring + Anzeige
            // (game-screen-hook liest deviceAssignment.p1Companion). Die
            // Item-Schwierigkeit (Companion-Wizard) wird ebenfalls angewandt.
            // P2-Default: Companion (wie use-duet-p2-pitch „!== false" und das
            // alte Queue-Verhalten ohne deviceAssignment) — nur im Dual-Modus,
            // eine explizite Item-Wahl gewinnt immer.
            useGameStore.setState(s => ({
              gameState: {
                ...s.gameState,
                ...(deviceInfo?.difficulty ? { difficulty: deviceInfo.difficulty } : {}),
                deviceAssignment: {
                  p1Companion: deviceInfo?.playerMicSource === 'companion',
                  p2Companion: deviceInfo?.partnerMicSource
                    ? deviceInfo.partnerMicSource === 'companion'
                    : gameMode === 'duel' || gameMode === 'duet',
                },
              },
            }));
            // R110 (user point 5) — Konkrete Mic-Wahl der Companion-App ins
            // Spiel routen: Die Queue-Items tragen playerMicId/partnerMicId
            // (Mic-Manager-Ids) schon lange mit, wurden beim Start aber
            // IGNORIERT — der Gegner eines per Handy definierten Duells kam
            // so nie auf sein gewähltes Mikrofon. game-screen-hook löst P1
            // über unifiedSetupResult.players[0].micId auf, use-duet-p2-pitch
            // (R110) liest players[1].micid VOR der playerIndex-Heuristik.
            // Ohne deviceInfo wird ein STALES Party-Setup-Ergebnis geräumt —
            // vorher leckte dessen P1-Mic stillschweigend in Queue-Spiele.
            {
              const duelLike = gameMode === 'duel' || gameMode === 'duet';
              const baseSettings = {
                difficulty: (deviceInfo?.difficulty || 'medium') as 'easy' | 'medium' | 'hard',
                filterGenre: '',
                filterLanguage: '',
                filterCombined: false,
                filterReleaseYear: '',
                filterEra: 'all',
                filterSearch: '',
              };
              const p1: SelectedPlayer = {
                id: players[0]?.id || 'p1',
                name: players[0]?.name || 'Player 1',
                color: '#ffd60a',
                playerType: deviceInfo?.playerMicSource === 'companion' ? 'companion' : 'microphone',
                ...(deviceInfo && deviceInfo.playerMicSource !== 'companion' && deviceInfo.playerMicId
                  ? { micId: deviceInfo.playerMicId, micName: deviceInfo.playerMicName }
                  : {}),
              };
              const p2: SelectedPlayer = {
                id: players[1]?.id || 'p2',
                name: players[1]?.name || 'Player 2',
                color: '#06b6d4',
                playerType: deviceInfo?.partnerMicSource
                  ? (deviceInfo.partnerMicSource === 'companion' ? 'companion' : 'microphone')
                  : 'companion', // P2-Default wie im deviceAssignment oben
                ...(deviceInfo && deviceInfo.partnerMicSource && deviceInfo.partnerMicSource !== 'companion' && deviceInfo.partnerMicId
                  ? { micId: deviceInfo.partnerMicId, micName: deviceInfo.partnerMicName }
                  : {}),
              };
              usePartyStore.getState().setUnifiedSetupResult(deviceInfo ? {
                mode: duelLike ? 'duel' : 'standard',
                players: duelLike ? [p1, p2] : [p1],
                settings: baseSettings,
                songSelection: 'library',
                difficulty: baseSettings.difficulty,
                inputMode: 'microphone',
                selectedSong: song,
              } as GameSetupResult : null);
            }
            // Clear old players — zustand stores expose setState directly
            (useGameStore as any).setState?.((state: any) => ({ gameState: { ...state.gameState, players: [] } }));
            players.forEach(player => {
              const profile = profiles.find(p => p.id === player.id);
              if (profile) {
                addPlayer(profile);
              } else {
                // Companion partner not in desktop profiles — add with raw ID/name
                addPlayer({ id: player.id, name: player.name, avatar: undefined, color: '#888888' });
              }
            });
            setScreen('game');
          }} />
        )}
        {screen === 'mobile' && <MobileScreen />}
        {screen === 'highscores' && <HighscoreScreen />}
        {screen === 'results' && <ResultsScreen onPlayAgain={() => setScreen('library')} onHome={() => setScreen('home')} />}
        {screen === 'settings' && <SettingsScreen />}
        {screen === 'jukebox' && <JukeboxScreen />}
        {screen === 'achievements' && <AchievementsScreen />}
        {screen === 'dailyChallenge' && <DailyChallengeScreen onPlayChallenge={(song, options) => {
          // Look up the stored challenge mode ID and map it to a built-in game mode
          const challengeId = getItem(StorageKeys.CHALLENGE_MODE);
          if (challengeId) removeItem(StorageKeys.CHALLENGE_MODE); // Clear after reading
          const mappedMode = challengeId ? CHALLENGE_GAME_MODE_MAP[challengeId] : undefined;
          // The daily screen can pass its own game mode (solo / duel with 1-2
          // selected players) which takes precedence over challenge modes.
          setGameMode(options?.gameMode || mappedMode || 'standard');
          setChallengeMode(challengeId || undefined);
          setSong(song);
          setScreen('game');
        }} />}
        {screen === 'editor' && <EditorScreen onBack={() => setScreen('library')} />}
        {screen === 'online' && <OnlineMultiplayerScreen onBack={() => setScreen('party')} />}
      </main>

      {/* Song Pause Dialog */}
      {activeDialog === 'song-pause' && (
        <SongPauseDialog
          isTournamentMatch={isTournamentMatch}
          onResume={handleResumeGame}
          onAbort={handleSongAbort}
          onTournamentRepeat={handleTournamentRepeat}
          onTournamentManualWinner={handleTournamentManualWinner}
        />
      )}

      {/* Tournament Manual Winner Overlay (extracted to src/app/components/tournament-winner-overlay.tsx) */}
      {showTournamentWinnerOverlay && party.currentTournamentMatch && (
        <TournamentWinnerOverlay
          match={party.currentTournamentMatch}
          t={t}
          onPickWinner={handleTournamentPickWinner}
          onCancel={handleTournamentCancelWinner}
        />
      )}

      {/* Desktop Chat Panel */}
      {showChatPanel && <DesktopChatPanel onClose={() => setShowChatPanel(false)} />}

      {/* Desktop Chat Notification Overlay */}
      <DesktopChatNotification />

      {/* Party Mode Leave Warning — Item 14: never render the leave dialog
          when no party mode is active (stale dialog state after leaving).
          Bug 12: gated on the DIRECT party-active computation — the
          navigation flag can be latched false while a party game still runs,
          which would suppress the dialog Escape just opened. */}
      {activeDialog === 'party-leave' && isPartyActiveDirect && (
        <PartyLeaveDialog
          onBack={handlePartyLeaveBack}
          onEndParty={handlePartyModeEnd}
        />
      )}
    </div>
    {/* R28: HelpMenu — der Auslöser (?-Button) sitzt jetzt in der Hauptmenüleiste
        (NavBar); das Dialog-Modul lauscht permanent auf das karaoke-open-help-Event
        und rendert null, wenn geschlossen. */}
    <HelpMenu />
    {/* R118: Performance-Diagnose (F9) — rAF-Rahmenzeiten + Pitch-Detektor-Metriken
        live + Bericht-Kopierbutton; sampler läuft permanent (kein Render pro Frame). */}
    <PerfDiagnosticsOverlay />
    </TourController>
  );
}
