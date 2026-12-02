import type { Song } from '@/types/game';
import type { DailySongContext } from '@/lib/game/challenge-pools';
import type { DailyDifficulty, DailyTypeDefinition, WeeklyTypeDefinition } from '@/lib/game/daily-challenge';

/** Map a library Song to the category-evaluation context. */
export function songToContext(song: Song, playerCount = 1): DailySongContext {
  return {
    title: song.title,
    artist: song.artist,
    genre: song.genre,
    language: song.language,
    year: song.year,
    durationMs: song.duration,
    bpm: song.bpm,
    rating: song.rating,
    difficulty: song.difficulty,
    lastPlayed: song.lastPlayed,
    dateAdded: song.dateAdded,
    playerCount,
  };
}

/** Localized display name of a daily/weekly type (interpolates nameParams). */
export function typeName(def: DailyTypeDefinition | WeeklyTypeDefinition, t: (key: string) => string): string {
  let name = t(def.nameKey);
  if (def.nameParams) {
    for (const [key, value] of Object.entries(def.nameParams)) {
      name = name.replaceAll(`{${key}}`, value);
    }
  }
  return name;
}

/** Today's date as YYYY-MM-DD in LOCAL time — toISOString() would flip the
 *  day after 22:00 CET because it renders in UTC. */
export function localDateISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Format a metric value for display (percent types get one decimal + %).
 *  R85: `value` is coerced via Number() first — online daily entries can
 *  carry the metric as a STRING (server DECIMAL columns), and a raw
 *  `value.toFixed(1)` would crash the render. */
export function formatDailyValue(metricKey: string, value: number): string {
  const n = Number(value) || 0;
  if (metricKey === 'accuracy' || metricKey === 'tickAccuracy') {
    return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
  }
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

/** Localized label for a challenge-mode completion metric. R81: the old
 *  dailyChallengeScreen.*Label/points keys were removed from the locales —
 *  reuse the stable results/game namespaces instead (present in every
 *  locale, no dependency on the pending 14-locale follow-up). */
export function modeMetricLabel(metric: string, t: (key: string) => string): string {
  switch (metric) {
    case 'notesHit': return t('results.notesHit');
    case 'perfectNotes': return t('resultsScreen.perfectNotes');
    case 'goldenNotes': return t('resultsScreen.goldenNotes');
    case 'maxCombo': return t('results.bestCombo');
    case 'notesMissed': return t('results.notesMissed');
    default: return t('game.score');
  }
}

/** Difficulty chip styling per level */
export function difficultyChipClass(id: DailyDifficulty, active: boolean): string {
  const base = 'flex-1 min-w-[92px] sm:min-w-0 px-2.5 py-2 rounded-lg text-xs font-medium transition-all border flex items-center justify-center gap-1.5';
  if (!active) return `${base} bg-white/5 border-white/10 text-white/70 hover:bg-white/10`;
  switch (id) {
    case 'easy': return `${base} bg-green-500/20 border-green-500 text-green-300 ring-1 ring-green-400/50`;
    case 'normal': return `${base} bg-yellow-500/20 border-yellow-500 text-yellow-300 ring-1 ring-yellow-400/50`;
    case 'hard': return `${base} bg-orange-500/20 border-orange-500 text-orange-300 ring-1 ring-orange-400/50`;
    case 'very_hard': return `${base} bg-red-500/20 border-red-500 text-red-300 ring-1 ring-red-400/50`;
    case 'insane': return `${base} bg-fuchsia-500/20 border-fuchsia-500 text-fuchsia-300 ring-1 ring-fuchsia-400/50`;
  }
}

/** Badge tier chip styling */
export function tierChipClass(tier: 'bronze' | 'silver' | 'gold', reached: boolean): string {
  const base = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all';
  if (!reached) return `${base} bg-white/5 border-white/10 text-white/40`;
  switch (tier) {
    case 'bronze': return `${base} bg-amber-700/30 border-amber-600 text-amber-300 ring-1 ring-amber-500/50`;
    case 'silver': return `${base} bg-gray-400/20 border-gray-300 text-gray-100 ring-1 ring-gray-300/50`;
    case 'gold': return `${base} bg-yellow-500/20 border-yellow-400 text-yellow-200 ring-1 ring-yellow-400/60`;
  }
}

export const TIER_ICONS: Record<string, string> = { bronze: '🥉', silver: '🥈', gold: '🥇' };
export const TOP3_MEDALS = ['🥇', '🥈', '🥉'] as const;
export const TIER_LABEL_KEYS: Record<string, string> = {
  bronze: 'dailyChallengeScreen.tierBronze',
  silver: 'dailyChallengeScreen.tierSilver',
  gold: 'dailyChallengeScreen.tierGold',
};
