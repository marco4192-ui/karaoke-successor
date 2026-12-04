// Daily Challenge — core system.
// Extracted from daily-challenge.ts: daily slots, slot progress, per-slot top
// scores, badge tiers, player daily stats, best results, single-player and
// co-op submissions, and the daily completion/reset utilities.

import { getRankForXP } from './player-progression';
import { PERFECT_ACCURACY } from './progression-levels';
import { StorageKeys, getItem, getJson, setJson, setItem, removeItem } from '@/lib/storage';
import type { DailyDifficulty } from './challenge-pools';
import {
  DAILY_BADGES,
  DAILY_DIFFICULTIES,
  DAILY_SLOT_XP_BONUS,
  DAILY_SLOTS_PER_DAY,
  DAILY_TYPE_IDS,
  DAILY_TYPES,
  XP_REWARDS,
  evaluateDailyAttempt,
  extractDailyMetric,
  getDailyDifficultyMultiplier,
  getDailyTargetFor,
  getDailyType,
  type DailyBadge,
  type DailyChallengeData,
  type DailyChallengeEntry,
  type DailyChallengeType,
  type DailyResultMetrics,
  type PlayerBestResult,
  type PlayerDailySlotProgress,
  type PlayerDailyStats,
} from './daily-challenge-types';
import { getMondayIndex, getMondayISO, hashString, todayISO, yesterdayISO } from './daily-date-utils';
import { QUEST_PROGRESS_KEY, QUEST_STATS_KEY, updateQuestProgress } from './quest-system';
import { WEEKLY_CHALLENGE_KEY_PREFIX, WEEKLY_SLOT_PROGRESS_KEY, getPlayerWeeklySlotProgress } from './weekly-challenge';

// ---------------------------------------------------------------------------
// Storage keys
// ---------------------------------------------------------------------------

const DAILY_CHALLENGE_KEY = StorageKeys.DAILY_CHALLENGE;
const DAILY_LEADERBOARD_KEY = StorageKeys.DAILY_LEADERBOARD_PREFIX;
const PLAYER_DAILY_STATS_KEY = StorageKeys.PLAYER_DAILY_STATS;
/** Flag: legacy shared daily stats have been migrated to a profile. */
const PLAYER_DAILY_STATS_MIGRATED_KEY = 'karaoke_player_daily_stats_migrated';

/** (#1) localStorage key for per-player best results. */
const PLAYER_BEST_RESULTS_KEY = 'karaoke_daily_best_results';

/** localStorage key prefix for per-player daily slot progress. */
const DAILY_SLOT_PROGRESS_KEY = 'karaoke_daily_slot_progress_';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * R85: wipe every local daily/weekly/quest trace of one player — used by the
 * "sign out on this device" flow (party scenario: a guest's profile must not
 * linger on the host's machine). Covers:
 *
 *  - per-profile suffixed keys (slot progress, weekly progress, daily stats,
 *    quest progress, quest stats)
 *  - the shared best-result map (playerId entry)
 *  - every date-keyed daily slot score list + daily leaderboard (entries
 *    filtered, ranks/totalParticipants recomputed lazily on next submit)
 *  - every week-keyed weekly challenge store (entries filtered)
 *
 * The profile row itself and the store highscores live in the zustand store
 * (deleteProfile) — this function only owns the localStorage side.
 */
export function removeDailyDataForPlayer(playerId: string): void {
  try {
    // 1. Per-profile suffixed keys
    removeItem(`${DAILY_SLOT_PROGRESS_KEY}${playerId}`);
    removeItem(`${WEEKLY_SLOT_PROGRESS_KEY}${playerId}`);
    removeItem(`${PLAYER_DAILY_STATS_KEY}_${playerId}`);
    removeItem(`${QUEST_PROGRESS_KEY}_${playerId}`);
    removeItem(`${QUEST_STATS_KEY}_${playerId}`);

    // 2. Shared best-result map (playerId → today's best)
    const best = getJson<Record<string, PlayerBestResult & { date: string }>>(PLAYER_BEST_RESULTS_KEY, {});
    if (best && best[playerId]) {
      delete best[playerId];
      setJson(PLAYER_BEST_RESULTS_KEY, best);
    }

    // 3. Keyed stores (by date / ISO week) — iterate localStorage and filter
    if (typeof window === 'undefined') return;
    const prefixes = [
      DAILY_SLOT_SCORES_PREFIX,
      `${DAILY_LEADERBOARD_KEY}_`,
      WEEKLY_CHALLENGE_KEY_PREFIX,
    ];
    for (const key of Object.keys(window.localStorage)) {
      if (!prefixes.some(p => key.startsWith(p))) continue;
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(key); } catch { /* keep null */ }
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          // Daily slot scores: array of per-player entries
          const kept = parsed.filter((e): e is Record<string, unknown> =>
            !!e && typeof e === 'object' && (e as { playerId?: unknown }).playerId !== playerId);
          if (kept.length !== parsed.length) {
            window.localStorage.setItem(key, JSON.stringify(kept));
          }
        } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown[] }).entries)) {
          // Daily/weekly challenge stores: { …, entries: […] }
          const data = parsed as { entries: Array<{ playerId?: string }>; totalParticipants?: number };
          const before = data.entries.length;
          data.entries = data.entries.filter(e => e.playerId !== playerId);
          if (data.entries.length !== before) {
            if (typeof data.totalParticipants === 'number') {
              data.totalParticipants = data.entries.length;
            }
            window.localStorage.setItem(key, JSON.stringify(data));
          }
        }
      } catch { /* corrupt entry — leave it alone */ }
    }
  } catch { /* non-critical: best effort cleanup */ }
}

/**
 * Advance the player's streak based on their last completion date.
 * Returns the streak bonus XP to add on top of the base XP.
 * Mutates `stats.currentStreak`, `stats.longestStreak`, and `stats.lastCompletedDate`.
 */
