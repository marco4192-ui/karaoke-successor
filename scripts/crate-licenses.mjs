/**
 * crate-licenses.mjs
 *
 * Samtliche Rust-Crates aus src-tauri/Cargo.lock inventarisieren —
 * Name, Version, Lizenz (SPDX), Beschreibung, Repository/Homepage und
 * der VOLLSTÄNDIGE Lizenztext. Die Liste ist Teil der Open-Source-
 * Danksagung im About-Tab („lieber zu viel als zu wenig erwähnen"):
 * Das Tauri-Desktop-Bundle kompiliert ALLE Lockfile-Crates mit ein,
 * also gehören auch alle in die Lizenzinventur.
 *
 * Datenquellen (bewusst ohne Cargo-Toolchain — das läuft überall):
 *   1. crates.io REST-API (1 Request pro Crate-Name; das versions[]
 *      Array ist vollständig und enthält license/repository/
 *      description/published_by pro Version). Rate-Limit der API ist
 *      1 Request/s → Phase 1 dauert bei ~540 Crates ca. 10 Minuten.
 *   2. LizenzTEXTE: die API liefert nur den SPDX-String, nicht den
 *      Text. Zwei Wege:
 *        a) „Apache-2.0"-Anteile (auch „MIT OR Apache-2.0"): der
 *           Apache-Text ist namenlos/generisch — EINE Kanonikopie
 *           genügt (Quelle: lokal installiertes node_modules, z. B.
 *           sharp). Bei OR-Lizenzierung genügt die Einhaltung EINER
 *           Seite — wir legen den vollständigen Standardtext bei.
 *        b) alle übrigen (MIT/BSD/ISC/MPL/custom/…): echtes LICENSE-
 *           File aus dem .crate-Tarball von static.crates.io ziehen
 *           (enthält die wahre Copyright-Zeile „(c) Jahr Inhaber").
 *           Tar ist reine Textarbeit: `tar -tf` zum Auswählen,
 *           `tar -xOf` zum Auslesen — keine Extraktion auf Platte.
 *
 * Robustheit (wird von prepare-bundle.mjs importiert — Build darf
 * NIE an crates.io scheitern):
 *   - Alles wird in scripts/.cache/crate-licenses.json gecacht; der
 *     zweite Lauf ist sofort fertig. Nach jedem 25. Eintrag wird
 *     zwischengespeichert (Absturz = max. 25 Requests verloren).
 *   - Netzwerk-/API-Fehler: Eintrag wird als UNKNOWN markiert und
 *     beim nächsten Lauf erneut versucht. Wirft nie.
 *
 * Aufruf: node scripts/crate-licenses.mjs   (Standalone + Zusammenfassung)
 * Import: collectCrateLicenses(rootDir)      (aus generate-licenses.mjs)
 */

import { execSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const CRATES_IO_UA =
  'AfterTenKaraoke-License-Inventory/1.0 (open-source license report generator; dev@afterten.invalid)';
const API_DELAY_MS = 1050; // crates.io: max. 1 Request/s
const API_RETRIES = 3;
const TARBALL_CONCURRENCY = 8; // static.crates.io ist ein CDN, keine API-Rate-Limits
const MAX_TEXT_CHARS = 64 * 1024; // identisch zum npm-Teil (generate-licenses.mjs)
const CACHE_SAVE_EVERY = 25;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ── Cargo.lock parsen → [{name, version}] (nur Registry-Crates) ── */
function parseCargoLock(lockPath) {
  const text = readFileSync(lockPath, 'utf8');
  const out = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '[[package]]') {
      if (cur && cur.name && cur.version && cur.registry && cur.name !== 'afterten-karaoke') {
        out.push({ name: cur.name, version: cur.version });
      }
      cur = { registry: false };
      continue;
    }
    if (!cur) continue;
    let m;
    if ((m = line.match(/^name\s*=\s*"(.+)"$/))) cur.name = m[1];
    else if ((m = line.match(/^version\s*=\s*"(.+)"$/))) cur.version = m[1];
    else if (/^source\s*=\s*"registry\+/.test(line)) cur.registry = true;
  }
  if (cur && cur.name && cur.version && cur.registry && cur.name !== 'afterten-karaoke') {
    out.push({ name: cur.name, version: cur.version });
  }
  return out;
}

/** ── Cache laden (inkrementell, crash-sicher) ── */
function loadCache(cachePath) {
  try {
    const j = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (j && typeof j === 'object' && j.entries && typeof j.entries === 'object') {
      return { meta: j.meta ?? {}, canonical: j.canonical ?? {}, entries: j.entries };
    }
  } catch {
    /* beschädigtes/fehlendes Cache-File → frisch beginnen */
  }
  return { meta: {}, canonical: {}, entries: {} };
}

