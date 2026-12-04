// Party Game State Store — extracted from page.tsx global state
// Manages state for Tournament, Battle Royale, Pass the Mic, Companion, Medley, etc.

import { create } from 'zustand';
import { Song } from '@/types/game';
import type { GameMode } from '@/types/game';
import type { TournamentBracket, TournamentMatch, CrowdVoteMatch } from '@/lib/game/tournament';
import type { GameSetupResult } from '@/components/game/unified-party-setup';
import type { BattleRoyaleGame } from '@/lib/game/battle-royale';
import type {
  MedleySong,
  MedleyPlayer,
  MedleySettings,
  SnippetMatchup,
  MedleyRoundResult,
} from '@/components/game/medley/medley-types';
import type { CompetitiveGame } from '@/lib/game/competitive-words-blind';
import type { PassTheMicPlayer, PassTheMicSegment } from '@/components/game/ptm-game-screen';
import type { PassTheMicSettings } from '@/components/game/ptm-game-screen';
import type { CptmPlayer, CptmSegment, CptmSettings, CptmRoundResult } from '@/components/game/cptm-types';
import type { RateMySongSettings, RateMySongRating } from '@/components/game/rate-my-song-screen';
import type { RateMySongChallenge } from '@/lib/game/rate-my-song-ranking';

/** Per-player result for a single Pass-the-Mic round (song). */
export interface PassTheMicRoundResult {
  songTitle: string;
  songArtist: string;
  playedAt: number;
  /** Per-player scores keyed by player id. */
  playerScores: Record<string, { score: number; notesHit: number; notesMissed: number; maxCombo: number }>;
}

/**
 * Which pause/leave dialog is currently active (desktop-internal mirror is
 * kept in karaoke-app; 'song-end-early' is a CPTM-internal signal that is
 * never mirrored to companions).
 */
export type PauseDialogAction = null | 'song-pause' | 'party-leave' | 'song-end-early';

export interface PartyStore {
  // Tournament
  tournamentBracket: TournamentBracket | null;
  setTournamentBracket: (_bracket: TournamentBracket | null) => void;
  tournamentSongDuration: number;
  setTournamentSongDuration: (_duration: number) => void;
  currentTournamentMatch: TournamentMatch | null;
  setCurrentTournamentMatch: (_match: TournamentMatch | null) => void;
  tournamentMatchAborted: boolean;
  setTournamentMatchAborted: (_aborted: boolean) => void;
  // #2 No song repeats
  tournamentUsedSongIds: string[];
  addTournamentUsedSongId: (_id: string) => void;
  resetTournamentUsedSongIds: () => void;
  // #8 Song voting
  tournamentVotingSongs: import('@/types/game').Song[];
  setTournamentVotingSongs: (_songs: import('@/types/game').Song[]) => void;
  tournamentVotingMatch: TournamentMatch | null;
  setTournamentVotingMatch: (_match: TournamentMatch | null) => void;
  tournamentVotedSong: import('@/types/game').Song | null;
  setTournamentVotedSong: (_song: import('@/types/game').Song | null) => void;
  // #10 Crowd votes for spectator interaction
  tournamentCrowdVotes: CrowdVoteMatch[];
  addTournamentCrowdVote: (_vote: CrowdVoteMatch) => void;
  resetTournamentCrowdVotes: () => void;
  /** #7 Final-results screen visible on the desktop (bracket → "View
   *  Results"). Companion mirror reads it via the 2s sync to gate its
   *  champion exit actions — they mirror the RESULTS screen buttons, so
   *  they must not appear (and tap dead) while only the bracket is up. */
  tournamentResultsVisible: boolean;
  setTournamentResultsVisible: (_visible: boolean) => void;

  // Battle Royale
  battleRoyaleGame: BattleRoyaleGame | null;
  setBattleRoyaleGame: (_game: BattleRoyaleGame | null) => void;

