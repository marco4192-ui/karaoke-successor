import type { PartyGameConfig, SongSelectionOption } from './unified-party-setup.types';

// ===================== DEFAULT GAME CONFIGURATIONS =====================

export const PARTY_GAME_CONFIGS: Record<string, PartyGameConfig> = {
  'pass-the-mic': {
    mode: 'pass-the-mic',
    title: 'Pass the Mic',
    icon: '🎤',
    description: 'Take turns singing parts of a song!',
    titleKey: 'gameModes.passTheMic.title',
    descriptionKey: 'gameModes.passTheMic.description',
    extendedDescriptionKey: 'passTheMic',
    color: 'from-cyan-500 to-blue-500',
    minPlayers: 2,
    maxPlayers: 8,
    settings: [],
    songSelectionOptions: ['random', 'library', 'vote', 'medley'],
    supportsCompanionApp: false,
    forceInputMode: 'microphone',
    sharedMic: true,
    deviceAssignmentMode: 'shared-mic',
  },
  'companion-singalong': {
    mode: 'companion-singalong',
    title: 'Companion Sing-A-Long',
    icon: '📱',
    description: 'Your phone randomly lights up - sing when it blinks!',
    titleKey: 'gameModes.companionSingalong.title',
    descriptionKey: 'gameModes.companionSingalong.description',
    extendedDescriptionKey: 'companionSingalong',
    color: 'from-emerald-500 to-teal-500',
    minPlayers: 2,
    maxPlayers: 8,
    // 2.1 + 2.2 (user request): "Min./Max. Runden-Dauer" und "Blink-Warnung"
    // ENTFERNT — die Segmentlängen bestimmt das Spiel selbst
    // (generateBalancedPartySegments: gleiche Gesangs-Materialmenge pro
    // Spieler → faire Score-Berechnung), die Blink-Vorwarnzeit ist fest auf
    // 2 Sekunden fixiert (DEFAULT_BLINK_LEAD_TIME / DEFAULT_CPTM_SETTINGS in
    // cptm-game-hook.ts bzw. cptm-types.ts).
    settings: [],
    songSelectionOptions: ['random', 'library', 'vote', 'medley'],
    supportsCompanionApp: true,
    forceInputMode: 'companion',
    deviceAssignmentMode: 'none',
  },
  'medley': {
    mode: 'medley',
    title: 'Medley Contest',
    icon: '🎵',
    description: 'FFA or Team mode — sing random song snippets!',
    titleKey: 'gameModes.medley.title',
    descriptionKey: 'gameModes.medley.description',
    extendedDescriptionKey: 'medley',
    color: 'from-purple-500 to-pink-500',
    minPlayers: 2,
    maxPlayers: 4,
    settings: [
      { key: 'playMode', label: 'Play Mode', description: 'FFA, Team or Elimination', labelKey: 'modeSettings.playMode', descriptionKey: 'modeSettings.playModeDesc', type: 'select', options: [
        { value: 'ffa', label: 'FFA (Everyone vs Everyone — 4 Players)', labelKey: 'modeSettings.ffa' },
        { value: 'team', label: 'Team (1v1 or 2v2)', labelKey: 'modeSettings.team' },
        { value: 'elimination', label: '💀 Elimination (2-4 Players)', labelKey: 'modeSettings.elimination' },
      ], defaultValue: 'ffa' },
      { key: 'teamSize', label: 'Team Size', description: 'For team mode', labelKey: 'modeSettings.teamSize', descriptionKey: 'modeSettings.teamSizeDesc', type: 'select', options: [
        { value: 1, label: '1v1 (5 Snippets)', labelKey: 'modeSettings.1v1Snippets' },
        { value: 2, label: '2v2 (4 Snippets)', labelKey: 'modeSettings.2v2Snippets' },
      ], defaultValue: 1 },
      { key: 'snippetDuration', label: 'Snippet Duration', labelKey: 'modeSettings.snippetDuration', description: 'Length of each individual song snippet', descriptionKey: 'modeSettings.snippetDurationDesc', type: 'slider', min: 15, max: 60, step: 5, defaultValue: 30, unit: 's' },
      // R140 (user request 1): "Transition Time" setting REMOVED — the
      // transition between snippets is FIXED at 2 seconds
      // (MEDLEY_TRANSITION_TIME in medley-types.ts; medley-game-hook sets it
      // hard, pushed setup values with a custom transitionTime are ignored).
    ],
    songSelectionOptions: ['random'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'exclusive',
  },
  'tournament': {
    mode: 'tournament',
    title: 'Tournament Mode',
    icon: '🏆',
    description: 'Single elimination bracket - Sudden Death!',
    titleKey: 'gameModes.tournament.title',
    descriptionKey: 'gameModes.tournament.description',
    extendedDescriptionKey: 'tournament',
    color: 'from-amber-500 to-yellow-500',
    minPlayers: 2,
    maxPlayers: 32,
    settings: [
      // 3.2.1 (user request): "Bracket Size" setting REMOVED — the bracket
      // size is now derived AUTOMATICALLY from the selected player count:
      // next power of two (2/4/8/16/32); players beyond the exact fit get a
      // randomly drawn bye round ("Freirunde per Los", see
      // tournament-utils.selectByePositions / start-tournament.ts).
      { key: 'shortMode', label: 'Short Mode', description: 'Each match lasts only 60 seconds', labelKey: 'modeSettings.shortMode', descriptionKey: 'modeSettings.shortModeDesc', type: 'toggle', defaultValue: true },
      { key: 'tournamentType', label: 'Tournament Type', description: 'Single: one loss eliminates. Double: a first loss drops into the losers bracket.', labelKey: 'tournament.type', descriptionKey: 'unifiedSetup.tournamentTypeDesc', type: 'select', options: [
        { value: 'single', label: 'Single Elimination', labelKey: 'modeSettings.singleElimination' },
        { value: 'double', label: 'Double Elimination', labelKey: 'modeSettings.doubleElimination' },
      ], defaultValue: 'single' },
      { key: 'tiebreakMode', label: 'Tiebreak Mode', description: 'Decides tied matches: coin flip, higher accuracy, longest combo or golden mic', labelKey: 'tournament.tiebreak', descriptionKey: 'unifiedSetup.tournamentTiebreakDesc', type: 'select', options: [
        { value: 'coinflip', label: 'Coin Flip', labelKey: 'modeSettings.coinFlip' },
        { value: 'accuracy', label: 'Accuracy', labelKey: 'modeSettings.accuracy' },
        { value: 'combo', label: 'Max Combo', labelKey: 'modeSettings.maxCombo' },
        { value: 'goldenmic', label: 'Golden Mic', labelKey: 'modeSettings.goldenMic' },
      ], defaultValue: 'accuracy' },
      { key: 'dynamicDifficulty', label: 'Dynamic Difficulty', description: 'Adapts the difficulty per duel to both players\' skill', labelKey: 'tournament.dynamicDifficulty', descriptionKey: 'unifiedSetup.tournamentDynamicDifficultyDesc', type: 'toggle', defaultValue: false },
      // 3.4 (user request): the "Song Selection Mode" setting was removed as
      // a game setting — it is now chosen in the dedicated Song-Auswahl
      // section ('random' | 'vote', per-match song voting). See
      // unified-party-setup.hook.ts handleSongSelection + start-tournament.ts.
      { key: 'seedingMode', label: 'Seeding Mode', description: 'How first-round pairings are built: fully random or seeded by strength', labelKey: 'tournament.seeding', descriptionKey: 'unifiedSetup.tournamentSeedingDesc', type: 'select', options: [
        { value: 'random', label: 'Random', labelKey: 'modeSettings.random' },
        { value: 'strength', label: 'By Strength', labelKey: 'modeSettings.byStrength' },
      ], defaultValue: 'random' },
    ],
    songSelectionOptions: ['random', 'vote'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'tournament-duel',
  },
  'battle-royale': {
    mode: 'battle-royale',
    title: 'Battle Royale',
    icon: '👑',
    description: 'All sing together - lowest score eliminated each round! Up to 24 players (4 mic + 20 companion)',
    titleKey: 'gameModes.battleRoyale.title',
    descriptionKey: 'gameModes.battleRoyale.description',
    extendedDescriptionKey: 'battleRoyale',
    color: 'from-red-600 to-pink-600',
    minPlayers: 2,
    maxPlayers: 24,
    settings: [
      // Ausscheide-Intervall (user request 2.2-R2): this SINGLE setting is the
      // elimination rhythm — Random/Vote rounds eliminate the weakest player
      // every N seconds while the song keeps playing (song end = pure round
      // change). In Medley rounds the same value is the ROUND BUDGET the
      // 30-second snippet count is derived from. No hardcoded intervals.
      { key: 'roundDuration', label: 'Elimination Interval', labelKey: 'modeSettings.brEliminationInterval', description: 'Weakest player eliminated every N seconds (Random/Vote); medley round budget', descriptionKey: 'modeSettings.brEliminationIntervalDesc', type: 'slider', min: 30, max: 180, step: 15, defaultValue: 60, unit: 's' },
      // Final round length (user request 2.2-R2): grand finale rounds and the
      // last 2-player duel are capped by this duration — NOT the full song.
      { key: 'finalRoundDuration', label: 'Final Round Duration', labelKey: 'modeSettings.finalRoundDuration', description: 'Length of the final round (last duel / grand finale rounds)', descriptionKey: 'modeSettings.finalRoundDurationDesc', type: 'slider', min: 60, max: 300, step: 30, defaultValue: 120, unit: 's' },
      // NOTE: Song selection method is controlled by the top-level songSelectionOptions
      // (random|vote|medley), NOT by an inner setting. The medleyMode toggle was REMOVED:
      // selecting 'medley' as the song method now enables medley rounds (user rule 6.3);
      // random/vote always play complete songs.
      { key: 'grandFinaleBestOf', label: 'Grand Finale', description: 'Final 2 players format', labelKey: 'modeSettings.grandFinale', descriptionKey: 'modeSettings.grandFinaleDesc', type: 'select', options: [
        { value: 1, label: 'Normal Final', labelKey: 'modeSettings.normalFinal' },
        { value: 3, label: '🏆 Best of 3', labelKey: 'modeSettings.bestOf3' },
        { value: 5, label: '🏆 Best of 5', labelKey: 'modeSettings.bestOf5' },
      ], defaultValue: 1 },
      { key: 'escalatingDifficulty', label: 'Escalating Difficulty', description: 'Difficulty increases every 3 rounds', labelKey: 'modeSettings.escalatingDifficulty', descriptionKey: 'modeSettings.escalatingDifficultyDesc', type: 'toggle', defaultValue: false },
      { key: 'shrinkingTimer', label: 'Shrinking Timer', description: 'Rounds get shorter over time', labelKey: 'modeSettings.shrinkingTimer', descriptionKey: 'modeSettings.shrinkingTimerDesc', type: 'toggle', defaultValue: false },
      { key: 'noRepeatProtection', label: 'No-Repeat Protection', description: 'Prevent recently played songs', labelKey: 'modeSettings.noRepeatProtection', descriptionKey: 'modeSettings.noRepeatProtectionDesc', type: 'toggle', defaultValue: true },
      // R99: elimination cinematic — dramatic camera/danger-zone effects during
      // the elimination countdown (was hardcoded always-on)
      { key: 'eliminationAnimation', label: 'Elimination Cinematic', description: 'Dramatic camera & danger-zone effects during the elimination countdown', labelKey: 'modeSettings.eliminationAnimation', descriptionKey: 'modeSettings.eliminationAnimationDesc', type: 'toggle', defaultValue: true },
    ],
    songSelectionOptions: ['random', 'vote', 'medley'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'exclusive',
  },
  'duel': {
    mode: 'duel',
    title: 'Duel Mode',
    icon: '⚔️',
    description: 'Two players compete head-to-head!',
    titleKey: 'gameModes.duel.title',
    descriptionKey: 'gameModes.duel.description',
    extendedDescriptionKey: 'duel',
    color: 'from-cyan-500 to-pink-500',
    minPlayers: 2,
    maxPlayers: 2,
    settings: [],
    songSelectionOptions: ['library', 'random', 'vote'],
    supportsCompanionApp: false,
    deviceAssignmentMode: 'flexible',
  },
  'blind': {
    mode: 'blind',
    title: 'Blind Karaoke',
    icon: '🙈',
    // Wave-3 (user request 2.1): cooperative play does NOT exist in this mode —
    // sub-heading now reads "Solo or Competitive" only.
    description: 'Musical passages go blind! Solo or Competitive.',
    titleKey: 'gameModes.blind.title',
    descriptionKey: 'gameModes.blind.description',
    extendedDescriptionKey: 'blind',
    color: 'from-green-500 to-teal-500',
    minPlayers: 1,
    maxPlayers: 4,
    settings: [
      // Wave-3 (user request 1.2/2.2): precise explanations — what each setting
      // actually changes (share of passages, first verse always visible,
      // 70%→150% escalating curve, Swiss pairing, reveal behaviour).
      { key: 'blindFrequency', label: 'Blind Frequency', description: 'Share of passages (verse/chorus/bridge) sung without note help — the first verse always stays visible', labelKey: 'modeSettings.blindFrequency', descriptionKey: 'modeSettings.blindFrequencyDesc', type: 'select', options: [
        { value: 'light', label: 'Light (15%)', labelKey: 'modeSettings.blindLight' }, { value: 'normal', label: 'Normal (30%)', labelKey: 'modeSettings.blindNormal' },
        { value: 'hard', label: 'Hard (60%)', labelKey: 'modeSettings.blindHard' }, { value: 'insane', label: 'Insane (90%)', labelKey: 'modeSettings.blindInsane' },
      ], defaultValue: 'normal' },
      { key: 'hardcore', label: 'Hardcore Mode', description: 'Flips the blind rule: while the notes are visible the text is hidden — and vice versa. Text and notes are never visible at the same time', labelKey: 'modeSettings.hardcoreMode', descriptionKey: 'modeSettings.hardcoreModeDesc', type: 'toggle', defaultValue: false },
      { key: 'escalating', label: 'Escalating', description: 'Frequency grows per round: from 70% of the set value in round 1 up to 150% in the final round', labelKey: 'modeSettings.escalating', descriptionKey: 'modeSettings.escalatingDesc', type: 'toggle', defaultValue: false },
      { key: 'bestOf', label: 'Best of', description: 'Rounds each player sings — in competitive mode the Swiss system pairs players with similar scores, in solo mode the total score counts', labelKey: 'modeSettings.bestOf', descriptionKey: 'modeSettings.bestOfDesc', type: 'select', options: [
        { value: 1, label: '1 Round', labelKey: 'modeSettings.1Round' }, { value: 3, label: 'Best of 3', labelKey: 'modeSettings.bestOf3' },
        { value: 5, label: 'Best of 5', labelKey: 'modeSettings.bestOf5' }, { value: 7, label: 'Best of 7', labelKey: 'modeSettings.bestOf7' },
      ], defaultValue: 3 },
    ],
    songSelectionOptions: ['random'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'flexible',
  },
  'missing-words': {
    mode: 'missing-words',
    title: 'Missing Words',
    icon: '📝',
    // Wave-3 (user request 1.1): cooperative play does NOT exist in this mode —
    // sub-heading now reads "Solo or Competitive" only.
    description: 'Words or passages disappear! Solo or Competitive.',
    titleKey: 'gameModes.missingWords.title',
    descriptionKey: 'gameModes.missingWords.description',
    extendedDescriptionKey: 'missingWords',
    color: 'from-orange-500 to-red-500',
    minPlayers: 1,
    maxPlayers: 4,
    settings: [
      { key: 'missingWordFrequency', label: 'Missing Words Frequency', description: 'Share of the lyrics that gets hidden — the first verse always stays visible. Higher values mean more gaps to fill from memory', labelKey: 'modeSettings.missingWordFrequency', descriptionKey: 'modeSettings.missingWordFrequencyDesc', type: 'select', options: [
        { value: 'light', label: 'Light (15%)', labelKey: 'modeSettings.mwLight' }, { value: 'normal', label: 'Normal (30%)', labelKey: 'modeSettings.mwNormal' },
        { value: 'hard', label: 'Hard (60%)', labelKey: 'modeSettings.mwHard' }, { value: 'insane', label: 'Insane (90%)', labelKey: 'modeSettings.mwInsane' },
      ], defaultValue: 'normal' },
      { key: 'granularity', label: 'Hiding Mode', description: 'Words: scattered single words vanish. Passages: complete sections vanish. Both: a mix of both', labelKey: 'modeSettings.missingGranularity', descriptionKey: 'modeSettings.missingGranularityDesc', type: 'select', options: [
        { value: 'word', label: 'Words', labelKey: 'modeSettings.mwWords' }, { value: 'passage', label: 'Passages', labelKey: 'modeSettings.mwPassages' }, { value: 'both', label: 'Both', labelKey: 'modeSettings.mwBoth' },
      ], defaultValue: 'passage' },
      { key: 'hardcoreMissingWords', label: 'Hardcore Mode', description: 'Normally a hidden word appears once you sang it — here the gap stays invisible until the song ends', labelKey: 'modeSettings.mwHardcoreMode', descriptionKey: 'modeSettings.mwHardcoreModeDesc', type: 'toggle', defaultValue: false },
      { key: 'escalating', label: 'Escalating', description: 'Frequency grows per round: from 70% of the set value in round 1 up to 150% in the final round', labelKey: 'modeSettings.mwEscalating', descriptionKey: 'modeSettings.mwEscalatingDesc', type: 'toggle', defaultValue: false },
      { key: 'bestOf', label: 'Best of', description: 'Rounds each player sings — in competitive mode the Swiss system pairs players with similar scores, in solo mode the total score counts', labelKey: 'modeSettings.bestOf', descriptionKey: 'modeSettings.bestOfDesc', type: 'select', options: [
        { value: 1, label: '1 Round', labelKey: 'modeSettings.1Round' }, { value: 3, label: 'Best of 3', labelKey: 'modeSettings.bestOf3' },
        { value: 5, label: 'Best of 5', labelKey: 'modeSettings.bestOf5' }, { value: 7, label: 'Best of 7', labelKey: 'modeSettings.bestOf7' },
      ], defaultValue: 3 },
    ],
    songSelectionOptions: ['random'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'flexible',
  },
  'rate-my-song': {
    mode: 'rate-my-song',
    title: 'Rate my Song',
    icon: '⭐',
    description: 'Sing a song and let friends rate your performance!',
    titleKey: 'gameModes.rateMySong.title',
    descriptionKey: 'gameModes.rateMySong.description',
    extendedDescriptionKey: 'rateMySong',
    color: 'from-amber-500 to-orange-500',
    minPlayers: 1,
    maxPlayers: 2,
    settings: [
      { key: 'duration', label: 'Duration', labelKey: 'modeSettings.duration', description: 'Length of each performance: 60 seconds or the full song', descriptionKey: 'modeSettings.durationDesc', type: 'select', options: [
        { value: 'short', label: 'Short (60s)', labelKey: 'modeSettings.short60s' },
        { value: 'normal', label: 'Normal', labelKey: 'modeSettings.normalDuration' },
      ], defaultValue: 'normal' },
      { key: 'seriesRounds', label: 'Rounds', labelKey: 'modeSettings.seriesRounds', description: 'Number of rounds — the overall rating totals all rounds', descriptionKey: 'modeSettings.seriesRoundsDesc', type: 'select', options: [
        { value: 1, label: '1 Round', labelKey: 'modeSettings.round1' },
        { value: 3, label: '3 Rounds', labelKey: 'modeSettings.rounds3' },
        { value: 5, label: '5 Rounds', labelKey: 'modeSettings.rounds5' },
        { value: 7, label: '7 Rounds', labelKey: 'modeSettings.rounds7' },
      ], defaultValue: 1 },
      { key: 'categoriesEnabled', label: 'Categories', description: '4 rating categories instead of single score', labelKey: 'modeSettings.categories', descriptionKey: 'modeSettings.categoriesDesc', type: 'toggle', defaultValue: true },
      { key: 'challengesEnabled', label: 'Challenges', description: 'Random challenges before each round', labelKey: 'modeSettings.challenges', descriptionKey: 'modeSettings.challengesDesc', type: 'toggle', defaultValue: false },
      { key: 'bettingEnabled', label: 'Betting', description: 'Audience can predict', labelKey: 'modeSettings.betting', descriptionKey: 'modeSettings.bettingDesc', type: 'toggle', defaultValue: false },
      // R102: with 2 singers — cooperative duet (team score) instead of duel
      { key: 'duetMode', label: 'Duet instead of Duel', description: 'Sing together as a team instead of competing', labelKey: 'modeSettings.rmsDuetMode', descriptionKey: 'modeSettings.rmsDuetModeDesc', type: 'toggle', defaultValue: false },
    ],
    songSelectionOptions: ['random', 'library', 'vote'],
    supportsCompanionApp: true,
    deviceAssignmentMode: 'flexible',
  },
};

// ===================== SONG SELECTION BUTTONS CONFIG =====================

export const SONG_SELECTION_CONFIG: Record<SongSelectionOption, {
  icon: string; label: string; labelKey: string; description: string; descriptionKey: string; color: string;
}> = {
  library: { icon: '📚', label: 'From Library', labelKey: 'unifiedSetup.fromLibrary', description: 'Choose a song from your library', descriptionKey: 'unifiedSetup.fromLibraryDesc', color: 'bg-cyan-500 hover:bg-cyan-600' },
  random: { icon: '🎲', label: 'Random Song', labelKey: 'unifiedSetup.randomSong', description: 'Let the game pick a random song', descriptionKey: 'unifiedSetup.randomSongDesc', color: 'bg-purple-500 hover:bg-purple-600' },
  vote: { icon: '🗳️', label: 'Vote (3 Songs)', labelKey: 'unifiedSetup.voteSongs', description: '3 songs are suggested - vote for your favorite', descriptionKey: 'unifiedSetup.voteSongsDesc', color: 'bg-amber-500 hover:bg-amber-600' },
  medley: { icon: '🎵', label: 'Medley Mix', labelKey: 'unifiedSetup.medleyMix', description: 'Mix multiple songs together', descriptionKey: 'unifiedSetup.medleyMixDesc', color: 'bg-pink-500 hover:bg-pink-600' },
};
