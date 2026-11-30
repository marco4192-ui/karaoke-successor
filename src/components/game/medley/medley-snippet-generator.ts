/**
 * Medley Snippet Generator (PTM/CPTM-Medley + Medley Contest)
 *
 * Generates random MedleySong snippets with optional genre/language filtering.
 *
 * User spec (2025 revision):
 * 1. Snippets are ALWAYS `snippetDurationSec` long (30 s in party modes) —
 *    #MEDLEYENDBEAT no longer overrides the duration.
 * 2. Start = #MEDLEYSTARTBEAT (beat → ms via BPM/GAP) when defined, else
 *    3 s BEFORE THE FIRST VOCAL NOTE (GAP anchor when lyrics are
 *    unavailable). The old density/chorus positioning was removed.
 * 3. When lyrics are available the snippet END snaps to a phrase boundary
 *    (lyric-line end) near the target end — the player handoff must never
 *    cut a word. Strophe-sized gaps (≥ max(1.5 s, 2× median line gap)) are
 *    preferred over plain line ends; the #MEDLEYENDBEAT position wins when
 *    it lies inside the snap window. Only when NO boundary is near enough
 *    does the snippet keep the exact target length.
 *
 * Deduplication logic (Feature #3):
 * When the library has fewer unique songs than the requested snippet count,
 * we use all unique songs first, then allow repeats. Repeats are spaced
 * as far apart as possible by round-robin cycling through the candidate pool.
 *
 * Song order: Fisher-Yates shuffle (pickSongsWithDedup) — same algorithm the
 * PTM/CPTM player schedule uses for the singing order.
 */

import type { Song, LyricLine } from '@/types/game';
import { getLanguageFilterEntries } from '@/lib/game/language-filter';
import type { MedleySong } from './medley-types';

/** ms per beat for UltraStar timing */
const beatDurationMs = (bpm: number) => 15000 / bpm;

// ===================== PHRASE SNAPPING =====================

/** The transition may land up to 3.5 s before/after the exact target end —
 *  a barely noticeable duration change that buys a clean, mid-word-free
 *  handoff („der perfekte Übergang ist wichtiger"). */
const PHRASE_SNAP_BEFORE_MS = 3500;
const PHRASE_SNAP_AFTER_MS = 3500;
/** A line gap of at least this size (or 2× the median gap) marks a strophe boundary. */
const STROPHE_GAP_MIN_MS = 1500;
/** Strophe boundaries get their distance to the target discounted by this factor. */
const STROPHE_DISCOUNT = 0.4;

interface PhraseCandidate {
  time: number;
  gapAfter: number;
}

/** Collect lyric-line ends (with the pause that follows each line) as
 *  transition candidates. */
function collectLineEnds(lyrics: LyricLine[]): PhraseCandidate[] {
  const ends: PhraseCandidate[] = [];
  for (let i = 0; i < lyrics.length; i++) {
    const gapAfter = i < lyrics.length - 1
      ? Math.max(0, lyrics[i + 1].startTime - lyrics[i].endTime)
      : 0;
    ends.push({ time: lyrics[i].endTime, gapAfter });
  }
  return ends;
}

/**
 * Snap a snippet end to a phrase boundary (lyric-line end) near `targetEnd`.
 *
 * Priority:
 *  1. `preferredEnd` (e.g. the #MEDLEYENDBEAT position) when inside the window
 *  2. strophe-gap line ends (distance × STROPHE_DISCOUNT)
 *  3. any line end (nearest wins)
 *  4. exact `targetEnd` when no candidate is near enough
 */
