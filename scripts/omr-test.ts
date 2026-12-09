/**
 * Synthetic A4 sheet music test for staff detection.
 * Simulates a songbook page: N staff systems spread over the full page,
 * lyric text rows between systems, noteheads on the staves.
 */
import { binarizeImageData } from '../src/lib/editor/omr/binarize';
import { detectStaffSystems } from '../src/lib/editor/omr/staff-detect';

// ── Config ──
const W = 1240, H = 1754; // A4 @ 150dpi
const SPACE = 14;          // staff space (px)
const LINE_T = 3;          // line thickness
const NOTE_R = 9;          // notehead radius
const SYSTEMS = 6;

// ── Build the image ──
const data = new Uint8ClampedArray(W * H * 4).fill(255);
const px = (x: number, y: number) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const p = (y * W + x) * 4;
  // Row-constant ink values 70..94 (like homogeneous scan rows): the Otsu
  // tie-break (threshold = top populated bin) drops only that bin — an X-varying
  // pattern would punch 1px holes into the staff lines and fragment every
  // horizontal run below minRun (staff detection then finds 0 systems).
  const v = 70 + (Math.round(y) % 25);
  data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
};
const fillEllipse = (cx: number, cy: number, rx: number, ry: number) => {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++)
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) px(x, y);
};
const rect = (x0: number, y0: number, x1: number, y1: number) => {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px(x, y);
};

const realSystems: number[][] = [];
const topMargin = 160;
const usable = H - topMargin - 120;
const block = usable / SYSTEMS;
for (let s = 0; s < SYSTEMS; s++) {
  const top = Math.round(topMargin + s * block + 30);
  const lineYs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const y = top + i * SPACE;
    lineYs.push(y);
    for (let t = 0; t < LINE_T; t++) rect(90, y + t, W - 90, y + t);
  }
  realSystems.push(lineYs);
  // noteheads: 8 per system at random line/space positions
  for (let n = 0; n < 8; n++) {
    const cx = 200 + n * 120 + (s % 2) * 30;
    const step = Math.floor(Math.random() * 9) - 4; // -4..4 half-spaces around middle line
    const cy = lineYs[2] + step * (SPACE / 2);
    fillEllipse(cx, cy, NOTE_R, Math.round(NOTE_R * 0.75));
    // stem
    rect(cx + NOTE_R - 1, cy - 45, cx + NOTE_R + 1, cy);
  }
  // lyric text row below the staff: small letters (narrow blobs, packed)
  const ty = top + 4 * SPACE + 34;
  for (let c = 0; c < 60; c++) {
    const lx = 200 + c * 14;
    const h = 8 + (c % 3) * 3;
    rect(lx, ty, lx + 7, ty + h);
  }
}

const imageData = { data, width: W, height: H } as unknown as ImageData;
const bmp = binarizeImageData(imageData);
const sheet = detectStaffSystems(bmp);

console.log(`Page ${W}x${H}, ${SYSTEMS} real systems (space=${SPACE}px)`);
console.log('REAL systems (line centers):');
realSystems.forEach((ys, i) =>
  console.log(`  sys ${i + 1}: lines at ${ys.join(', ')}  (top=${ys[0]}, bottom=${ys[4]})`));
console.log(`\nDETECTED ${sheet.systems.length} systems:`);
sheet.systems.forEach(s =>
  console.log(`  sys ${s.index}: space=${s.space.toFixed(1)} lines=[${s.lineYs.map(y => y.toFixed(0)).join(', ')}] band=[${s.bandTop.toFixed(0)}..${s.bandBottom.toFixed(0)}]`));

// ── Match check: each real system should have exactly one detected band centered on it ──
console.log('\nMATCHES (real system → nearest detected):');
let ok = 0;
for (const ys of realSystems) {
  const center = ys[0];
  const near = sheet.systems
    .map(s => ({ s, d: Math.abs(s.lineYs[0] - center) }))
    .sort((a, b) => a.d - b.d)[0];
  const good = near && near.d <= SPACE;
  if (good) ok++;
  console.log(`  real@${center} → ${near ? `det${near.s.index}@${near.s.lineYs[0].toFixed(0)} (Δ=${near.d.toFixed(0)})` : 'NONE'} ${good ? 'OK' : '✗ MISMATCH'}`);
}
console.log(`\n${ok}/${realSystems.length} matched`);
