'use client';

// 2s master companion screen sync (incl. R27e visibility-resume effect) —
// extracted from src/app/karaoke-app.tsx (Task 2-d split). The block was ONE
// contiguous run of two useEffects in the original component body; this hook
// is called at exactly that position, so the global hook-call order is
// unchanged and the effect deps arrays are copied verbatim.
//
// syncScreenRef (the out-of-band sync trigger also used by the immediate
// dialog-push effect and useCompanionStatePush) and syncConflictRef (the R27
// single-writer-election backoff state, declared earlier in the component)
// STAY owned by the component and are passed in as parameters — same
// pattern as useCompanionStatePush(syncScreenRef).
//
// NOTE (updated): `viralSongIds` IST inzwischen in den Effect-Deps — die
// Set-Identität ändert sich nur beim (Neu)Laden der Viral-Charts; der seltene
// Effekt-Neustart frischt die Companion-Payload und ist harmlos (der
// Per-Frame-Churn des Party-Stores bleibt bewusst ausgeschlossen, s. NOTE am
// Effekt).

import { useEffect } from 'react';
import type { RefObject } from 'react';
import { useGameStore } from '@/lib/game/store';
import { usePartyStore } from '@/lib/game/party-store';
import { postGameState } from '@/lib/desktop-instance';
import { toast } from '@/hooks/use-toast';
import { getAllSongs } from '@/lib/game/song-library';
import { getPlayableMatches } from '@/lib/game/tournament';
import { getMedleySyncSnapshot } from '@/lib/game/medley-sync';
import { getBrRoundTimingSync } from '@/lib/game/br-round-sync';
import { getBrStreamColor } from '@/lib/game/br-stream-colors';
// Motto-Party (R25): module import — read fresh inside the 2s sync (getConfig)
// so toggling the motto reaches the companion library without re-running
// this effect on every store change.
import { mottoParty } from '@/lib/game/motto-party';
// R39/P4: available desktop mics for the companion library (MULTI_MIC_CONFIG).
import { readAvailableMicsForCompanions } from '@/lib/audio/companion-mics';
import type { Screen } from '@/types/screens';
// Mobile-mirror game-state shape (for the recent-parties sync payload)
import type { GameState } from '@/components/screens/mobile/mobile-types';

