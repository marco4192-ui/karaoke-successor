'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { BrNoteTuple } from '@/hooks/use-mobile-br-scoring';
import type { PitchData } from '../mobile-types';

// ===================== 6.4 — BR MINI NOTE STREAM (Companion) =====================
//
// User report: the BR "pitch barometer" (note label + Hz + on-pitch chip) gave
// NO hint whether the singer was too high or too low. This component renders a
// real (miniature) note stream on the phone — the same visual language as the
// desktop highway:
//
//   - Target notes fly right→left towards the sing line (16% from left).
//   - A semitone grid (left edge labels C/D/E/…) gives the scale orientation.
//   - The live pitch dot shows WHERE you actually sing.
//   - Off-pitch but in range: the dot sits visibly above/below the target bar.
//   - Off-pitch beyond the visible range: the dot clamps to the edge and a
//     badge shows the direction + distance in semitones ("↑ 3 zu hoch").
//
// Data source: useMobileBrScoring already fetches the round notes and anchors
// the desktop timeline (clock-synced). The component polls getSongPos() with
// its own ~15 Hz ticker — no per-frame React state in the parent.

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function isNaturalNote(midi: number): boolean {
  return !NOTE_NAMES[((midi % 12) + 12) % 12].includes('#');
}

function noteLabel(midi: number): string {
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}

/** Time window: past/future around the sing line (desktop NOTE_WINDOW parity). */
const PAST_MS = 750;
const FUTURE_MS = 4250;
const WINDOW_MS = PAST_MS + FUTURE_MS;
/** Sing line x position in % (matches PAST_MS share of the window). */
const SING_LINE_PCT = (PAST_MS / WINDOW_MS) * 100;
/** Vertical padding in semitones around the visible note range. */
const PITCH_PADDING = 3;
/** Minimum visible pitch span (semitones) so short phrases still read well. */
const MIN_SPAN = 12;
/** Ticker cadence for the position poll (ms) — smooth on phones, cheap. */
const TICK_MS = 66;

export interface BrNoteStreamProps {
  /** Round notes [startMs, durationMs, pitch, golden?]. */
  notes: BrNoteTuple[];
  /** Stable callback → desktop-timeline song position (ms) or null. */
  getSongPos: () => number | null;
  /** Live pitch detected on THIS phone. */
  currentPitch: PitchData | null;
  /** Whether local scoring is active (round running for this phone). */
  active: boolean;
}

