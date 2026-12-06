import { Difficulty, GameMode } from '@/types/game';

// ===================== GAME CONFIGURATION TYPES =====================

export interface GameSettingConfig {
  key: string;
  label: string;
  /** i18n key for translated label (used when available, falls back to label) */
  labelKey?: string;
  description?: string;
  /** i18n key for translated description (used when available, falls back to description) */
  descriptionKey?: string;
  type: 'slider' | 'toggle' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string | number; label: string; labelKey?: string }[];
  defaultValue: string | number | boolean;
  unit?: string;
}

export interface PartyGameConfig {
  mode: GameMode;
  title: string;
  icon: string;
  description: string;
  /** i18n key for translated title */
  titleKey?: string;
  /** i18n key for translated description */
  descriptionKey?: string;
  /** i18n key for extended description lookup: t(`extendedDesc.${extendedDescriptionKey}`) */
  extendedDescriptionKey: string;
  color: string;
  minPlayers: number;
  maxPlayers: number;
  settings: GameSettingConfig[];
  songSelectionOptions: SongSelectionOption[];
  supportsCompanionApp?: boolean;
  /** If set, the input mode is forced to this value (no selector shown) */
  forceInputMode?: InputMode;
  /** If true, players share a single microphone instead of per-player mic assignment */
  sharedMic?: boolean;
  /**
   * How singing devices are assigned in the "Singing Device Assignment" section.
   * - 'shared-mic':  one shared mic dropdown (PTM — the mic is passed around)
   * - 'exclusive':   every player needs their own device; each mic can only be
   *                  selected once (Battle Royal, Medley Contest)
   * - 'flexible':    duel modes — max 2 sing simultaneously, no fixed mic per
   *                  player when ≥2 mics are connected (Missing Words, Blind,
   *                  Tournament, Rate my Song, Duel)
   * - 'tournament-duel': Tournament — exactly TWO shared microphones for all
   *                  players (duels!) + per-player choice Mic|Companion.
   *                  Companion-chosen players ALWAYS sing via their companion;
   *                  mic-chosen players get one of the two mics at duel start.
   * - 'none':        no device assignment section at all — all players must be
   *                  connected via companion app (CPTM)
   */
  deviceAssignmentMode?: 'shared-mic' | 'exclusive' | 'flexible' | 'tournament-duel' | 'none';
}

export type SongSelectionOption = 'library' | 'random' | 'vote' | 'medley';

// ===================== INPUT MODE =====================

/** How players provide their voice input */
export type InputMode = 'microphone' | 'companion' | 'mixed';

export const INPUT_MODE_CONFIG: Record<InputMode, {
  icon: string;
  label: string;
  description: string;
  /** i18n key for translated label (used when available, falls back to label) */
  labelKey: string;
  /** i18n key for translated description (used when available, falls back to description) */
  descriptionKey: string;
  color: string;
}> = {
  microphone: {
    icon: '🎤',
    label: 'Microphones only',
    labelKey: 'unifiedSetup.inputMicrophoneOnly',
    description: 'All players use the device microphones',
    descriptionKey: 'unifiedSetup.inputMicrophoneOnlyDesc',
    color: 'bg-cyan-500 hover:bg-cyan-600',
  },
  companion: {
    icon: '📱',
    label: 'Companion App only',
    labelKey: 'unifiedSetup.inputCompanionOnly',
    description: 'All players use their phone as a microphone',
    descriptionKey: 'unifiedSetup.inputCompanionOnlyDesc',
    color: 'bg-purple-500 hover:bg-purple-600',
  },
  mixed: {
    icon: '🎤📱',
    label: 'Mixed',
    labelKey: 'unifiedSetup.inputMixed',
    description: 'Some on device, some via Companion App',
    descriptionKey: 'unifiedSetup.inputMixedDesc',
    color: 'bg-gradient-to-r from-cyan-500 to-purple-500 hover:from-cyan-400 hover:to-purple-400',
  },
};

// ===================== SELECTED PLAYER =====================

export interface SelectedPlayer {
  id: string;
  name: string;
  avatar?: string;
  color: string;
  playerType: 'microphone' | 'companion';
  /** Assigned microphone device ID (only for microphone players) */
  micId?: string;
  /** Assigned microphone display name (only for microphone players) */
  micName?: string;
  /** Companion connection code (only for companion players) */
  companionCode?: string;
  /** Whether the companion is currently connected */
  isConnected?: boolean;
  /** Stereo channel index for stereo-split microphones (0=left, 1=right) */
  stereoChannel?: number;
}

