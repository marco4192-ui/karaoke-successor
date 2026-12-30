// Core game types for AfterTen Karaoke

import { t, type Language } from '@/lib/i18n/locales';
// R42: rating scale widened to 8 levels — single source of truth in rating-utils
import type { Rating } from '@/lib/game/rating-utils';

export type { Rating };

export type Difficulty = 'easy' | 'medium' | 'hard';

export type GameMode = 'standard' | 'pass-the-mic' | 'companion-singalong' | 'medley' | 'missing-words' | 'duel' | 'blind' | 'tournament' | 'battle-royale' | 'duet' | 'online' | 'rate-my-song';

// Duet/Multi-voice Mode - Player assignment for lyrics.
// UltraStar uses a BITMASK for the player tags in trio/quartet songs:
//   P1 = player 1 (bit 1), P2 = player 2 (bit 2),
//   P4 = player 3 (bit 4), P8 = player 4 (bit 8)
export type DuetPlayer = 'P1' | 'P2' | 'P4' | 'P8' | 'both';

/** The four player tags in singing order (P4 = 3rd voice, P8 = 4th voice). */
export const PLAYER_TAGS = ['P1', 'P2', 'P4', 'P8'] as const;

/** Map a player tag to its 1-based singer number (P4 → 3, P8 → 4). */
export function getPlayerNumber(player: DuetPlayer): number {
  switch (player) {
    case 'P1': return 1;
    case 'P2': return 2;
    case 'P4': return 3;
    case 'P8': return 4;
    default: return 0;
  }
}

/** The five UltraStar note types (bonus notes no longer exist). */
export type NoteType = 'normal' | 'golden' | 'freestyle' | 'rap' | 'rapGolden';

/** The TXT type character for each note type. */
export const NOTE_TYPE_CHARS: Record<NoteType, ':' | '*' | 'F' | 'R' | 'G'> = {
  normal: ':',
  golden: '*',
  freestyle: 'F',
  rap: 'R',
  rapGolden: 'G',
};

/** Read the semantic note type of a note (legacy isBonus counts as freestyle). */
export function getNoteType(note: Pick<Note, 'isGolden' | 'isRap' | 'isFreestyle' | 'isBonus'>): NoteType {
  if (note.isRap) return note.isGolden ? 'rapGolden' : 'rap';
  if (note.isGolden) return 'golden';
  if (note.isFreestyle || note.isBonus) return 'freestyle';
  return 'normal';
}

/** Flags payload for a note type (used when creating/changing notes). */
export function noteTypeFlags(type: NoteType): { isGolden: boolean; isRap: boolean; isFreestyle: boolean; isBonus: boolean } {
  return {
    isGolden: type === 'golden' || type === 'rapGolden',
    isRap: type === 'rap' || type === 'rapGolden',
    isFreestyle: type === 'freestyle',
    isBonus: false, // legacy field — bonus notes no longer exist, kept for old data
  };
}

/** True when the note is a freestyle note (any noise counts, pitch irrelevant). */
export function isFreestyleNote(note: Pick<Note, 'isFreestyle' | 'isBonus'>): boolean {
  return Boolean(note.isFreestyle || note.isBonus);
}

export interface Note {
  id: string;
  pitch: number; // MIDI note number (0-127)
  frequency: number; // Hz
  startTime: number; // milliseconds from song start
  duration: number; // milliseconds
  lyric: string;
  /** @deprecated Bonus notes no longer exist — legacy data only; treat as freestyle. */
  isBonus: boolean;
  isGolden: boolean; // Star power note ('*' / 'G')
  isRap?: boolean; // Rap note ('R'/'G' types in UltraStar) — timing counts, pitch ignored
  isFreestyle?: boolean; // Freestyle note ('F') — any noise counts, pitch ignored
  player?: DuetPlayer; // For duet mode - which player sings this note
  analysisConfidence?: number; // 0-1 confidence from pitch analysis (editor-only, not serialized)
}

