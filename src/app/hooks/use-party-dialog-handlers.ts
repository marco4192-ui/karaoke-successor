'use client';

// Party dialog / abort / tournament-winner / party-end handlers — extracted
// verbatim from src/app/karaoke-app.tsx (Task 2-d split). The block was ONE
// contiguous run of useCallbacks in the original component body (closeDialog,
// handleResumeGame, completeActiveQueueItems, handleSongAbort,
// handleTournamentRepeat, handleTournamentManualWinner,
// handleTournamentPickWinner, handleTournamentCancelWinner,
// handlePartyModeEnd, handlePartyLeaveBack) — the hook is called at exactly
// that position, so the global hook-call order and every useCallback deps
// array are unchanged. setPauseInitiator / setShowTournamentWinnerOverlay
// belong to useState declarations that stay in the component (their hook
// positions precede this block) and are passed in as parameters — same
// pattern as useCompanionRemoteEvents.

import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Screen } from '@/types/screens';
import type { GameMode, GameState, PlayerProfile, Song } from '@/types/game';
import type { PartyStore } from '@/lib/game/party-store';
import { useGameStore } from '@/lib/game/store';
import { getAllSongs } from '@/lib/game/song-library';
import { recordMatchResult } from '@/lib/game/tournament';
import { finishCompetitiveRound } from '@/lib/game/competitive-words-blind';
import { postGameState } from '@/lib/desktop-instance';

