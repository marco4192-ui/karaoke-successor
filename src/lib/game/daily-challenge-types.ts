// Daily Challenge — types, constants, registries and pure helpers.
// Extracted from daily-challenge.ts: the complete static/definition part of
// the old monolith — interfaces, XP rewards, badge/quest definitions,
// difficulty levels, the daily/weekly type registries, metric helpers and
// localization helpers. Storage & player-state logic live in
// daily-challenge-core.ts / weekly-challenge.ts / quest-system.ts.
//
// NOTE: interfaces that were internal to the monolith (DailyChallengeEntry,
// DailyChallengeData, PlayerDailyStats, DailyBadge, WeeklyChallengeEntry,
// StoredQuestStats) are exported here because the other split modules need
// them — they are NOT re-exported through the daily-challenge.ts barrel.

import {
  DAILY_TYPE_LIST,
  WEEKLY_TYPE_LIST,
  matchesDailyCategory,
  type DailySongContext,
  type DailyDifficulty,
  type DailyTypeDefinition,
  type WeeklyTypeDefinition,
} from './challenge-pools';
import type { Language } from '@/lib/i18n/locales';
import { t } from '@/lib/i18n/translations';

// ---------------------------------------------------------------------------
// Interfaces — Daily Challenge
// ---------------------------------------------------------------------------

export interface DailyChallengeEntry {
  playerId: string;
  playerName: string;
  playerAvatar?: string;
  playerColor: string;
  score: number;
  accuracy: number;
  combo: number;
  perfectNotesCount: number;
  /** Extended metrics for the wider daily type pool (optional — old entries default to 0). */
  goldenNotesCount?: number;
  notesHit?: number;
  notesMissed?: number;
  tickAccuracy?: number;
  /** Difficulty the player selected for this attempt. */
  difficulty?: string;
  /** How many of today's 5 daily slots this player has completed. */
  slotsCompletedToday?: number;
  /** Today's daily badge tier for this player (bronze/silver/gold). */
  dailyBadge?: 'bronze' | 'silver' | 'gold';
  completedAt: number;
  rank: number;
}

export interface DailyChallengeData {
  date: string;
  type: DailyChallengeType;
  target: number;
  /** Difficulty the target was scaled for (display copies only — storage keeps the normal base). */
  difficulty?: DailyDifficulty;
  seed: number;
  entries: DailyChallengeEntry[];
  totalParticipants: number;
}

export interface PlayerDailyStats {
  currentStreak: number;
  longestStreak: number;
  totalCompleted: number;
  totalXP: number;
  lastCompletedDate: string | null;
  badges: DailyBadge[];
  weeklyProgress: number[]; // 7 days of completion
  lastWeekStart: string | null; // ISO date of Monday of current week, for weekly reset
  /** Cumulative number of weekly challenges completed (per player, for achievements). */
  weeklyCompletedTotal?: number;
}

/** Per-player progress on today's 5 daily challenge slots. */
export interface PlayerDailySlotProgress {
  date: string;
  /** slot indices (0–4) completed today at ANY difficulty */
  completedSlots: number[];
  /** per-slot union of met difficulties across all attempts today */
  metBySlot: Record<string, DailyDifficulty[]>;
}

/** Per-player progress on this week's 5 weekly challenge slots. */
export interface PlayerWeeklySlotProgress {
  /** week key: `${year}-W${weekNumber}` */
  weekKey: string;
  completedSlots: number[];
  /** per-slot union of met difficulties across the week */
  metBySlot: Record<string, DailyDifficulty[]>;
}

export interface DailyBadge {
  id: string;
  name: string;
  nameKey: string;
  icon: string;
  description: string;
  descriptionKey: string;
  unlockedAt: number;
}

// ---------------------------------------------------------------------------
// Interfaces — Player Best Result (#1)
// ---------------------------------------------------------------------------