export function BrNoteStream({ notes, getSongPos, currentPitch, active }: BrNoteStreamProps) {
  const [songPos, setSongPos] = useState<number | null>(null);

  // ── Position ticker (~15 Hz): the stream advances smoothly without any
  // per-frame work in the parent. rAF would also work, but the phone's rAF
  // pauses when the display dims — the interval keeps the stream honest.
  useEffect(() => {
    if (!active) {
      setSongPos(null);
      return;
    }
    const tick = () => setSongPos(getSongPos());
    tick();
    const iv = setInterval(tick, TICK_MS);
    return () => clearInterval(iv);
  }, [active, getSongPos]);

  // ── Notes in the current time window ──
  const windowNotes = useMemo(() => {
    if (songPos == null || notes.length === 0) return [];
    const from = songPos - PAST_MS;
    const to = songPos + FUTURE_MS;
    return notes.filter(n => n[0] < to && n[0] + n[1] > from);
  }, [notes, songPos]);

  // ── Visible pitch range: min/max of the window's notes ± padding ──
  const pitchRange = useMemo((): { min: number; span: number } => {
    if (windowNotes.length === 0) {
      return { min: (currentPitch?.note ?? 60) - MIN_SPAN / 2, span: MIN_SPAN };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const n of windowNotes) {
      if (n[2] < min) min = n[2];
      if (n[2] > max) max = n[2];
    }
    const center = (min + max) / 2;
    const span = Math.max(MIN_SPAN, max - min + PITCH_PADDING * 2);
    return { min: Math.round(center - span / 2), span: Math.round(span) };
  }, [windowNotes, currentPitch]);

  // ── Active target note (for the too-high/too-low hint) ──
  const activeTarget = useMemo((): BrNoteTuple | null => {
    if (songPos == null) return null;
    let best: BrNoteTuple | null = null;
    for (const n of notes) {
      if (songPos >= n[0] && songPos < n[0] + n[1]) {
        if (!best || n[2] > best[2]) best = n; // chords: top line as reference
      }
    }
    return best;
  }, [notes, songPos]);

  const pos = songPos ?? 0;
  const timeToPct = (ms: number) => SING_LINE_PCT + ((ms - pos) / WINDOW_MS) * 100;
  const pitchToPct = (midi: number) =>
    100 - ((midi - pitchRange.min) / pitchRange.span) * 100;

  // ── Live pitch dot + off-range handling ──
  const sungPitch = currentPitch?.note != null && Number.isFinite(currentPitch.note)
    ? currentPitch.note
    : null;
  const dotVisible = sungPitch != null
    && sungPitch >= pitchRange.min
    && sungPitch <= pitchRange.min + pitchRange.span;
  const dotClampedTop = sungPitch != null && sungPitch > pitchRange.min + pitchRange.span;
  const dotClampedBottom = sungPitch != null && sungPitch < pitchRange.min;
  // Semitone distance to the ACTIVE target — the number the user asked for
  // ("kein Hinweis, ob man zu hoch oder zu niedrig singt").
  const targetDelta = sungPitch != null && activeTarget
    ? Math.round(sungPitch - activeTarget[2])
    : null;

  // Semitone gridlines (naturals get a label).
  const gridlines = useMemo(() => {
    const lines: number[] = [];
    for (let m = pitchRange.min; m <= pitchRange.min + pitchRange.span; m++) {
      lines.push(m);
    }
    return lines;
  }, [pitchRange]);

  return (
    <div
      className="relative w-full h-40 rounded-xl bg-black/40 border border-white/10 overflow-hidden select-none"
      data-testid="br-note-stream"
      aria-label="Notenstream"
    >
      {/* Semitone gridlines + scale labels (left edge) */}
      {gridlines.map(m => (
        <div
          key={m}
          className="absolute left-0 right-0 pointer-events-none"
          style={{
            top: `${pitchToPct(m)}%`,
            height: '1px',
            backgroundColor: isNaturalNote(m) ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.04)',
          }}
        >
          {isNaturalNote(m) && (
            <span className="absolute left-1 -top-[7px] text-[9px] font-mono text-white/25 leading-none">
              {noteLabel(m)}
            </span>
          )}
        </div>
      ))}

      {/* Sing line */}
      <div
        className="absolute top-0 bottom-0 w-0.5 bg-emerald-400/70 pointer-events-none"
        style={{ left: `${SING_LINE_PCT}%`, boxShadow: '0 0 8px rgba(52,211,153,0.45)' }}
      />

      {/* Target notes */}
      {windowNotes.map((n, i) => {
        const left = timeToPct(n[0]);
        const width = Math.max(1.5, (n[1] / WINDOW_MS) * 100);
        const isPast = n[0] + n[1] < pos;
        const isActive = pos >= n[0] && pos < n[0] + n[1];
        const golden = n[3] === 1;
        return (
          <div
            key={`${n[0]}-${i}`}
            className="absolute rounded-[3px] pointer-events-none"
            style={{
              left: `${left}%`,
              width: `${width}%`,
              top: `calc(${pitchToPct(n[2])}% - 5px)`,
              height: '10px',
              backgroundColor: golden
                ? 'rgba(251,191,36,0.75)'
                : isActive
                  ? 'rgba(255,255,255,0.75)'
                  : 'rgba(148,163,184,0.55)',
              border: '1px solid rgba(255,255,255,0.25)',
              opacity: isPast ? 0.35 : 1,
              boxShadow: isActive ? '0 0 8px rgba(255,255,255,0.35)' : undefined,
            }}
          />
        );
      })}

      {/* Live pitch dot (only while a pitch is detected AND in range) */}
      {sungPitch != null && dotVisible && (
        <div
          className="absolute w-3.5 h-3.5 rounded-full pointer-events-none"
          style={{
            left: `${SING_LINE_PCT}%`,
            top: `calc(${pitchToPct(sungPitch)}% - 7px)`,
            transform: 'translateX(-50%)',
            backgroundColor: '#34d399',
            boxShadow: '0 0 10px rgba(52,211,153,0.9)',
            border: '2px solid rgba(255,255,255,0.85)',
          }}
          data-testid="br-note-stream-dot"
        />
      )}

      {/* Off-range indicators: dot clamps to the edge + arrow badge */}
      {(dotClampedTop || dotClampedBottom) && sungPitch != null && (
        <div
          className="absolute pointer-events-none animate-pulse"
          style={{
            left: `${SING_LINE_PCT}%`,
            top: dotClampedTop ? '4px' : 'auto',
            bottom: dotClampedBottom ? '4px' : 'auto',
            transform: 'translateX(-50%)',
          }}
        >
          <div
            className="flex items-center gap-1 rounded-full bg-red-500/25 border border-red-400/50 px-1.5 py-0.5"
            data-testid="br-note-stream-offrange"
          >
            <span className="text-[10px] leading-none text-red-300">{dotClampedTop ? '▲' : '▼'}</span>
          </div>
        </div>
      )}

      {/* Too high / too low hint: semitone distance to the active target note */}
      {targetDelta != null && Math.abs(targetDelta) >= 1 && (
        <div
          className="absolute top-1.5 right-1.5 pointer-events-none rounded-full px-2 py-0.5 text-[10px] font-bold border"
          style={{
            backgroundColor: targetDelta > 0 ? 'rgba(251,146,60,0.18)' : 'rgba(96,165,250,0.18)',
            borderColor: targetDelta > 0 ? 'rgba(251,146,60,0.45)' : 'rgba(96,165,250,0.45)',
            color: targetDelta > 0 ? '#fdba74' : '#93c5fd',
          }}
          data-testid="br-note-stream-delta"
        >
          {targetDelta > 0 ? '↑' : '↓'} {Math.abs(targetDelta)} ♩
        </div>
      )}
    </div>
  );
}
