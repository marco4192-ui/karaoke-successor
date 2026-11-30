// PTM segment generation — shared utility for Pass the Mic game mode.
// When lyrics are available, segments are score-based (equal points per segment).
// Segment count follows the user rule: ≤ 4 players → TWO snippets each,
// > 4 players → ONE each (guarded by a ~10 s minimum of music per segment).
// When lyrics are unavailable, falls back to equal time-based segments.
// Break points are placed at LINE ENDS; strophe-sized gaps (≥ 2× the median
// line gap) take PRIORITY over the nearest score match — the perfect
// transition (never mid-word) beats exactly equal note counts.

import type { LyricLine, Note } from '@/types/game';
import type { PassTheMicSegment } from '@/components/game/ptm-types';

// ───────────────────────────────────────────────────────────
// Public API
// ───────────────────────────────────────────────────────────

/** User rule: ≤ 4 players sing TWO snippets each, > 4 players ONE each.
 *  Guarded so no segment shrinks below ~10 s of music. */
export function derivePartySegmentCount(durationMs: number, playerCount: number): number {
  const desired = playerCount <= 4 ? playerCount * 2 : playerCount;
  const maxByDuration = Math.max(1, Math.floor(durationMs / 10_000));
  return Math.max(1, Math.min(desired, maxByDuration));
}