export function snapSnippetEndToPhrase(
  lyrics: LyricLine[],
  startTime: number,
  targetEnd: number,
  maxEnd: number,
  preferredEnd?: number,
): number {
  if (!lyrics || lyrics.length === 0) return Math.round(Math.min(targetEnd, maxEnd));

  const ends = collectLineEnds(lyrics);
  const windowStart = targetEnd - PHRASE_SNAP_BEFORE_MS;
  const windowEnd = targetEnd + PHRASE_SNAP_AFTER_MS;
  // Never snap so close to the snippet start that it becomes unplayable.
  const snippetMs = Math.max(0, targetEnd - startTime);
  const minEnd = startTime + Math.max(5000, snippetMs * 0.5);

  // Strophe threshold: 2× the median line gap, at least 1.5 s.
  const gaps = ends.slice(0, -1).map(e => e.gapAfter).sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 0;
  const stropheThreshold = Math.max(STROPHE_GAP_MIN_MS, medianGap * 2);

  // 1) Author-defined end (#MEDLEYENDBEAT) wins when inside the window.
  if (
    typeof preferredEnd === 'number' &&
    preferredEnd >= Math.max(minEnd, windowStart) &&
    preferredEnd <= windowEnd &&
    preferredEnd <= maxEnd
  ) {
    return Math.round(preferredEnd);
  }

  let bestTime: number | null = null;
  let bestScore = Infinity;
  for (const end of ends) {
    if (end.time < minEnd || end.time < windowStart || end.time > windowEnd) continue;
    if (end.time > maxEnd) continue;
    const dist = Math.abs(end.time - targetEnd);
    const isStrophe = end.gapAfter >= stropheThreshold;
    const score = isStrophe ? dist * STROPHE_DISCOUNT : dist;
    if (score < bestScore) {
      bestScore = score;
      bestTime = end.time;
    }
  }

  return Math.round(bestTime ?? Math.min(targetEnd, maxEnd));
}

// ===================== MAIN GENERATOR =====================

/**
 * Pick songs from candidates, handling deduplication when library is small.
 * Fisher-Yates shuffle of the candidate pool determines the order.
 */
function pickSongsWithDedup(candidates: Song[], count: number): Song[] {
  if (candidates.length === 0) return [];

  // Fisher-Yates shuffle
  const shuffled = [...candidates];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  if (shuffled.length >= count) {
    return shuffled.slice(0, count);
  }

  // Not enough unique songs — use all, then repeat with max spacing
  const result: Song[] = [...shuffled];
  const useCount = new Map<string, number>();
  for (const s of shuffled) useCount.set(s.id, 1);

  while (result.length < count) {
    // Pick the song that has been used the LEAST (round-robin spacing)
    let bestSong = shuffled[0];
    let bestUsage = Infinity;
    for (const s of shuffled) {
      const usage = useCount.get(s.id) || 0;
      if (usage < bestUsage) {
        bestUsage = usage;
        bestSong = s;
      }
    }
    result.push(bestSong);
    useCount.set(bestSong.id, (useCount.get(bestSong.id) || 0) + 1);
  }

  return result;
}

/**
 * Generate N random medley songs from the library.
 * Filters by genre/language if provided. Songs must be longer than snippetDuration.
 */
export function generateMedleySnippets(
  allSongs: Song[],
  count: number,
  snippetDurationSec: number,
  genre?: string,
  language?: string,
): MedleySong[] {
  const snippetMs = snippetDurationSec * 1000;

  // Filter songs
  let candidates = allSongs.filter(s => s.duration > snippetMs);
  if (genre && genre !== 'all') {
    candidates = candidates.filter(s => s.genre?.toLowerCase().includes(genre.toLowerCase()));
  }
  if (language && language !== 'all') {
    candidates = candidates.filter(s => s.language === language);
  }

  // Deduplication-aware selection (Feature #3)
  const selected = pickSongsWithDedup(candidates, count);

  return selected.map(song => {
    const hasStartBeat = song.medleyStartBeat !== undefined && song.bpm > 0;

    // Start: #MEDLEYSTARTBEAT wins, otherwise 3 s before the first vocal
    // note (GAP anchor without lyrics).
    const startTime = hasStartBeat
      ? Math.max(0, (song.gap || 0) + (song.medleyStartBeat as number) * beatDurationMs(song.bpm))
      : vocalAnchoredStart(song);

    // End: ALWAYS snippetMs from the start (clamped to the song end) —
    // then snapped to a phrase boundary when lyrics are available. The
    // #MEDLEYENDBEAT position is only used as the preferred snap target.
    const targetEnd = Math.min(startTime + snippetMs, song.duration);
    const medleyEnd = song.medleyEndBeat !== undefined && song.bpm > 0
      ? (song.gap || 0) + song.medleyEndBeat * beatDurationMs(song.bpm)
      : undefined;
    const endTime = song.lyrics && song.lyrics.length > 0
      ? snapSnippetEndToPhrase(song.lyrics, startTime, targetEnd, song.duration, medleyEnd)
      : targetEnd;

    return {
      song,
      startTime,
      endTime,
      duration: Math.max(1000, endTime - startTime),
    };
  });
}

