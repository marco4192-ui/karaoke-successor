// Debug harness (temporary, not part of the app): rebuilds the E2E synthetic
// sheet as a binary bitmap and runs the OMR pipeline with OMR_DEBUG=1 logs.
// Run: OMR_DEBUG=1 bun scripts/omr-debug.ts
import { detectStaffSystems } from '../src/lib/editor/omr/staff-detect';
import { recognizeNotes } from '../src/lib/editor/omr/notes-detect';
import type { BinaryBitmap } from '../src/lib/editor/omr/types';

const W = 1000;
const H = 420;
const data = new Uint8Array(W * H);

const px = (x: number, y: number) => {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi >= 0 && xi < W && yi >= 0 && yi < H) data[yi * W + xi] = 1;
};
const rect = (x: number, y: number, w: number, h: number) => {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) px(xx, yy);
};
const head = (cx: number, cy: number, filled: boolean) => {
  const rx = 15;
  const ry = 10;
  const lw = 3.5;
  const rot = -0.35;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  for (let dy = -ry - 2; dy <= ry + 2; dy++) {
    for (let dx = -rx - 2; dx <= rx + 2; dx++) {
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      const outer = u * u + v * v;
      if (filled) {
        if (outer <= 1) px(cx + dx, cy + dy);
      } else {
        const iu = (dx * cos + dy * sin) / (rx - lw);
        const iv = (-dx * sin + dy * cos) / (ry - lw);
        if (outer <= 1 && iu * iu + iv * iv > 1) px(cx + dx, cy + dy);
      }
    }
  }
};
const stemUp = (hx: number, hy: number, topY: number) => rect(hx + 11, topY, 3, hy - 4 - topY);
const stemDown = (hx: number, hy: number, botY: number) => rect(hx - 14, hy + 4, 3, botY - hy - 4);

const line = (y: number) => rect(40, y - 1, 920, 2);
[60, 84, 108, 132, 156, 260, 284, 308, 332, 356].forEach(line);
rect(55, 84, 40, 48); rect(105, 90, 12, 40); rect(130, 84, 20, 48);
rect(55, 284, 40, 48); rect(105, 290, 12, 40); rect(130, 284, 20, 48);

// System 1
head(200, 72, true); stemUp(200, 72, 6);
head(270, 84, true); stemUp(270, 84, 18);
head(340, 48, true); stemUp(340, 48, 2);
head(410, 60, true); stemUp(410, 60, 2);
head(480, 132, false); stemUp(480, 132, 66);
head(550, 156, false);
head(620, 96, true); stemUp(620, 96, 26);
head(680, 108, true); stemUp(680, 108, 26);
rect(631, 26, 64, 12);
head(750, 132, true); stemUp(750, 132, 66);
for (let a = 0; a < Math.PI * 2; a += 0.05) px(778 + 4 * Math.cos(a), 132 + 4 * Math.sin(a));
for (let r = 0; r <= 4; r += 0.5) {
  for (let a = 0; a < Math.PI * 2; a += 0.2) px(778 + r * Math.cos(a), 132 + r * Math.sin(a));
}
// System 2
head(200, 120, true); stemUp(200, 120, 54);
head(270, 144, true); stemUp(270, 144, 78);
head(340, 72, true); stemDown(340, 72, 136);
for (let t = 0; t <= 1; t += 0.02) {
  const x1 = 329 + t * 0;
  // triangle: (329,136) (329,108) (307,112)
  for (let s = 0; s <= 1; s += 0.05) {
    px(329 + s * (307 - 329), 136 + s * (112 - 136));
    px(329 + s * (307 - 329), 108 + s * (112 - 108));
    px(329, 108 + t * (136 - 108));
  }
}
rect(940, 60, 3, 96); rect(940, 260, 3, 96);

const bmp: BinaryBitmap = { data, width: W, height: H };
const analysis = detectStaffSystems(bmp);
console.log(
  'SYSTEMS:',
  JSON.stringify(
    analysis.systems.map(s => ({ lineYs: s.lineYs.map(v => Math.round(v * 10) / 10), space: Math.round(s.space * 10) / 10, left: s.left, right: s.right })),
  ),
);

const result = recognizeNotes(bmp, {
  systems: analysis.systems,
  startX: null,
  endX: null,
  clef: 'treble',
  keySignature: 0,
});
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
console.log(
  'NOTES:',
  result.notes
    .map(n => `${NAMES[n.midi % 12]}${Math.floor(n.midi / 12) - 1}·${n.beats}@(${Math.round(n.x)},${Math.round(n.y)})${n.lowConfidence ? '?' : ''}`)
    .join(' '),
);
console.log('dropped:', result.droppedCount, 'shadows:', result.chordShadows.length);

// ── Deep morphology probe ──
import { closeBox, erodeBox, removeStaffLines } from '../src/lib/editor/omr/notes-detect';

const clean = removeStaffLines(bmp, analysis.systems);
const kClose = Math.max(2, Math.round(24 * 0.45));
const kErode = Math.max(1, Math.round(24 * 0.3));
const closed = closeBox(clean, W, H, kClose);
const core = erodeBox(closed, W, H, kErode);
const boxInk = (src: Uint8Array, cx: number, cy: number, r = 16) => {
  let ink = 0;
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++)
      if (x >= 0 && x < W && y >= 0 && y < H) ink += src[y * W + x];
  return ink;
};
const probes: Array<[string, number, number]> = [
  ['E5 filled (200,72)', 200, 72], ['D5 filled (270,84)', 270, 84], ['G5 filled (340,48)', 340, 48],
  ['F5 filled (410,60)', 410, 60], ['G4 half (480,132)', 480, 132], ['E4 whole (550,156)', 550, 156],
  ['C5 beamed (620,96)', 620, 96], ['B4 beamed (680,108)', 680, 108], ['G4 dot (750,132)', 750, 132],
  ['A4 s2 (200,120)', 200, 120], ['F4 s2 (270,144)', 270, 144], ['E5 flag s2 (340,72)', 340, 72],
];
for (const [label, cx, cy] of probes) {
  console.log(
    `PROBE ${label}: clean=${boxInk(clean, cx, cy)} closed=${boxInk(closed, cx, cy)} core=${boxInk(core, cx, cy)}`,
  );
}
