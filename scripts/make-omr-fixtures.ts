/**
 * Generates synthetic OMR test fixtures for the browser verification:
 *   /tmp/omr-test-sheet.png  — one staff page (plain image path, Issue 1 overlay check)
 *   /tmp/omr-test-doc.pdf    — 2-page PDF, same page content (Issue 2 whole-document run)
 *
 * Pure Node/Bun: PNG encoder (grayscale, flate) + minimal PDF with an image
 * XObject per page. No external deps.
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

// ── Synthetic page (same geometry family as scripts/omr-test.ts) ──
const W = 1240, H = 1754;
const SPACE = 14;
const LINE_T = 3;
const NOTE_R = 9;
const SYSTEMS = 6;

// grayscale buffer, 255 = paper
const gray = new Uint8Array(W * H).fill(255);
// VARIED ink values like a real antialiased scan. The value is CONSTANT PER
// ROW (depends only on y): the Otsu tie-break (threshold = first plateau bin
// = the top populated ink bin) always excludes that top bin — with a value
// pattern varying along X the excluded pixels punch 1px HOLES into the staff
// lines and fragment every horizontal run below minRun (0 systems). Real
// scans have homogeneous core rows, so row-constant values reproduce that:
// the excluded bin only removes entire single rows (never a whole 3px line).
const ink = (x: number, y: number) => {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
  gray[yi * W + xi] = 70 + (yi % 25);
};
const rect = (x0: number, y0: number, x1: number, y1: number) => {
  for (let y = Math.round(y0); y <= Math.round(y1); y++)
    for (let x = Math.round(x0); x <= Math.round(x1); x++) ink(x, y);
};
const fillEllipse = (cx: number, cy: number, rx: number, ry: number) => {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++)
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) ink(x, y);
};

const systemTops: number[] = [];
const topMargin = 160;
const usable = H - topMargin - 120;
const block = usable / SYSTEMS;
// Deterministic "random" steps (no Math.random — reproducible fixtures).
const steps = [1, -2, 0, 3, -1, 2, -3, 1, 0, -1, 2, -2, 4, -4, 1, 0];
for (let s = 0; s < SYSTEMS; s++) {
  const top = Math.round(topMargin + s * block + 30);
  systemTops.push(top);
  for (let i = 0; i < 5; i++) {
    const y = top + i * SPACE;
    for (let t = 0; t < LINE_T; t++) rect(90, y + t, W - 90, y + t);
  }
  // 8 noteheads per system: filled ellipse + stem up
  for (let n = 0; n < 8; n++) {
    const cx = 210 + n * 125 + (s % 2) * 30;
    const step = steps[(s * 8 + n) % steps.length];
    const cy = top + 2 * SPACE + step * (SPACE / 2);
    fillEllipse(cx, cy, NOTE_R, Math.round(NOTE_R * 0.75));
    rect(cx + NOTE_R - 1, cy - 46, cx + NOTE_R + 1, cy);
  }
  // lyric text row below the staff (narrow packed blobs — text filter target)
  const ty = top + 4 * SPACE + 34;
  for (let c = 0; c < 60; c++) {
    const lx = 210 + c * 14;
    const h = 8 + (c % 3) * 3;
    rect(lx, ty, lx + 7, ty + h);
  }
}

// ── PNG encoder (color type 0, 8-bit, filter 0 rows) ──
const crcTable: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
const crc32 = (buf: Buffer | Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
};

const rawRows = Buffer.alloc(H * (1 + W));
for (let y = 0; y < H; y++) {
  const rowStart = y * (1 + W);
  rawRows[rowStart] = 0; // filter none
  Buffer.from(gray.buffer, y * W, W).copy(rawRows, rowStart + 1);
}
const idat = deflateSync(rawRows, { level: 6 });
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 0;  // grayscale
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', idat),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync('/tmp/omr-test-sheet.png', png);
console.log('PNG written:', png.length, 'bytes', `${W}x${H}`, 'systemTops=', systemTops.join(','));

// ── Minimal 2-page PDF embedding the page as a flate image XObject ──
const imgDeflate = deflateSync(Buffer.from(gray.buffer as ArrayBuffer), { level: 6 });

type Obj = { id: number; body: Buffer };
const objects: Obj[] = [];
const pushObj = (id: number, body: Buffer) => objects.push({ id, body });

// 1 catalog, 2 pages, 3+5 pages, 4 image xobject, 6+7 content streams
pushObj(1, Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'));
pushObj(2, Buffer.from('<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'));
const pageDict = (contentId: number) =>
  Buffer.from(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
    `/Resources << /XObject << /Im0 4 0 R >> >> /Contents ${contentId} 0 R >>`,
  );
pushObj(3, pageDict(6));
const imgHeader = Buffer.from(
  `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} ` +
  `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgDeflate.length} >>\nstream\n`,
);
pushObj(4, Buffer.concat([imgHeader, imgDeflate, Buffer.from('\nendstream')]));
pushObj(5, pageDict(7));
const content = Buffer.from('q 612 0 0 792 0 0 cm /Im0 Do Q\n');
pushObj(6, Buffer.from(`<< /Length ${content.length} >>\nstream\n`));
objects[objects.length - 1].body = Buffer.concat([objects[objects.length - 1].body, content, Buffer.from('endstream')]);
pushObj(7, Buffer.from(`<< /Length ${content.length} >>\nstream\n`));
objects[objects.length - 1].body = Buffer.concat([objects[objects.length - 1].body, content, Buffer.from('endstream')]);

// serialize with correct xref offsets
objects.sort((a, b) => a.id - b.id);
let pdf = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
const offsets: number[] = [];
for (const o of objects) {
  offsets[o.id] = pdf.length;
  pdf = Buffer.concat([pdf, Buffer.from(`${o.id} 0 obj\n`), o.body, Buffer.from('\nendobj\n')]);
}
const xrefPos = pdf.length;
let xref = Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
for (let i = 1; i <= objects.length; i++) {
  xref = Buffer.concat([xref, Buffer.from(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)]);
}
pdf = Buffer.concat([
  pdf,
  xref,
  Buffer.from(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`),
]);
writeFileSync('/tmp/omr-test-doc.pdf', pdf);
console.log('PDF written:', pdf.length, 'bytes, 2 pages');