function saveCache(cachePath, cache) {
  cache.meta.savedAt = new Date().toISOString();
  writeFileSync(cachePath, JSON.stringify(cache));
}

/** ── API: alle Versionen eines Crate-Namens abrufen ── */
async function fetchCrateFromApi(name) {
  const res = await fetch(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}`, {
    headers: { 'User-Agent': CRATES_IO_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (!j || !Array.isArray(j.versions)) throw new Error('unexpected API shape');
  return j;
}

/**
 * Lizenztext-Kandidaten aus einer Tarball-Dateiliste wählen.
 * Gleiche Scoring-Logik wie im npm-Teil: exakter Treffer
 * (LICENSE/LICENCE/COPYING) schlägt Präfix-Varianten (LICENSE-MIT …).
 */
function pickLicenseFile(files, stripPrefix) {
  const cands = [];
  for (const f of files) {
    const name = f.startsWith(stripPrefix) ? f.slice(stripPrefix.length) : f;
    if (!name || name.includes('/')) continue; // nur Wurzelverzeichnis des Crates
    const lower = name.toLowerCase();
    const stem = lower.replace(/\.(txt|md|markdown|rst)$/, '');
    if (!/^(license|licence|copying|copyright|notice|unlicense|legal)/i.test(stem)) continue;
    const exact = /^(license|licence|copying)$/.test(stem);
    cands.push({ file: f, score: (exact ? 0 : 1) * 1000 + name.length });
  }
  cands.sort((a, b) => a.score - b.score);
  return cands[0]?.file ?? null;
}

/** ── Lizenztext aus dem .crate-Tarball ziehen (ohne Entpacken auf Platte) ── */
function licenseTextFromTarball(cratPath, innerPrefix) {
  let listing;
  try {
    listing = execSync(`tar -tf ${JSON.stringify(cratPath)}`, {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }).split('\n');
  } catch {
    return null;
  }
  const file = pickLicenseFile(listing, innerPrefix);
  if (!file) return null;
  try {
    let text = execSync(`tar -xOf ${JSON.stringify(cratPath)} ${JSON.stringify(file)}`, {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    if (text.includes('\u0000')) return null; // Binär-Kippschutz
    if (text.length > MAX_TEXT_CHARS) {
      text = `${text.slice(0, MAX_TEXT_CHARS)}\n\n[… truncated at 64 KB …]`;
    }
    return text.trim() || null;
  } catch {
    return null;
  }
}

/** ── Kanonischen Apache-2.0-Text aus node_modules beschaffen ── */
function findCanonicalApache(rootDir) {
  const nmDir = join(rootDir, 'node_modules');
  if (!existsSync(nmDir)) return null;
  const dirs = [];
  for (const e of readdirSync(nmDir)) {
    if (e.startsWith('.')) continue;
    if (e.startsWith('@')) {
      const scopeDir = join(nmDir, e);
      try {
        for (const s of readdirSync(scopeDir)) dirs.push(join(scopeDir, s));
      } catch { /* scope ohne Einträge */ }
    } else {
      dirs.push(join(nmDir, e));
    }
  }
  for (const dir of dirs) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const lic = typeof pkg.license === 'string' ? pkg.license : '';
      if (!/^Apache-2\.0/.test(lic)) continue;
      const entries = readdirSync(dir).filter((f) => {
        if (!statSync(join(dir, f)).isFile()) return false;
        return /^(license|licence|copying|notice)(\.|$)/i.test(f);
      });
      if (!entries.length) continue;
      entries.sort((a, b) => a.length - b.length);
      const text = readFileSync(join(dir, entries[0]), 'utf8');
      if (text.includes('\u0000') || text.length < 2000) continue; // 10 KB Standardtext erwartbar
      return text.trim();
    } catch {
      /* nächstes Paket versuchen */
    }
  }
  return null;
}

/**
 * Enthält der License-String eine Apache-2.0-Option? Bei OR-Verknüpfung
 * (auch non-standard „Apache-2.0/MIT", „… WITH LLVM-exception OR Apache-2.0
 * OR MIT") genügt die Einhaltung EINER Seite — wir legen dann den voll-
 * ständig generischen Apache-Standardtext bei (namenlos, §4-konform).
 */
function hasApacheOption(license) {
  if (!license) return false;
  return /Apache-2\.0/.test(license);
}

/**
 * GitHub-RAW-Fallback: Einige Autoren schließen die LICENSE-Datei aus dem
 * .crate-Tarball aus (vermutlich aggressive include/exclude-Listen — serde
 * liefert sie mit, Symphonia/objc2 z. B. nicht). Dann das File direkt aus
 * dem Git-Repository holen: raw.githubusercontent.com/{owner}/{repo}/HEAD
 * (HEAD = Default-Branch, egal wie er heißt).
 */
const RAW_CANDIDATES = [
  'LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENCE', 'LICENCE.txt',
  'COPYING', 'COPYING.txt', 'LICENSE-MIT', 'LICENSE-APACHE',
  'UNLICENSE', 'NOTICE', 'LEGAL', 'LICENSE.BSD', 'Copyright.txt',
];

function repoPathOf(url) {
  if (typeof url !== 'string') return null;
  // Erste zwei Pfadsegmente — akzeptiert auch /tree/…-Monorepo-URLs
  // (z. B. bytecodealliance/wasm-tools/tree/main/crates/wasm-encoder).
  const m = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)/i);
  if (!m) return null;
  return `${m[1]}/${m[2].replace(/\.git$/, '')}`;
}

async function githubRawText(repository) {
  const repo = repoPathOf(repository);
  if (!repo) return null;
  for (const file of RAW_CANDIDATES) {
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${repo}/HEAD/${file}`, {
        headers: { 'User-Agent': CRATES_IO_UA },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      let text = (await res.text()).trim();
      // Plausibilität: keine 404-HTML-Seite, kein Binär-Müll, echtes Dokument.
      if (!text || text.includes('\u0000') || text.length < 80) continue;
      if (text.length > MAX_TEXT_CHARS) {
        text = `${text.slice(0, MAX_TEXT_CHARS)}\n\n[… truncated at 64 KB …]`;
      }
      return text;
    } catch {
      continue;
    }
  }
  return null;
}

