// Injected into the page via agent-browser eval: draws a synthetic sheet
// music PNG (2 staff systems, clef zones, quarter/half/whole notes, a beamed
// pair, a dotted quarter, a flagged eighth, a lyrics line, barlines) and
// feeds it into the sheet music dialog's hidden file input.
(() => {
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 420;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 1000, 420);
  x.fillStyle = '#000000';
  const line = (y) => { x.fillRect(40, y - 1, 920, 2); };
  // System 1: lines 60..156 (space 24), System 2: lines 260..356
  [60, 84, 108, 132, 156, 260, 284, 308, 332, 356].forEach(line);
  // Fake clef + key signature + time signature zones (both systems)
  x.fillRect(55, 84, 40, 48); x.fillRect(105, 90, 12, 40); x.fillRect(130, 84, 20, 48);
  x.fillRect(55, 284, 40, 48); x.fillRect(105, 290, 12, 40); x.fillRect(130, 284, 20, 48);
  // Noteheads (rotated ellipses like real engraving)
  const head = (cx, cy, filled) => {
    x.save(); x.translate(cx, cy); x.rotate(-0.35);
    x.beginPath(); x.ellipse(0, 0, 15, 10, 0, 0, Math.PI * 2);
    if (filled) x.fill();
    else { x.lineWidth = 3.5; x.strokeStyle = '#000'; x.stroke(); }
    x.restore();
  };
  const stemUp = (hx, hy, topY) => { x.fillRect(hx + 11, topY, 3, hy - 4 - topY); };
  const stemDown = (hx, hy, botY) => { x.fillRect(hx - 14, hy + 4, 3, botY - hy - 4); };
  // ── System 1 (treble clef): E5 D5 G5 F5 | G4(half) E4(whole) | C5+B4 (beamed 8ths) | G4 (dotted quarter)
  head(200, 72, true);  stemUp(200, 72, 6);    // E5 quarter
  head(270, 84, true);  stemUp(270, 84, 18);   // D5 quarter
  head(340, 48, true);  stemUp(340, 48, 2);    // G5 quarter (above staff)
  head(410, 60, true);  stemUp(410, 60, 2);    // F5 quarter (on line 1)
  head(480, 132, false); stemUp(480, 132, 66); // G4 half (hollow + stem)
  head(550, 156, false);                       // E4 whole (hollow, no stem)
  head(620, 96, true);  stemUp(620, 96, 26);   // C5 beamed 8th
  head(680, 108, true); stemUp(680, 108, 26);  // B4 beamed 8th
  x.fillRect(631, 26, 64, 12);                 // beam (0.5s thick)
  head(750, 132, true); stemUp(750, 132, 66);  // G4 dotted quarter
  x.beginPath(); x.arc(778, 132, 4, 0, Math.PI * 2); x.fill(); // augmentation dot
  // ── System 2: A4 F4 | E5 (flagged 8th, stem down)
  head(200, 120, true); stemUp(200, 120, 54);  // A4 quarter
  head(270, 144, true); stemUp(270, 144, 78);  // F4 quarter
  head(340, 72, true);  stemDown(340, 72, 136); // E5 flagged 8th
  x.beginPath(); x.moveTo(329, 136); x.lineTo(329, 108); x.lineTo(307, 112); x.closePath(); x.fill(); // flag
  // Lyrics text (must NOT become notes)
  x.font = '20px sans-serif';
  x.fillText('Diese Zeile ist nur ein Testtext fuer den Filter', 200, 205);
  // Final barlines
  x.fillRect(940, 60, 3, 96); x.fillRect(940, 260, 3, 96);

  const dataUrl = c.toDataURL('image/png');
  const byteStr = atob(dataUrl.split(',')[1]);
  const bytes = new Uint8Array(byteStr.length);
  for (let i = 0; i < byteStr.length; i++) bytes[i] = byteStr.charCodeAt(i);
  const file = new File([bytes], 'test-sheet.png', { type: 'image/png' });
  const input = document.querySelector('[data-testid="sheet-music-file-input"]');
  if (!input) return 'INPUT NOT FOUND';
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'injected ' + bytes.length + ' bytes';
})()