export function useCompanionScreenSync(params: {
  screen: Screen;
  pauseInitiator: string | null;
  ptmPhase: string | null;
  isPartyGameScreen: boolean;
  isPartyActiveDirect: boolean;
  viralSongIds: Set<string>;
  t: (key: string) => string;
  syncScreenRef: RefObject<(() => Promise<void>) | null>;
  syncConflictRef: RefObject<{ pausedUntil: number; toastsShown: number; lastToastAt: number }>;
}): void {
  const {
    screen,
    pauseInitiator,
    ptmPhase,
    isPartyGameScreen,
    isPartyActiveDirect,
    viralSongIds,
    t,
    syncScreenRef,
    syncConflictRef,
  } = params;

  // ── Sync current screen to mobile companions (every 2s) ──
  useEffect(() => {
    const syncScreen = async () => {
      try {
        // R27a: Hidden-tab pause — a backgrounded karaoke tab must not fight
        // the visible instance for the gamestate feed (its 2s posts made
        // companion views flip-flop = cyclic remount). Skipping the POST
        // entirely also spares the server the payload computation + traffic.
        if (typeof document !== 'undefined' && document.hidden) return;

        // R27b: Conflict backoff — another desktop instance currently owns
        // the gamestate feed (server answered 409 recently). Wait before
        // retrying so we don't hammer the election with every 2s tick.
        if (Date.now() < syncConflictRef.current.pausedUntil) return;

        // ── Build intro data for ALL party game modes ──
        // Read the party store fresh at call time (NOT via closure) — the effect
        // deps intentionally exclude the party store object; otherwise every
        // per-frame score update would re-run this effect and spam the mobile
        // sync endpoint + console log.
        const partyNow = usePartyStore.getState();
        const isPartyIntro = ptmPhase === 'intro' && isPartyGameScreen;
        // Type matches ptmIntroData shape from mobile-types.ts GameState
        type PartyIntroData = {
          songTitle?: string;
          songArtist?: string;
          startPlayerName?: string;
          startPlayerAvatar?: string;
          startPlayerColor?: string;
          playerCount?: number;
          isMedley?: boolean;
          medleySnippetCount?: number;
          roundNumber?: number;
          totalRounds?: number;
          sharedMicName?: string;
          mediaLoaded?: boolean;
          partyGameMode?: string;
          vsPlayerName?: string;
          vsPlayerAvatar?: string;
          vsPlayerColor?: string;
          brPlayers?: { name: string; avatar?: string; color?: string }[];
        } | null;
        let introData: PartyIntroData = null;
        if (isPartyIntro) {
          const gameMode = partyNow.selectedGameMode;
          // Common base fields
          const base = {
            mediaLoaded: true,
            partyGameMode: gameMode || undefined,
          };

          if (screen === 'pass-the-mic-game' || screen === 'companion-singalong-game') {
            introData = {
              ...base,
              songTitle: partyNow.passTheMicSong?.title || partyNow.cptmSong?.title || undefined,
              songArtist: partyNow.passTheMicSong?.artist || partyNow.cptmSong?.artist || undefined,
              startPlayerName: (partyNow.passTheMicPlayers[0] || partyNow.cptmPlayers[0])?.name || undefined,
              startPlayerAvatar: (partyNow.passTheMicPlayers[0] || partyNow.cptmPlayers[0])?.avatar || undefined,
              startPlayerColor: (partyNow.passTheMicPlayers[0] || partyNow.cptmPlayers[0])?.color || undefined,
              playerCount: (partyNow.passTheMicPlayers.length || partyNow.cptmPlayers.length) || undefined,
              isMedley: partyNow.ptmSongSelection === 'medley' || undefined,
              medleySnippetCount: partyNow.medleySongs?.length || undefined,
              sharedMicName: partyNow.passTheMicSettings?.sharedMicName || undefined,
            };
          } else if (screen === 'medley-game') {
            introData = {
              ...base,
              songTitle: partyNow.medleySongs?.[0]?.song?.title || undefined,
              songArtist: partyNow.medleySongs?.[0]?.song?.artist || undefined,
              startPlayerName: partyNow.medleyPlayers?.[0]?.name || undefined,
              startPlayerAvatar: partyNow.medleyPlayers?.[0]?.avatar || undefined,
              startPlayerColor: partyNow.medleyPlayers?.[0]?.color || undefined,
              playerCount: partyNow.medleyPlayers?.length || undefined,
              isMedley: true,
              medleySnippetCount: partyNow.medleySongs?.length || undefined,
            };
          } else if (screen === 'battle-royale-game') {
            // Battle Royale: badge list of ALL players + round-1 song (if voted)
            const brGame = partyNow.battleRoyaleGame;
            const brPlayers = (brGame?.players || []).map((p) => ({
              name: p.name,
              avatar: p.avatar || undefined,
              color: p.color || undefined,
            }));
            introData = {
              ...base,
              playerCount: brPlayers.length || undefined,
              startPlayerName: brPlayers[0]?.name || undefined,
              startPlayerAvatar: brPlayers[0]?.avatar || undefined,
              startPlayerColor: brPlayers[0]?.color || undefined,
              brPlayers: brPlayers.length > 0 ? brPlayers : undefined,
              // currentRound is 0-based: round 1 = 0
              roundNumber: brGame ? brGame.currentRound + 1 : undefined,
              songTitle: (brGame?.currentRound === 0
                ? brGame?.settings?.firstRoundSongTitle
                : brGame?.rounds?.[brGame.currentRound]?.songName) || undefined,
            };
          } else if (screen === 'rate-my-song-game') {
            introData = {
              ...base,
              playerCount: partyNow.rateMySongPlayerIds?.length || undefined,
            };
          } else if (screen === 'tournament-game') {
            // Tournament: show BOTH duel players + the voted song (if any).
            // Only build data when a match is actually pending
            // (currentTournamentMatch is null while the bracket is on screen).
            const match = partyNow.currentTournamentMatch;
            if (match?.player1 && match?.player2) {
              introData = {
                ...base,
                songTitle: partyNow.tournamentVotedSong?.title || undefined,
                songArtist: partyNow.tournamentVotedSong?.artist || undefined,
                startPlayerName: match.player1.name,
                startPlayerAvatar: match.player1.avatar || undefined,
                startPlayerColor: match.player1.color || undefined,
                vsPlayerName: match.player2.name,
                vsPlayerAvatar: match.player2.avatar || undefined,
                vsPlayerColor: match.player2.color || undefined,
                playerCount: 2,
                roundNumber: partyNow.tournamentBracket?.currentRound || undefined,
                totalRounds: partyNow.tournamentBracket?.totalRounds || undefined,
              };
            }
          } else {
            // Generic competitive modes (missing-words, blind, tournament)
            introData = {
              ...base,
              songTitle: partyNow.competitiveGame?.rounds?.[0]?.songTitle || undefined,
              playerCount: partyNow.competitiveGame?.players?.length || undefined,
              startPlayerName: partyNow.competitiveGame?.players?.[0]?.name || undefined,
              startPlayerColor: partyNow.competitiveGame?.players?.[0]?.color || undefined,
            };
          }
        }

        // ── R36: Medley Contest LIVE game data ─────────────────────────
        // Same architecture as brGameData above: the medley game hook
        // writes a compact snapshot into a module singleton
        // (src/lib/game/medley-sync.ts); the master sync reads it fresh at
        // every 2s tick and pushes it to the companion phones while the
        // medley screen is active. The medley hook never sets the standard
        // game-store song/isPlaying — so we ALSO inject currentSong/
        // isPlaying/songEnded/gameMode here (same reason as brSongPayload:
        // the 2s gameStore spread below would push stale values otherwise
        // and fight the companion's auto-sing mic control).
        let medleyGameData: GameState['medleyGameData'] = null;
        let medleySongPayload: { id: string; title: string; artist: string } | null = null;
        let medleyPlayingOverride: boolean | null = null;
        if (screen === 'medley-game') {
          const ms = getMedleySyncSnapshot();
          if (ms) {
            if (ms.songTitle) {
              medleySongPayload = { id: ms.songId ?? '', title: ms.songTitle, artist: ms.songArtist ?? '' };
            }
            medleyPlayingOverride = ms.isPlaying;
            medleyGameData = {
              phase: ms.phase,
              playMode: ms.playMode,
              snippetIndex: ms.snippetIndex,
              snippetCount: ms.snippetCount,
              songTitle: ms.songTitle,
              songArtist: ms.songArtist,
              transitionCount: ms.transitionCount,
              isPlaying: ms.isPlaying,
              activeProfileIds: ms.activeProfileIds,
              players: ms.players.map(p => ({
                id: p.id,
                name: p.name,
                color: p.color,
                score: p.score,
                inputType: p.inputType,
                eliminated: p.isEliminated,
                snippetsSung: p.snippetsSung,
                team: p.team,
              })),
              matchup: ms.matchup,
              nextMatchup: ms.nextMatchup,
              eliminationOrder: ms.eliminationOrder.length > 0 ? ms.eliminationOrder : undefined,
              mysteryMode: ms.mysteryMode || undefined,
            };
          }
        }

        // ── Item 8.1: Battle Royale LIVE game data ─────────────────────
        // Pushed whenever the BR screen is active (intro AND playing) so the
        // companion BR in-game mirror can show the current (snippet) song,
        // the round number and live player scores. Avatars are stripped to
        // keep the 2s-poll payload small (color + initial only).
        let brGameData: GameState['brGameData'] = null;
        // BR never sets the standard game-store song — keep the companion's
        // gameState.currentSong stable (the 2s spread below would otherwise
        // push null and fight with the BR hook's useMobileGameSync pushes).
        let brSongPayload: { id: string; title: string; artist: string } | null = null;
        if (screen === 'battle-royale-game') {
          const brGame = partyNow.battleRoyaleGame;
          if (brGame) {
            // Current (snippet) song: medley snippet or the round's main song.
            const brSnippet = brGame.medleySnippetList.length > 0
              ? brGame.medleySnippetList[brGame.currentSnippetIndex]
              : null;
            const brSongId = brSnippet?.songId ?? brGame.rounds?.[brGame.currentRound]?.songId ?? null;
            const brSongTitle = brSnippet?.songName
              ?? brGame.rounds?.[brGame.currentRound]?.songName
              ?? (brGame.currentRound === 0 ? brGame.settings?.firstRoundSongTitle : undefined)
              ?? undefined;
            const brSongArtist = brSongId
              ? getAllSongs().find(s => s.id === brSongId)?.artist
              : undefined;
            if (brSongTitle) {
              brSongPayload = { id: brSongId ?? '', title: brSongTitle, artist: brSongArtist ?? '' };
            }
            // 6.2: round-timing anchor for the phone-side BR scoring — the
            // BR hook keeps this snapshot fresh (~1×/s while playing) via
            // br-round-sync.ts (same bridge pattern as medley-sync). Phones
            // re-anchor their song position twice per second:
            // songPos = currentAudioMs + (desktopNow − currentClock).
            const brTiming = getBrRoundTimingSync();
            brGameData = {
              status: brGame.status,
              roundNumber: brGame.currentRound + 1,
              songTitle: brSongTitle,
              songArtist: brSongArtist,
              snippetIndex: brGame.currentSnippetIndex,
              snippetCount: brGame.medleySnippetList.length,
              players: brGame.players.map((p, idx) => ({
                id: p.id,
                name: p.name,
                color: p.color || '#EF4444',
                // R124-4: fester Stream-Farbcode (Desktop-Notenstreifen,
                // Phone-Mini-Stream, Spieler-Badge-Punkt) — Katalog-Index
                // im Roster, bleibt über die ganze Partie stabil.
                streamColor: getBrStreamColor(idx),
                score: p.score,
                eliminated: p.eliminated,
                playerType: p.playerType === 'companion' ? 'companion' : 'microphone',
              })),
              ...(brTiming ? {
                roundKey: brTiming.roundKey,
                startAudioMs: brTiming.startAudioMs,
                roundStartClock: brTiming.roundStartClock,
                currentAudioMs: brTiming.currentAudioMs,
                currentClock: brTiming.currentClock,
              } : {}),
              // Voting phase (6.2): push options + live votes so companion
              // apps can vote from their phone — including round 2+ votes.
              // R124-6: songArtist mitliefern — ohne Interpret sind
              // gleichnamige Titel auf dem Handy nicht identifizierbar.
              voteOptions: brGame.status === 'voting' && brGame.voteOptions
                ? brGame.voteOptions.map(o => ({
                  songName: o.songName,
                  songArtist: o.songArtist,
                  votes: o.votes,
                  votedPlayerIds: o.votedPlayerIds,
                }))
                : undefined,
            };
          }
        }

        // ── Tournament bracket mirror: while the bracket is on screen (no duel
        // pending, intro phase), companions receive the list of OPEN duels so
        // they can display and start them (user request: companion bracket view).
        // Avatars are stripped — colors + initials keep the payload small.
        let tournamentBracketData: GameState['tournamentBracketData'] = null;
        if (screen === 'tournament-game' && isPartyActiveDirect && ptmPhase === 'intro' && !partyNow.currentTournamentMatch) {
          const b = partyNow.tournamentBracket;
          if (b) {
            const openMatches = getPlayableMatches(b)
              .filter(m => m.player1 && m.player2)
              .sort((a, x) => a.round - x.round
                || (a.bracketType === x.bracketType ? 0 : a.bracketType === 'winners' ? -1 : x.bracketType === 'winners' ? 1 : a.bracketType === 'losers' ? -1 : 1)
                || a.position - x.position)
              .map(m => ({
                matchId: m.id,
                round: m.round,
                position: m.position,
                bracketType: m.bracketType,
                player1: m.player1 ? { id: m.player1.id, name: m.player1.name, color: m.player1.color } : null,
                player2: m.player2 ? { id: m.player2.id, name: m.player2.name, color: m.player2.color } : null,
              }));
            tournamentBracketData = {
              visible: true,
              currentRound: b.currentRound,
              totalRounds: b.totalRounds,
              remainingPlayers: b.players.filter(p => !p.eliminated).length,
              tournamentType: b.settings.tournamentType,
              status: b.status === 'completed' ? 'completed' : 'in_progress',
              championName: b.champion?.name ?? null,
              // #7 (E2E-Fix): the champion mirror's exit actions mirror the
              // RESULTS screen buttons — gate them on the desktop actually
              // showing them (bracket + "View Results" first).
              resultsVisible: !!partyNow.tournamentResultsVisible,
              votingActive: !!partyNow.tournamentVotingMatch,
              openMatches,
            };
          }
        }

        // R43: senderId is attached centrally by postGameState.
        // Party screen: sync the recent-parties history so the mobile mirror
        // can render the same "Recent Parties" section (avatars stripped —
        // data-URL avatars would bloat the 2s-poll payload).
        let recentPartiesPayload: GameState['recentParties'];
        if (screen === 'party') {
          try {
            const { getPartySessions, getSessionWinner } = await import('@/lib/game/party-session-history');
            recentPartiesPayload = getPartySessions().slice(0, 6).map(record => {
              const winner = getSessionWinner(record);
              return {
                id: record.id,
                mode: record.mode,
                finishedAt: record.finishedAt,
                rounds: record.rounds,
                songTitle: record.songTitle,
                winner: winner ? { name: winner.name, color: winner.color, score: winner.score, scoreKind: winner.scoreKind } : null,
                players: record.players.map(p => ({
                  name: p.name,
                  color: p.color,
                  score: p.score,
                  isWinner: p.isWinner,
                  scoreKind: p.scoreKind,
                })),
              };
            });
          } catch {
            // history is best-effort for the mirror
          }
        }
        // R43: routed through the unified postGameState helper — attaches the
        // instance senderId AND shares the module-level 409 backoff with all
        // other gamestate senders (setup push, CPTM turns, song-end notices):
        // when the master loop detects a conflict, EVERY sender in this tab
        // yields together instead of only the master pausing while the others
        // keep spamming 409s.
        const syncRes = await postGameState({
          ...useGameStore.getState().gameState,
              // R52 — Spielerliste COMPAKT übertragen (nur id + name): Der
              // Store trägt volle Profile inkl. Avatar-Data-URLs — die würden
              // den 2s-Payload um ein Vielfaches aufblähen. Die Companion-App
              // braucht nur die Profil-IDs (Auto-Sing: „bin ich P1/P2 mit
              // Companion-Gerät?") plus den Anzeigenamen.
              ...(useGameStore.getState().gameState.players?.length ? {
                players: useGameStore.getState().gameState.players.map(p => ({ id: p.id, name: p.name })),
              } : {}),
              // BR: keep the companion's currentSong in sync with the current
              // BR (snippet) song instead of the (unset) standard song.
              ...(brSongPayload ? { currentSong: brSongPayload } : {}),
              // R36: Medley — same injection pattern for the medley snippet
              // song, PLUS explicit isPlaying/songEnded/gameMode overrides:
              // the medley hook never touches the game-store gameState, so
              // the spread above would push STALE values from a previous
              // standard game (e.g. songEnded=true would keep companion
              // mics from ever starting — the exact auto-sing stop flag).
              ...(medleySongPayload ? { currentSong: medleySongPayload } : {}),
              ...(screen === 'medley-game'
                ? {
                    isPlaying: medleyPlayingOverride ?? false,
                    songEnded: false,
                    gameMode: 'medley',
                  }
                : {}),
              // R61/2 — PARTY-STERILISATION: `players` + `deviceAssignment`
              // sind Reste des LETZTEN Standard-Spiels im Game-Store. Der
              // Spread oben überträgt sie weiter, und der Server-Merge
              // bewahrt Keys, die keiner mehr neu schreibt. Folge (Nutzer-
              // Report): Im PTM (reines Mikrofon-Spiel, KEIN Companion-
              // Gesang) aktivierte die Companion-App den Gesang — selbst bei
              // Spielern, die am PTM gar nicht teilnahmen, weil deren Profil
              // noch als P1/P2 mit Companion-Gerät im State stand. Während
              // eines aktiven Party-Modus werden beide Keys EXPLIZIT neutral
              // gesetzt (leere Liste / null überschreiben den Server-Merge) —
              // Turn-Modi tragen ihre Roster selbst (cptmTurn, singalongTurn,
              // brGameData, medleyGameData, Tournament-Bracket).
              // AUSNAHME — Turnier-Duell (User-Report): Ein laufendes
              // Tournament-Duell läuft über die STANDARD-GameScreen mit
              // frischen players + deviceAssignment (launchTournamentMatch
              // setzt beide explizit pro Duell). Die Sterilisierung löschte
              // sie im 2s-Push — die Companion-App startete ihr Mikro nie
              // (keine „Mikro aktiv"-Karte) und der Companion-Sänger blieb
              // stumm. Während des Duells werden beide Keys daher
              // durchgereicht; die Phone-Seite gated zusätzlich auf
              // tournamentMatchId + gameMode 'duel'.
              ...(isPartyActiveDirect && !(screen === 'game' && !!partyNow.currentTournamentMatch)
                ? { players: [], deviceAssignment: null }
                : {}),
              currentScreen: screen,
              partyGameMode: partyNow.selectedGameMode || null,
              votingSongs: screen === 'song-voting' ? partyNow.votingSongs : [],
              partyLibrarySong: (screen === 'party-setup' || screen === 'library') && partyNow.librarySelectedSong
                ? { id: partyNow.librarySelectedSong.id, title: partyNow.librarySelectedSong.title, artist: partyNow.librarySelectedSong.artist }
                : null,
              isPartyModeActive: isPartyActiveDirect,
              desktopDialog: partyNow.pauseDialogAction,
              pauseInitiator,
              ptmPhase,
              ptmIntroData: introData,
              // Always send the key (null when not on the BR screen) so a
              // finished BR game doesn't leave stale data on the companions.
              brGameData: screen === 'battle-royale-game' ? brGameData : null,
              // R36: Same explicit-null pattern for medley — a finished
              // medley must clear the companion's medley mirror state.
              medleyGameData: screen === 'medley-game' ? medleyGameData : null,
              tournamentBracketData,
              viralSongIds: viralSongIds.size > 0 ? Array.from(viralSongIds) : [],
              // Motto-Party (R25): full config for the companion library —
              // read FRESH at call time (like partyNow above) so changes
              // propagate with the next 2s tick. Explicit null when disabled
              // so companions never keep a stale motto active.
              mottoParty: (() => {
                const m = mottoParty.getConfig();
                if (!m.enabled) return null;
                return {
                  enabled: true,
                  name: m.name,
                  logic: m.logic,
                  searchFields: m.searchFields.map(f => ({ id: f.id, term: f.term })),
                  filters: { ...m.filters },
                };
              })(),
              difficulty: useGameStore.getState().gameState.difficulty || 'medium',
              // R51/Bug13 — CPTM Starting-Screen: Bestätigungs-Stand aller
              // Companion-Teilnehmer (Profil-IDs) für die Intro-Übersicht.
              cptmStartConfirmed: partyNow.cptmStartConfirmed ?? [],
              // R39/P4: Verfügbare Desktop-Mikrofone (MULTI_MIC_CONFIG) —
              // die Companion-Library braucht sie für die Gesangs-Gerät-
              // Auswahl im Song-Overlay (Mic vs. Companion-App). Kleine
              // Liste (id + Name), bleibt im 2s-Payload unkritisch.
              availableMics: readAvailableMicsForCompanions(),
              // R33/P16+: defaultDifficulty + settingsSnapshot are NO LONGER
              // embedded here (that pushed ~1 KB+ every 2 s without any
              // change). They go through the dedicated push-on-change effect
              // below (POST type:'settingssnapshot'), and companions PULL
              // them on every (re)connect via GET action=settingssnapshot.
              recentParties: recentPartiesPayload,
        });

        // R27d: Single-writer election response — 409 means another desktop
        // instance (second window / leftover tab) currently owns the gamestate
        // feed. Back off for 15 s (retrying afterwards allows takeover once
        // the other instance closes) and inform the user. The toast is
        // rate-limited: once immediately, then at most every 5 minutes.
        // R43: syncRes === null → post was skipped (module-level yield or
        // network error) — nothing to evaluate here.
        if (syncRes && syncRes.status === 409) {
          const conflict = syncConflictRef.current;
          conflict.pausedUntil = Date.now() + 15000;
          const now = Date.now();
          if (now - conflict.lastToastAt > 5 * 60 * 1000) {
            conflict.lastToastAt = now;
            conflict.toastsShown += 1;
            toast({ description: t('desktopSync.conflictToast') });
          }
        }
      } catch {
        // Non-critical — screen sync failure doesn't affect the app
      }
    };
    syncScreenRef.current = syncScreen;
    syncScreen();
    const interval = setInterval(syncScreen, 2000);
    return () => clearInterval(interval);
    // NOTE: `party` store object intentionally NOT in deps — syncScreen reads
    // fresh state via usePartyStore.getState(). Including it re-ran this effect
    // on every per-frame score update (~40/s during competitive games),
    // spamming the mobile sync endpoint and the console log.
  }, [screen, pauseInitiator, ptmPhase, isPartyActiveDirect, isPartyGameScreen, t, syncConflictRef, syncScreenRef, viralSongIds]);

  // R27e: Resume the companion sync immediately when this tab becomes visible
  // again — pairs with the hidden-tab pause at the top of syncScreen so a
  // freshly focused window takes over the gamestate feed without waiting
  // for the next 2 s tick.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncScreenRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [syncScreenRef]);
}
