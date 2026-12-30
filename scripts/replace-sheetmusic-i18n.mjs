// One-shot helper: replace the `sheetMusic: { … }` section inside an i18n
// locale file with new content (brace-matched). NOT part of the app —
// run with: bun scripts/replace-sheetmusic-i18n.mjs <file> <jsonFile>
import { readFileSync, writeFileSync } from 'node:fs';

const [file, jsonFile] = process.argv.slice(2);
if (!file || !jsonFile) {
  console.error('usage: replace-sheetmusic-i18n.mjs <localeFile> <sectionJsonFile>');
  process.exit(1);
}

const section = JSON.parse(readFileSync(jsonFile, 'utf8'));
const src = readFileSync(file, 'utf8');

const marker = 'sheetMusic: {';
const start = src.indexOf(marker);
if (start < 0) {
  console.error(`sheetMusic section not found in ${file}`);
  process.exit(1);
}

// Brace-match from the marker's opening brace.
let depth = 0;
let end = -1;
for (let i = start; i < src.length; i++) {
  const ch = src[i];
  if (ch === '{') depth++;
  else if (ch === '}') {
    depth--;
    if (depth === 0) {
      end = i + 1;
      break;
    }
  }
}
if (end < 0) {
  console.error(`unbalanced braces in ${file}`);
  process.exit(1);
}

// Indentation: the marker line's leading whitespace is preserved (we replace
// from the marker itself); keys sit 2 spaces deeper, the closing brace aligns
// with the marker.
const markerIndentMatch = src.slice(Math.max(0, start - 40), start).match(/[ \t]*$/);
const markerIndent = markerIndentMatch ? markerIndentMatch[0] : '';
const sub = markerIndent + '  ';
const tsString = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const lines = Object.entries(section).map(([k, v]) => `${sub}${k}: ${tsString(v)},`);
const newSection = `sheetMusic: {\n${lines.join('\n')}\n${markerIndent}}`;

const out = src.slice(0, start) + newSection + src.slice(end);
writeFileSync(file, out);
console.log(`replaced sheetMusic section in ${file} (${lines.length} keys)`);