// ===================== TYPED GAME MODE SETTINGS =====================
// Each game mode has its own settings interface with properly typed keys.
// Universal keys (difficulty, filters, shared mic) are included in every mode.
// Config-driven keys are optional since they may not exist in all code paths.

/** Universal settings present in every game mode */
interface BaseModeSettings {
  difficulty: Difficulty;
  filterGenre: string;
  filterLanguage: string;
  filterCombined: boolean;
  filterReleaseYear: string;
  /** Era/decade filter (decade start year, e.g. '1980'; 'all' = no filter) */
  filterEra: string;
  /** Free-text filter (artist/title, fuzzy-matched; '' = no filter) */
  filterSearch: string;
}

/** Pass the Mic — no extra config settings, shared mic support */
export interface PassTheMicSettings extends BaseModeSettings {
  segmentDuration?: number;
  micId?: string;
  micName?: string;
  randomSwitches?: boolean;
  sharedMicId?: string | null;
  sharedMicName?: string | null;
}

/** Companion Sing-Along (powered by CPTM segment engine) — 2.1/2.2 (user
 *  request): Min./Max. Runden-Dauer ENTFERNT (Segmentlängen bestimmt das
 *  Spiel selbst); blinkWarning bleibt als optionaler Typ existent, wird
 *  aber fest auf 2 s gesetzt (kein Setup-Regler mehr). */
export interface CompanionSingAlongSettings extends BaseModeSettings {
  blinkWarning?: number;
}

/** Medley Contest — R140 (user request 1): transitionTime field REMOVED; the
 * snippet transition is fixed at 2 s (MEDLEY_TRANSITION_TIME, medley-types.ts). */
export interface MedleyModeSettings extends BaseModeSettings {
  playMode?: 'ffa' | 'team' | 'elimination';
  teamSize?: 1 | 2;
  snippetCount?: number;
  snippetDuration?: number;
}

/** Tournament */
export interface TournamentModeSettings extends BaseModeSettings {
  maxPlayers?: 2 | 4 | 8 | 16 | 32;
  shortMode?: boolean;
  tournamentType?: 'single' | 'double';
  tiebreakMode?: 'coinflip' | 'accuracy' | 'combo' | 'goldenmic';
  dynamicDifficulty?: boolean;
  songSelectionMode?: 'random' | 'vote';
  seedingMode?: 'random' | 'strength';
  /** Tournament singing devices (user spec): TWO shared microphones usable
   *  by all players — plus a per-player Mic|Companion choice. */
  tournamentMic1Id?: string | null;
  tournamentMic1Name?: string | null;
  tournamentMic2Id?: string | null;
  tournamentMic2Name?: string | null;
  /** Per-profile singing input choice (profileId → 'mic' | 'companion').
   *  Companion-chosen players ALWAYS sing via their companion. */
  tournamentPlayerInputs?: Record<string, 'mic' | 'companion'>;
}

/** Battle Royale */
export interface BattleRoyaleModeSettings extends BaseModeSettings {
  roundDuration?: number;
  finalRoundDuration?: number;
  medleyMode?: boolean;
  /** R99: elimination cinematic (danger-zone camera effects) — toggle in the
   *  unified party setup; mapped to BattleRoyaleSettings in start-battle-royale. */
  eliminationAnimation?: boolean;
  songSelection?: 'random' | 'vote';
  noRepeatProtection?: boolean;
  grandFinaleBestOf?: 1 | 3 | 5;
  escalatingDifficulty?: boolean;
  shrinkingTimer?: boolean;
  shrinkFactor?: number;
  minRoundDuration?: number;
  showNoteHighway?: boolean;
  showVideoBackground?: boolean;
  countdownDuration?: number;
}

/** Missing Words */
export interface MissingWordsModeSettings extends BaseModeSettings {
  // Labels are mapped to numbers in CompetitiveSetupScreen via freqMap
  missingWordFrequency?: 'light' | 'normal' | 'hard' | 'insane';
  bestOf?: 1 | 3 | 5 | 7;
  granularity?: 'word' | 'passage' | 'both';
  hardcoreMissingWords?: boolean;
  escalating?: boolean;
}