function advanceStreak(stats: PlayerDailyStats, _baseXP: number): { xpAdjustment: number; streakBonusXP: number } {
  if (stats.lastCompletedDate === yesterdayISO()) {
    stats.currentStreak++;
  } else {
    let penalty = 0;
    if (stats.currentStreak > 0 && stats.lastCompletedDate !== null) {
      penalty = XP_REWARDS.STREAK_BREAK_PENALTY;
    }
    stats.currentStreak = 1;
    return { xpAdjustment: -penalty, streakBonusXP: XP_REWARDS.STREAK_BONUS_BASE };
  }
  if (stats.currentStreak > stats.longestStreak) {
    stats.longestStreak = stats.currentStreak;
  }
  return { xpAdjustment: 0, streakBonusXP: XP_REWARDS.STREAK_BONUS_BASE * stats.currentStreak };
}

// ---------------------------------------------------------------------------
// Daily Challenge — core
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Daily Challenge — slot system (5 slots per day, sequential unlock)
// ---------------------------------------------------------------------------

/**
 * The 5 daily challenge slots for today. Types are picked deterministically
 * from the date hash across all 200 registered types (distinct per day).
 * If a legacy stored leaderboard for today already has a type, slot 0 adopts
 * it so old data stays consistent.
 */
export function getDailySlots(): Array<{ slot: number; type: string }> {
  const today = todayISO();
  const picked: string[] = [];

  // Legacy compatibility: a stored leaderboard for today keeps its type in slot 0.
  const stored = getItem(`${DAILY_LEADERBOARD_KEY}_${today}`);
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as DailyChallengeData;
      if (parsed?.type && DAILY_TYPES[parsed.type]) picked.push(parsed.type);
    } catch { /* ignore corrupt data */ }
  }

  let salt = 0;
  while (picked.length < DAILY_SLOTS_PER_DAY) {
    const type = DAILY_TYPE_IDS[hashString(`${today}:${salt}`) % DAILY_TYPE_IDS.length];
    if (!picked.includes(type)) picked.push(type);
    salt++;
  }

  return picked.map((type, slot) => ({ slot, type }));
}

/** The player's current daily slot progress (resets on a new day). */
export function getPlayerDailySlotProgress(playerId?: string): PlayerDailySlotProgress {
  const key = playerId ? `${DAILY_SLOT_PROGRESS_KEY}${playerId}` : DAILY_SLOT_PROGRESS_KEY;
  const stored = getJson<PlayerDailySlotProgress | null>(key, null);
  const today = todayISO();
  if (stored && stored.date === today) return stored;
  return { date: today, completedSlots: [], metBySlot: {} };
}

/** Persist the player's daily slot progress. */
function savePlayerDailySlotProgress(progress: PlayerDailySlotProgress, playerId?: string): void {
  const key = playerId ? `${DAILY_SLOT_PROGRESS_KEY}${playerId}` : DAILY_SLOT_PROGRESS_KEY;
  setJson(key, progress);
}

/** Whether a daily slot is unlocked for the player (slot 0 always, others need the previous one). */
export function isDailySlotUnlocked(slot: number, playerId?: string): boolean {
  if (slot <= 0) return true;
  const progress = getPlayerDailySlotProgress(playerId);
  return progress.completedSlots.includes(slot - 1);
}

// ---------------------------------------------------------------------------
// R81: per-slot daily top scores — feeds the per-stage Top-3 boxes.
// Separate from the legacy combined board (which is typed to slot 0 and has
// no per-slot attribution). Best per (player, slot, difficulty) is kept.
// ---------------------------------------------------------------------------

/** One recorded attempt at a specific slot + difficulty. */
export interface DailySlotScore {
  playerId: string;
  playerName: string;
  playerAvatar?: string;
  playerColor: string;
  slot: number;
  difficulty: DailyDifficulty;
  /** the slot type's metric value of this attempt */
  metric: number;
  completedAt: number;
}

const DAILY_SLOT_SCORES_PREFIX = 'karaoke_daily_slot_scores_';

function loadDailySlotScores(date: string): DailySlotScore[] {
  try {
    const raw = getItem(DAILY_SLOT_SCORES_PREFIX + date);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DailySlotScore[] | null;
    return Array.isArray(parsed) ? parsed.filter(e => e && typeof e.metric === 'number') : [];
  } catch { return []; }
}

function saveDailySlotScores(date: string, scores: DailySlotScore[]): void {
  setJson(DAILY_SLOT_SCORES_PREFIX + date, scores);
}

/** Record an attempt (keeps the better metric per player+slot+difficulty). */
function recordDailySlotScore(
  player: { id: string; name: string; avatar?: string; color: string },
  slot: number,
  type: string,
  difficulty: DailyDifficulty,
  metric: number,
): void {
  if (!Number.isFinite(metric)) return;
  const today = todayISO();
  const scores = loadDailySlotScores(today);
  const idx = scores.findIndex(s => s.playerId === player.id && s.slot === slot && s.difficulty === difficulty);
  const def = getDailyType(type);
  if (idx >= 0) {
    const prev = scores[idx];
    const better = def.direction === 'min' ? metric < prev.metric : metric > prev.metric;
    if (!better) return;
    scores[idx] = { ...prev, metric, completedAt: Date.now() };
  } else {
    scores.push({
      playerId: player.id, playerName: player.name, playerAvatar: player.avatar,
      playerColor: player.color, slot, difficulty, metric, completedAt: Date.now(),
    });
  }
  saveDailySlotScores(today, scores);
}

/** Top-N for one slot + difficulty (direction-aware, ties by date). Used by
 *  the daily screen's per-stage Top-3 box (local side). */
export function getDailySlotTopScores(
  slot: number,
  type: string,
  difficulty: DailyDifficulty,
  limit = 3,
): DailySlotScore[] {
  const def = getDailyType(type);
  return loadDailySlotScores(todayISO())
    .filter(s => s.slot === slot && s.difficulty === difficulty)
    .sort((a, b) => {
      const cmp = def.direction === 'min' ? a.metric - b.metric : b.metric - a.metric;
      if (cmp !== 0) return cmp;
      return a.completedAt - b.completedAt;
    })
    .slice(0, limit);
}

