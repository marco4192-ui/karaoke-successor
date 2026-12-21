/**
 * Centralized localStorage wrapper for the AfterTen Karaoke app.
 *
 * All localStorage access should go through this module to ensure:
 * - Single source of truth for storage key names (no magic strings)
 * - SSR-safe access (returns fallbacks when `window` is unavailable)
 * - Consistent error handling (try/catch on every operation)
 * - Typed JSON round-trip helpers
 */

// ---------------------------------------------------------------------------
// Storage key registry — every key used in the app lives here
// ---------------------------------------------------------------------------

export const StorageKeys = {
  // --- Song Library ---
  SONGS_FOLDER: 'karaoke-songs-folder',
  ADDITIONAL_SONG_FOLDERS: 'karaoke-additional-song-folders',
  CUSTOM_SONGS: 'karaoke-successor-custom-songs',
  CUSTOM_SONG_IDS: 'karaoke-custom-song-ids',
  LIBRARY_SETTINGS: 'karaoke-library-settings',
  /** User-defined genre entries beyond the built-in GENRES list (JSON string[]) */
  CUSTOM_GENRES: 'karaoke-custom-genres',
  /** User-defined language entries beyond the built-in LANGUAGES list (JSON string[]) */
  CUSTOM_LANGUAGES: 'karaoke-custom-languages',
  /** R50: user overrides for the rule-based harmonization — genre & language
   *  alias rules (delta against the built-in defaults, JSON object) */
  METADATA_RULES: 'karaoke-metadata-rules',

  // --- Game Settings ---
  DEFAULT_DIFFICULTY: 'karaoke-default-difficulty',
  PREVIEW_VOLUME: 'karaoke-preview-volume',
  MIC_SENSITIVITY: 'karaoke-mic-sensitivity',
  BG_VIDEO: 'karaoke-bg-video',
  ANIMATED_BG: 'karaoke-animated-bg',
  NOTE_STYLE: 'karaoke-note-style',
  NOTE_SHAPE: 'karaoke-note-shape',
  // R20-3: NOTE_COLOR_PROFILE ('karaoke-note-color-profile') removed — the
  // Note-Colors setting no longer exists (sealed/exact display governs the
  // note look; legacy profile rendering is fixed to the default palette).
  /** Note bar display mode: 'sealed' (laser/burner fill, uniform hit colour, misses at sung pitch) | 'exact' (5-colour quality code) */
  NOTE_DISPLAY_MODE: 'karaoke-note-display-mode',
  /** Uniform burn colour for the 'sealed' note display mode (#rrggbb) */
  NOTE_SEALED_HIT_COLOR: 'karaoke-note-sealed-hit-color',
  PERFORMANCE_MODE: 'karaoke-performance-mode',
  REPLAY_ENABLED: 'karaoke-replay-enabled',
  WARNING_CUES: 'karaoke-warning-cues',
  SHOW_SCORE: 'karaoke-show-score',
  SHOW_PARTICLES: 'karaoke-show-particles',
  SHOW_COMBO: 'karaoke-show-combo',
  LYRICS_SIZE: 'karaoke-lyrics-size',
  MASTER_VOLUME: 'karaoke-master-volume',
  /** R58: DEPRECATED — the loudness-normalization toggle was removed (89 dB
   *  normalization is permanently active on every playback path). The key
   *  stays defined so old localStorage entries harmlessly linger; no code
   *  reads or writes it anymore. */
  LOUDNESS_NORMALIZATION: 'karaoke-loudness-normalization',
  /** Per-song loudness normalization gains (songId → gainDb).
   *  v3: measurement switched to K-weighted (BS.1770/ReplayGain 2.0) — all
   *  pre-v3 gains were measured with unfiltered RMS and must NOT be reused.
   *  (v2 was the R58 clamp removal.) */
  LOUDNESS_GAINS: 'karaoke-loudness-gains-v3',
  /** Vocal filter amount (0..1) — karaoke-style center-channel cancellation */
  VOCAL_FILTER_AMOUNT: 'karaoke-vocal-filter-amount',
  /** Voice FX Studio settings (mode, mixes, harmony, correction — JSON) */
  VOICE_FX_SETTINGS: 'karaoke-voice-fx-settings',
  /** R105: song pitch shift in semitones (−12..+12, 0 = off) — survives sessions */
  YOUTUBE_QUALITY: 'karaoke-youtube-quality',
  AUTO_FULLSCREEN: 'karaoke-auto-fullscreen',

  // --- Lyrics / Theme ---
  LYRICS_STYLE: 'karaoke-lyrics-style',
  THEME: 'karaoke-theme',
  LANGUAGE: 'karaoke-language',
  /** R42: Language override of the COMPANION app only (set on /mobile).
   *  When present, the companion ignores the main app's `karaoke-language`
   *  so each app can run in its own language. */
  COMPANION_LANGUAGE: 'kz-companion-language',

  // --- Multi-mic / Party ---
  MULTI_MIC_CONFIG: 'karaoke-multi-mic-config',
  PLAYER_MIC_PREFERENCES: 'karaoke-player-mic-preferences',
  PLAYER_DEVICE_PREFERENCES: 'karaoke-player-device-preferences',
  PTM_SHARED_MIC_ID: 'karaoke-ptm-shared-mic-id',
  PTM_SHARED_MIC_NAME: 'karaoke-ptm-shared-mic-name',
  /** Tournament Mode: the TWO shared microphones usable by all duelists. */
  TOURNAMENT_MIC_1_ID: 'karaoke-tournament-mic-1-id',
  TOURNAMENT_MIC_1_NAME: 'karaoke-tournament-mic-1-name',
  TOURNAMENT_MIC_2_ID: 'karaoke-tournament-mic-2-id',
  TOURNAMENT_MIC_2_NAME: 'karaoke-tournament-mic-2-name',
  /** Motto-Party configuration (JSON MottoPartyConfig) — themed game mode */
  MOTTO_PARTY: 'karaoke-motto-party',

  // --- Online Leaderboard ---
  /** R67: one-time consent that the user was informed about which data the
   *  online leaderboard stores (name, color, optional country, scores).
   *  Value '1' = informed + agreed. Asked again after reset/deletion. */
  LEADERBOARD_CONSENT: 'karaoke-leaderboard-consent',
  /** R69: queued online score submissions for retry after network failures (JSON) */
  SCORE_OUTBOX: 'karaoke-score-outbox',
  /** R72: local rival list for the leaderboard comparison (JSON — uid/name/
   *  color only; deliberately NO server-side friend system). */
  LEADERBOARD_RIVALS: 'karaoke-leaderboard-rivals',

  // --- Legal texts ---
  /** Version date (LEGAL_TEXT_UPDATED) of the privacy policy the user has
   *  last seen/acknowledged. When the current date differs, the About tab
   *  shows a one-time "privacy policy updated" notice until dismissed. */
  LEGAL_TEXT_SEEN: 'karaoke-legal-text-seen',

  // --- Daily Challenge ---
  CHALLENGE_MODE: 'karaoke-challenge-mode',
  DAILY_CHALLENGE_ACTIVE: 'karaoke_daily_challenge_active',
  DAILY_CHALLENGE: 'dailyChallenge',
  DAILY_LEADERBOARD_PREFIX: 'dailyChallengeLeaderboard',
  PLAYER_DAILY_STATS: 'playerDailyStats',

  // --- Player Progression ---
  EXTENDED_STATS: 'karaoke_extended_stats',

  // --- Playlist ---
  PLAYLISTS: 'karaoke-playlists',
  SONG_PLAY_COUNTS: 'karaoke-song-play-counts',
  JUKEBOX_PLAYLIST: 'jukebox-playlist',
  // Persistent song identity (file path → song ID) so songs that were
  // temporarily missing REUSE their previous ID when they return via a later
  // scan — keeping playlist / play-count references resolvable.
  SONG_IDENTITY_MAP: 'karaoke-song-identity-map',

  // --- Rate My Song ---
  RATE_MY_SONG_HISTORY: 'karaoke-rate-my-song-history',
  RATE_MY_SONG_DAILY: 'karaoke-rate-my-song-daily',
  RATE_MY_SONG_PLAYER_STATS: 'karaoke-rms-player-stats',

  // --- AI Harmonize Cache ---
  HARMONIZE_CACHE: 'karaoke-harmonize-cache',

  // --- Native Audio ---
  NATIVE_AUDIO_DEVICE: 'karaoke-native-audio-device',
  NATIVE_AUDIO_ENABLED: 'karaoke-native-audio-enabled',

  // --- PTM ---
  PTM_SONG_FILTERS: 'ptm-song-filters',

  // --- Webcam ---
  WEBCAM_CONFIG: 'karaoke-webcam-config',

  // --- Medley Contest ---
  MEDLEY_HISTORY: 'karaoke-medley-history',
  MEDLEY_DAILY: 'karaoke-medley-daily',

  // --- Mobile / Companion ---
  CLIENT_ID: 'karaoke-client-id',
  MOBILE_PROFILE: 'karaoke-mobile-profile',
  CONNECTION_CODE: 'karaoke-connection-code',
  HOST_PROFILES: 'karaoke-host-profiles',
  MOBILE_USER_STATS: 'karaoke-mobile-user-stats',
  MOBILE_UNLOCKED_ACHIEVEMENTS: 'karaoke-mobile-unlocked-achievements',
} as const;