export function usePartyDialogHandlers(params: {
  party: PartyStore;
  screen: Screen;
  gameState: GameState;
  isPartyActiveDirect: boolean;
  resumeGame: () => void;
  resetGame: () => void;
  setScreen: (_s: Screen) => void;
  setGameMode: (_mode: GameMode) => void;
  setSong: (_song: Song | null) => void;
  addPlayer: (_profile: Pick<PlayerProfile, 'id' | 'name' | 'avatar' | 'color'>) => void;
  setPauseInitiator: Dispatch<SetStateAction<string | null>>;
  setShowTournamentWinnerOverlay: Dispatch<SetStateAction<boolean>>;
}) {
  const {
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
  } = params;

  const isTournamentMatch = !!(party.currentTournamentMatch && party.tournamentBracket);

  // ── Dialog handlers (defined before conditional returns for Rules of Hooks) ──
  const closeDialog = useCallback(() => {
    party.setPauseDialogAction(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [party.setPauseDialogAction, party]);

  const handleResumeGame = useCallback(() => {
    setPauseInitiator(null);
    // Bug 12: a game-screen match (tournament duel, words/blind series,
    // medley snippet, standard song) runs on the standard game loop — it
    // paused via pauseGame() and only resumes when the store's gameStatus
    // returns to 'playing', so resumeGame() must be called (same mechanism
    // the game loop's pause-sync effect reacts to). Modes with their own
    // screens (PTM / CPTM / Medley / BR) resume via their pauseDialogAction
    // effects, so closing the dialog is enough there.
    closeDialog();
    if (screen === 'game') {
      resumeGame();
    }
  }, [closeDialog, resumeGame, screen, setPauseInitiator]);

  // ── R51/Bug10: Aktiven Queue-Song abschließen (lokal + Server) ──
  // Wird beim ABBRUCH eines Songs aufgerufen: das 'playing'-Item der lokalen
  // zustand-Queue wird auf 'completed' gesetzt und parallel werden alle
  // 'playing'-Items der Server-Queue (Companion-Wünsche) vervollständigt —
  // vorher blieb ein abgebrochener Song in der Companion-Queue ewig als
  // „Läuft" stehen. Idempotent; fehlschlagende POSTs sind unkritisch.
  const completeActiveQueueItems = useCallback(() => {
    try {
      const st = useGameStore.getState();
      st.queue
        .filter(q => q.status === 'playing')
        .forEach(q => st.markQueueItemCompleted(q.id));
    } catch { /* non-critical */ }
    fetch('/api/mobile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'completeplaying', payload: {} }),
    }).catch(() => { /* ignore */ });
  }, []);

  const handleSongAbort = useCallback(() => {
    // DO-NOT-CHANGE: Diagnostic logging for PartyTerminator debugging.
    // This helps identify which code path triggers the nuclear reset.
    // eslint-disable-next-line no-console
    console.log('[handleSongAbort] screen=%s, isPartyActive=%s, gameMode=%s, selectedGameMode=%s, isTournamentMatch=%s',
      screen, isPartyActiveDirect, gameState.gameMode, party.selectedGameMode, isTournamentMatch);

    closeDialog();

    // R51/Bug10 — Jeder Abbruch-Pfad verlässt den laufenden Song: das
    // aktive Queue-Item (lokal + Companion-Server-Queue) abschließen,
    // damit es nicht als „Läuft" hängen bleibt.
    completeActiveQueueItems();

    // R111 (user 4): Companion-Gesang explizit abschalten. Der 2s-Sync der
    // Game-Screen (useMobileGameSync) endet mit dem UNMOUNT — sein letzter
    // Push trägt noch isPlaying:true / songEnded:false, und der Server-Merge
    // bewahrt Keys, die danach keiner mehr schreibt. Die Companion-App
    // stoppte ihr Mikro deshalb nach einem Abbruch NICHT (Overlay blieb
    // aktiv). Ein finaler Push mit songEnded:true ist dasselbe Signal wie
    // beim regulären Songende — die Companion-Mic-Stop-Effekte reagieren
    // darauf sofort (mobile-client-view: !isPlaying || songEnded → stop).
    void postGameState({ isPlaying: false, songEnded: true });

    // ── Tournament match abort: needs bracket + aborted flag for the match-abort dialog ──
    if (screen === 'game' && isTournamentMatch) {
      party.setTournamentMatchAborted(true);
      resetGame();
      setScreen('tournament-game');
      return;
    }

    // ── Competitive game abort: finalize skipped round, keep multi-round game running ──
    if (screen === 'game' && party.competitiveGame) {
      const cg = party.competitiveGame;
      // Bug 10c fix: record the ACTUAL current scores from the game store
      // instead of zeroing the round — Escape→Abort mid-song still sang part
      // of the song. Read fresh store state (P2's live score is synced there
      // too) BEFORE resetGame() zeroes the scores, and route through
      // finishCompetitiveRound so totalScore/roundsPlayed accumulate exactly
      // like a regularly finished round.
      const storePlayers = useGameStore.getState().gameState.players;
      const currentRound = cg.rounds[cg.currentRoundIndex];
      let updatedGame = cg;
      if (currentRound && !currentRound.completed) {
        const p1 = currentRound.player1Id ? storePlayers.find(p => p.id === currentRound.player1Id) : undefined;
        const p2 = currentRound.player2Id ? storePlayers.find(p => p.id === currentRound.player2Id) : undefined;
        updatedGame = finishCompetitiveRound(cg, p1?.score ?? 0, 0, p2?.score ?? 0, 0);
      }
      party.setCompetitiveGame(updatedGame);
      resetGame();
      const modeScreen = gameState.gameMode === 'missing-words' ? 'missing-words-game' : 'blind-game';
      setScreen(modeScreen as Screen);
      return;
    }

    // ── Medley snippet abort: keep medley state, return to medley overview ──
    if (screen === 'game' && gameState.gameMode === 'medley' && party.medleySongs.length > 0) {
      resetGame();
      setScreen('medley-game');
      return;
    }

    // ── Rate-my-song abort: keep settings, go to rating screen ──
    if (screen === 'game' && gameState.gameMode === 'rate-my-song') {
      resetGame();
      setScreen('rate-my-song-rating');
      return;
    }

    // ── Non-party game abort: go to Library ──
    // If no party mode is active, this was a standard single/duel/duet game
    // started from the Library. Send the user back there.
    // Bug 12: DIRECT party-active check (the navigation flag may be latched
    // false while a party game is actually running).
    if (!isPartyActiveDirect) {
      resetGame();
      setGameMode('standard');
      setScreen('library');
      return;
    }

    // ── CPTM abort: end song with evaluation instead of killing the series ──
    // The "Abort" button in the pause dialog should end the current song,
    // show the evaluation, and let the player continue to the next song.
    // Bug 12: selectedGameMode itself proves a party mode is active — do not
    // gate this on the navigation flag (stale after one confirmed leave).
    if (party.selectedGameMode === 'companion-singalong') {
      // Signal CPTM to end the song early — the hook's pauseDialogAction
      // effect will detect this and transition to song-results.
      // We use a special action value that the CPTM hook can react to.
      party.setPauseDialogAction('song-end-early');
      return;
    }

    // ── Medley Contest abort: confirm leaving FIRST, teardown only after ──
    // User report (R20-1): Pause → Abort tore down the whole Medley Contest
    // IMMEDIATELY with no confirmation. Route through the same party-leave
    // dialog the other party modes use: "End Party" → handlePartyModeEnd
    // (resetPartyState(true) clears all medley fields), "Back" → the medley
    // hook's pauseDialogAction effect resumes the paused snippet (incl.
    // audio/video re-sync — see use-medley-audio.ts resume branch).
    // Note: the leave dialog during a paused medley song is ALREADY reachable
    // via ESC-ESC (keyboard case 4) — this makes the Abort button consistent.
    if (screen === 'medley-game' || screen === 'medley') {
      party.setPauseDialogAction('party-leave');
      return;
    }

    // ═══════════════════════════════════════════════════════════════════
    // ULTIMATE PARTY-MODE TERMINATOR
    // All remaining cases get a full nuclear reset of party state.
    // This covers: BR, PTM, Companion, CPTM (from game or their own
    // screens), and any other party mode that isn't handled above.
    // Previously these only did partial per-mode cleanup, leaving
    // residual state like selectedGameMode, unifiedSetupResult,
    // votingSongs, medleyPlayers, etc. to leak into the Library
    // and other non-party screens.
    // ═══════════════════════════════════════════════════════════════════
    // DO-NOT-CHANGE: Safety guard — if the selectedGameMode is 'medley'
    // or 'companion-singalong', this abort likely came from a stale
    // song-start (e.g. media load failure in a GameScreen that was
    // briefly rendered during medley/CPTM navigation). Do targeted
    // cleanup instead of nuking everything.
    const mode = party.selectedGameMode as string;
    if (mode === 'medley' || mode === 'companion-singalong') {
      // eslint-disable-next-line no-console
      console.warn('[handleSongAbort] PARTY TERMINATOR BLOCKED — selectedGameMode=%s, screen=%s. Doing targeted cleanup instead.', mode, screen);
      party.setIsSongPlaying(false);
      resetGame();
      setGameMode('standard');
      setScreen('party');
      return;
    }

    // eslint-disable-next-line no-console
    console.log('[handleSongAbort] PARTY TERMINATOR — full reset. screen=%s, selectedGameMode=%s', screen, party.selectedGameMode);

    // ── Bug 12: last-resort guard before the nuclear reset ──
    // When Abort triggers while NOT on screen==='game' (e.g. BR / PTM running
    // on their own screens, or any unguarded path), the old code silently
    // wiped ALL party state (party.resetPartyState()) with no dialog — which
    // could nuke an active tournament if the navigation guard's flag was
    // latched false. Only allow the full reset when NO party mode is active;
    // otherwise route to the leave-confirmation dialog and let the user
    // decide (End Party → handlePartyModeEnd, Back → resume).
    if (isPartyActiveDirect) {
      // eslint-disable-next-line no-console
      console.warn('[handleSongAbort] PARTY TERMINATOR rerouted to party-leave dialog — party mode still active. screen=%s, selectedGameMode=%s', screen, party.selectedGameMode);
      party.setPauseDialogAction('party-leave');
      return;
    }

    party.resetPartyState();
    resetGame();
    setGameMode('standard');
    setScreen('party');
  }, [closeDialog, screen, isTournamentMatch, isPartyActiveDirect, party, gameState.gameMode, resetGame, setScreen, setGameMode, completeActiveQueueItems]);

  const handleTournamentRepeat = useCallback(() => {
    closeDialog();
    if (!party.currentTournamentMatch) return;
    const match = party.currentTournamentMatch;
    if (!match.player1 || !match.player2) return;

    resetGame();
    useGameStore.getState().setPlayers([]);
    addPlayer({ id: match.player1.id, name: match.player1.name, avatar: match.player1.avatar, color: match.player1.color });
    addPlayer({ id: match.player2.id, name: match.player2.name, avatar: match.player2.avatar, color: match.player2.color });
    setGameMode('duel');
    const songs = getAllSongs();
    if (songs.length > 0) {
      const randomSong = songs[Math.floor(Math.random() * songs.length)];
      setSong(randomSong);
      setScreen('game');
    }
  }, [closeDialog, party, resetGame, addPlayer, setGameMode, setSong, setScreen]);

  const handleTournamentManualWinner = useCallback(() => {
    closeDialog();
    // Show overlay instead of auto-determining winner
    setShowTournamentWinnerOverlay(true);
  }, [closeDialog, setShowTournamentWinnerOverlay]);

  const handleTournamentPickWinner = useCallback((winnerId: string) => {
    if (!party.currentTournamentMatch || !party.tournamentBracket) return;
    const match = party.currentTournamentMatch;
    const isP1Winner = winnerId === match.player1?.id;

    // Use 100 for winner, 0 for loser
    const updatedBracket = recordMatchResult(
      party.tournamentBracket,
      match.id,
      isP1Winner ? 100 : 0,
      isP1Winner ? 0 : 100,
    );
    party.setTournamentBracket(updatedBracket);
    party.setCurrentTournamentMatch(null);
    party.setTournamentMatchAborted(false);

    setShowTournamentWinnerOverlay(false);
    resetGame();
    setScreen('tournament-game');
  }, [party, resetGame, setScreen, setShowTournamentWinnerOverlay]);

  const handleTournamentCancelWinner = useCallback(() => {
    setShowTournamentWinnerOverlay(false);
  }, [setShowTournamentWinnerOverlay]);

  const handlePartyModeEnd = useCallback(() => {
    closeDialog();
    // Item 14: force=true — the user explicitly ended the party, so the
    // medley/CPTM safety net must NOT block the reset. A blocked reset would
    // leave selectedGameMode set (isPartyModeActive stays true) and the leave
    // dialog could re-open on non-party screens via ESC.
    party.resetPartyState(true);
    resetGame();
    setGameMode('standard');
    // User request (exit-prevention overlay): leaving a party mode via the
    // "Party-Modus beenden" confirmation must land in the Party-Hauptmenü
    // (mode selection), NOT on the start page — the player stays in the
    // party context and can immediately pick the next mode.
    setScreen('party');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- party excluded; sub-properties are the stable deps
  }, [closeDialog, party.resetPartyState, resetGame, setScreen, setGameMode]);

  const handlePartyLeaveBack = useCallback(() => {
    closeDialog();
  }, [closeDialog]);

  return {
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
  } as const;
}