  // Pass the Mic
  passTheMicPlayers: PassTheMicPlayer[];
  setPassTheMicPlayers: (_players: PassTheMicPlayer[]) => void;
  passTheMicSong: Song | null;
  setPassTheMicSong: (_song: Song | null) => void;
  passTheMicSegments: PassTheMicSegment[];
  setPassTheMicSegments: (_segments: PassTheMicSegment[]) => void;
  passTheMicSettings: PassTheMicSettings | null;
  setPassTheMicSettings: (_settings: PassTheMicSettings | null) => void;
  // Series history: accumulated scores across multiple Pass-the-Mic songs
  passTheMicSeriesHistory: PassTheMicRoundResult[];
  setPassTheMicSeriesHistory: (_history: PassTheMicRoundResult[]) => void;
  // PTM Medley snippets (multiple songs for medley mode)
  ptmMedleySnippets: Array<{ song: Song; startTime: number; endTime: number; duration: number }>;
  setPtmMedleySnippets: (_snippets: Array<{ song: Song; startTime: number; endTime: number; duration: number }>) => void;

  // Companion Sing-A-Long (powered by CPTM segment-based engine)
  cptmPlayers: CptmPlayer[];
  setCptmPlayers: (_players: CptmPlayer[]) => void;
  cptmSong: Song | null;
  setCptmSong: (_song: Song | null) => void;
  cptmSegments: CptmSegment[];
  setCptmSegments: (_segments: CptmSegment[]) => void;
  cptmSettings: CptmSettings | null;
  setCptmSettings: (_settings: CptmSettings | null) => void;
  cptmSeriesHistory: CptmRoundResult[];
  setCptmSeriesHistory: (_history: CptmRoundResult[]) => void;
  cptmSongSelection: string | null;
  setCptmSongSelection: (_mode: string | null) => void;
  // R51/Bug13 — CPTM Starting-Screen: welche Spieler (Profil-IDs) ihren
  // Start bereits bestätigt haben. Jeder Companion-Teilnehmer bestätigt per
  // Start-Button (Participation-Command 'cptm_confirm_start:<playerId>');
  // der Desktop zeigt die Übersicht und startet automatisch, sobald ALLE
  // bestätigt haben (und die Medien geladen sind).
  cptmStartConfirmed: string[];
  setCptmStartConfirmed: (_ids: string[]) => void;

  // Medley Contest
  medleyPlayers: MedleyPlayer[];
  setMedleyPlayers: (_players: MedleyPlayer[]) => void;
  medleySongs: MedleySong[];
  setMedleySongs: (_songs: MedleySong[]) => void;
  medleySettings: MedleySettings | null;
  setMedleySettings: (_settings: MedleySettings | null) => void;
  medleyMatches: SnippetMatchup[];
  setMedleyMatches: (_matches: SnippetMatchup[]) => void;
  medleySeriesHistory: MedleyRoundResult[];
  setMedleySeriesHistory: (_history: MedleyRoundResult[]) => void;

  // Competitive Words/Blind
  competitiveGame: CompetitiveGame | null;
  setCompetitiveGame: (_game: CompetitiveGame | null) => void;

  // Rate my Song
  rateMySongSettings: RateMySongSettings | null;
  setRateMySongSettings: (_settings: RateMySongSettings | null) => void;
  rateMySongPlayerIds: string[];
  setRateMySongPlayerIds: (_ids: string[]) => void;
  // Rate my Song — series, challenges
  rateMySongSeriesHistory: RateMySongRating[][];
  addRateMySongSeriesRound: (_round: RateMySongRating[]) => void;
  rateMySongCurrentChallenge: RateMySongChallenge | null;
  setRateMySongCurrentChallenge: (_challenge: RateMySongChallenge | null) => void;
  resetRateMySongSeries: () => void;

  // PTM song selection mode (how the user originally chose their song: 'random' | 'vote' | 'medley' | 'library')
  // Used to determine what happens when the user clicks "next song" after a round.
  ptmSongSelection: string | null;
  setPtmSongSelection: (_mode: string | null) => void;

  // Next-round pickup context: set when PTM/CPTM "next round" navigates to
  // song voting / library so the picked song returns DIRECTLY into the game
  // screen (intro phase) with the SAME players/settings instead of dumping
  // the user back into the setup screen with an empty player grid.
  nextRoundPick: 'ptm' | 'cptm' | null;
  setNextRoundPick: (_mode: 'ptm' | 'cptm' | null) => void;