export interface LyricLine {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  notes: Note[];
  player?: DuetPlayer; // For duet mode - which player sings this line (defaults based on notes)
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  album?: string;
  year?: number;
  genre?: string;
  language?: string; // Language code (en, de, es, fr, etc.)
  duration: number; // milliseconds
  bpm: number;
  difficulty: Difficulty;
  rating: number; // 1-5 stars
  lyrics: LyricLine[];
  coverImage?: string;
  backgroundImage?: string; // #BACKGROUND: from UltraStar txt
  videoBackground?: string;
  youtubeUrl?: string; // YouTube video URL
  youtubeId?: string; // YouTube video ID (extracted from URL)
  dailymotionUrl?: string; // Dailymotion video URL (#VIDEO:) — official ad events
  vimeoUrl?: string; // Vimeo video URL (#VIDEO:) — ad-free embeds
  rutubeUrl?: string; // Rutube video URL (#VIDEO:) — postMessage Player API
  vkVideoUrl?: string; // VK video URL (#VIDEO:) — official videoplayer.js SDK (needs Export-URL hash)
  bilibiliUrl?: string; // Bilibili video URL (#VIDEO:) — iframe + manual start gate
  nicovideoUrl?: string; // Niconico video URL (#VIDEO:) — unofficial jsapi embed
  videoUrl?: string; // Direct video URL (for local video files)
  videoGap?: number; // #VIDEOGAP: Offset for video sync (ms)
  videoStart?: number; // #VIDEOSTART: Fixed start point for video (ms)
  audioUrl?: string;
  gap: number; // #GAP (ms) — stored as the EFFECTIVE gap (raw #GAP + #START offset): beat 0 sits this many ms into the media. generateUltraStarTxt subtracts #START again on export.
  start?: number; // #START: milliseconds to skip at beginning of media (parsed from seconds — official spec 3.3.7)
  end?: number; // #END: song end time in ms (absolute)
  hasEmbeddedAudio?: boolean; // video file has audio, no separate audio needed
  lastPlayed?: number;
  dateAdded?: number;
  /** R60: epoch ms when the Metadata Studio's verify run (R59 "Prüfen") last
   *  confirmed the song's genre/language/year — or when a verify correction
   *  was applied. Drives the ✓ badge + the unverified filter in the editor
   *  library. Manual genre/language/year edits clear it (see upsertSong and
   *  the studio apply paths). */
  metadataVerifiedAt?: number;
  storageFolder?: string; // Tauri: folder name in app data for persistent storage
  folderPath?: string; // Relative folder path from base songs folder (e.g., "Lieblingslieder/Pop")
  baseFolder?: string; // Tauri: absolute path to base songs folder (e.g., "/home/user/karaoke-songs")
  relativeAudioPath?: string; // Tauri: relative path to audio file
  relativeVideoPath?: string; // Tauri: relative path to video file
  relativeCoverPath?: string; // Tauri: relative path to cover image
  relativeBackgroundPath?: string; // Tauri: relative path to background image
  relativeTxtPath?: string; // Tauri: relative path to UltraStar txt file (for saving edits)
  timingOffset?: number; // User-adjusted timing sync offset (ms)
  storedMedia?: boolean; // Browser: media files stored in IndexedDB for persistence
  storedTxt?: boolean; // Browser: TXT file stored in IndexedDB (lyrics loaded on-demand)
  preview?: {
    startTime: number;
    duration: number;
  };
  // Duet/multi-voice mode support
  isDuet?: boolean; // True if this is a multi-voice song (duet/trio/quartet)
  /** Optional voice names, index 0-3 → P1/P2/P4/P8 (e.g., ["Artist", "Featuring"]). */
  duetPlayerNames?: string[];
  duetPlayerColors?: [string, string]; // Optional colors for P1/P2
  // UltraStar TXT Metadata (editable in editor)
  version?: string; // #VERSION: - format version
  creator?: string; // #CREATOR: - who created the txt file
  edition?: string; // #EDITION: - edition or album name
  mp3File?: string; // #MP3: - audio file name
  coverFile?: string; // #COVER: - cover image file name
  backgroundFile?: string; // #BACKGROUND: - background image file name
  videoFile?: string; // #VIDEO: - video file name (non-URL)
  previewStart?: number; // #PREVIEWSTART: - preview start time in seconds
  previewDuration?: number; // #PREVIEWDURATION: - preview duration in seconds
  medleyStartBeat?: number; // #MEDLEYSTARTBEAT: - medley start beat
  medleyEndBeat?: number; // #MEDLEYENDBEAT: - medley end beat
  tags?: string; // #TAGS: - comma-separated tags
  rawLyrics?: string; // Parsed lyrics text for tap-mode syllable assignment (not persisted to UltraStar TXT)
}