/** Tracks the best result a player has achieved for today's daily challenge. */
export interface PlayerBestResult {
  playerId: string;
  score: number;
  accuracy: number;
  combo: number;
  perfectNotes: number;
  /** Extended metrics for the wider daily type pool. */
  goldenNotes?: number;
  notesHit?: number;
  notesMissed?: number;
  tickAccuracy?: number;
  completedAt: number;
  targetMet: boolean; // whether the challenge target was achieved (at any difficulty)
  /** Difficulty selected for this best attempt. */
  difficulty?: DailyDifficulty;
  /** All difficulty levels whose target was met today (union across all attempts). */
  metDifficulties?: DailyDifficulty[];
  /** Which daily slot this best attempt was achieved on. */
  slot?: number;
}

// ---------------------------------------------------------------------------
// Interfaces — Weekly Challenge (#4)
// ---------------------------------------------------------------------------

/** A single entry in the weekly challenge leaderboard. */
export interface WeeklyChallengeEntry {
  playerId: string;
  playerName: string;
  playerAvatar?: string;
  playerColor: string;
  /** which weekly slot (0–4) this submission counts towards */
  slot: number;
  /** raw metric value of this submission (aggregated per type) */
  metric: number;
  /** difficulty selected for this submission */
  difficulty?: DailyDifficulty;
  completedAt: number;
}

/** Weekly challenge data — resets every Monday. Five slots, unlocked in sequence. */
export interface WeeklyChallengeData {
  weekNumber: number;
  year: number;
  /** the five weekly challenge types for this week (slot → type id) */
  slots: Array<{ slot: number; type: string }>;
  entries: WeeklyChallengeEntry[];
}

// ---------------------------------------------------------------------------
// Interfaces — Quest System (#5)
// ---------------------------------------------------------------------------

/** Static definition of a quest/mission. */
export interface QuestDefinition {
  id: string;
  name: string;
  nameKey: string;
  description: string;
  descriptionKey: string;
  icon: string;
  target: number;
  reward: { xp: number; badgeId?: string };
  checkProgress: string; // identifier for what to check (keyof PlayerQuestStats)
}

/** Runtime progress for a single quest. */
export interface QuestProgress {
  questId: string;
  currentProgress: number;
  completed: boolean;
  claimedAt?: number;
}

/** Cumulative stats that drive quest progress. */
export interface PlayerQuestStats {
  dailyCompleted: number;       // daily challenges completed today
  weeklyCompleted: number;      // weekly challenges completed this week
  challengeModesPlayed: number; // challenge modes played total
  perfectNotesTotal: number;    // total perfect notes across all games
  totalSongsCompleted: number;  // total songs completed
}

