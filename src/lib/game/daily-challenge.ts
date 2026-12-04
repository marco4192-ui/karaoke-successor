// Daily Challenge Leaderboard System
// Global rankings, XP system, streak rewards, weekly challenges, and quests
//
// This file used to be a ~2350-line monolith and is now a pure barrel that
// re-exports the split modules so every existing importer of
// '@/lib/game/daily-challenge' keeps working unchanged:
//   - daily-challenge-types.ts   (interfaces, constants, badge/quest definitions, type registries)
//   - daily-challenge-core.ts    (daily challenge + co-op submission, best results)
//   - weekly-challenge.ts        (weekly challenge system)
//   - quest-system.ts            (quest progress, claiming rewards)
//   - daily-date-utils.ts        (todayISO, yesterdayISO, hashString, getISOWeek, … — module-internal)

// Re-export the pool types so existing importers keep working.
export type {
  DailyTypeDefinition,
  WeeklyTypeDefinition,
  DailyCategory,
  DailyCategoryField,
  DailySongContext,
  DailyDifficulty,
} from './challenge-pools';

// Types of the daily/weekly/quest system (daily-challenge-types.ts).
export type {
  PlayerDailySlotProgress,
  PlayerWeeklySlotProgress,
  PlayerBestResult,
  WeeklyChallengeData,
  QuestDefinition,
  QuestProgress,
  PlayerQuestStats,
  DailyMetricKey,
  DailyGate,
  DailyChallengeType,
  DailyResultMetrics,
  DailyAttemptEvaluation,
} from './daily-challenge-types';

// Constants, registries and pure helpers (daily-challenge-types.ts).
export {
  XP_REWARDS,
  WEEKLY_XP_REWARD,
  DAILY_TYPE_IDS,
  DAILY_TYPES,
  WEEKLY_TYPES,
  DAILY_DIFFICULTIES,
  WEEKLY_DIFFICULTIES,
  DAILY_SLOTS_PER_DAY,
  WEEKLY_SLOTS_PER_WEEK,
  SLOT_BADGE_TIERS,
  DAILY_SLOT_XP_BONUS,
  WEEKLY_SLOT_XP,
  DAILY_BADGES,
  DAILY_QUESTS,
  getDailyType,
  getWeeklyType,
  extractDailyMetric,
  checkDailyGates,
  checkWeeklyGates,
  extractWeeklyMetric,
  getDailyTargetFor,
  evaluateDailyAttempt,
  getDailyDifficultyMultiplier,
  interpolateChallengeText,
  getLocalizedDailyBadge,
  getLocalizedDailyQuest,
  getLocalizedStreakMilestone,
} from './daily-challenge-types';

// Daily challenge core (daily-challenge-core.ts).
export type { DailySlotScore } from './daily-challenge-core';

export {
  getDailySlots,
  getPlayerDailySlotProgress,
  isDailySlotUnlocked,
  getDailySlotTopScores,
  formatDailyMetric,
  getActiveDailySlot,
  getDailyBadgeTierToday,
  getWeeklyBadgeTierThisWeek,
  getDailyChallengeForSlot,
  getDailyChallenge,
  getTargetForLevel,
  getPlayerDailyStats,
  getPlayerBestResult,
  savePlayerBestResult,
  submitChallengeResult,
  getBestResultMetric,
  submitCoopChallengeResult,
  removeDailyDataForPlayer,
  isChallengeCompletedToday,
  getCompletedDifficultiesToday,
  getSlotMetDifficulties,
  getXPLevel,
  getTimeUntilReset,
} from './daily-challenge-core';

// Weekly challenge system (weekly-challenge.ts).
export {
  getWeeklySlots,
  getWeeklyChallenge,
  getWeeklyChallengeForSlot,
  getPlayerWeeklySlotProgress,
  isWeeklySlotUnlocked,
  getActiveWeeklySlot,
  submitWeeklyChallengeResult,
  isWeeklyChallengeCompletedToday,
  getTimeUntilWeeklyReset,
} from './weekly-challenge';

// Quest system (quest-system.ts).
export {
  getPlayerQuestStats,
  getQuestProgress,
  updateQuestProgress,
  claimQuestReward,
  getActiveQuests,
} from './quest-system';