/** R81: localized metric formatting for the boxes (percent vs. points). */
export function formatDailyMetric(metricKey: string, value: number): string {
  if (metricKey === 'accuracy' || metricKey === 'tickAccuracy') return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
  return Math.round(value).toLocaleString();
}

/** The first unlocked-but-uncompleted daily slot for the player (null when all 5 are done). */
export function getActiveDailySlot(playerId?: string): number | null {
  const progress = getPlayerDailySlotProgress(playerId);
  for (let slot = 0; slot < DAILY_SLOTS_PER_DAY; slot++) {
    if (!progress.completedSlots.includes(slot)) return slot;
  }
  return null;
}

/** Which badge tier the player has reached today ('none' when no slot is completed). */
export function getDailyBadgeTierToday(playerId?: string): 'none' | 'bronze' | 'silver' | 'gold' {
  const count = getPlayerDailySlotProgress(playerId).completedSlots.length;
  if (count >= 5) return 'gold';
  if (count >= 3) return 'silver';
  if (count >= 1) return 'bronze';
  return 'none';
}

/** Which badge tier the player has reached this week ('none' when no slot is completed). */
export function getWeeklyBadgeTierThisWeek(playerId?: string): 'none' | 'bronze' | 'silver' | 'gold' {
  const count = getPlayerWeeklySlotProgress(playerId).completedSlots.length;
  if (count >= 5) return 'gold';
  if (count >= 3) return 'silver';
  if (count >= 1) return 'bronze';
  return 'none';
}

/**
 * Generate (or load) the daily challenge leaderboard data — slot-aware.
 * `slot` selects which of the 5 daily slots to evaluate; `level`/`difficulty`
 * scale the returned target for display.
 */
export function getDailyChallengeForSlot(
  slot: number,
  level?: number,
  difficulty: DailyDifficulty = 'normal',
): DailyChallengeData {
  const today = todayISO();
  const slots = getDailySlots();
  const type = slots[Math.min(Math.max(0, slot), slots.length - 1)]?.type ?? 'score';

  // Load (or create) the shared leaderboard for today — `type` is slot 0's type
  const stored = getItem(`${DAILY_LEADERBOARD_KEY}_${today}`);
  let challenge: DailyChallengeData;
  if (stored) {
    try {
      challenge = JSON.parse(stored);
    } catch {
      challenge = createEmptyDailyChallenge(today, getDailySlots()[0].type);
    }
  } else {
    challenge = createEmptyDailyChallenge(today, getDailySlots()[0].type);
  }

  // Return the requested slot's view with scaled target
  return {
    ...challenge,
    type,
    difficulty,
    target: getDailyTargetFor(type, difficulty, level),
  };
}

/**
 * Legacy wrapper: returns slot 0's challenge (used by older UIs and the
 * best-result helpers). Prefer {@link getDailyChallengeForSlot}.
 */
export function getDailyChallenge(level?: number, difficulty: DailyDifficulty = 'normal'): DailyChallengeData {
  return getDailyChallengeForSlot(0, level, difficulty);
}

/** Fresh (empty) daily challenge payload for a date/type. */
function createEmptyDailyChallenge(date: string, type: DailyChallengeType): DailyChallengeData {
  return {
    date,
    type,
    target: getDailyType(type).targets.normal,
    seed: hashString(date),
    entries: [],
    totalParticipants: 0,
  };
}

/** (#2) Scale a base challenge target up slightly with player level (max +25 % at level 100). */
export function getTargetForLevel(baseTarget: number, level: number): number {
  const scale = 1 + Math.min(0.25, level * 0.0025);
  return Math.round(baseTarget * scale);
}

/** Save the daily challenge leaderboard to localStorage. */
function saveDailyChallenge(data: DailyChallengeData): void {
  setJson(`${DAILY_LEADERBOARD_KEY}_${data.date}`, data);
}

// ---------------------------------------------------------------------------
// Player daily stats
// ---------------------------------------------------------------------------

const DEFAULT_PLAYER_DAILY_STATS: PlayerDailyStats = {
  currentStreak: 0,
  longestStreak: 0,
  totalCompleted: 0,
  totalXP: 0,
  lastCompletedDate: null,
  badges: [],
  weeklyProgress: [0, 0, 0, 0, 0, 0, 0],
  lastWeekStart: null,
  weeklyCompletedTotal: 0,
};

/** Storage key for a player's daily stats (per-profile since the profile renovation). */
function playerDailyStatsKey(playerId?: string): string {
  return playerId ? `${PLAYER_DAILY_STATS_KEY}_${playerId}` : PLAYER_DAILY_STATS_KEY;
}

export function getPlayerDailyStats(playerId?: string): PlayerDailyStats {
  const key = playerDailyStatsKey(playerId);
  const existing = getJson<PlayerDailyStats | null>(key, null);
  if (existing) return existing;

  if (playerId) {
    // Legacy migration: the first profile to read after the per-player update
    // inherits the old shared stats (streaks/badges earned before this change).
    // Everyone else starts with a clean slate.
    if (!getItem(PLAYER_DAILY_STATS_MIGRATED_KEY)) {
      const legacy = getJson<PlayerDailyStats | null>(PLAYER_DAILY_STATS_KEY, null);
      setItem(PLAYER_DAILY_STATS_MIGRATED_KEY, '1');
      if (legacy) {
        setJson(key, legacy);
        return legacy;
      }
    }
    return { ...DEFAULT_PLAYER_DAILY_STATS, badges: [] };
  }

  return getJson<PlayerDailyStats>(key, DEFAULT_PLAYER_DAILY_STATS);
}

export function savePlayerDailyStats(stats: PlayerDailyStats, playerId?: string): void {
  setJson(playerDailyStatsKey(playerId), stats);
}

// ---------------------------------------------------------------------------
// (#1) Per-Player Best Results Tracking
// ---------------------------------------------------------------------------

/**
 * Retrieve the stored best result for a player on today's daily challenge.
 * Returns `null` if the player has no result for today or the stored date differs.
 */