/** Internal storage shape — extends PlayerQuestStats with reset-tracking fields. */
export interface StoredQuestStats extends PlayerQuestStats {
  _lastDailyReset?: string | null;
  _lastWeeklyReset?: string | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** XP rewards for various challenge accomplishments. */
export const XP_REWARDS = {
  CHALLENGE_COMPLETE: 100,
  STREAK_BONUS_BASE: 10, // +10 per streak day
  TOP_3_BONUS: [50, 30, 20], // 1st, 2nd, 3rd
  TOP_10_BONUS: 10,
  PERFECT_CHALLENGE: 50, // 100% accuracy on accuracy challenge
  /** (#3) XP subtracted when a streak breaks (min 0 XP earned). */
  STREAK_BREAK_PENALTY: 25,
  STREAK_MILESTONES: {
    7: { xp: 200, badge: 'Week Warrior', badgeKey: 'dailyChallenge.streakMilestones.weekWarrior' },
    14: { xp: 500, badge: 'Fortnight Fighter', badgeKey: 'dailyChallenge.streakMilestones.fortnightFighter' },
    30: { xp: 1000, badge: 'Monthly Master', badgeKey: 'dailyChallenge.streakMilestones.monthlyMaster' },
    60: { xp: 2500, badge: 'Bi-Monthly Boss', badgeKey: 'dailyChallenge.streakMilestones.biMonthlyBoss' },
    100: { xp: 5000, badge: 'Century Champion', badgeKey: 'dailyChallenge.streakMilestones.centuryChampion' },
    365: { xp: 50000, badge: 'Yearly Legend', badgeKey: 'dailyChallenge.streakMilestones.yearlyLegend' },
  },
} as const;

/** (#4) XP awarded when the weekly challenge target is met. */
export const WEEKLY_XP_REWARD = 250;

// ---------------------------------------------------------------------------
// Daily Challenge — difficulty levels & type registry
// ---------------------------------------------------------------------------

// NOTE: DailyDifficulty now lives in challenge-pools.ts and is re-exported above.

/** result metric a daily/weekly type is evaluated against */
export type DailyMetricKey =
  | 'score'
  | 'accuracy'
  | 'tickAccuracy'
  | 'maxCombo'
  | 'perfectNotesCount'
  | 'goldenNotesCount'
  | 'notesHit'
  | 'notesMissed'
  | 'category_match'
  | 'songsCompleted';

/** additional side condition a daily/weekly type requires besides the scaled target */
export interface DailyGate {
  metricKey: DailyMetricKey;
  op: '>=' | '<=';
  value: number;
}

/** The 200 daily challenge variants now live in challenge-pools.ts. */
// (DAILY_TYPE_LIST is imported from ./challenge-pools)

/** all valid daily challenge type ids */
export type DailyChallengeType = string;

/** ordered list of all daily type ids (used for the per-day hash selection) */
export const DAILY_TYPE_IDS: readonly string[] = DAILY_TYPE_LIST.map(d => d.id);

/** lookup registry for daily type definitions */
export const DAILY_TYPES: Readonly<Record<string, DailyTypeDefinition>> =
  Object.fromEntries(DAILY_TYPE_LIST.map(d => [d.id, d]));

/** lookup registry for the weekly type definitions (100 variants). */
export const WEEKLY_TYPES: Readonly<Record<string, WeeklyTypeDefinition>> =
  Object.fromEntries(WEEKLY_TYPE_LIST.map(d => [d.id, d]));

/** Returns the definition of a weekly type (falls back to the first entry for unknown ids). */
export function getWeeklyType(type: string): WeeklyTypeDefinition {
  return WEEKLY_TYPES[type] ?? WEEKLY_TYPE_LIST[0];
}

/** Returns the definition of a daily type (falls back to 'score' for unknown/legacy ids). */
export function getDailyType(type: string): DailyTypeDefinition {
  return (DAILY_TYPES as Record<string, DailyTypeDefinition | undefined>)[type] ?? DAILY_TYPES.score;
}

/** metrics accepted by daily/weekly submissions (superset of the classic four) */
export interface DailyResultMetrics {
  score: number;
  accuracy: number;
  tickAccuracy?: number;
  combo: number; // max combo
  perfectNotesCount?: number;
  goldenNotesCount?: number;
  notesHit?: number;
  notesMissed?: number;
  /** whether the sung song matched the challenge's category requirement (0/1) */
  categoryMatch?: number;
  /** song metadata context for category evaluation */
  song?: DailySongContext;
  /** current app language (for 'atypical language' challenges) */
  appLanguage?: string;
}

/** Extract the challenge-relevant metric from a result. */
export function extractDailyMetric(type: string, m: DailyResultMetrics): number {
  return metricByKey(getDailyType(type).metricKey, m);
}

/** Read a single metric off a result by its key (tick accuracy falls back to note accuracy). */
function metricByKey(key: DailyMetricKey, m: DailyResultMetrics): number {
  switch (key) {
    case 'score': return m.score;
    case 'accuracy': return m.accuracy;
    case 'tickAccuracy': return m.tickAccuracy ?? m.accuracy;
    case 'maxCombo': return m.combo;
    case 'perfectNotesCount': return m.perfectNotesCount ?? 0;
    case 'goldenNotesCount': return m.goldenNotesCount ?? 0;
    case 'notesHit': return m.notesHit ?? 0;
    case 'notesMissed': return m.notesMissed ?? 0;
    case 'category_match': return m.categoryMatch ?? (m.song ? 0 : 0);
    case 'songsCompleted': return 1;
  }
}

/** Check the (difficulty-independent) gate + category conditions of a daily type. */
export function checkDailyGates(type: string, m: DailyResultMetrics): boolean {
  const def = getDailyType(type);
  // Category requirement: the sung song's metadata must match.
  if (def.category) {
    const matched = m.categoryMatch !== undefined
      ? m.categoryMatch >= 1
      : matchesDailyCategory(def.category, m.song, m.appLanguage);
    if (!matched) return false;
  }
  const gates = def.gates;
  if (!gates) return true;
  return gates.every(g => {
    const value = metricByKey(g.metricKey, m);
    return g.op === '>=' ? value >= g.value : value <= g.value;
  });
}

/** Check gates for a weekly type (same semantics as daily gates). */
export function checkWeeklyGates(type: string, m: DailyResultMetrics): boolean {
  const def = getWeeklyType(type);
  if (def.category) {
    const matched = m.categoryMatch !== undefined
      ? m.categoryMatch >= 1
      : matchesDailyCategory(def.category, m.song, m.appLanguage);
    if (!matched) return false;
  }
  const gates = def.gates;
  if (!gates) return true;
  return gates.every(g => {
    const value = metricByKey(g.metricKey, m);
    return g.op === '>=' ? value >= g.value : value <= g.value;
  });
}

/** Extract the challenge-relevant metric for a weekly type. */
export function extractWeeklyMetric(type: string, m: DailyResultMetrics): number {
  const def = getWeeklyType(type);
  if (def.metricKey === 'category_match') {
    if (m.categoryMatch !== undefined) return m.categoryMatch;
    return def.category ? (matchesDailyCategory(def.category, m.song, m.appLanguage) ? 1 : 0) : 0;
  }
  return metricByKey(def.metricKey, m);
}

/**
 * Compute the effective target for a daily type at a given difficulty,
 * including the slight level scaling (max +25 % at level 100).
 * 'min' types (missed notes) tighten with level instead of loosening.
 * Percent metrics (accuracy / tickAccuracy) keep their fixed anchors
 * (easy 30 % → insane 75 %) and do NOT scale with level.
 */
export function getDailyTargetFor(type: string, difficulty: DailyDifficulty, level?: number): number {
  const def = getDailyType(type);
  const base = def.targets[difficulty] ?? def.targets.normal;
  const isPercent = def.metricKey === 'accuracy' || def.metricKey === 'tickAccuracy';
  // R81: score metrics never scale with level — the ceiling is the fixed
  // 10,000-point model (scaled insane targets climbed past it).
  const isScore = def.metricKey === 'score';
  let target = base;
  if (!isPercent && !isScore && level !== undefined && level > 1) {
    const scale = 1 + Math.min(0.25, level * 0.0025);
    if (def.direction === 'min') {
      target = Math.max(1, Math.round(base / scale));
    } else {
      target = Math.round(base * scale);
      if (def.cap !== undefined) target = Math.min(def.cap, target);
    }
  }
  // R81: impossible score targets fixed — nothing above the model ceiling.
  if (isScore) target = Math.min(target, SCORE_TARGET_CAP[difficulty]);
  return target;
}

/** R82: per-difficulty ceiling for score-metric daily targets — the user's
 * reform ladder (easy 4,500 "leicht schaffbar für gute Sänger" → insane
 * 9,500). The pool values are already final (challenge-pools.ts exempts
 * score from easing and shares SCORE_TARGETS across daily + weekly); this
 * cap remains the safety net that keeps every score target inside the
 * 10,000-point model's fair band. */
const SCORE_TARGET_CAP: Record<DailyDifficulty, number> = {
  easy: 4500, normal: 6500, hard: 8500, very_hard: 9000, insane: 9500,
};

/** Outcome of a daily attempt against all difficulty levels. */
export interface DailyAttemptEvaluation {
  metric: number;
  gatesPass: boolean;
  /** difficulties whose target this attempt met (empty when gates failed) */
  met: DailyDifficulty[];
}

/** Evaluate an attempt against a daily type: metric, gates, and met difficulties. */
export function evaluateDailyAttempt(type: string, m: DailyResultMetrics, level?: number): DailyAttemptEvaluation {
  const def = getDailyType(type);
  const metric = extractDailyMetric(type, m);
  const gatesPass = checkDailyGates(type, m);
  const met: DailyDifficulty[] = [];
  if (gatesPass && Number.isFinite(metric)) {
    for (const d of DAILY_DIFFICULTIES) {
      const target = getDailyTargetFor(type, d.id, level);
      if (def.direction === 'min' ? metric <= target : metric >= target) {
        met.push(d.id);
      }
    }
  }
  return { metric, gatesPass, met };
}

/** XP multiplier of a difficulty level (unknown → 1). */
export function getDailyDifficultyMultiplier(difficulty?: string): number {
  return DAILY_DIFFICULTIES.find(d => d.id === difficulty)?.xpMultiplier ?? 1;
}

/** selectable difficulty levels for daily AND weekly challenges (shared). */
export const DAILY_DIFFICULTIES: ReadonlyArray<{
  id: DailyDifficulty;
  icon: string;
  labelKey: string;
  /** XP multiplier applied to the base challenge-complete reward */
  xpMultiplier: number;
}> = [
  { id: 'easy', icon: '🟢', labelKey: 'dailyChallengeScreen.difficultyEasy', xpMultiplier: 0.5 },
  { id: 'normal', icon: '🟡', labelKey: 'dailyChallengeScreen.difficultyNormal', xpMultiplier: 1 },
  { id: 'hard', icon: '🟠', labelKey: 'dailyChallengeScreen.difficultyHard', xpMultiplier: 1.5 },
  { id: 'very_hard', icon: '🔴', labelKey: 'dailyChallengeScreen.difficultyVeryHard', xpMultiplier: 2.25 },
  { id: 'insane', icon: '💀', labelKey: 'dailyChallengeScreen.difficultyInsane', xpMultiplier: 3 },
];

/** Difficulty levels for the weekly challenge — same five tiers as the daily. */
export const WEEKLY_DIFFICULTIES = DAILY_DIFFICULTIES;

/** Number of daily challenge slots per day (bronze 1 / silver 3 / gold 5). */
export const DAILY_SLOTS_PER_DAY = 5;

/** Number of weekly challenge slots per week (bronze 1 / silver 3 / gold 5). */
export const WEEKLY_SLOTS_PER_WEEK = 5;

/** Badge tier thresholds shared by daily and weekly slots. */
export const SLOT_BADGE_TIERS = [
  { tier: 'bronze', slots: 1 },
  { tier: 'silver', slots: 3 },
  { tier: 'gold', slots: 5 },
] as const;

/** Bonus XP for completing daily slots 2–5 (index 0 = slot 2, …). Scaled by difficulty. */
export const DAILY_SLOT_XP_BONUS = [125, 150, 175, 200] as const;

/** XP for completing weekly slots 1–5. Scaled by difficulty. */
export const WEEKLY_SLOT_XP = [250, 300, 350, 400, 500] as const;

/** Interpolate a challenge pattern text: replaces {n} with the formatted target
 *  plus any static params ({genre}, {m}, …). */
export function interpolateChallengeText(
  text: string,
  params: Record<string, string> | undefined,
  target: number,
  metricKey: string,
): string {
  const isPercent = metricKey === 'accuracy' || metricKey === 'tickAccuracy';
  const formatted = isPercent
    ? `${Number.isInteger(target) ? target : target.toFixed(1)}%`
    : target.toLocaleString();
  let out = text.replace(/\{n\}/g, formatted);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      out = out.replaceAll(`{${key}}`, value);
    }
  }
  return out;
}