/** Blind Karaoke */
export interface BlindModeSettings extends BaseModeSettings {
  // Labels are mapped to numbers in CompetitiveSetupScreen via freqMap
  blindFrequency?: 'light' | 'normal' | 'hard' | 'insane';
  hardcore?: boolean;
  bestOf?: 1 | 3 | 5 | 7;
  escalating?: boolean;
}

/** Rate My Song */
export interface RateMySongModeSettings extends BaseModeSettings {
  duration?: 'short' | 'normal';
  seriesRounds?: 1 | 3 | 5 | 7;
  categoriesEnabled?: boolean;
  challengesEnabled?: boolean;
  bettingEnabled?: boolean;
  anonymousRating?: boolean;
  /** R102: with 2 singers — sing TOGETHER (team score) instead of competing */
  duetMode?: boolean;
}

/** Duel — no extra config settings */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Intentional marker in discriminated union for future extension
export interface DuelModeSettings extends BaseModeSettings {}

/** Standard — no extra config settings */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Intentional marker in discriminated union for future extension
export interface StandardModeSettings extends BaseModeSettings {}

/** Duet — no extra config settings */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Intentional marker in discriminated union for future extension
export interface DuetModeSettings extends BaseModeSettings {}

/** Online — no extra config settings */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Intentional marker in discriminated union for future extension
export interface OnlineModeSettings extends BaseModeSettings {}

/** Union of all mode-specific settings */
export type GameModeSettings =
  | PassTheMicSettings
  | CompanionSingAlongSettings
  | MedleyModeSettings
  | TournamentModeSettings
  | BattleRoyaleModeSettings
  | MissingWordsModeSettings
  | BlindModeSettings
  | RateMySongModeSettings
  | DuelModeSettings
  | StandardModeSettings
  | DuetModeSettings
  | OnlineModeSettings;

/** Discriminated union: maps each GameMode to its typed settings */
export interface GameModeSettingsMap {
  'standard': StandardModeSettings;
  'pass-the-mic': PassTheMicSettings;
  'companion-singalong': CompanionSingAlongSettings;
  'medley': MedleyModeSettings;
  'tournament': TournamentModeSettings;
  'battle-royale': BattleRoyaleModeSettings;
  'missing-words': MissingWordsModeSettings;
  'blind': BlindModeSettings;
  'rate-my-song': RateMySongModeSettings;
  'duel': DuelModeSettings;
  'duet': DuetModeSettings;
  'online': OnlineModeSettings;

}

// ===================== GAME SETUP RESULT =====================

export interface GameSetupResult {
  /** Which game mode was selected — enables type narrowing on settings */
  mode: GameMode;
  players: SelectedPlayer[];
  /** Typed settings for the selected game mode */
  settings: GameModeSettingsMap[GameMode];
  songSelection: SongSelectionOption;
  difficulty: Difficulty;
  inputMode: InputMode;
  /**
   * Explicitly chosen song (library pick or vote winner).
   * When set, start handlers must use this song instead of picking a random
   * one. `null`/`undefined` means "pick randomly at game start" (song name
   * stays hidden on the mode starting screen for random selection).
   */
  selectedSong?: import('@/types/game').Song | null;
}

// ===================== PARTY SETUP DRAFT =====================

/** Per-player singing device choice used by Singing Device Assignment */
export type PlayerDeviceChoice = 'mic' | 'companion';

/**
 * Snapshot of the unified setup form, persisted in the party store while the
 * user navigates to the library or voting screen and back. Without this,
 * player selection/settings would reset on every remount.
 */
export interface PartySetupDraft {
  selectedPlayers: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic mode settings
  settings: Record<string, any>;
  difficulty: Difficulty;
  inputMode: InputMode;
  /** Per-player device choice (profileId → 'mic' | 'companion') */
  deviceAssignments?: Record<string, PlayerDeviceChoice>;
  selectedMicId: string | null;
  selectedMicName: string | null;
  /** Tournament: the two shared microphones (internal mic-manager ids). */
  tournamentMic1Id?: string | null;
  tournamentMic1Name?: string | null;
  tournamentMic2Id?: string | null;
  tournamentMic2Name?: string | null;
  filterGenre: string;
  filterLanguage: string;
  filterCombined: boolean;
  filterReleaseYear: string;
  /** Era/decade filter — optional for drafts saved before the era feature */
  filterEra?: string;
  /** Free-text filter (artist/title, fuzzy) — optional for drafts saved before the search feature */
  filterSearch?: string;
}