export function getPlayerBestResult(playerId: string): PlayerBestResult | null {
  const today = todayISO();
  const all = getJson<Record<string, PlayerBestResult & { date: string }>>(PLAYER_BEST_RESULTS_KEY, {});
  const entry = all[playerId];
  if (!entry || entry.date !== today) return null;
  const { date: _date, ...best } = entry;
  return best;
}

/**
 * Save (or update) the best result for a player on today's daily challenge.
 * If the player already has a better result for today, the stored value is kept.
 */
export function savePlayerBestResult(playerId: string, result: PlayerBestResult): void {
  const today = todayISO();
  const all = getJson<Record<string, PlayerBestResult & { date: string }>>(PLAYER_BEST_RESULTS_KEY, {});
  all[playerId] = { ...result, date: today };
  setJson(PLAYER_BEST_RESULTS_KEY, all);
}

// ---------------------------------------------------------------------------
// Submit a challenge result (single-player) — slot-aware
// ---------------------------------------------------------------------------

/**
 * Submit a single-player challenge result for a daily slot.
 *
 * `options.slot` selects which of the 5 daily slots this attempt counts for
 * (defaults to the player's active = first open slot).
 *
 * Side-effects:
 * - Updates the daily leaderboard (slots completed today + badge tier)
 * - Records slot progress; awards slot XP on first completion per slot
 * - Streak/first-completion logic runs on the first slot completed today
 * - Awards badges (including daily bronze/silver/gold tier badges)
 * - Saves the player's best result for today including met difficulties
 */