// Badge definitions
export const DAILY_BADGES: Record<string, Omit<DailyBadge, 'unlockedAt'>> = {
  'first-challenge': {
    id: 'first-challenge',
    name: 'First Steps',
    nameKey: 'dailyChallenge.badges.firstChallenge.name',
    icon: '🌟',
    description: 'Complete your first daily challenge',
    descriptionKey: 'dailyChallenge.badges.firstChallenge.description',
  },
  'week-warrior': {
    id: 'week-warrior',
    name: 'Week Warrior',
    nameKey: 'dailyChallenge.badges.weekWarrior.name',
    icon: '🏆',
    description: 'Maintain a 7-day streak',
    descriptionKey: 'dailyChallenge.badges.weekWarrior.description',
  },
  'fortnight-fighter': {
    id: 'fortnight-fighter',
    name: 'Fortnight Fighter',
    nameKey: 'dailyChallenge.badges.fortnightFighter.name',
    icon: '⚔️',
    description: 'Maintain a 14-day streak',
    descriptionKey: 'dailyChallenge.badges.fortnightFighter.description',
  },
  'monthly-master': {
    id: 'monthly-master',
    name: 'Monthly Master',
    nameKey: 'dailyChallenge.badges.monthlyMaster.name',
    icon: '👑',
    description: 'Maintain a 30-day streak',
    descriptionKey: 'dailyChallenge.badges.monthlyMaster.description',
  },
  'top-3': {
    id: 'top-3',
    name: 'Podium Finish',
    nameKey: 'dailyChallenge.badges.podiumFinish.name',
    icon: '🥇',
    description: 'Finish in top 3 of a daily challenge',
    descriptionKey: 'dailyChallenge.badges.podiumFinish.description',
  },
  'champion': {
    id: 'champion',
    name: 'Daily Champion',
    nameKey: 'dailyChallenge.badges.dailyChampion.name',
    icon: '🏅',
    description: 'Win a daily challenge',
    descriptionKey: 'dailyChallenge.badges.dailyChampion.description',
  },
  'dedicated': {
    id: 'dedicated',
    name: 'Dedicated Singer',
    nameKey: 'dailyChallenge.badges.dedicatedSinger.name',
    icon: '🎤',
    description: 'Complete 30 daily challenges',
    descriptionKey: 'dailyChallenge.badges.dedicatedSinger.description',
  },
  'legendary': {
    id: 'legendary',
    name: 'Legendary Status',
    nameKey: 'dailyChallenge.badges.legendaryStatus.name',
    icon: '⭐',
    description: 'Reach 10,000 total XP',
    descriptionKey: 'dailyChallenge.badges.legendaryStatus.description',
  },
  'century-champion': {
    id: 'century-champion',
    name: 'Century Champion',
    nameKey: 'dailyChallenge.badges.centuryChampion.name',
    icon: '💎',
    description: 'Maintain a 100-day streak',
    descriptionKey: 'dailyChallenge.badges.centuryChampion.description',
  },
  'yearly-legend': {
    id: 'yearly-legend',
    name: 'Yearly Legend',
    nameKey: 'dailyChallenge.badges.yearlyLegend.name',
    icon: '🌟',
    description: 'Maintain a 365-day streak',
    descriptionKey: 'dailyChallenge.badges.yearlyLegend.description',
  },
  'daily-bronze': {
    id: 'daily-bronze',
    name: 'Daily Bronze',
    nameKey: 'dailyChallenge.badges.dailyBronze.name',
    icon: '🥉',
    description: 'Complete 1 daily challenge in one day',
    descriptionKey: 'dailyChallenge.badges.dailyBronze.description',
  },
  'daily-silver': {
    id: 'daily-silver',
    name: 'Daily Silver',
    nameKey: 'dailyChallenge.badges.dailySilver.name',
    icon: '🥈',
    description: 'Complete 3 daily challenges in one day',
    descriptionKey: 'dailyChallenge.badges.dailySilver.description',
  },
  'daily-gold': {
    id: 'daily-gold',
    name: 'Daily Gold',
    nameKey: 'dailyChallenge.badges.dailyGold.name',
    icon: '🥇',
    description: 'Complete all 5 daily challenges in one day',
    descriptionKey: 'dailyChallenge.badges.dailyGold.description',
  },
  'weekly-bronze': {
    id: 'weekly-bronze',
    name: 'Weekly Bronze',
    nameKey: 'dailyChallenge.badges.weeklyBronze.name',
    icon: '🎗️',
    description: 'Complete 1 weekly challenge in one week',
    descriptionKey: 'dailyChallenge.badges.weeklyBronze.description',
  },
  'weekly-silver': {
    id: 'weekly-silver',
    name: 'Weekly Silver',
    nameKey: 'dailyChallenge.badges.weeklySilver.name',
    icon: '🏅',
    description: 'Complete 3 weekly challenges in one week',
    descriptionKey: 'dailyChallenge.badges.weeklySilver.description',
  },
  'weekly-gold': {
    id: 'weekly-gold',
    name: 'Weekly Gold',
    nameKey: 'dailyChallenge.badges.weeklyGold.name',
    icon: '🏆',
    description: 'Complete all 5 weekly challenges in one week',
    descriptionKey: 'dailyChallenge.badges.weeklyGold.description',
  },
};