/** Start ~3 s before the first vocal note — lyrics' first note when
 *  available, GAP otherwise. */
export function vocalAnchoredStart(song: Song): number {
  const firstNote = song.lyrics?.[0]?.notes?.[0]?.startTime;
  const anchor = typeof firstNote === 'number' && firstNote > 0
    ? firstNote
    : (song.gap || 0);
  return Math.max(0, anchor - 3000);
}

/**
 * Vorbereitung eines Medley-Snippets für den Spielstart — PTM/CPTM-Medley
 * UND Medley Contest nutzen gemeinsam diesen Helper:
 *
 *  1. Medien-URLs wiederherstellen (Tauri file://, IndexedDB)
 *  2. Lyrics nachladen, falls im Song-Summary noch nicht vorhanden
 *  3. Vocal-Anker nachschärfen: stand der Start zu weit vor der ersten
 *     Note (> 3,5 s Instrumental) oder traf die Range gar keine Note,
 *     startet das Snippet neu verankert 3 s vor der ersten Note.
 *     #MEDLEYSTARTBEat-Snippets behalten ihre tag-basierte Position.
 *  4. Snippet-Ende an die nächste Phrasengrenze (Zeilenende) schnappen,
 *     damit der Spielerwechsel nie mitten in einem Wort landet.
 *
 * Der Helper ist idempotent: ist das Snippet bereits korrekt positioniert
 * (Generator hatte Lyrics), ändern sich die Zeiten nicht.
 */
export async function prepareMedleySnippet<
  T extends { song: Song; startTime: number; endTime: number; duration: number },
>(snippet: T, snippetDurationSec: number): Promise<T> {
  try {
    const { ensureSongUrls } = await import('@/lib/game/song-url-restore');
    let prepared = await ensureSongUrls(snippet.song);

    // 2) Lyrics nachladen
    if (!prepared.lyrics || prepared.lyrics.length === 0) {
      try {
        const { loadSongLyrics } = await import('@/lib/game/song-lyrics-loader');
        const lyrics = await loadSongLyrics(prepared);
        if (lyrics.length > 0) {
          prepared = { ...prepared, lyrics };
        }
      } catch { /* non-critical */ }
    }

    const hasLyrics = (prepared.lyrics?.length ?? 0) > 0;
    const lyrics = hasLyrics ? prepared.lyrics as LyricLine[] : null;
    const firstNote = lyrics?.[0]?.notes?.[0]?.startTime;
    const hasNotes = lyrics !== null && typeof firstNote === 'number';

    let startTime = snippet.startTime;
    let endTime = snippet.endTime;

    if (hasNotes && lyrics && snippet.song.medleyStartBeat === undefined) {
      const hasOverlap = lyrics.some(line =>
        line.notes.some(n =>
          n.startTime < endTime && (n.startTime + n.duration) > startTime,
        ),
      );
      // 3) Vocal-Anker: keine Note in der Range ODER > 3,5 s Instrumental
      //    vor der ersten Note → Start neu verankern.
      if ((!hasOverlap || firstNote > startTime + 3500) && typeof firstNote === 'number') {
        startTime = Math.max(0, firstNote - 3000);
      }
    }

    // 4) Ende: Ziellänge ab dem (ggf. verschobenen) Start, am Songende
    //    geklemmt, dann an die Phrasengrenze schnappen.
    const snippetMs = snippetDurationSec * 1000;
    const rawEnd = Math.min(startTime + snippetMs, prepared.duration || endTime);
    endTime = hasNotes && lyrics
      ? snapSnippetEndToPhrase(lyrics, startTime, rawEnd, rawEnd)
      : rawEnd;

    return {
      ...snippet,
      song: prepared,
      startTime,
      endTime,
      duration: Math.max(1000, endTime - startTime),
    };
  } catch {
    return snippet;
  }
}

/**
 * Extract available genres/languages from song library for filter dropdowns.
 */
export function getAvailableGenres(songs: Song[]): string[] {
  const genres = new Set<string>();
  for (const s of songs) {
    if (s.genre) genres.add(s.genre);
  }
  return ['all', ...Array.from(genres).sort()];
}

export function getAvailableLanguages(songs: Song[]): string[] {
  // Shared language-filter rules: multilingual songs appear under EVERY
  // language (never as a combined entry); languages with < 5 songs collapse
  // into "Others". See lib/game/language-filter.ts.
  return getLanguageFilterEntries(songs, true);
}