export function submitChallengeResult(
  player: {
    id: string;
    name: string;
    avatar?: string;
    color: string;
  },
  result: DailyResultMetrics,
  options?: { difficulty?: DailyDifficulty; level?: number; slot?: number },
): {
  challenge: DailyChallengeData;
  slot: number;
  slotType: string;
  stats: PlayerDailyStats;
  xpEarned: number;
  newBadges: DailyBadge[];
  rank: number;
  targetMet: boolean;
  metDifficulties: DailyDifficulty[];
  slotCompleted: boolean;
} {
  const difficulty: DailyDifficulty = options?.difficulty ?? 'normal';
  const level = options?.level;
  const slots = getDailySlots();
  const slot = Math.min(Math.max(0, options?.slot ?? getActiveDailySlot(player.id) ?? 0), slots.length - 1);
  const slotType = slots[slot].type;
  const typeDef = getDailyType(slotType);

  // Always load with base target (no scaling) for leaderboard consistency
  const challenge = getDailyChallenge();
  const stats = getPlayerDailyStats(player.id);
  const slotProgress = getPlayerDailySlotProgress(player.id);
  const today = todayISO();
  const difficultyMultiplier = getDailyDifficultyMultiplier(difficulty);
  let xpEarned = 0;
  const newBadges: DailyBadge[] = [];

  // Evaluate the attempt against the slot's challenge type
  const evaluation = evaluateDailyAttempt(slotType, result, level);
  const targetMet = evaluation.met.includes(difficulty);

  // ── Leaderboard entry update ──
  const entrySortMetric = (entry: DailyChallengeEntry): number =>
    extractDailyMetric(challenge.type, entryToMetrics(entry));
  const existingEntry = challenge.entries.find(e => e.playerId === player.id);
  if (existingEntry) {
    const better = typeDef.direction === 'min'
      ? evaluation.metric < extractDailyMetric(slotType, entryToMetrics(existingEntry))
      : evaluation.metric > extractDailyMetric(slotType, entryToMetrics(existingEntry));
    if (better) {
      existingEntry.score = result.score;
      existingEntry.accuracy = result.accuracy;
      existingEntry.combo = result.combo;
      existingEntry.perfectNotesCount = result.perfectNotesCount ?? 0;
      existingEntry.goldenNotesCount = result.goldenNotesCount ?? 0;
      existingEntry.notesHit = result.notesHit ?? 0;
      existingEntry.notesMissed = result.notesMissed ?? 0;
      existingEntry.tickAccuracy = result.tickAccuracy;
      existingEntry.difficulty = difficulty;
      existingEntry.completedAt = Date.now();
    }
  } else {
    challenge.entries.push({
      playerId: player.id,
      playerName: player.name,
      playerAvatar: player.avatar,
      playerColor: player.color,
      score: result.score,
      accuracy: result.accuracy,
      combo: result.combo,
      perfectNotesCount: result.perfectNotesCount ?? 0,
      goldenNotesCount: result.goldenNotesCount ?? 0,
      notesHit: result.notesHit ?? 0,
      notesMissed: result.notesMissed ?? 0,
      tickAccuracy: result.tickAccuracy,
      difficulty,
      completedAt: Date.now(),
      rank: 0,
    });
    challenge.totalParticipants++;
  }

  // R81: per-slot top-score record (drives the per-stage Top-3 boxes).
  recordDailySlotScore(player, slot, slotType, difficulty, evaluation.metric);

  // ── Slot progress + XP ──
  const alreadyCompleted = slotProgress.completedSlots.includes(slot);
  const slotCompleted = targetMet && !alreadyCompleted;
  if (slotCompleted) {
    slotProgress.completedSlots.push(slot);
  }
  // Merge met difficulties per slot (union across attempts)
  const prevMet = slotProgress.metBySlot[String(slot)] ?? [];
  slotProgress.metBySlot[String(slot)] = Array.from(new Set([...prevMet, ...evaluation.met]));

  if (slotCompleted) {
    // Slot XP: slot 0 keeps the classic reward incl. streak/rank bonuses;
    // slots 1–4 award the escalating slot bonus (× difficulty multiplier).
    if (slot === 0) {
      xpEarned = Math.round(XP_REWARDS.CHALLENGE_COMPLETE * difficultyMultiplier);
    } else {
      xpEarned = Math.round(DAILY_SLOT_XP_BONUS[Math.min(slot - 1, DAILY_SLOT_XP_BONUS.length - 1)] * difficultyMultiplier);
    }
  }

  // Rank (computed after entry sort below — placeholder for badge checks)
  // Sort: slots completed today desc, then slot-0 metric (direction-aware)
  const entrySlots = (e: DailyChallengeEntry): number => e.slotsCompletedToday ?? 0;
  challenge.entries.sort((a, b) => {
    const slotDiff = entrySlots(b) - entrySlots(a);
    if (slotDiff !== 0) return slotDiff;
    const diff = typeDef.direction === 'min'
      ? entrySortMetric(a) - entrySortMetric(b)
      : entrySortMetric(b) - entrySortMetric(a);
    if (diff !== 0) return diff;
    return a.playerId.localeCompare(b.playerId);
  });
  challenge.entries.forEach((entry, index) => { entry.rank = index + 1; });
  const playerRank = challenge.entries.find(e => e.playerId === player.id)?.rank || 0;

  // Streak + first completion logic: runs when this is the player's FIRST
  // completed slot today (regardless of which slot it is).
  if (slotCompleted && stats.lastCompletedDate !== today) {
    const streak = advanceStreak(stats, xpEarned);
    xpEarned = Math.max(0, xpEarned + streak.xpAdjustment + streak.streakBonusXP);
    stats.lastCompletedDate = today;
    stats.totalCompleted++;

    // Top 3 bonus
    if (playerRank <= 3 && playerRank >= 1) {
      xpEarned += XP_REWARDS.TOP_3_BONUS[playerRank - 1];
    } else if (playerRank <= 10) {
      xpEarned += XP_REWARDS.TOP_10_BONUS;
    }

    // Update weekly progress — reset at week boundary
    const now = new Date();
    const weekStartISO = getMondayISO(now);
    if (stats.lastWeekStart !== weekStartISO) {
      stats.weeklyProgress = [0, 0, 0, 0, 0, 0, 0];
      stats.lastWeekStart = weekStartISO;
    }
    stats.weeklyProgress[getMondayIndex(now)] = 1;

    updateQuestProgress('dailyCompleted', 1, player.id);
  } else if (slotCompleted) {
    // Additional slot on the same day — still counts as a completed daily
    stats.totalCompleted++;
  }

  // Perfect challenge bonus: 100% accuracy on an accuracy-metric challenge.
  if (slotCompleted && typeDef.metricKey === 'accuracy' && evaluation.gatesPass && result.accuracy >= PERFECT_ACCURACY) {
    xpEarned += XP_REWARDS.PERFECT_CHALLENGE;
  }

  // Streak milestones (checked whenever a slot completes and the streak grew)
  if (slotCompleted) {
    const milestone = XP_REWARDS.STREAK_MILESTONES[stats.currentStreak as keyof typeof XP_REWARDS.STREAK_MILESTONES];
    if (milestone) {
      xpEarned += milestone.xp;
      const badgeId = milestone.badge.toLowerCase().replace(/ /g, '-');
      if (!stats.badges.some(b => b.id === badgeId)) {
        const newBadge: DailyBadge = {
          id: badgeId,
          name: milestone.badge,
          nameKey: milestone.badgeKey ?? `dailyChallenge.streakMilestones.${badgeId}`,
          icon: stats.currentStreak >= 365 ? '🌟' : stats.currentStreak >= 100 ? '💎' : '🏆',
          description: `Maintained a ${stats.currentStreak}-day streak`,
          descriptionKey: `dailyChallenge.streakMilestones.${badgeId}.description`,
          unlockedAt: Date.now(),
        };
        stats.badges.push(newBadge);
        newBadges.push(newBadge);
      }
    }

    // First challenge badge
    if (stats.totalCompleted === 1 && !stats.badges.some(b => b.id === 'first-challenge')) {
      const badge: DailyBadge = { ...DAILY_BADGES['first-challenge'], unlockedAt: Date.now() };
      stats.badges.push(badge);
      newBadges.push(badge);
    }
    // 30 completions badge
    if (stats.totalCompleted >= 30 && !stats.badges.some(b => b.id === 'dedicated')) {
      const badge: DailyBadge = { ...DAILY_BADGES['dedicated'], unlockedAt: Date.now() };
      stats.badges.push(badge);
      newBadges.push(badge);
    }

    // Daily tier badges: bronze (1), silver (3), gold (5 slots today)
    const tier = getDailyBadgeTierToday(player.id);
    const tierBadgeId = tier === 'gold' ? 'daily-gold' : tier === 'silver' ? 'daily-silver' : tier === 'bronze' ? 'daily-bronze' : null;
    if (tierBadgeId && !stats.badges.some(b => b.id === tierBadgeId)) {
      const badge: DailyBadge = { ...DAILY_BADGES[tierBadgeId], unlockedAt: Date.now() };
      stats.badges.push(badge);
      newBadges.push(badge);
    }
  }

  // Legendary badge (checked on every qualifying submission)
  if (stats.totalXP + xpEarned >= 10000 && !stats.badges.some(b => b.id === 'legendary')) {
    const badge: DailyBadge = { ...DAILY_BADGES['legendary'], unlockedAt: Date.now() };
    stats.badges.push(badge);
    newBadges.push(badge);
  }

  // Rank-based badges: checked on EVERY submission
  if (playerRank === 1 && !stats.badges.some(b => b.id === 'champion')) {
    const badge: DailyBadge = { ...DAILY_BADGES['champion'], unlockedAt: Date.now() };
    stats.badges.push(badge);
    newBadges.push(badge);
  }
  if (playerRank <= 3 && !stats.badges.some(b => b.id === 'top-3')) {
    const badge: DailyBadge = { ...DAILY_BADGES['top-3'], unlockedAt: Date.now() };
    stats.badges.push(badge);
    newBadges.push(badge);
  }

  // Persist slot progress on the entry + stats
  const playerEntry = challenge.entries.find(e => e.playerId === player.id);
  if (playerEntry) {
    playerEntry.slotsCompletedToday = slotProgress.completedSlots.length;
    const tier = getDailyBadgeTierToday(player.id);
    playerEntry.dailyBadge = tier === 'none' ? undefined : tier;
  }

  stats.totalXP += xpEarned;
  saveDailyChallenge(challenge);
  savePlayerDailyStats(stats, player.id);
  savePlayerDailySlotProgress(slotProgress, player.id);

  // Legacy shared completion flag
  setJson(DAILY_CHALLENGE_KEY, {
    date: today,
    completed: Object.values(slotProgress.metBySlot).some(m => m.length > 0),
    streak: stats.currentStreak,
  });

  // Best result for today (kept for the best-attempt box; tagged with the slot)
  const existingBest = getPlayerBestResult(player.id);
  const mergedMet = Array.from(new Set([
    ...(existingBest?.metDifficulties ?? []),
    ...evaluation.met,
  ]));
  const betterBest = !existingBest || (() => {
    const prev = getBestMetric(existingBest, slotType);
    return typeDef.direction === 'min' ? evaluation.metric < prev : evaluation.metric > prev;
  })();
  if (betterBest) {
    savePlayerBestResult(player.id, {
      playerId: player.id,
      score: result.score,
      accuracy: result.accuracy,
      combo: result.combo,
      perfectNotes: result.perfectNotesCount ?? 0,
      goldenNotes: result.goldenNotesCount ?? 0,
      notesHit: result.notesHit ?? 0,
      notesMissed: result.notesMissed ?? 0,
      tickAccuracy: result.tickAccuracy,
      completedAt: Date.now(),
      targetMet: mergedMet.length > 0,
      difficulty,
      metDifficulties: mergedMet,
      slot,
    });
  } else if (mergedMet.length > (existingBest?.metDifficulties?.length ?? 0)) {
    savePlayerBestResult(player.id, {
      ...(existingBest as PlayerBestResult),
      targetMet: true,
      metDifficulties: mergedMet,
    });
  }

  return { challenge, slot, slotType, stats, xpEarned, newBadges, rank: playerRank, targetMet, metDifficulties: mergedMet, slotCompleted };
}