/** (#5) Available daily quests. */
export const DAILY_QUESTS: QuestDefinition[] = [
  {
    id: 'daily-double',
    name: 'Daily Double',
    nameKey: 'dailyChallenge.quests.dailyDouble.name',
    description: 'Complete 2 daily challenges today',
    descriptionKey: 'dailyChallenge.quests.dailyDouble.description',
    icon: '🎯',
    target: 2,
    reward: { xp: 150 },
    checkProgress: 'dailyCompleted',
  },
  {
    id: 'perfect-10',
    name: 'Perfect Ten',
    nameKey: 'dailyChallenge.quests.perfectTen.name',
    description: 'Hit 10 perfect notes total',
    descriptionKey: 'dailyChallenge.quests.perfectTen.description',
    icon: '💎',
    target: 10,
    reward: { xp: 200 },
    checkProgress: 'perfectNotesTotal',
  },
  {
    id: 'challenge-explorer',
    name: 'Challenge Explorer',
    nameKey: 'dailyChallenge.quests.challengeExplorer.name',
    description: 'Play 5 different challenge modes',
    descriptionKey: 'dailyChallenge.quests.challengeExplorer.description',
    icon: '🗺️',
    target: 5,
    reward: { xp: 300, badgeId: 'explorer' },
    checkProgress: 'challengeModesPlayed',
  },
  {
    id: 'songbird',
    name: 'Songbird',
    nameKey: 'dailyChallenge.quests.songbird.name',
    description: 'Complete 10 songs total',
    descriptionKey: 'dailyChallenge.quests.songbird.description',
    icon: '🐦',
    target: 10,
    reward: { xp: 250, badgeId: 'songbird' },
    checkProgress: 'totalSongsCompleted',
  },
  {
    id: 'weekly-warrior',
    name: 'Weekly Warrior',
    nameKey: 'dailyChallenge.quests.weeklyWarrior.name',
    description: 'Complete 3 weekly challenges',
    descriptionKey: 'dailyChallenge.quests.weeklyWarrior.description',
    icon: '⚔️',
    target: 3,
    reward: { xp: 500, badgeId: 'weekly-warrior' },
    checkProgress: 'weeklyCompleted',
  },
];

// ===================== LOCALIZATION HELPERS =====================

/** Get a localized daily badge. */
export function getLocalizedDailyBadge(badge: Omit<DailyBadge, 'unlockedAt'>, language?: Language): { name: string; description: string } {
  return {
    name: t(badge.nameKey, language),
    description: t(badge.descriptionKey, language),
  };
}

/** Get a localized daily quest. */
export function getLocalizedDailyQuest(quest: QuestDefinition, language?: Language): { name: string; description: string } {
  return {
    name: t(quest.nameKey, language),
    description: t(quest.descriptionKey, language),
  };
}

/** Get a localized streak milestone badge name. */
export function getLocalizedStreakMilestone(streakDays: number, language?: Language): string {
  const milestone = (XP_REWARDS.STREAK_MILESTONES as Record<number, { xp: number; badge: string; badgeKey?: string }>)[streakDays];
  if (!milestone) return '';
  return milestone.badgeKey ? t(milestone.badgeKey, language) : milestone.badge;
}