export interface Player {
  id: string;
  name: string;
  avatar?: string;
  color: string;
  score: number;
  combo: number;
  maxCombo: number;
  notesHit: number;
  notesMissed: number;
  goldenNotesHit: number;
  accuracy: number;
  /** Accumulated blind karaoke bonus points for this game */
  blindBonusPoints: number;
  notes?: Note[]; // Optional notes array for detailed display
  totalNotes?: number; // Total notes count for display
}

/** Base score object used to initialize player scores at the start of each round/game */
export const EMPTY_PLAYER_SCORE = {
  score: 0,
  notesHit: 0,
  notesMissed: 0,
  goldenNotesHit: 0,
  blindBonusPoints: 0,
  combo: 0,
  maxCombo: 0,
} as const;

export interface PlayerProfile {
  id: string;
  name: string;
  avatar?: string;
  color: string;
  totalScore: number;
  gamesPlayed: number;
  songsCompleted: number;
  achievements: Achievement[];
  stats: PlayerStats;
  createdAt: number;
  // XP and Level system (character-based)
  xp: number; // Total XP earned
  level: number; // Current level (calculated from XP)
  // Rank display options
  showRankInName?: boolean; // Show rank icon in player name
  rankDisplayStyle?: 'prefix' | 'suffix' | 'nickname' | 'none'; // How to display the rank
  // Online leaderboard settings
  country?: string; // ISO 3166-1 alpha-2 code
  privacy?: {
    showOnLeaderboard: boolean;
    showPhoto: boolean;
    showCountry: boolean;
  };
  /**
   * Profile storage mode (optional online profiles, introduced in the
   * profile renovation). 'online' = registered on the leaderboard server
   * (scores, daily results, cross-device sync). 'local' = everything stays
   * on this device only. Undefined = legacy profiles (treated as 'online'
   * to preserve existing behaviour).
   */
  storageMode?: 'online' | 'local';
  // Profile sync
  syncCode?: string; // 8-character code for cross-device sync
  syncUid?: string; // server-side profile_uid this sync code belongs to (differs from local id)
  /**
   * Login e-mail of the optional online account (app-only login, e-mail +
   * password). Only the address is stored locally — never the password.
   * Used to offer "change password" and to show the linked account.
   */
  authEmail?: string;
  // Active status for party mode
  isActive?: boolean; // When false, profile won't appear in party mode selections
}

export interface PlayerStats {
  totalNotesHit: number;
  totalNotesMissed: number;
  bestCombo: number;
  perfectStreaks: number;
  goldenNotesHit: number;
  averageAccuracy: number;
  favoriteSong?: string;
  favoriteMode?: GameMode;
  // Extended Statistics
  totalGamesPlayed: number;
  totalSongsCompleted: number;
  totalTimeSung: number; // in seconds
  bestScore: number;
  worstScore: number;
  perfectGames: number; // 100% accuracy games
  // Per-difficulty stats
  difficultyStats: {
    easy: { games: number; avgAccuracy: number; bestScore: number };
    medium: { games: number; avgAccuracy: number; bestScore: number };
    hard: { games: number; avgAccuracy: number; bestScore: number };
  };
  // Vocal range
  lowestNote: number | null; // MIDI note
  highestNote: number | null; // MIDI note
  // Recent performance (last 10 games)
  recentScores: Array<{ score: number; accuracy: number; songId: string; date: number }>;
  // Genre stats
  genreStats: Record<string, { games: number; avgAccuracy: number }>;
  // Streak info
  currentStreak: number;
  bestStreak: number;
  lastPlayedDate: number | null;
}

export interface Achievement {
  id: string;
  name: string;
  description: string;
  icon: string;
  unlockedAt: number;
}

