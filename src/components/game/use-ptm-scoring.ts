/**
 * Sub-hook: scoring RAF loop for Pass-the-Mic mode.
 * Evaluates pitch accuracy on each animation frame and updates player scores.
 *
 * PTM scoring: 2,000 points is the TOTAL budget each player can earn for
 * the WHOLE song — split evenly over the segments assigned to them. A
 * player singing 3 segments earns max ~667 per segment, a player singing
 * 2 segments max 1,000 — everyone tops out at exactly 2,000, so an extra
 * segment never means extra earning potential. The scoring metadata
 * (pointsPerTick) is computed from the notes within the current segment
 * only, scaled to that player's per-segment share of the budget.
 */
'use client';

import { useEffect, useRef, useCallback, useMemo } from 'react';
import { Song, PitchDetectionResult, Difficulty, Note, LyricLine } from '@/types/game';
import type { PtmPlayer, PtmSegment } from './ptm-types';
import { shouldSkipPitch, evaluateAndScoreTick, PARTY_MAX_POINTS_PER_PLAYER } from '@/lib/game/party-scoring';
import { calculateScoringMetadata, evaluateTick, type ScoringMetadata } from '@/lib/game/scoring';
import { DIFFICULTY_PITCH_CONFIGS, KARAOKE_DEFAULT_CONFIG } from '@/lib/audio/pitch-config';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';

/** Minimum interval (ms) between scoring evaluations to avoid excessive recalculation */
export const SCORING_THROTTLE_MS = 250;

// ── Visual note performance samples (note-hit display) ──────────────
// Same shape as the standard game's notePerformance map: per-note
// samples used by NoteHighway / SinglePlayerLyrics to render the
// Singstar-style fill, misses (Aussetzer) and pitch ghosts.
export interface PtmVisualSample {
  time: number;
  accuracy: number;
  hit: boolean;
  sungPitch?: number | null;
  /** Color of the player who produced the sample (per-player miss ghosts). */
  playerColor?: string;
}
export type PtmNotePerformance = Map<string, PtmVisualSample[]>;

/** ms between visual samples (~matches the ~50ms visual tick granularity). */
const VISUAL_SAMPLE_INTERVAL_MS = 50;
/** Cap per note so long notes don't accumulate unbounded samples. */
const MAX_VISUAL_SAMPLES_PER_NOTE = 80;
/** Suppress vibrato jitter smaller than this (semitones). */
const VIBRATO_THRESHOLD = 0.5;

// ── R110 (user points 7+10): pitch-hold for PTM ──
// PTM previously had NO dropout bridging at all (the normal game loop and
// Battle Royale bridge 350/200 ms since R94-5): a single null frame — gate
// flicker, YIN miss, AGC dip on long ballad notes — left ticks unevaluated
// and punched holes into held notes ("lange Töne werden abgebrochen",
// "Wertungsaussetzer"). Same semantics as use-game-loop: bridge with the
// last valid note while the frame is still AUDIBLE (volume would pass the
// difficulty gate's release level); after the window it's real silence.
const PITCH_HOLD_MS = 350;
const PITCH_HOLD_GATE_RELEASE = 0.6;

interface UsePtmScoringOptions {
  phase: string;
  isPlaying: boolean;
  pitchResult: PitchDetectionResult | null;
  /** R110 (user point 10): synchroner Detektor-Ref (usePitchDetector.
   *  pitchResultRef) — wird im RAF-Loop VOR dem gedrosselten React-State
   *  gelesen; eliminiert die 50-ms-Drossel + Render-Latenz aus der
   *  Wertungskette. */
  pitchSourceRef?: React.RefObject<PitchDetectionResult | null>;
  notesSource: Song | null;
  currentTime: number;
  difficulty: Difficulty;
  currentPlayerIndex: number;
  /** Current segments for the song */
  segments: PtmSegment[];
  /** Current segment index */
  currentSegmentIndex: number;
  /** All notes (from usePtmNoteData) — used to find segment notes */
  allNotes: Array<Note & { lineIndex: number; line: LyricLine }>;
  playersRef: React.RefObject<PtmPlayer[]>;
  forceRender: () => void;
}

/**
 * Extract notes that fall within a time range from a flat notes array.
 * Durations are CLIPPED to the segment so notes spanning a boundary
 * contribute their exact share to each segment's point pool.
 */