  // Pre-selected library song (set when user picks from library for pass-the-mic/companion-singalong)
  librarySelectedSong: Song | null;
  setLibrarySelectedSong: (_song: Song | null) => void;

  // Which song-selection method was last chosen in the unified setup
  // ('random' | 'library' | 'vote' | 'medley') — restored when the user
  // returns to the setup screen after picking a song (library/vote).
  songSelectionMethod: string | null;
  setSongSelectionMethod: (_method: string | null) => void;

  // Unified Party Setup
  selectedGameMode: GameMode | null;
  setSelectedGameMode: (_mode: GameMode | null) => void;
  unifiedSetupResult: GameSetupResult | null;
  setUnifiedSetupResult: (_result: GameSetupResult | null) => void;
  votingSongs: Song[];
  setVotingSongs: (_songs: Song[]) => void;
  /** Setup form snapshot kept while the user visits library/voting and returns */
  setupDraft: import('@/components/game/unified-party-setup.types').PartySetupDraft | null;
  setSetupDraft: (_draft: import('@/components/game/unified-party-setup.types').PartySetupDraft | null) => void;

  // Pause / Leave dialog management (shared between page.tsx and party components)
  pauseDialogAction: PauseDialogAction;
  setPauseDialogAction: (_action: PauseDialogAction) => void;

  // Flag set by party mode components to indicate a song is currently playing
  // (used by page.tsx to decide which dialog to show on Escape)
  isSongPlaying: boolean;
  setIsSongPlaying: (_v: boolean) => void;

  // Reset all party state.
  // `force: true` skips the medley/CPTM safety net — reserved for explicit
  // user-initiated leave paths ("End Party", exit-confirm, companion leave
  // confirm) where the reset MUST succeed, otherwise stale state keeps
  // isPartyModeActive true and the leave dialog can re-open after leaving.
  resetPartyState: (_force?: boolean) => void;
}