// ---------------------------------------------------------------------------
// (#1) Best-result metric helper
// ---------------------------------------------------------------------------

/** Extract the challenge-type metric from a PlayerBestResult for comparison. */
function getBestMetric(best: PlayerBestResult, type: DailyChallengeData['type']): number {
  switch (getDailyType(type).metricKey) {
    case 'accuracy': return best.accuracy;
    case 'tickAccuracy': return best.tickAccuracy ?? best.accuracy;
    case 'maxCombo': return best.combo;
    case 'perfectNotesCount': return best.perfectNotes;
    case 'goldenNotesCount': return best.goldenNotes ?? 0;
    case 'notesHit': return best.notesHit ?? 0;
    case 'notesMissed': return best.notesMissed ?? 0;
    default: return best.score;
  }
}

/** Public variant of {@link getBestMetric} for UI rendering (best-attempt box). */
export function getBestResultMetric(best: PlayerBestResult, type: string): number {
  return getBestMetric(best, type as DailyChallengeType);
}

/** Adapt a leaderboard entry to the DailyResultMetrics shape (old entries default to 0). */
function entryToMetrics(entry: DailyChallengeEntry): DailyResultMetrics {
  return {
    score: entry.score,
    accuracy: entry.accuracy,
    tickAccuracy: entry.tickAccuracy,
    combo: entry.combo,
    perfectNotesCount: entry.perfectNotesCount,
    goldenNotesCount: entry.goldenNotesCount,
    notesHit: entry.notesHit,
    notesMissed: entry.notesMissed,
  };
}

// ---------------------------------------------------------------------------
// (#6) Co-op Challenge Submission — slot-aware
// ---------------------------------------------------------------------------

/**
 * Submit a co-op (2-player) challenge result for a daily slot.
 *
 * The co-op result uses the AVERAGE of both players' metrics.
 * XP is awarded to both players; slot progress is recorded for both.
 */