// ---------------------------------------------------------------------------
// Core primitives (SSR-safe, error-swallowing)
// ---------------------------------------------------------------------------

const isBrowser = typeof window !== 'undefined';

/** Raw string read.  Returns `null` when unavailable or on error. */
export function getItem(key: string): string | null {
  if (!isBrowser) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Raw string write.  No-op when unavailable or on error. */
export function setItem(key: string, value: string): void {
  if (!isBrowser) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full, privacy mode, etc. — silently ignore.
  }
}

/** Remove a key.  No-op when unavailable or on error. */
export function removeItem(key: string): void {
  if (!isBrowser) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

/** Clear all localStorage.  No-op when unavailable. */
export function clearAll(): void {
  if (!isBrowser) return;
  try {
    localStorage.clear();
  } catch {
    // Ignore.
  }
}

// ---------------------------------------------------------------------------
// Typed convenience helpers
// ---------------------------------------------------------------------------

/** Read a string, falling back to `fallback` when absent. */
export function getString(key: string, fallback: string = ''): string {
  return getItem(key) ?? fallback;
}

/** Read a boolean stored as `"true"` / `"false"`. */
export function getBool(key: string, fallback: boolean = true): boolean {
  const val = getItem(key);
  if (val === null) return fallback;
  return val === 'true';
}

/**
 * Read a number stored as a decimal string.
 * Returns `fallback` when absent or non-numeric.
 */
export function getNumber(key: string, fallback: number = 0): number {
  const raw = getItem(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isNaN(n) ? fallback : n;
}

/** Read a JSON value.  Returns `fallback` when absent or unparseable. */
export function getJson<T>(key: string, fallback: T): T {
  const raw = getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Write a boolean as `"true"` / `"false"`. */
export function setBool(key: string, value: boolean): void {
  setItem(key, String(value));
}

/** Write a JSON-serialisable value. */
export function setJson<T>(key: string, value: T): void {
  setItem(key, JSON.stringify(value));
}

/**
 * Read a JSON value without a fallback.
 * Returns `undefined` when absent, unparseable, or on error.
 * Use this instead of `getJson(key, undefined as any)`.
 */
export function getJsonOptional<T>(key: string): T | undefined {
  const raw = getItem(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}