export function generatePtmSegments(
  songDurationMs: number,
  playerCount: number,
  _settingsSegmentDuration?: number,
  lyrics?: LyricLine[],
): PassTheMicSegment[] {
  // Exclude very short songs (< 60s) — not enough for meaningful gameplay
  if (songDurationMs < 60000) {
    return [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
  }

  // When lyrics with notes are available, use score-based segmentation
  if (lyrics && lyrics.length > 0) {
    const notes = lyrics.flatMap(line => line.notes);
    if (notes.length > 0) {
      return generateScoreBasedSegments(songDurationMs, playerCount, lyrics, notes);
    }
  }

  // Fallback: time-based segmentation (original logic)
  return generateTimeBasedSegments(songDurationMs, playerCount);
}

// ───────────────────────────────────────────────────────────
// Score-based segmentation
// ───────────────────────────────────────────────────────────

/**
 * Build segments where each segment has approximately equal scoring potential.
 * Break points are placed at natural line gaps (between lyric lines).
 * Segment count follows the player rule (≤ 4 → 2 each, > 4 → 1 each).
 */
function generateScoreBasedSegments(
  songDurationMs: number,
  playerCount: number,
  lyrics: LyricLine[],
  notes: Note[],
): PassTheMicSegment[] {
  // Find the actual singing range (first note start to last note end)
  let firstNoteTime = Infinity;
  let lastNoteEnd = 0;
  for (const note of notes) {
    if (note.startTime < firstNoteTime) firstNoteTime = note.startTime;
    const noteEnd = note.startTime + (note.duration || 0);
    if (noteEnd > lastNoteEnd) lastNoteEnd = noteEnd;
  }

  const singingDurationMs = lastNoteEnd - firstNoteTime;
  // If less than 30s of actual singing, use a single segment
  if (singingDurationMs < 30000) {
    return [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
  }

  // Segment count per player rule (≤ 4 players → 2 each, > 4 → 1 each),
  // guarded against squeezing segments below ~10 s of singing.
  const segCount = derivePartySegmentCount(singingDurationMs, playerCount);

  if (segCount <= 1) {
    return [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
  }

  // Build cumulative score timeline at line boundaries
  const lineBreaks = buildScoreTimeline(lyrics, notes);

  if (lineBreaks.length < segCount) {
    // Not enough break points — fall back to time-based
    return generateTimeBasedSegments(songDurationMs, playerCount);
  }

  const totalScore = lineBreaks[lineBreaks.length - 1].cumulativeScore;
  if (totalScore <= 0) {
    return generateTimeBasedSegments(songDurationMs, playerCount);
  }

  const targetScorePerSegment = totalScore / segCount;

  // Pick break points that are closest to the target cumulative score
  // Start 3 s before the first note (same lead-in rule as medley snippets)
  const adjustedStart = Math.max(0, firstNoteTime - 3000);
  const breakTimes: number[] = [Math.round(adjustedStart)];
  for (let seg = 1; seg < segCount; seg++) {
    const targetCumScore = seg * targetScorePerSegment;
    breakTimes.push(findBestBreakpoint(
      lineBreaks,
      targetCumScore,
      breakTimes[breakTimes.length - 1],
      // Strophe boundaries may deviate up to 35 % of a segment's score —
      // the perfect transition outranks exact equality.
      targetScorePerSegment * 0.35,
    ));
  }
  breakTimes.push(Math.min(Math.round(songDurationMs), Math.round(lastNoteEnd + 1000))); // End shortly after last note

  // Build segments from break times
  const segments: PassTheMicSegment[] = [];
  for (let i = 0; i < breakTimes.length - 1; i++) {
    const start = breakTimes[i];
    const end = breakTimes[i + 1];
    // Skip segments shorter than 5s (e.g., tiny tail at the end)
    if (end - start < 5000) {
      // Merge into previous segment
      if (segments.length > 0) {
        segments[segments.length - 1].endTime = end;
      }
      continue;
    }
    segments.push({ startTime: start, endTime: end, playerId: null });
  }

  return segments.length > 0
    ? segments
    : [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
}

/**
 * Build an array of candidate break points at the END of each lyric line.
 * Each entry records the time (ms) and the cumulative score up to that point.
 *
 * Scoring model: each note represents one scoring opportunity.
 * Golden notes are worth 5× a normal note because they award more points per tick.
 * Longer notes do NOT get extra weight — the goal is equal NOTES per segment,
 * so every player gets roughly the same number of singing opportunities.
 */
function buildScoreTimeline(
  lyrics: LyricLine[],
  notes: Note[],
): Array<{ time: number; cumulativeScore: number; gapAfter: number }> {
  const GOLDEN_WEIGHT = 5;
  const NORMAL_WEIGHT = 1;

  // Build note score map for quick lookup by ID
  const noteScoreMap = new Map<string, number>();
  for (const note of notes) {
    const weight = note.isGolden ? GOLDEN_WEIGHT : NORMAL_WEIGHT;
    noteScoreMap.set(note.id, weight);
  }

  const timeline: Array<{ time: number; cumulativeScore: number; gapAfter: number }> = [];
  let cumulative = 0;

  for (let i = 0; i < lyrics.length; i++) {
    const line = lyrics[i];
    // Add score for all notes in this line
    for (const note of line.notes) {
      cumulative += noteScoreMap.get(note.id) ?? 0;
    }

    // Calculate gap after this line (to the start of the next line, or song end)
    const gapAfter = i < lyrics.length - 1
      ? Math.max(0, lyrics[i + 1].startTime - line.endTime)
      : 0; // Last line has no gap (song ends)

    timeline.push({
      time: Math.round(line.endTime),
      cumulativeScore: cumulative,
      gapAfter,
    });
  }

  return timeline;
}

/**
 * Find the line break for a segment boundary.
 *
 * Priority (user rule — „der perfekte Übergang ist wichtiger"):
 *  1. A STROPHE boundary (line end followed by a gap ≥ 2× the median line
 *     gap, min 1.2 s) within the allowed score deviation window — among
 *     those, the one closest to the target score.
 *  2. Any line end closest to the target score (a line end always sits in
 *     a pause between phrases, so it never cuts a word).
 *
 * `maxScoreDeviation` bounds how far a strophe boundary may stray from the
 * equal-score target before equality wins again.
 */
function findBestBreakpoint(
  timeline: Array<{ time: number; cumulativeScore: number; gapAfter: number }>,
  targetScore: number,
  minTime: number,
  maxScoreDeviation: number,
): number {
  // Strophe-Erkennung: Median der Pausen zwischen Zeilen × 2 (mind. 1,2 s)
  const gaps = timeline.slice(0, -1).map(e => e.gapAfter).sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 0;
  const stropheThreshold = Math.max(1200, medianGap * 2);

  let bestStropheIdx = -1;
  let bestStropheDist = Infinity;
  let bestAnyIdx = -1;
  let bestAnyDist = Infinity;

  for (let i = 0; i < timeline.length; i++) {
    const entry = timeline[i];
    // Skip entries that are before or at the minimum time (no overlap)
    if (entry.time <= minTime) continue;

    const dist = Math.abs(entry.cumulativeScore - targetScore);
    if (dist < bestAnyDist) {
      bestAnyDist = dist;
      bestAnyIdx = i;
    }
    if (entry.gapAfter >= stropheThreshold && dist <= maxScoreDeviation && dist < bestStropheDist) {
      bestStropheDist = dist;
      bestStropheIdx = i;
    }
  }

  // 1) Strophe boundary within the deviation window wins
  if (bestStropheIdx >= 0) {
    return timeline[bestStropheIdx].time;
  }
  // 2) Nearest line end
  if (bestAnyIdx >= 0) {
    return timeline[bestAnyIdx].time;
  }

  // Safety: if no entry found after minTime, use the last timeline entry
  // but guarantee forward progress past minTime
  return Math.max(minTime + 1000, timeline[timeline.length - 1].time);
}

// ───────────────────────────────────────────────────────────
// Time-based segmentation (fallback)
// ───────────────────────────────────────────────────────────

function generateTimeBasedSegments(
  songDurationMs: number,
  playerCount: number,
): PassTheMicSegment[] {
  if (songDurationMs < 60000) {
    return [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
  }

  // Segment count per player rule (≤ 4 → 2 each, > 4 → 1 each); single
  // segment when that would squeeze slices below 12 s.
  const segCount = derivePartySegmentCount(songDurationMs, playerCount);
  const adjustedDurMs = songDurationMs / segCount;

  if (adjustedDurMs < 12000) {
    return [{ startTime: 0, endTime: Math.round(songDurationMs), playerId: null }];
  }

  const segments: PassTheMicSegment[] = [];
  for (let i = 0; i < segCount; i++) {
    segments.push({
      startTime: Math.round(i * adjustedDurMs),
      endTime: Math.round((i + 1) * adjustedDurMs),
      playerId: null,
    });
  }
  return segments;
}