export interface GameState {
  status: 'idle' | 'loading' | 'countdown' | 'playing' | 'paused' | 'ended';
  currentSong: Song | null;
  players: Player[];
  difficulty: Difficulty;
  gameMode: GameMode;
  /** Daily challenge mode ID (e.g. 'blind-audition'), set when game starts from daily challenge */
  challengeMode?: string;
  currentTime: number;
  isMicActive: boolean;
  detectedPitch: number | null;
  isBlindSection: boolean;
  /** Hardcore blind mode: text hidden when notes visible, and vice versa */
  blindHardcore: boolean;
  /** Hardcore Missing Words mode: hidden words stay hidden until song ends */
  hardcoreMissingWords: boolean;
  missingWordsIndices: number[];
  currentLineIndex: number;
  results: GameResult | null;
  /** R39/P5: Gesangs-Geräte des aktuellen Songs (Standard-Spiel, gesetzt
   *  beim Start aus Bibliothek/Queue): true = dieser Spieler singt über die
   *  Companion-App (Handy-Mikrofon), false/undefined = Desktop-Mikrofon.
   *  Steuert u. a., ob die Companion-Pitch-Quelle auf P2 gelegt wird. */
  deviceAssignment?: { p1Companion: boolean; p2Companion: boolean };
}

export interface GameResult {
  songId: string;
  players: {
    playerId: string;
    score: number;
    notesHit: number;
    notesMissed: number;
    accuracy: number;
    /** Tick-based accuracy: percentage of individual ticks (not notes) that were hit */
    tickAccuracy?: number;
    maxCombo: number;
    perfectNotesCount: number;
    goldenNotesCount: number;
    rating: Rating;
    /** Blind karaoke bonus points earned */
    blindBonusPoints?: number;
  }[];
  playedAt: number;
  duration: number;
  /** Whether the song was played in blind karaoke mode */
  isBlindMode?: boolean;
  /** Playback rate used during the game (1.0 = normal) */
  playbackRate?: number;
  /** Whether the player had a comeback (combo >= 50 after missing >= 10 notes) */
  hadComeback?: boolean;
}

export interface QueueItem {
  id: string;
  song: Song;
  playerId: string;
  playerName: string;
  addedAt: number;
  // Optional partner for duet/duel mode
  partnerId?: string;
  partnerName?: string;
  // Game mode for this queue item
  gameMode?: 'single' | 'duel' | 'duet';
  // Source tracking
  isFromCompanion?: boolean;
  companionCode?: string;
  // Status
  status?: 'pending' | 'playing' | 'completed';
  // R39/P4+P5: Singing device per player — 'companion' = sing via the
  // companion app (phone mic), 'microphone' = sing via a desktop mic.
  playerMicSource?: 'companion' | 'microphone';
  partnerMicSource?: 'companion' | 'microphone';
  // Chosen desktop mics (MULTI_MIC_CONFIG-ID + display name for badges)
  playerMicId?: string;
  partnerMicId?: string;
  // Display names of the chosen desktop mics (queue badges / mirror UI)
  playerMicName?: string;
  partnerMicName?: string;
  // R51/Bug11 — Difficulty chosen in the companion queue wizard (server
  // queue items carry it; used when the desktop starts the item).
  difficulty?: 'easy' | 'medium' | 'hard';
}

export interface PitchDetectionResult {
  frequency: number | null;
  note: number | null; // Stabilized pitch (after PitchStabilizer) — used by scoring
  rawNote: number | null; // Raw, un-stabilized pitch — used for real-time visual display
  clarity: number; // 0-1 confidence
  volume: number; // 0-1
  // R44: isSinging/singingConfidence REMOVED — the humming/singing classifier
  // (VocalDetector) was deleted entirely. "A tone is detected" (note != null,
  // gated by the detector's noise gate + volume threshold + YIN clarity) is
  // the single source of truth for activity, for scoring AND for visuals.
}