export const usePartyStore = create<PartyStore>((set, get) => ({
  // Tournament
  tournamentBracket: null,
  setTournamentBracket: (tournamentBracket) => set({ tournamentBracket }),
  tournamentSongDuration: 60,
  setTournamentSongDuration: (tournamentSongDuration) => set({ tournamentSongDuration }),
  currentTournamentMatch: null,
  setCurrentTournamentMatch: (currentTournamentMatch) => set({ currentTournamentMatch }),
  tournamentMatchAborted: false,
  setTournamentMatchAborted: (tournamentMatchAborted) => set({ tournamentMatchAborted }),
  // #2 No song repeats
  tournamentUsedSongIds: [] as string[],
  addTournamentUsedSongId: (id) => set((s) => ({ tournamentUsedSongIds: [...s.tournamentUsedSongIds, id] })),
  resetTournamentUsedSongIds: () => set({ tournamentUsedSongIds: [] }),
  // #8 Song voting
  tournamentVotingSongs: [] as import('@/types/game').Song[],
  setTournamentVotingSongs: (tournamentVotingSongs) => set({ tournamentVotingSongs }),
  tournamentVotingMatch: null as TournamentMatch | null,
  setTournamentVotingMatch: (tournamentVotingMatch) => set({ tournamentVotingMatch }),
  tournamentVotedSong: null as import('@/types/game').Song | null,
  setTournamentVotedSong: (tournamentVotedSong) => set({ tournamentVotedSong }),
  // #10 Crowd votes
  tournamentCrowdVotes: [] as CrowdVoteMatch[],
  addTournamentCrowdVote: (vote) => set((s) => ({ tournamentCrowdVotes: [...s.tournamentCrowdVotes, vote] })),
  resetTournamentCrowdVotes: () => set({ tournamentCrowdVotes: [] }),
  tournamentResultsVisible: false,
  setTournamentResultsVisible: (tournamentResultsVisible) => set({ tournamentResultsVisible }),

  // Battle Royale
  battleRoyaleGame: null,
  setBattleRoyaleGame: (battleRoyaleGame) => set({ battleRoyaleGame }),

  // Pass the Mic
  passTheMicPlayers: [],
  setPassTheMicPlayers: (passTheMicPlayers) => set({ passTheMicPlayers }),
  passTheMicSong: null,
  setPassTheMicSong: (passTheMicSong) => set({ passTheMicSong }),
  passTheMicSegments: [],
  setPassTheMicSegments: (passTheMicSegments) => set({ passTheMicSegments }),
  passTheMicSettings: null,
  setPassTheMicSettings: (passTheMicSettings) => set({ passTheMicSettings }),
  passTheMicSeriesHistory: [] as PassTheMicRoundResult[],
  setPassTheMicSeriesHistory: (passTheMicSeriesHistory) => set({ passTheMicSeriesHistory }),
  ptmMedleySnippets: [] as Array<{ song: Song; startTime: number; endTime: number; duration: number }>,
  setPtmMedleySnippets: (ptmMedleySnippets) => set({ ptmMedleySnippets }),

  // Companion Sing-A-Long (powered by CPTM segment-based engine)
  cptmPlayers: [],
  setCptmPlayers: (cptmPlayers) => set({ cptmPlayers }),
  cptmSong: null,
  setCptmSong: (cptmSong) => set({ cptmSong }),
  cptmSegments: [],
  setCptmSegments: (cptmSegments) => set({ cptmSegments }),
  cptmSettings: null as CptmSettings | null,
  setCptmSettings: (cptmSettings) => set({ cptmSettings }),
  cptmSeriesHistory: [] as CptmRoundResult[],
  setCptmSeriesHistory: (cptmSeriesHistory) => set({ cptmSeriesHistory }),
  cptmSongSelection: null,
  setCptmSongSelection: (cptmSongSelection) => set({ cptmSongSelection }),
  cptmStartConfirmed: [],
  setCptmStartConfirmed: (cptmStartConfirmed) => set({ cptmStartConfirmed }),

  // Medley Contest
  medleyPlayers: [] as MedleyPlayer[],
  setMedleyPlayers: (medleyPlayers) => set({ medleyPlayers }),
  medleySongs: [] as MedleySong[],
  setMedleySongs: (medleySongs) => set({ medleySongs }),
  medleySettings: null as MedleySettings | null,
  setMedleySettings: (medleySettings) => set({ medleySettings }),
  medleyMatches: [] as SnippetMatchup[],
  setMedleyMatches: (medleyMatches) => set({ medleyMatches }),
  medleySeriesHistory: [] as MedleyRoundResult[],
  setMedleySeriesHistory: (medleySeriesHistory) => set({ medleySeriesHistory }),

  // Competitive Words/Blind
  competitiveGame: null,
  setCompetitiveGame: (competitiveGame) => set({ competitiveGame }),

  // Rate my Song
  rateMySongSettings: null,
  setRateMySongSettings: (rateMySongSettings) => set({ rateMySongSettings }),
  rateMySongPlayerIds: [],
  setRateMySongPlayerIds: (rateMySongPlayerIds) => set({ rateMySongPlayerIds }),
  // Rate my Song — series, challenges
  rateMySongSeriesHistory: [] as RateMySongRating[][],
  addRateMySongSeriesRound: (round) => set((s) => ({ rateMySongSeriesHistory: [...s.rateMySongSeriesHistory, round] })),
  rateMySongCurrentChallenge: null as RateMySongChallenge | null,
  setRateMySongCurrentChallenge: (ch: RateMySongChallenge | null) => set({ rateMySongCurrentChallenge: ch }),
  resetRateMySongSeries: () => set({
    rateMySongSeriesHistory: [],
    rateMySongCurrentChallenge: null,
  }),

  // PTM song selection mode
  ptmSongSelection: null,
  setPtmSongSelection: (ptmSongSelection) => set({ ptmSongSelection }),

  // Next-round pickup context (PTM/CPTM "next round" → vote/library)
  nextRoundPick: null as 'ptm' | 'cptm' | null,
  setNextRoundPick: (nextRoundPick) => set({ nextRoundPick }),

  // Pre-selected library song
  librarySelectedSong: null,
  setLibrarySelectedSong: (librarySelectedSong) => set({ librarySelectedSong }),
  songSelectionMethod: null,
  setSongSelectionMethod: (songSelectionMethod) => set({ songSelectionMethod }),

  // Unified Party Setup
  selectedGameMode: null,
  setSelectedGameMode: (selectedGameMode) => set({ selectedGameMode }),
  unifiedSetupResult: null,
  setUnifiedSetupResult: (unifiedSetupResult) => set({ unifiedSetupResult }),
  votingSongs: [],
  setVotingSongs: (votingSongs) => set({ votingSongs }),
  setupDraft: null,
  setSetupDraft: (setupDraft) => set({ setupDraft }),

  // Pause / Leave dialog
  pauseDialogAction: null as null | 'song-pause' | 'party-leave' | 'song-end-early',
  setPauseDialogAction: (pauseDialogAction) => set({ pauseDialogAction }),
  isSongPlaying: false,
  setIsSongPlaying: (isSongPlaying) => set({ isSongPlaying }),

  // Reset all party state — "Ultimate Party-Mode Terminator"
  // Logs every invocation for debugging stale-state issues.
  // `force: true` bypasses the safety net below (see interface comment).
  resetPartyState: (force?: boolean) => {
    // DO-NOT-CHANGE: Safety net — if a medley or CPTM game is actively in
    // progress (songs loaded, settings present), block the nuclear reset.
    // This catches any code path we haven't individually guarded in
    // karaoke-app.tsx handleSongAbort. The caller should do targeted
    // cleanup instead of nuking all party state mid-game.
    const state = get();
    if (
      !force &&
      ((state.selectedGameMode === 'medley' && state.medleySongs.length > 0 && state.medleySettings) ||
      (state.selectedGameMode === 'companion-singalong' && state.cptmSong && state.cptmSettings))
    ) {
      // eslint-disable-next-line no-console
      console.warn('[PartyTerminator] BLOCKED — medley or CPTM game is active. selectedGameMode=%s, medleySongs=%d, cptmSong=%s',
        state.selectedGameMode, state.medleySongs.length, !!state.cptmSong);
      // eslint-disable-next-line no-console
      console.trace('[PartyTerminator] Blocked call stack:');
      // Item 14: even when the game-state reset is blocked, the pause/leave
      // dialog state must NEVER survive a reset attempt — callers intend to
      // leave/abort, and a stale pauseDialogAction='party-leave' makes the
      // desktop leave dialog re-appear after the party is already over.
      set({ pauseDialogAction: null });
      return;
    }

    // eslint-disable-next-line no-console
    console.log('[PartyTerminator] resetPartyState() called — clearing ALL party state');
    // DO-NOT-CHANGE: Diagnostic stack trace to identify the caller.
    // eslint-disable-next-line no-console
    console.trace('[PartyTerminator] Call stack:');
    set({
    tournamentBracket: null,
    tournamentSongDuration: 60,
    currentTournamentMatch: null,
    tournamentMatchAborted: false,
    tournamentUsedSongIds: [],
    tournamentVotingSongs: [],
    tournamentVotingMatch: null,
    tournamentVotedSong: null,
    tournamentCrowdVotes: [],
    tournamentResultsVisible: false,
    battleRoyaleGame: null,
    passTheMicPlayers: [],
    passTheMicSong: null,
    passTheMicSegments: [],
    passTheMicSettings: null,
    passTheMicSeriesHistory: [] as PassTheMicRoundResult[],
    ptmMedleySnippets: [],
    ptmSongSelection: null,
    nextRoundPick: null,
    cptmPlayers: [],
    cptmSong: null,
    cptmSegments: [],
    cptmSettings: null,
    cptmSeriesHistory: [] as CptmRoundResult[],
    cptmSongSelection: null,
    cptmStartConfirmed: [],
    medleyPlayers: [] as MedleyPlayer[],
    medleySongs: [] as MedleySong[],
    medleySettings: null as MedleySettings | null,
    medleyMatches: [] as SnippetMatchup[],
    medleySeriesHistory: [] as MedleyRoundResult[],
    competitiveGame: null,
    rateMySongSettings: null,
    rateMySongPlayerIds: [],
    rateMySongSeriesHistory: [],
    rateMySongCurrentChallenge: null,

    librarySelectedSong: null,
    songSelectionMethod: null,
    selectedGameMode: null,
    unifiedSetupResult: null,
    setupDraft: null,
    votingSongs: [],
    pauseDialogAction: null,
    isSongPlaying: false,
  });
  },
}));
