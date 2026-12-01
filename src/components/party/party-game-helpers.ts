/**
 * Pure helper functions for party-game-screens.tsx.
 * These are stateless utilities that don't depend on React hooks or component state.
 */

import type { Song, Difficulty } from '@/types/game';
import { getNonDuetSongs, filterSongs } from '@/lib/game/song-library';
import { shuffleArray } from '@/lib/utils';
import { t } from '@/lib/i18n/translations';
import type { GameSetupResult, InputMode, SongSelectionOption } from '@/components/game/unified-party-setup.types';

// ─── Frequency Label Converter ───────────────────────────────────────────────

/** Convert a numeric blind/missing-word frequency (0.15–0.90) to the string label used by GameSetupResult settings */
export function freqNumberToLabel(freq: number): 'light' | 'normal' | 'hard' | 'insane' {
  if (freq >= 0.75) return 'insane';
  if (freq >= 0.45) return 'hard';
  if (freq >= 0.20) return 'normal';
  return 'light';
}

// ─── Competitive Setup Builder ──────────────────────────────────────────────

interface SetupPlayerEntry {
  id: string;
  name: string;
  color: string;
  playerType?: 'microphone' | 'companion';
  micId?: string;
  micName?: string;
  stereoChannel?: number;
}

/**
 * Build a GameSetupResult for any game mode.
 * Consolidates the duplicated setup logic from various callbacks in PartyGameScreens
 * into a single reusable helper.
 */
export function buildGameSetupResult(params: {
  mode: GameSetupResult['mode'];
  players: SetupPlayerEntry[];
  difficulty: Difficulty;
  settings: Record<string, unknown>;
  songSelection?: SongSelectionOption;
  inputMode?: InputMode;
}): GameSetupResult {
  const {
    mode,
    players,
    difficulty,
    settings,
    songSelection = 'random',
    inputMode = 'microphone',
  } = params;
  return {
    mode,
    players: players.map((p, i) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      playerType: p.playerType ?? 'microphone',
      micId: p.micId ?? 'default',
      micName: p.micName ?? t('partyHelpers.defaultMicName').replace('{n}', String(i + 1)),
      stereoChannel: p.stereoChannel,
    })),
    settings: {
      difficulty,
      filterGenre: 'all',
      filterLanguage: 'all',
      filterCombined: true,
      filterReleaseYear: 'all',
      filterEra: 'all',
      filterSearch: '',
      ...settings,
    },
    songSelection,
    difficulty,
    inputMode,
  };
}


// ─── Song Duration Helpers ────────────────────────────────────────────────────

/** Trim a song to a 60-second "short mode" window by clamping the end time */
export function trimSongToShortMode(song: Song): Song {
  const startTime = song.start || 0;
  const endTime = Math.min(startTime + 60000, song.end || song.duration);
  return { ...song, start: startTime, end: endTime };
}

/**
 * Tournament Short-Mode — Medley-Anker-Logik (User-Report):
 * Der 60s-Ausschnitt startet NICHT mehr am Songanfang (oft lange Intros),
 * sondern exakt wie ein Medley-Snippet:
 *   1. #MEDLEYSTARTBEAT (beat → ms via BPM/GAP), wenn definiert
 *   2. sonst 3 s VOR der ersten Gesangsnote (GAP-Anker ohne Lyrics)
 * Das Ende bleibt Start + 60 s (am Songende geklemmt).
 *
 * Async, weil der Pool nur Song-Summaries trägt — Lyrics werden bei Bedarf
 * nachgeladen (IndexedDB/Tauri), damit die erste Note wirklich bekannt ist.
 * Der vorbereitete Song bringt die Lyrics gleich mit (GameScreen spart sich
 * das erneute Laden).
 */
export async function prepareTournamentShortMode(song: Song): Promise<Song> {
  let prepared = song;
  if (!prepared.lyrics || prepared.lyrics.length === 0) {
    try {
      const { loadSongLyrics } = await import('@/lib/game/song-lyrics-loader');
      const lyrics = await loadSongLyrics(prepared);
      if (lyrics.length > 0) {
        prepared = { ...prepared, lyrics };
      }
    } catch {
      /* non-critical — GAP anchor below */
    }
  }

  const hasStartBeat = prepared.medleyStartBeat !== undefined && (prepared.bpm || 0) > 0;
  const beatMs = 15000 / (prepared.bpm || 120);
  const start = hasStartBeat
    ? Math.max(0, (prepared.gap || 0) + (prepared.medleyStartBeat as number) * beatMs)
    : vocalAnchoredStartMs(prepared);
  const end = Math.min(start + 60000, prepared.end || prepared.duration || start + 60000);
  return { ...prepared, start, end };
}

/** 3 s vor der ersten Gesangsnote (Lyrics-Notiz), sonst GAP-Anker. */
function vocalAnchoredStartMs(song: Song): number {
  const firstNote = song.lyrics?.[0]?.notes?.[0]?.startTime;
  const anchor = typeof firstNote === 'number' && firstNote > 0
    ? firstNote
    : (song.gap || 0);
  return Math.max(0, anchor - 3000);
}


// ─── Voting Song Picker ──────────────────────────────────────────────────────

/** Pick random songs from the non-duet pool for voting, applying optional genre/language/combined/releaseYear filters */
export function pickRandomVotingSongs(
  filterGenre: string = 'all',
  filterLanguage: string = 'all',
  filterCombined: boolean = true,
  filterReleaseYear: string = 'all',
  count: number = 3,
  filterSearch?: string,
): Song[] {
  const songs = getNonDuetSongs();
  const filtered = filterSongs(songs, filterGenre, filterLanguage, filterCombined, filterReleaseYear, 'all', filterSearch);
  return shuffleArray(filtered).slice(0, count);
}