const COPYLEFT_RE =
  /(^|[\s"(])((L)?GPL|AGPL|CC-BY(-SA)?|SSPL|EUPL|OSL|Sleepycat|QPL|IPL|NPL|RPL|CAL)/i;

/** Familien mit generischem Lizenztext (Spender-Canonical zulässig). */
const GENERIC_TEXT_FAMILIES = new Set([
  'MPL-2.0', 'UNLICENSE', 'CC0-1.0', 'UNICODE-3.0', 'CDLA-PERMISSIVE-2.0', '0BSD',
]);

function familyOf(license) {
  const l = (license || 'UNKNOWN').toUpperCase();
  if (l.includes('APACHE')) return 'Apache-2.0';
  if (l.startsWith('MIT')) return 'MIT';
  if (l.includes('MPL')) return 'MPL-2.0';
  if (l.includes('BSD')) return 'BSD';
  if (l.startsWith('ISC')) return 'ISC';
  if (l.includes('GPL')) return l.includes('AGPL') ? 'AGPL' : l.includes('LGPL') ? 'LGPL' : 'GPL';
  if (l === 'UNKNOWN' || l === 'UNLICENSED' || l === 'NULL') return 'UNKNOWN';
  return l.split(/\s+/)[0] || 'UNKNOWN';
}

/**
 * Hauptfunktion: komplette Crate-Inventur.
 * @param {string} rootDir Projekt-Root
 * @returns {Promise<{crates: object[], warnings: string[], summary: object}>}
 */
export async function collectCrateLicenses(rootDir = resolve(__dirname, '..')) {
  const lockPath = join(rootDir, 'src-tauri', 'Cargo.lock');
  if (!existsSync(lockPath)) {
    return { crates: [], warnings: ['src-tauri/Cargo.lock nicht gefunden — keine Crates inventarisiert.'], summary: { total: 0 } };
  }

  const cacheDir = join(rootDir, 'scripts', '.cache');
  const cachePath = join(cacheDir, 'crate-licenses.json');
  const tmpDir = join(cacheDir, 'tmp');
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });

  const cache = loadCache(cachePath);
  const warnings = [];

  // name → benötigte Versionen (jede Version = ein Inventory-Eintrag)
  const wanted = new Map();
  for (const p of parseCargoLock(lockPath)) {
    if (!wanted.has(p.name)) wanted.set(p.name, []);
    const list = wanted.get(p.name);
    if (!list.includes(p.version)) list.push(p.version);
  }
  const names = [...wanted.keys()].sort((a, b) => a.localeCompare(b, 'en'));

  let apiDone = 0;
  let apiFailed = 0;
  let saveCounter = 0;

  // ── Phase 1: crates.io-API (Name-Ebene; versions[] deckt alle Lock-Versionen ab)
  for (const name of names) {
    const versions = wanted.get(name);
    const needApi = versions.some((v) => {
      const e = cache.entries[`${name}@${v}`];
      return !e || e.fetchFailed || e.license === undefined;
    });
    if (!needApi) continue;

    let json = null;
    for (let attempt = 1; attempt <= API_RETRIES; attempt++) {
      try {
        await sleep(API_DELAY_MS);
        json = await fetchCrateFromApi(name);
        break;
      } catch (err) {
        if (attempt === API_RETRIES) {
          apiFailed++;
          warnings.push(`API-Fehler für ${name}: ${err?.message ?? err}`);
        } else {
          await sleep(3000 * attempt);
        }
      }
    }

    for (const v of versions) {
      const key = `${name}@${v}`;
      const existing = cache.entries[key];
      if (json) {
        const ver = json.versions.find((x) => x.num === v) ?? null;
        cache.entries[key] = {
          license: ver?.license ?? existing?.license ?? 'UNKNOWN',
          publisher:
            ver?.published_by?.name || ver?.published_by?.login ||
            json.crate?.published_by?.name || '',
          description:
            (typeof ver?.description === 'string' && ver.description) ||
            (typeof json.crate?.description === 'string' && json.crate.description) ||
            '',
          homepage:
            (typeof ver?.homepage === 'string' && ver.homepage) ||
            (typeof json.crate?.homepage === 'string' && json.crate.homepage) ||
            '',
          repository:
            (typeof ver?.repository === 'string' && ver.repository) ||
            (typeof json.crate?.repository === 'string' && json.crate.repository) ||
            '',
          text: existing?.text, // Phase 2 bleibt erhalten
        };
      } else if (!existing) {
        cache.entries[key] = { license: 'UNKNOWN', publisher: '', description: '', homepage: '', repository: '', fetchFailed: true };
      }
    }

    apiDone++;
    if (++saveCounter >= CACHE_SAVE_EVERY) {
      saveCounter = 0;
      saveCache(cachePath, cache);
    }
    if (apiDone % 25 === 0) {
      console.log(`[crates] API ${apiDone}/${names.length} …`);
    }
  }
  saveCache(cachePath, cache);

  // ── Kanonischer Apache-2.0-Text (aus node_modules, gecacht)
  if (!cache.canonical['apache-2.0']) {
    const t = findCanonicalApache(rootDir);
    if (t) cache.canonical['apache-2.0'] = t;
    else warnings.push('Kein Apache-2.0-Standardtext gefunden (node_modules) — Dual-Lizenz-Crates erhalten keinen Text.');
  }
  const apacheText = cache.canonical['apache-2.0'] ?? null;

  // ── Phase 2: Lizenztexte
  const keys = Object.keys(cache.entries).filter((k) => wanted.has(k.split('@')[0]));
  const textTodo = keys.filter((k) => cache.entries[k].text === undefined);
  let textsDone = 0;

  const queue = [...textTodo];
  const workers = Array.from({ length: TARBALL_CONCURRENCY }, async () => {
    for (;;) {
      const key = queue.shift();
      if (!key) return;
      const name = key.split('@')[0];
      const version = key.slice(name.length + 1);
      const entry = cache.entries[key];
      let text = null;
      let source = 'none';

      if (hasApacheOption(entry.license)) {
        text = apacheText;
        source = text ? 'canonical:apache-2.0' : 'canonical-missing';
      } else {
        // Echtes LICENSE-File aus dem .crate-Tarball (statische CDN-Quelle)
        const cratPath = join(tmpDir, `${key.replace(/[^A-Za-z0-9_.@-]/g, '_')}.crate`);
        try {
          const url = `https://static.crates.io/crates/${name}/${name}-${version}.crate`;
          const res = await fetch(url, {
            headers: { 'User-Agent': CRATES_IO_UA },
            signal: AbortSignal.timeout(45000),
          });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            writeFileSync(cratPath, buf);
            text = licenseTextFromTarball(cratPath, `${name}-${version}/`);
            source = text ? 'tarball' : 'tarball-no-license-file';
          } else {
            source = `tarball-http-${res.status}`;
          }
        } catch (err) {
          source = `tarball-error:${err?.message ?? String(err).slice(0, 60)}`;
        } finally {
          try { rmSync(cratPath, { force: true }); } catch { /* egal */ }
        }
      }

      entry.text = text; // null = versucht & fehlgeschlagen (kein Retry beim nächsten Lauf)
      entry.textSource = source;

      // Fallback: kein LICENSE-File im Tarball gefunden oder Download fehl-
      // geschlagen → Lizenzfile aus dem Git-Repository (GitHub raw, HEAD).
      if (!text && source.startsWith('tarball')) {
        const raw = await githubRawText(entry.repository);
        if (raw) {
          text = raw;
          source = 'github-raw';
          entry.text = text;
          entry.textSource = source;
        }
      }

      // Letzter Fallback: Textfamilien mit generischem (namenlosem) Standard-
      // lizenztext — MPL-2.0/Unlicense/CC0/Unicode-3.0/CDLA-Permissive/0BSD
      // haben für ALLE Projekte denselben Wortlaut. Hat ein anderes Crate
      // derselben Familie bereits einen Text, ist das der kanonische Text.
      // (MIT/BSD/ISC/Zlib haben individuelle Copyright-Zeilen — kein Spender!)
      if (!text) {
        const fam = familyOf(entry.license);
        if (GENERIC_TEXT_FAMILIES.has(fam)) {
          const donor = Object.values(cache.entries).find(
            (e) => familyOf(e.license) === fam && typeof e.text === 'string' && e.text.length > 0,
          );
          if (donor) {
            text = donor.text;
            source = `canonical:${fam.toLowerCase()}`;
            entry.text = text;
            entry.textSource = source;
          }
        }
      }

      if (!text && source !== 'canonical-missing') {
        warnings.push(`Kein Lizenztext für ${key} (${source}).`);
      }

      if (++textsDone % 20 === 0) {
        console.log(`[crates] Texte ${textsDone}/${textTodo.length} …`);
        saveCache(cachePath, cache);
      }
    }
  });
  await Promise.all(workers);
  saveCache(cachePath, cache);
  try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* egal */ }

  // ── Inventar-Array + Zusammenfassung
  const crates = [];
  const families = {};
  const copyleft = [];
  const noText = [];
  const unknownLicense = [];
  for (const [key, e] of Object.entries(cache.entries)) {
    if (!wanted.has(key.split('@')[0])) continue; // veraltete Cache-Reste überspringen
    const [name, version] = [key.split('@')[0], key.slice(key.split('@')[0].length + 1)];
    crates.push({
      name,
      version,
      license: e.license === null || e.license === undefined ? 'UNKNOWN' : e.license,
      author: e.publisher ?? '',
      description: e.description ?? '',
      homepage: e.homepage ?? '',
      repository: e.repository ?? '',
      licenseText: e.text ?? null,
    });
    const fam = familyOf(e.license);
    families[fam] = (families[fam] ?? 0) + 1;
    if (!e.text) noText.push(key);
    if ((e.license ?? '') === 'UNKNOWN' || e.license === null) unknownLicense.push(key);
    if (COPYLEFT_RE.test(e.license ?? '')) copyleft.push(`${key} — ${e.license}`);
  }
  crates.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));

  const summary = {
    total: crates.length,
    apiNames: names.length,
    apiFailed,
    families,
    withoutText: noText.length,
    unknownLicense: unknownLicense.length,
    copyleft,
    noTextList: noText.slice(0, 40),
    unknownLicenseList: unknownLicense.slice(0, 40),
  };

  return { crates, warnings, summary };
}