export function submitCoopChallengeResult(
  players: Array<{ id: string; name: string; avatar?: string; color: string }>,
  results: Array<DailyResultMetrics>,
  options?: { difficulty?: DailyDifficulty; level?: number; slot?: number },
): { challenge: DailyChallengeData; slot: number; slotType: string; xpEarned: number; newBadges: DailyBadge[]; targetMet: boolean; metDifficulties: DailyDifficulty[]; slotCompleted: boolean } {
  if (players.length < 2 || results.length < 2) {
    throw new Error('Co-op requires at least 2 players and 2 results');
  }

  const difficulty: DailyDifficulty = options?.difficulty ?? 'normal';
  const level = options?.level;
  const slots = getDailySlots();
  const slot = Math.min(Math.max(0, options?.slot ?? 0), slots.length - 1);
  const slotType = slots[slot].type;
  const typeDef = getDailyType(slotType);
  const challenge = getDailyChallenge();
  const today = todayISO();
  const newBadges: DailyBadge[] = [];
  const difficultyMultiplier = getDailyDifficultyMultiplier(difficulty);

  // Average all players' metrics
  const avgScore = results.reduce((s, r) => s + r.score, 0) / results.length;
  const avgAccuracy = results.reduce((s, r) => s + r.accuracy, 0) / results.length;
  const avgCombo = results.reduce((s, r) => s + r.combo, 0) / results.length;
  const avgPerfectNotes = results.reduce((s, r) => s + (r.perfectNotesCount ?? 0), 0) / results.length;
  const avgGoldenNotes = results.reduce((s, r) => s + (r.goldenNotesCount ?? 0), 0) / results.length;
  const avgNotesHit = results.reduce((s, r) => s + (r.notesHit ?? 0), 0) / results.length;
  const avgNotesMissed = results.reduce((s, r) => s + (r.notesMissed ?? 0), 0) / results.length;
  const avgTickAccuracy = results.some(r => r.tickAccuracy !== undefined)
    ? results.reduce((s, r) => s + (r.tickAccuracy ?? r.accuracy), 0) / results.length
    : undefined;
  const coopSong = results[0].song;
  const appLanguage = results[0].appLanguage;
  const categoryMatch = results[0].categoryMatch;

  const avgMetrics: DailyResultMetrics = {
    score: avgScore,
    accuracy: avgAccuracy,
    tickAccuracy: avgTickAccuracy,
    combo: avgCombo,
    perfectNotesCount: avgPerfectNotes,
    goldenNotesCount: avgGoldenNotes,
    notesHit: avgNotesHit,
    notesMissed: avgNotesMissed,
    song: coopSong,
    appLanguage,
    categoryMatch,
  };

  // Evaluate the averaged attempt
  const evaluation = evaluateDailyAttempt(slotType, avgMetrics, level);
  const targetMet = evaluation.met.includes(difficulty);

  // Add/update entries for each player
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const existing = challenge.entries.find(e => e.playerId === p.id);
    if (existing) {
      const better = typeDef.direction === 'min'
        ? evaluation.metric < extractDailyMetric(slotType, entryToMetrics(existing))
        : evaluation.metric > extractDailyMetric(slotType, entryToMetrics(existing));
      if (better) {
        existing.score = avgScore;
        existing.accuracy = avgAccuracy;
        existing.combo = avgCombo;
        existing.perfectNotesCount = avgPerfectNotes;
        existing.goldenNotesCount = avgGoldenNotes;
        existing.notesHit = avgNotesHit;
        existing.notesMissed = avgNotesMissed;
        existing.tickAccuracy = avgTickAccuracy;
        existing.difficulty = difficulty;
        existing.completedAt = Date.now();
      }
    } else {
      challenge.entries.push({
        playerId: p.id,
        playerName: p.name,
        playerAvatar: p.avatar,
        playerColor: p.color,
        score: avgScore,
        accuracy: avgAccuracy,
        combo: avgCombo,
        perfectNotesCount: avgPerfectNotes,
        goldenNotesCount: avgGoldenNotes,
        notesHit: avgNotesHit,
        notesMissed: avgNotesMissed,
        tickAccuracy: avgTickAccuracy,
        difficulty,
        completedAt: Date.now(),
        rank: 0,
      });
      challenge.totalParticipants++;
    }
  }

  // Sort entries (slots today desc, then metric)
  challenge.entries.sort((a, b) => {
    const slotDiff = (b.slotsCompletedToday ?? 0) - (a.slotsCompletedToday ?? 0);
    if (slotDiff !== 0) return slotDiff;
    const mA = extractDailyMetric(challenge.type, entryToMetrics(a));
    const mB = extractDailyMetric(challenge.type, entryToMetrics(b));
    const diff = typeDef.direction === 'min' ? mA - mB : mB - mA;
    if (diff !== 0) return diff;
    return a.playerId.localeCompare(b.playerId);
  });
  challenge.entries.forEach((entry, index) => { entry.rank = index + 1; });
  const bestRank = Math.min(
    ...players.map(p => challenge.entries.find(e => e.playerId === p.id)?.rank ?? Infinity),
  );

  let xpEarned = 0;
  let anySlotCompleted = false;

  for (const p of players) {
    const stats = getPlayerDailyStats(p.id);
    const slotProgress = getPlayerDailySlotProgress(p.id);
    const alreadyCompleted = slotProgress.completedSlots.includes(slot);
    const slotCompleted = targetMet && !alreadyCompleted;
    if (slotCompleted) {
      slotProgress.completedSlots.push(slot);
      anySlotCompleted = true;
    }
    const prevMet = slotProgress.metBySlot[String(slot)] ?? [];
    slotProgress.metBySlot[String(slot)] = Array.from(new Set([...prevMet, ...evaluation.met]));

    if (bestRank === 1 && !stats.badges.some(b => b.id === 'champion')) {
      const badge: DailyBadge = { ...DAILY_BADGES['champion'], unlockedAt: Date.now() };
      stats.badges.push(badge);
      if (p === players[0]) newBadges.push(badge);
    }
    if (bestRank <= 3 && !stats.badges.some(b => b.id === 'top-3')) {
      const badge: DailyBadge = { ...DAILY_BADGES['top-3'], unlockedAt: Date.now() };
      stats.badges.push(badge);
      if (p === players[0]) newBadges.push(badge);
    }

    let playerXP = 0;
    if (slotCompleted) {
      playerXP = slot === 0
        ? Math.round(XP_REWARDS.CHALLENGE_COMPLETE * difficultyMultiplier)
        : Math.round(DAILY_SLOT_XP_BONUS[Math.min(slot - 1, DAILY_SLOT_XP_BONUS.length - 1)] * difficultyMultiplier);

      if (stats.lastCompletedDate !== today) {
        const streak = advanceStreak(stats, playerXP);
        playerXP = Math.max(0, playerXP + streak.xpAdjustment + streak.streakBonusXP);
        stats.lastCompletedDate = today;

        const coopNow = new Date();
        const coopWeekStartISO = getMondayISO(coopNow);
        if (stats.lastWeekStart !== coopWeekStartISO) {
          stats.weeklyProgress = [0, 0, 0, 0, 0, 0, 0];
          stats.lastWeekStart = coopWeekStartISO;
        }
        stats.weeklyProgress[getMondayIndex(coopNow)] = 1;

        updateQuestProgress('dailyCompleted', 1, p.id);
      }
      stats.totalCompleted++;

      // Daily tier badges
      const tier = slotProgress.completedSlots.length >= 5 ? 'gold'
        : slotProgress.completedSlots.length >= 3 ? 'silver'
        : slotProgress.completedSlots.length >= 1 ? 'bronze' : 'none';
      const tierBadgeId = tier === 'gold' ? 'daily-gold' : tier === 'silver' ? 'daily-silver' : tier === 'bronze' ? 'daily-bronze' : null;
      if (tierBadgeId && !stats.badges.some(b => b.id === tierBadgeId)) {
        const badge: DailyBadge = { ...DAILY_BADGES[tierBadgeId], unlockedAt: Date.now() };
        stats.badges.push(badge);
        if (p === players[0]) newBadges.push(badge);
      }
    }

    stats.totalXP += playerXP;
    if (p === players[0]) xpEarned = playerXP;

    const playerEntry = challenge.entries.find(e => e.playerId === p.id);
    if (playerEntry) {
      playerEntry.slotsCompletedToday = slotProgress.completedSlots.length;
      const tier = slotProgress.completedSlots.length >= 5 ? 'gold'
        : slotProgress.completedSlots.length >= 3 ? 'silver'
        : slotProgress.completedSlots.length >= 1 ? 'bronze' : 'none';
      playerEntry.dailyBadge = tier === 'none' ? undefined : tier;
    }

    savePlayerDailyStats(stats, p.id);
    savePlayerDailySlotProgress(slotProgress, p.id);

    // Best result per player
    const existingBest = getPlayerBestResult(p.id);
    const mergedMet = Array.from(new Set([
      ...(existingBest?.metDifficulties ?? []),
      ...evaluation.met,
    ]));
    const better = !existingBest || (() => {
      const prev = getBestMetric(existingBest, slotType);
      return typeDef.direction === 'min' ? evaluation.metric < prev : evaluation.metric > prev;
    })();
    if (better) {
      savePlayerBestResult(p.id, {
        playerId: p.id,
        score: avgScore,
        accuracy: avgAccuracy,
        combo: avgCombo,
        perfectNotes: avgPerfectNotes,
        goldenNotes: avgGoldenNotes,
        notesHit: avgNotesHit,
        notesMissed: avgNotesMissed,
        tickAccuracy: avgTickAccuracy,
        completedAt: Date.now(),
        targetMet: mergedMet.length > 0,
        difficulty,
        metDifficulties: mergedMet,
        slot,
      });
    } else if (mergedMet.length > (existingBest?.metDifficulties?.length ?? 0)) {
      savePlayerBestResult(p.id, {
        ...(existingBest as PlayerBestResult),
        targetMet: true,
        metDifficulties: mergedMet,
      });
    }
  }

  if (targetMet && xpEarned === 0) xpEarned = Math.round(XP_REWARDS.CHALLENGE_COMPLETE * difficultyMultiplier);

  saveDailyChallenge(challenge);

  if (evaluation.met.length > 0) {
    setJson(DAILY_CHALLENGE_KEY, {
      date: today,
      completed: true,
      streak: getPlayerDailyStats(players[0].id).currentStreak,
    });
  }

  // R81: record both players with the team metric (the coop board ranks the
  // team average — the boxes follow that semantics) + slotType for the hook.
  for (const p of players) {
    recordDailySlotScore(p, slot, slotType, difficulty, evaluation.metric);
  }
  return { challenge, slot, slotType, xpEarned, newBadges, targetMet, metDifficulties: evaluation.met, slotCompleted: anySlotCompleted };
}