export const DIFFICULTY_SETTINGS = {
  easy: {
    pitchTolerance: 3, // +/- 3 semitones - very lenient for beginners
    timingTolerance: 400, // ms - very lenient timing
    // Difficulty is reflected in pitch tolerance (stricter = harder to hit notes),
    // not in score scaling. All difficulties yield the same max score on perfect play.
    comboMultiplier: 1.5,
    visualNoteWidth: 1.3,
    // Karaoke-optimized settings - very sensitive for beginners
    volumeThreshold: 0.02, // Very low volume threshold - picks up quiet singing
    pitchStabilityFrames: 2, // Quick response for pitch detection
    // Relaxed evaluation thresholds — being in-tolerance should feel rewarding
    perfectThreshold: 0.85,
    greatThreshold: 0.6,
    goodThreshold: 0.3,
    okayThreshold: 0.1,
  },
  medium: {
    pitchTolerance: 2, // +/- 2 semitones - standard karaoke tolerance
    timingTolerance: 300, // ms - lenient timing
    // Same scoring as all difficulties — harder to hit, but same max on perfect play.
    comboMultiplier: 2,
    visualNoteWidth: 1,
    // Standard settings
    volumeThreshold: 0.04, // Reasonable volume threshold
    pitchStabilityFrames: 3, // Quick but stable response
    // Default evaluation thresholds
    perfectThreshold: 0.95,
    greatThreshold: 0.8,
    goodThreshold: 0.6,
    okayThreshold: 0.4,
  },
  hard: {
    pitchTolerance: 1, // +/- 1 semitone - stricter but still playable
    timingTolerance: 150, // ms - stricter timing
    // Same scoring as all difficulties — harder to hit, but same max on perfect play.
    comboMultiplier: 2.5,
    visualNoteWidth: 0.8,
    // Strict settings
    volumeThreshold: 0.06, // Moderate volume threshold
    pitchStabilityFrames: 5, // More stable pitch required
    // Tighter thresholds — precision is rewarded
    perfectThreshold: 0.97,
    greatThreshold: 0.85,
    goodThreshold: 0.65,
    okayThreshold: 0.45,
  },
} as const;

// Musical constants
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyToMidi(frequency: number): number {
  return 69 + 12 * Math.log2(frequency / 440);
}

export function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const noteIndex = midi % 12;
  return `${NOTE_NAMES[noteIndex]}${octave}`;
}

export const PLAYER_COLORS = [
  '#FF6B6B', // Red
  '#4ECDC4', // Teal
  '#FFE66D', // Yellow
  '#95E1D3', // Mint
  '#F38181', // Coral
  '#AA96DA', // Lavender
  '#FF9F43', // Orange
  '#6C5CE7', // Purple
] as const;

// Highscore System
export interface HighscoreEntry {
  id: string;
  playerId: string;
  playerName: string;
  playerAvatar?: string;
  playerColor: string;
  songId: string;
  songTitle: string;
  artist: string;
  score: number;
  accuracy: number;
  maxCombo: number;
  difficulty: Difficulty;
  gameMode: GameMode;
  rating: Rating;
  rankTitle: string;
  playedAt: number;
}

// Funny ranking titles based on score percentage
export interface RankingTitleEntry {
  minScore: number;
  title: string;
  titleKey: string;
  emoji: string;
}