// ── CLI-Aufruf ──
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  const started = Date.now();
  console.log('[crates] Starte Inventur (Phase 1: crates.io-API, ~1 Request/s) …');
  try {
    const { crates, warnings, summary } = await collectCrateLicenses();
    console.log(`\n[crates] Fertig in ${((Date.now() - started) / 1000).toFixed(0)}s — ${crates.length} Crate-Versionen.`);
    console.log('[crates] Lizenz-Familien:', JSON.stringify(summary.families));
    if (summary.copyleft.length) {
      console.log(`\x1b[33m[crates][ACHTUNG] Copyleft/Attribution-Lizenzen:\x1b[0m ${summary.copyleft.join(' | ')}`);
    }
    if (summary.unknownLicense) {
      console.log(`\x1b[33m[crates][WARN] Ohne Lizenzangabe: ${summary.unknownLicenseList.join(', ')}\x1b[0m`);
    }
    if (summary.withoutText) {
      console.log(`\x1b[33m[crates][WARN] Ohne Lizenztext (${summary.withoutText}): ${summary.noTextList.join(', ')}\x1b[0m`);
    }
    if (warnings.length) {
      console.log(`\x1b[33m[crates][WARN] ${warnings.length} Warnung(en), z. B.: ${warnings.slice(0, 5).join(' | ')}\x1b[0m`);
    }
  } catch (err) {
    console.error(`\x1b[31m[crates][FAIL] ${err?.message ?? err}\x1b[0m`);
    process.exit(1);
  }
}
