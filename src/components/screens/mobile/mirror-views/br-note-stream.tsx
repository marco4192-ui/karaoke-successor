'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { BrNoteTuple, BrNoteVisuals } from '@/hooks/use-mobile-br-scoring';
import type { PitchData } from '../mobile-types';

// ===================== R122: BR MINI NOTE STREAM (Companion) =====================
//
// User-Wunsch: der Stream soll aussehen wie der auf der Main App —
//
//   • Getroffene Noten FÄRBEN SICH EIN (Cyan wie die BR-Desktop-Bahn,
//     Goldnoten golden). Der Fill wächst Singstar-artig von links, während
//     die Sing-Linie die Note passiert — fill = getroffene Dauer (aus dem
//     lokalen Scoring-Pfad, rAF-Präzision).
//   • Verfehlt endende Noten (kein einziger Treffer) werden GEISTER:
//     transparenter Balken mit gestricheltem Rand.
//   • Die GESANGSLINIE (eigener Pitch-Verlauf) läuft als dünne Linie in den
//     Vergangenheitsbereich — bewusst OHNE Indikator: kein Pitch-Punkt,
//     kein „zu hoch/zu niedrig"-Badge, kein ♩-Delta. Perfekten Gesang
//     liest man aus Treffern (Einfärbung) und Fehlschlägen (Geister) —
//     und die Linie zeigt, WO man wirklich singt (über/unter der Note).
//
// Daten: useMobileBrScoring liefert die Rundennoten + Anker und zeichnet im
// Frame-Handler (rAF) den visuellen State auf: fill[] (Treffer-Dauer je
// Note) + trail[] (Pitch-Samples). Diese Komponente pollt getSongPos() und
// getNoteVisuals() mit ihrem eigenen ~15-Hz-Ticker — kein per-Frame-React-
// State im Parent. rAF pausiert bei gedimmtem Display — der Interval
// hält den Stream ehrlich.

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

/** Default hit fill colour — the BR desktop note highway's flat cyan. */
const DEFAULT_HIT_FILL = '#22d3ee';
/** Golden note fill (desktop parity: gold notes seal in gold). */
const GOLD_FILL = '#fbbf24';
/** Default Gesangslinie stroke — the phone's own pitch trail. */
const DEFAULT_TRAIL_STROKE = '#34d399';
/** Trail is hidden when the last detection frame is older (mic off). */
const TRAIL_FRESH_MS = 500;
/** Gap between trail samples that breaks the line (ms). */
const TRAIL_GAP_MS = 160;
/** Trail points older than this behind the sing line are dropped. */
const TRAIL_BACK_MS = PAST_MS + 120;

const EMPTY_TRAIL: Array<{ t: number; midi: number | null }> = [];

export interface BrNoteStreamProps {
  /** Round notes [startMs, durationMs, pitch, golden?]. */
  notes: BrNoteTuple[];
  /** Stable callback → desktop-timeline song position (ms) or null. */
  getSongPos: () => number | null;
  /** Live pitch detected on THIS phone (only used as pitch-range fallback). */
  currentPitch: PitchData | null;
  /** Whether local scoring is active (round running for this phone). */
  active: boolean;
  /** R122: live visual state from the scoring frame path (fill + trail). */
  getNoteVisuals?: () => BrNoteVisuals;
  /** R124-4: feste Spieler-Stream-Farbe (derselbe Katalog wie der Desktop-
   * Notenstreifen + Spieler-Badge) — färbt Treffer-Füllung UND Gesangslinie,
   * damit das Handy-Feedback eindeutig zum Spieler gehört. */
  playerColor?: string;
}