function getNotesInRange(
  allNotes: Array<{ startTime: number; duration: number }>,
  startTime: number,
  endTime: number,
): Array<{ duration: number; isGolden: boolean }> {
  const result: Array<{ duration: number; isGolden: boolean }> = [];
  for (const note of allNotes) {
    const noteEnd = note.startTime + note.duration;
    // Note overlaps with segment if it starts before segment end AND ends after segment start
    if (note.startTime < endTime && noteEnd > startTime) {
      const clippedDuration = Math.min(noteEnd, endTime) - Math.max(note.startTime, startTime);
      result.push({
        duration: Math.max(1, clippedDuration),
        isGolden: (note as Note).isGolden ?? false,
      });
    }
  }
  return result;
}

export function usePtmScoring({
  phase,
  isPlaying,
  pitchResult,
  pitchSourceRef,
  notesSource,
  currentTime,
  difficulty,
  currentPlayerIndex,
  segments,
  currentSegmentIndex,
  allNotes,
  playersRef,
  forceRender,
}: UsePtmScoringOptions): { notePerformance: PtmNotePerformance } {
  const lastEvalTimeRef = useRef(0);

  // ── R116: live-value refs — the scoring callbacks below read the CURRENT
  // player index / scoring metadata from refs so their identities stay
  // STABLE across player switches. Previously every switch recreated
  // sampleVisualTicks + scoreCurrentPlayer (deps: currentPlayerIndex,
  // scoringMeta) — tearing down and re-arming the scoring rAF loop exactly
  // at the switch frame and piling its restart onto the switch commit
  // (the visible hitch at every PTM player change).
  const currentPlayerIndexLiveRef = useRef(currentPlayerIndex);
  // R136: live-value mirror sync after commit (react-hooks/refs) — readers
  // are the rAF-loop callbacks (sampleVisualTicks L337, scoreCurrentPlayer
  // L377), all event-time; keeps the R116 stable-callback design intact.
  useEffect(() => {
    currentPlayerIndexLiveRef.current = currentPlayerIndex;
  });
  const scoringMetaLiveRef = useRef<ScoringMetadata | null>(null);

  // R110: Hold-Quelle — zuletzt gültiger Ton + Zeitpunkt (Performance-Now).
  const lastValidPitchRef = useRef<{ note: number; at: number } | null>(null);

  // R44 (stockt-fix): pitchResult changes ~30–60×/sec (every detection
  // frame). Keeping it in the scoreCurrentPlayer/sampleVisualTicks deps
  // recreated those callbacks — and with them the RAF loop effect — on EVERY
  // frame: a permanent cancel/requestAnimationFrame churn that surfaced as
  // micro-stutter during the whole song (worst at player switches). Both
  // callbacks now read the CURRENT pitch from this ref instead; their deps
  // only change on real game events (song/segment/difficulty/player).
  // react-hooks/immutability: Die Ref muss VOR getEffectivePitch deklariert
  // sein (dessen Callback liest sie) — sonst wertet der Compiler den
  // Mirror-Sync-Effekt als Modifikation eines "previously passed as an
  // argument to a hook"-Werts (Capture-vor-Deklaration).
  const pitchResultRef = useRef(pitchResult);

  /**
   * R110 (user points 7+10): effektiver Pitch MIT Pitch-Hold. Der RAF-Loop
   * liest hier statt direkt pitchResultRef.current. Gültige Frames werden
   * als Hold-Quelle gemerkt; Null-Frames werden bis zu PITCH_HOLD_MS lang
   * mit dem letzten gültigen Ton überbrückt, SOLANGE der Frame noch hörbar
   * ist (Volume über der Gate-Release-Schwelle der aktiven Difficulty —
   * gleiche Rechnung wie use-game-loop). Danach echte Stille.
   */
  const getEffectivePitch = useCallback((): PitchDetectionResult | null => {
    // R110 (user point 10): bevorzugt der SYNCHRONE Detektor-Ref (ohne
    // 50-ms-Drossel + Render-Latenz); Fallback das React-State-Ergebnis
    // (Legacy-Aufrufer ohne pitchSourceRef).
    const pitch = pitchSourceRef?.current ?? pitchResultRef.current;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (pitch && pitch.note != null && pitch.frequency != null) {
      lastValidPitchRef.current = { note: pitch.note, at: now };
      return pitch;
    }
    const lastValid = lastValidPitchRef.current;
    if (!lastValid || now - lastValid.at > PITCH_HOLD_MS) return null;
    // Hörbarkeitsprüfung — gleiche Semantik wie use-game-loop (R95/2):
    // ein genullter Frame, dessen Volume die OFFENE Gate-Schwelle noch
    // bestehen würde, ist ein hörbarer Ton mit YIN-Flackern (überbrücken);
    // darunter ist echte Stille (nicht überbrücken).
    const holdCfg = DIFFICULTY_PITCH_CONFIGS[difficulty] ?? KARAOKE_DEFAULT_CONFIG;
    const holdGateLevel = Math.max(
      holdCfg.noiseGateEnabled ? Math.pow(10, holdCfg.noiseGateThreshold / 20) * 5 : 0,
      holdCfg.volumeThreshold,
    ) * PITCH_HOLD_GATE_RELEASE;
    if (pitch && (pitch.volume ?? 0) < holdGateLevel) return null;
    return {
      frequency: 440 * Math.pow(2, (lastValid.note - 69) / 12),
      note: lastValid.note,
      rawNote: lastValid.note,
      clarity: 0.5,
      volume: pitch?.volume ?? 0,
    };
  }, [difficulty]);

  // R136: mirror sync after commit (react-hooks/refs) — reader is
  // getEffectivePitch (event-time). Keeps the R44 stable-callback design
  // (no rAF re-arming at 30–60 pitch frames/sec).
  useEffect(() => {
    pitchResultRef.current = pitchResult;
  });

  // ── R110 (user point 9): Cursor-basierte aktive-Note-Suche ──
  // findActiveNote lief über ALLE Linien × Noten (O(noten) pro Frame, 80×/s
  // durch Visual-Sampler + Scoring-Loop). Mit monotonem Cursor über das
  // vorsortierte allNotes-Flacharray wird der Scan O(1) amortisiert — der
  // Scoring-RAF bleibt unter Last flüssig (Ruckler beim Spielerwechsel).
  // Reset bei Noten-Quellenwechsel oder rückwärtslaufender Uhr (Seek).
  const activeNoteCursorRef = useRef(0);
  useEffect(() => {
    activeNoteCursorRef.current = 0;
  }, [notesSource]);
  const findActiveNoteFast = useCallback((time: number): (Note & { lineIndex: number; line: LyricLine }) | null => {
    const notes = allNotes;
    if (!notes || notes.length === 0) return null;
    let idx = activeNoteCursorRef.current;
    if (idx >= notes.length) idx = 0;
    // Rückwärtslaufende Uhr (Snippet-Wechsel/Seek) → neu suchen
    if (idx > 0 && notes[idx].startTime > time + 50) idx = 0;
    // Nach vorne schieben, solange die Note definitiv vorbei ist
    while (idx < notes.length && notes[idx].startTime + notes[idx].duration < time) idx++;
    activeNoteCursorRef.current = Math.min(idx, notes.length - 1);
    const n = notes[idx];
    if (n && time >= n.startTime && time <= n.startTime + n.duration) return n;
    return null;
  }, [allNotes]);

  // ── Scoring dead-zone fix (medley snippets) ──
  // Each medley snippet is a DIFFERENT file: when the segment switches, the
  // media seeks to the snippet position and the song clock JUMPS — often
  // BACKWARDS. The stale lastEvalTimeRef then throttled every evaluation
  // ("time - lastEval < 250ms" with time far behind lastEval) until the new
  // snippet's clock caught up with the old one — entire snippets scored
  // NOTHING while the player was singing. Reset on segment change and on
  // any backwards clock jump so the first evaluation is immediate.
  useEffect(() => {
    lastEvalTimeRef.current = 0;
  }, [currentSegmentIndex]);

  // Read currentTime from a ref inside the callback to avoid recreating
  // the RAF loop ~40 times/sec (currentTime changes every frame).
  const currentTimeRef = useRef(currentTime);
  // R136: mirror sync after commit (react-hooks/refs) — readers are
  // event-time (scoreCurrentPlayer L352, rAF loop L401). Keeps the callback
  // identity stable (~40 renders/sec would otherwise re-arm the loop).
  useEffect(() => {
    currentTimeRef.current = currentTime;
  });

  // ── Per-player song budget ──
  // 2,000 points is the TOTAL each player can earn for the whole song
  // (NOT per segment): the budget is split evenly over the segments
  // assigned to the CURRENT player. A player with an extra segment thus
  // earns smaller per-segment points — everyone tops out at 2,000, so an
  // extra segment never decides the winner (fairness fix: the previous
  // per-segment 2,000 gave extra-segment players up to 2,000 more
  // potential than everyone else).
  // R136: players arrives as a mutable ref from the parent hook; the
  // render-path read goes through the sanctioned uSES bridge (stable array
  // identity — same mutated contents the direct .current read saw).
  const players = useRefSnapshot(playersRef);
  const playerSegmentCount = useMemo(() => {
    const player = players[currentPlayerIndex];
    if (!player) return 1;
    let count = segments.filter(s => s.playerId === player.id).length;
    // Random-switch takeover: the current segment belongs to another
    // player — it is an EXTRA (partial) segment for the current singer,
    // so it shrinks their per-segment budget instead of adding potential.
    const seg = segments[currentSegmentIndex];
    if (seg && seg.playerId !== player.id) count += 1;
    return Math.max(1, count);
  }, [segments, currentSegmentIndex, currentPlayerIndex, players]);

  const segmentMaxPoints = PARTY_MAX_POINTS_PER_PLAYER / playerSegmentCount;

  // Compute scoring metadata from the CURRENT PLAYER's segment notes only,
  // scaled to their per-segment share of the 2,000-point song budget.
  //
  // Party tick grid: evaluations run on a FIXED 250 ms grid
  // (SCORING_THROTTLE_MS), so the point pool is normalized over the same
  // grid. The previous BPM-beat normalization made the earnable maximum
  // tempo-dependent — at 120 BPM a perfect segment only paid ~half of its
  // budget (8 evals/s vs 16 beat-ticks/s), at 60 BPM it paid all of it.
  // In medley mode (one song per snippet, different tempos) that gave
  // players on fast songs systematically fewer points for identical singing.
  const scoringMeta = useMemo((): ScoringMetadata | null => {
    const segment = segments[currentSegmentIndex];
    if (!segment || allNotes.length === 0) return null;
    const segmentNotes = getNotesInRange(allNotes, segment.startTime, segment.endTime);
    if (segmentNotes.length === 0) return null;
    return calculateScoringMetadata(segmentNotes, SCORING_THROTTLE_MS, 'medium', segmentMaxPoints);
  }, [segments, currentSegmentIndex, allNotes, segmentMaxPoints]);
  // R116: live-value ref — keeps scoreCurrentPlayer's identity stable across
  // segment/player switches (see the ref block at the top of this hook).
  // R136: sync after commit (react-hooks/refs) — reader is event-time
  // (scoreCurrentPlayer L378).
  useEffect(() => {
    scoringMetaLiveRef.current = scoringMeta;
  });

  // ── Visual note performance map (mutated in place; consumed fresh by
  // NoteHighway on every currentTime-driven render — same pattern as
  // use-note-scoring's notePerformanceRef) ──
  const notePerformanceRef = useRef<PtmNotePerformance>(new Map());
  const lastVisualSampleTimeRef = useRef(0);
  const lastVisualSungPitchRef = useRef<number | null>(null);

  // Reset when the note source changes (new song / medley snippet switch).
  useEffect(() => {
    notePerformanceRef.current = new Map();
    lastVisualSungPitchRef.current = null;
  }, [notesSource]);

  /**
   * High-rate visual tick sampler (no scoring side effects): records
   * hit AND miss samples for the active note so the note bar fills and
   * Aussetzer gaps render in real time.
   */
  const sampleVisualTicks = useCallback((time: number) => {
    const now = performance.now();
    if (now - lastVisualSampleTimeRef.current < VISUAL_SAMPLE_INTERVAL_MS) return;
    lastVisualSampleTimeRef.current = now;

    const activeNote = findActiveNoteFast(time);
    if (!activeNote) return;
    // Notes carry an optional runtime id; fall back to the startTime key
    // (same key format NoteBlock uses to look samples up).
    const noteId = (activeNote as Note).id || `note-${activeNote.startTime}`;

    const pitch = getEffectivePitch();
    const sungPitchRaw = pitch?.note ?? null;
    const hasPitch = sungPitchRaw !== null && pitch !== null && pitch.frequency !== null;

    let accuracy = 0;
    let hit = false;
    let sungPitch: number | null = sungPitchRaw;
    if (hasPitch && sungPitchRaw !== null) {
      // Vibrato filter: samples that only jitter around the last accepted
      // pitch are SNAPPED to it (still recorded — the fill stays
      // continuous) instead of being dropped. Dropping them made steady
      // singing render as regular every-other-tick gaps.
      if (lastVisualSungPitchRef.current !== null) {
        const lastAccepted = lastVisualSungPitchRef.current;
        let wrapped = Math.abs(sungPitchRaw - lastAccepted) % 12;
        if (wrapped > 6) wrapped = 12 - wrapped;
        if (wrapped < VIBRATO_THRESHOLD) {
          sungPitch = lastAccepted;
        } else {
          lastVisualSungPitchRef.current = sungPitchRaw;
        }
      } else {
        lastVisualSungPitchRef.current = sungPitchRaw;
      }

      // sungPitch is non-null here (vibrato branch copies the checked
      // non-null lastAccepted, otherwise it keeps the non-null sungPitchRaw)
      // — narrowed explicitly instead of a non-null assertion.
      if (sungPitch !== null) {
        const tick = evaluateTick(sungPitch, activeNote.pitch, difficulty);
        accuracy = tick.accuracy;
        hit = tick.isHit;
      }
    } else {
      sungPitch = null;
      lastVisualSungPitchRef.current = null;
    }

    const playerColor = playersRef.current?.[currentPlayerIndexLiveRef.current]?.color;

    const perf = notePerformanceRef.current;
    let samples = perf.get(noteId);
    if (!samples) {
      samples = [];
      perf.set(noteId, samples);
    }
    samples.push({ time, accuracy, hit, sungPitch: hasPitch ? sungPitch : null, playerColor });
    if (samples.length > MAX_VISUAL_SAMPLES_PER_NOTE) {
      samples.splice(0, samples.length - MAX_VISUAL_SAMPLES_PER_NOTE);
    }
  }, [notesSource, difficulty, playersRef, getEffectivePitch, findActiveNoteFast]);

  const scoreCurrentPlayer = useCallback(() => {
    const time = currentTimeRef.current;

    // No pitch result yet (mic still initializing after a handoff) or silent
    // input between notes — both are NORMAL during play, not warnings. The
    // visual sampler below keeps recording miss samples for the fill display.
    // R110: getEffectivePitch() statt Direktzugriff — überbrückt Null-Frames
    // bis zu 350 ms mit dem letzten gültigen Ton (Pitch-Hold, s. oben).
    const pitchResult = getEffectivePitch();
    if (!pitchResult) return;

    if (shouldSkipPitch(pitchResult, difficulty)) return;

    const activeNote = findActiveNoteFast(time);
    if (!activeNote) return;

    // Backwards clock jump (media seek / snippet replacement) — reset so
    // the throttle never blocks the new snippet (see comment above).
    if (time < lastEvalTimeRef.current) lastEvalTimeRef.current = 0;
    if (time - lastEvalTimeRef.current < SCORING_THROTTLE_MS) return;
    lastEvalTimeRef.current = time;

    const note = pitchResult.note;
    if (note == null) return;
    // R116: live refs — keeps this callback's identity stable across player
    // switches (no scoring-rAF restart at the handoff frame).
    const idx = currentPlayerIndexLiveRef.current;
    const tick = evaluateAndScoreTick(note, activeNote, difficulty, scoringMetaLiveRef.current);
    const p = playersRef.current?.[idx];
    if (!p) return;

    // react-hooks/immutability: keine In-Place-Mutation des Player-Objekts
    // aus dem Hook-Argument playersRef — lokale Kopie, dann Slot-Replacement
    // (exakt das Muster, das die Zeile darunter ohnehin schon anwendete;
    // gleiche Werte, gleiche Reihenfolge, alle Reader laufen über
    // playersRef.current).
    const scored = { ...p };
    if (tick.hit) {
      scored.score += tick.points;
      scored.notesHit++;
      scored.combo++;
      if (scored.combo > scored.maxCombo) scored.maxCombo = scored.combo;
    } else {
      scored.combo = 0;
      scored.notesMissed++;
    }

    playersRef.current[idx] = scored;
    forceRender();
  }, [notesSource, difficulty, forceRender, playersRef, getEffectivePitch, findActiveNoteFast]);

  // ── Game loop: score during playing (visual sampling every frame) ──
  useEffect(() => {
    if (phase !== 'playing' || !isPlaying) return;
    let rafId: number;
    const loop = () => {
      sampleVisualTicks(currentTimeRef.current);
      scoreCurrentPlayer();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [phase, isPlaying, scoreCurrentPlayer, sampleVisualTicks]);

  // R136: notePerformance is the render-safe snapshot of the rAF-maintained
  // notePerformanceRef (mutated in-place in sampleVisualTicks, reassigned in
  // the notesSource-reset effect — both event-time; the currentTime-driven
  // parent re-renders pick up the fresh value, exactly the timing the direct
  // .current read had; see use-ref-snapshot.ts).
  const notePerformance = useRefSnapshot(notePerformanceRef);
  return { notePerformance };
}