// ---------------------------------------------------------------------------
// Utility functions
// ---------------------------------------------------------------------------

/** Check if the daily challenge has been completed today (per player when a playerId is given). */
export function isChallengeCompletedToday(playerId?: string, difficulty?: DailyDifficulty): boolean {
  if (playerId) {
    // Slot-aware: any daily slot completed today (at the given difficulty when provided)
    const progress = getPlayerDailySlotProgress(playerId);
    if (progress.completedSlots.length > 0) {
      if (!difficulty) return true;
      return Object.values(progress.metBySlot).some(m => m.includes(difficulty));
    }
    // Legacy fallback: today's best result
    const best = getPlayerBestResult(playerId);
    if (best) {
      if (difficulty) return best.metDifficulties?.includes(difficulty) ?? false;
      return (best.metDifficulties?.length ?? 0) > 0 || best.targetMet;
    }
  }
  // Legacy shared flag (also the fallback for pre-per-player data)
  const stored = getItem(DAILY_CHALLENGE_KEY);
  if (stored) {
    try {
      const data = JSON.parse(stored);
      return data.date === todayISO() && data.completed;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[daily-challenge]: failed to parse challenge completion data', error);
      return false;
    }
  }
  return false;
}

/** All difficulty levels the player has met today across ALL slots (for the ✓ chips in the UI). */
export function getCompletedDifficultiesToday(playerId?: string): DailyDifficulty[] {
  if (!playerId) return [];
  const progress = getPlayerDailySlotProgress(playerId);
  const fromSlots = Object.values(progress.metBySlot).flat();
  if (fromSlots.length > 0) {
    return Array.from(new Set(fromSlots)).filter(d => DAILY_DIFFICULTIES.some(x => x.id === d));
  }
  // Legacy fallback: today's best result
  const best = getPlayerBestResult(playerId);
  if (!best || !best.metDifficulties) {
    // Legacy entries: a stored targetMet counts as 'normal' met
    return best?.targetMet ? ['normal'] : [];
  }
  return best.metDifficulties.filter(d => DAILY_DIFFICULTIES.some(x => x.id === d));
}

/** All difficulty levels met for a SPECIFIC daily slot today (empty when not met). */
export function getSlotMetDifficulties(playerId: string | undefined, slot: number): DailyDifficulty[] {
  if (!playerId) return [];
  const progress = getPlayerDailySlotProgress(playerId);
  return (progress.metBySlot[String(slot)] ?? []).filter(d => DAILY_DIFFICULTIES.some(x => x.id === d));
}

/**
 * Get XP level info — delegates to the unified rank system from player-progression.ts.
 * This ensures the daily challenge display shows the same rank/title as the
 * player's profile progression screen.
 */
export function getXPLevel(xp: number): { level: number; title: string; progress: number; nextLevel: number } {
  const rank = getRankForXP(xp);
  const rankXP = rank.maxXP - rank.minXP;
  const progress = rankXP === Infinity
    ? 100
    : Math.min(100, Math.max(0, ((xp - rank.minXP) / rankXP) * 100));

  return {
    level: xp,            // Raw XP — kept for backward compatibility (not displayed in UI)
    title: rank.name,
    progress,
    nextLevel: rank.maxXP === Infinity ? xp : rank.maxXP,
  };
}

/** Get formatted time until the daily challenge resets (midnight). */
export function getTimeUntilReset(): { hours: number; minutes: number; seconds: number } {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);

  const diff = Math.max(0, tomorrow.getTime() - now.getTime());

  return {
    hours: Math.floor(diff / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}