export function BrNoteStream({ notes, getSongPos, currentPitch, active, getNoteVisuals, playerColor }: BrNoteStreamProps) {
  // R124-4: Hit-Fill + Gesangslinie in der festen Spieler-Farbe (Fallback:
  // Desktop-Cyan / Emerald-Trail wie bisher).
  const HIT_FILL = playerColor || DEFAULT_HIT_FILL;
  const TRAIL_STROKE = playerColor || DEFAULT_TRAIL_STROKE;
  const [songPos, setSongPos] = useState<number | null>(null);
  // R135: „Jetzt" als State statt Date.now() im Render-Body (react-hooks/
  // purity) — getaktet vom selben ~15-Hz-Ticker wie die Position, ohne
  // zweiten Timer. Auf inactive wird nowMs auf +∞ gesetzt: trailFresh ist
  // damit garantiert false (Gesangslinie aus), sobald die Runde vorbei
  // ist — mit Date.now() passierte dasselbe 500 ms nach dem letzten
  // Detektionsframe.
  const [nowMs, setNowMs] = useState<number>(active ? 0 : Number.POSITIVE_INFINITY);

  // Reset beim Wechsel auf inactive als Adjust-during-render (React-
  // Compiler: kein setState-in-Effect): sofort im selben Render-Zyklus,
  // ohne einen eingefrorenen Frame. Beim Mount mit active=false greift der
  // Initialwert (+∞) direkt.
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (!active) {
      setSongPos(null);
      setNowMs(Number.POSITIVE_INFINITY);
    }
  }

  // ── Position ticker (~15 Hz): the stream advances smoothly without any
  // per-frame work in the parent. rAF would also work, but the phone's rAF
  // pauses when the display dims — the interval keeps the stream honest.
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      setSongPos(getSongPos());
      setNowMs(Date.now());
    };
    tick();
    const iv = setInterval(tick, TICK_MS);
    return () => clearInterval(iv);
  }, [active, getSongPos]);

  // ── Notes in the current time window (index-aligned with the hook's
  //    fill[] — the filter keeps the ORIGINAL index for the hit lookup). ──
  const windowNotes = useMemo(() => {
    if (songPos == null || notes.length === 0) return [] as Array<{ n: BrNoteTuple; idx: number }>;
    const from = songPos - PAST_MS;
    const to = songPos + FUTURE_MS;
    const out: Array<{ n: BrNoteTuple; idx: number }> = [];
    notes.forEach((n, idx) => {
      if (n[0] < to && n[0] + n[1] > from) out.push({ n, idx });
    });
    return out;
  }, [notes, songPos]);

  // ── Visible pitch range: min/max of the window's notes ± padding ──
  const pitchRange = useMemo((): { min: number; span: number } => {
    if (windowNotes.length === 0) {
      return { min: (currentPitch?.note ?? 60) - MIN_SPAN / 2, span: MIN_SPAN };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const { n } of windowNotes) {
      if (n[2] < min) min = n[2];
      if (n[2] > max) max = n[2];
    }
    const center = (min + max) / 2;
    const span = Math.max(MIN_SPAN, max - min + PITCH_PADDING * 2);
    return { min: Math.round(center - span / 2), span: Math.round(span) };
  }, [windowNotes, currentPitch]);

  const pos = songPos ?? 0;
  const timeToPct = (ms: number) => SING_LINE_PCT + ((ms - pos) / WINDOW_MS) * 100;
  const pitchToPct = (midi: number) =>
    100 - ((midi - pitchRange.min) / pitchRange.span) * 100;

  // ── R122: live visual state (per-note hit fill + Gesangslinie trail) ──
  const visuals = getNoteVisuals?.() ?? null;
  const fillArr = visuals?.fill ?? null;
  const trail = visuals?.trail ?? EMPTY_TRAIL;
  const trailFresh = !!visuals && nowMs - visuals.lastFrameAt < TRAIL_FRESH_MS;

  // ── Gesangslinie: SVG-Polylinien über den Vergangenheitsbereich. Bruch
  //    bei Stille (midi null) und bei Sample-Lücken. Der neueste Punkt
  //    klebt an der Sing-Linie — die Linie zeigt die Position OHNE Punkt. ──
  const trailSegments = useMemo(() => {
    if (!trailFresh || songPos == null || trail.length < 2) return [] as string[][];
    const segs: string[][] = [];
    let cur: string[] = [];
    let prevT = -Infinity;
    for (const p of trail) {
      const gap = p.t - prevT;
      if (p.midi == null || gap > TRAIL_GAP_MS) {
        if (cur.length >= 2) segs.push(cur);
        cur = [];
        prevT = p.t;
        continue;
      }
      prevT = p.t;
      let x = SING_LINE_PCT + ((p.t - pos) / WINDOW_MS) * 100;
      if (x < -1 || p.t < pos - TRAIL_BACK_MS) {
        // Too old — close the segment (a new one starts on the next point).
        if (cur.length >= 2) segs.push(cur);
        cur = [];
        continue;
      }
      // Clock skew can push the newest sample slightly past the line —
      // clamp so the head "arrives" at the sing line without jitter.
      x = Math.min(x, SING_LINE_PCT + 0.3);
      const y = Math.min(98, Math.max(2, pitchToPct(p.midi)));
      cur.push(`${x.toFixed(2)},${y.toFixed(2)}`);
    }
    if (cur.length >= 2) segs.push(cur);
    return segs;
  // pitchRange identity changes with the visible notes; trail is mutated in
  // place (stable identity) — songPos changes every tick drive recompute.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trail, trailFresh, songPos, pitchRange]);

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

      {/* Target notes — desktop visual language: unreached neutral gray,
          hit portions fill cyan/gold (Singstar-style, left-to-right as the
          sing line passes), fully-missed notes become ghosts. */}
      {windowNotes.map(({ n, idx }, i) => {
        const left = timeToPct(n[0]);
        const width = Math.max(1.5, (n[1] / WINDOW_MS) * 100);
        const isPast = n[0] + n[1] < pos;
        const isActive = pos >= n[0] && pos < n[0] + n[1];
        const golden = n[3] === 1;
        // Fill: hit duration (fill[idx]) capped by the passed fraction — the
        // burn follows the sing line, gaps show where nothing was hit.
        const passedFrac = Math.min(1, Math.max(0, (pos - n[0]) / n[1]));
        const hitMs = fillArr && idx < fillArr.length ? fillArr[idx] : 0;
        const fillFrac = fillArr ? Math.min(hitMs / Math.max(1, n[1]), passedFrac) : 0;
        const missed = !!fillArr && isPast && fillFrac <= 0.001;
        return (
          <div
            key={`${n[0]}-${i}`}
            className="absolute rounded-[3px] pointer-events-none overflow-hidden"
            style={{
              left: `${left}%`,
              width: `${width}%`,
              top: `calc(${pitchToPct(n[2])}% - 5px)`,
              height: '10px',
              backgroundColor: missed ? 'rgba(255,255,255,0.03)' : 'rgba(148,163,184,0.45)',
              border: missed
                ? '1px dashed rgba(255,255,255,0.30)'
                : isActive
                  ? '1px solid rgba(255,255,255,0.55)'
                  : '1px solid rgba(255,255,255,0.25)',
              opacity: isPast ? (missed ? 0.45 : 0.85) : 1,
              boxShadow: isActive && fillFrac > 0.02
                ? `0 0 8px ${golden ? 'rgba(251,191,36,0.45)' : 'rgba(34,211,238,0.45)'}`
                : undefined,
            }}
          >
            {fillFrac > 0.005 && (
              <div
                className="absolute left-0 top-0 bottom-0"
                style={{
                  width: `${fillFrac * 100}%`,
                  backgroundColor: golden ? GOLD_FILL : HIT_FILL,
                  boxShadow: `0 0 6px ${golden ? 'rgba(251,191,36,0.55)' : 'rgba(34,211,238,0.55)'}`,
                }}
              />
            )}
          </div>
        );
      })}

      {/* Gesangslinie — der eigene Pitch-Verlauf als dünne Linie. Kein
          Indikator: der Kopf der Linie sitzt an der Sing-Linie, Höhe =
          tatsächlich gesungener Ton. Läuft links aus dem Fenster heraus. */}
      {trailSegments.length > 0 && (
        <svg
          className="absolute inset-0 h-full w-full pointer-events-none"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {trailSegments.map((seg, i) => (
            <polyline
              key={i}
              points={seg.join(' ')}
              fill="none"
              stroke={TRAIL_STROKE}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              opacity={0.9}
              data-testid="br-note-stream-line"
            />
          ))}
        </svg>
      )}
    </div>
  );
}
