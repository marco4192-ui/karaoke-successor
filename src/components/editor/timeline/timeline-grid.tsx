import type React from 'react';
import { cn } from '@/lib/utils';
import type { TimelineGridProps } from './timeline-types';
import { isBlackKeyPitch, pitchLineCenterY } from './timeline-utils';

// Timeline grid component — R141: the old per-semitone "Gitterraster" (one
// line per half tone, all equally spaced) was replaced by sheet-music style
// NOTE LINES so placing notes reads like reading a staff system:
//   • every natural pitch (white key: C D E F G A B) has a horizontal line
//     running through the CENTER of its row — note blocks sit ON their line
//     like noteheads on staff lines,
//   • black-key rows (C# D# F# G# A#) get a subtle darker band instead —
//     they sit BETWEEN two lines, like accidentals in a staff space,
//   • the half steps E–F and B–C are directly visible as tightly adjacent
//     line pairs, whole steps keep a banded gap (the black key),
//   • C lines are the brightest horizontal anchors (matching the cyan
//     octave labels in the gutter),
//   • the vertical beat lines remain as dimmed rhythm guides (beat snap /
//     bar orientation) — the horizontal note lines dominate the picture.
export function TimelineGrid({
  viewportWidth,
  pixelsPerSecond,
  scrollOffset,
  bpm,
  gap,
  minPitch,
  maxPitch,
  pitchHeight
}: TimelineGridProps) {
  // UltraStar beat formula — MUST match generateUltraStarTxt / the parser:
  // beatDuration = 15000 / BPM (ms per beat), beat n occurs at GAP + n * beatDuration.
  // (The old grid used 60000/BPM without GAP — beats were 4× too wide and offset.)
  const beatDuration = 15000 / (bpm > 0 ? bpm : 120);
  const pixelsPerBeat = (beatDuration / 1000) * pixelsPerSecond;

  // Generate beat lines for the visible range only
  const beatLines: React.JSX.Element[] = [];
  if (pixelsPerBeat > 4 && isFinite(pixelsPerBeat)) {
    const firstBeat = Math.floor((scrollOffset - (gap / 1000) * pixelsPerSecond) / pixelsPerBeat);
    const lastBeat = Math.ceil((scrollOffset + viewportWidth - (gap / 1000) * pixelsPerSecond) / pixelsPerBeat);

    for (let beat = firstBeat; beat <= lastBeat; beat++) {
      const x = beat * pixelsPerBeat + (gap / 1000) * pixelsPerSecond - scrollOffset;
      if (x < -1 || x > viewportWidth + 1) continue;
      const isDownbeat = ((beat % 4) + 4) % 4 === 0;

      beatLines.push(
        <div
          key={`beat-${beat}`}
          className={cn(
            'absolute top-0 bottom-0 w-px',
            isDownbeat ? 'bg-slate-700' : 'bg-slate-800'
          )}
          style={{ left: `${x}px` }}
        />
      );
    }
  }

  // ── Note lines + black-key bands ──
  // Lane bounds clamp each band so a (fractional-bound) bottom row can never
  // bleed into the next split lane; lines outside the lane are skipped.
  const laneHeight = (maxPitch - minPitch) * pitchHeight;
  const noteLines: React.JSX.Element[] = [];
  const blackKeyBands: React.JSX.Element[] = [];

  for (let pitch = Math.ceil(minPitch); pitch <= Math.floor(maxPitch); pitch++) {
    const rowTop = (maxPitch - pitch) * pitchHeight;

    if (isBlackKeyPitch(pitch)) {
      const height = Math.max(0, Math.min(pitchHeight, laneHeight - rowTop));
      if (height <= 0) continue;
      blackKeyBands.push(
        <div
          key={`band-${pitch}`}
          className="absolute left-0 right-0 bg-slate-800/50"
          style={{ top: `${rowTop}px`, height: `${height}px` }}
        />
      );
    } else {
      const y = pitchLineCenterY(maxPitch, pitch, pitchHeight);
      if (y < -0.5 || y > laneHeight + 0.5) continue;
      const isC = ((pitch % 12) + 12) % 12 === 0;

      noteLines.push(
        <div
          key={`line-${pitch}`}
          className={cn(
            'absolute left-0 right-0 h-px',
            isC ? 'bg-slate-400' : 'bg-slate-600'
          )}
          style={{ top: `${y}px` }}
        />
      );
    }
  }

  return (
    <div className="absolute inset-0 ml-8 pointer-events-none">
      {/* Black-key bands — the gaps between the note lines */}
      <div className="absolute inset-0">{blackKeyBands}</div>

      {/* Note lines (natural notes) */}
      <div className="absolute inset-0">{noteLines}</div>

      {/* Beat lines */}
      <div className="absolute inset-0">{beatLines}</div>
    </div>
  );
}