export const RANKING_TITLES: RankingTitleEntry[] = [
  { minScore: 100, title: '🎤 Shower Singing Sensation', titleKey: 'rankingTitles.showerSingingSensation', emoji: '🚿' },
  { minScore: 95, title: '👑 Karaoke Royalty', titleKey: 'rankingTitles.karaokeRoyalty', emoji: '👑' },
  { minScore: 90, title: '🌟 Vocal Virtuoso', titleKey: 'rankingTitles.vocalVirtuoso', emoji: '🌟' },
  { minScore: 85, title: '🔥 Mic Drop Master', titleKey: 'rankingTitles.micDropMaster', emoji: '🎤' },
  { minScore: 80, title: '💎 Diamond Voice', titleKey: 'rankingTitles.diamondVoice', emoji: '💎' },
  { minScore: 75, title: '🎭 Broadway Wannabe', titleKey: 'rankingTitles.broadwayWannabe', emoji: '🎭' },
  { minScore: 70, title: '🎵 Note Nailer', titleKey: 'rankingTitles.noteNailer', emoji: '🎵' },
  { minScore: 65, title: '🦜 Pitchy Parrot', titleKey: 'rankingTitles.pitchyParrot', emoji: '🦜' },
  { minScore: 60, title: '🎪 Circus Singer', titleKey: 'rankingTitles.circusSinger', emoji: '🎪' },
  { minScore: 55, title: '🤷 Humble Hummer', titleKey: 'rankingTitles.humbleHummer', emoji: '🤷' },
  { minScore: 50, title: '🚧 Under Construction', titleKey: 'rankingTitles.underConstruction', emoji: '🚧' },
  { minScore: 45, title: '😜 Bathroom Baritone', titleKey: 'rankingTitles.bathroomBaritone', emoji: '😜' },
  { minScore: 40, title: '👻 Phantom Phony', titleKey: 'rankingTitles.phantomPhony', emoji: '👻' },
  { minScore: 35, title: '🦆 Duck Tape Singer', titleKey: 'rankingTitles.duckTapeSinger', emoji: '🦆' },
  { minScore: 30, title: '🥴 Tuneless Troubadour', titleKey: 'rankingTitles.tunelessTroubadour', emoji: '🥴' },
  { minScore: 25, title: '🌪️ Vocal Tornado (Disaster)', titleKey: 'rankingTitles.vocalTornado', emoji: '🌪️' },
  { minScore: 20, title: '🫣 Tone Deaf Titan', titleKey: 'rankingTitles.toneDeafTitan', emoji: '🫣' },
  { minScore: 15, title: '🤡 Clown Car Crooner', titleKey: 'rankingTitles.clownCarCrooner', emoji: '🤡' },
  { minScore: 10, title: '🧟 Tone Zombie', titleKey: 'rankingTitles.toneZombie', emoji: '🧟' },
  { minScore: 5, title: '💀 Whispering Wimp', titleKey: 'rankingTitles.whisperingWimp', emoji: '💀' },
  { minScore: 0, title: '🔇 Silent Scream', titleKey: 'rankingTitles.silentScream', emoji: '🔇' },
];

export function getRankTitle(accuracy: number): { title: string; titleKey: string; emoji: string } {
  return RANKING_TITLES.find(rank => accuracy >= rank.minScore)
    ?? { title: '🔇 Silent Scream', titleKey: 'rankingTitles.silentScream', emoji: '🔇' };
}

/** Get a localized ranking title for a given accuracy. */
export function getLocalizedRankTitle(accuracy: number, language?: Language): { title: string; emoji: string } {
  const entry = RANKING_TITLES.find(rank => accuracy >= rank.minScore)
    ?? { title: '🔇 Silent Scream', titleKey: 'rankingTitles.silentScream', emoji: '🔇' };
  return {
    title: t(entry.titleKey, language),
    emoji: entry.emoji,
  };
}

// Global highscore leaderboard (stored per song and globally)
// ===================== PLAYLIST SYSTEM =====================

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  coverImage?: string;
  songIds: string[];  // Ordered list of song IDs
  createdAt: number;
  updatedAt: number;
  isSystem?: boolean;  // For built-in playlists like "Favorites", "Recently Played"
  nameKey?: string;  // i18n key for system playlist name (used by UI)
  descriptionKey?: string;  // i18n key for system playlist description (used by UI)
  tags?: string[];  // User-defined tags for organization
  totalDuration?: number;  // Total duration in ms (calculated)
  playCount?: number;  // How many times this playlist has been played
}

// Playlist import/export format
export interface PlaylistExport {
  version: 1;
  exportedAt: number;
  playlist: {
    name: string;
    description?: string;
    songIds: string[];  // These can be song IDs or YouTube URLs
    tags?: string[];
  };
}

// Built-in system playlists
export const SYSTEM_PLAYLISTS = {
  FAVORITES: 'system-favorites',
  RECENTLY_PLAYED: 'system-recently-played',
  MOST_PLAYED: 'system-most-played',
} as const;

export const DEFAULT_PLAYLIST_SETTINGS = {
  maxSongsPerPlaylist: 500,
  maxPlaylists: 100,
  maxFolders: 20,
} as const;
