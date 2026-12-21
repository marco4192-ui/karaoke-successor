/**
 * generate-licenses.mjs
 *
 * Erzeugt die Third-Party-Lizenzinventur für den About-Tab der App:
 * public/oss-licenses.json
 *
 * Warum? Die App nutzt viele Open-Source-Module (MIT, BSD, Apache-2.0, …).
 * Diese Lizenzen verlangen bei Weitergabe/Auslieferung (Web-Bundle UND
 * Tauri-Desktop-Bundle!) die Angabe von Urheberrechtshinweis + Lizenz.
 * Gut gemacht ist das zugleich eine Danksagung an die Open-Source-Community.
 *
 * Was das Skript tut:
 *   1. package.json → alle Production-Abhängigkeiten (dependencies, KEINE
 *      devDependencies — die verlassen das Repo nie) einsammeln.
 *   2. Den kompletten Abhängigkeitsbaum (inkl. transitiver + installierter
 *      optionalDependencies — z. B. sharps Plattform-Binaries) per
 *      Node-Resolution-Algorithmus durchlaufen.
 *   3. Pro Paket auslesen: Name, Version, Lizenz (SPDX), Autor,
 *      Homepage/Repository-URL und den vollen Lizenztext aus LICENSE-/COPYING-/
 *      NOTICE-Dateien im Paketordner.
 *   4. Zusätzlich ALLE Rust-Crates aus src-tauri/Cargo.lock inventarisieren
 *      (crate-licenses.mjs: crates.io-API + echte LICENSE-Files aus den
 *      .crate-Tarballs von static.crates.io) — plus die mitgelieferten
 *      Runtimes Node.js und ONNX Runtime (Teil des Desktop-Bundles).
 *   5. Sortiert als JSON nach public/ schreiben. Die About-Karte lädt die
 *      Datei lazy per fetch() — sie landet damit NICHT im JS-Bundle.
 *
 * Aufruf:
 *   node scripts/generate-licenses.mjs        (Standalone)
 *   — oder via prepare-bundle.mjs (Step 1.5), das vor jedem Build neu generiert.
 *
 * Das Skript ist bewusst abhängigkeitsfrei (nur node:fs/node:path/node:url).
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'fs';
import { createHash } from 'crypto';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Dedup-Tabelle für Lizenztexte: identische Texte (z. B. der 10 KB große
 * Apache-2.0-Standardtext, der bei ~400 dual-lizenzierten Crates greift)
 * werden nur EINMAL in der JSON abgelegt; Einträge referenzieren per textKey.
 * Damit bleibt die Datei bei ~800 Einträgen im Bereich von einigen hundert KB
 * statt mehrerer MB.
 */
const sharedTexts = new Map();

/** Vollständigen Lizenztext in die Dedup-Tabelle legen → textKey (oder null). */
function textKeyOf(text) {
  if (!text) return null;
  const key = `t${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
  if (!sharedTexts.has(key)) sharedTexts.set(key, text);
  return key;
}

/** Maximale Länge eines einzelnen Lizenztexts (64 KB — kein echtes Lizenzdokument ist länger). */
const MAX_LICENSE_TEXT_CHARS = 64 * 1024;

/** Datei-Stems, die als Lizenztext gelten (case-insensitive, beliebige Endung/Suffix). */
const LICENSE_STEM_RE = /^(license|licence|copying|copyright|notice|unlicense|legal)/i;

/** Autor-Feld normalisieren: "Name <mail> (url)" → "Name". */
function authorOf(manifest) {
  const a = manifest?.author;
  if (!a) return '';
  if (typeof a === 'string') {
    return a.replace(/\s*<[^>]*>/, '').replace(/\s*\([^)]*\)/, '').trim();
  }
  if (typeof a === 'object' && typeof a.name === 'string') return a.name.trim();
  return '';
}

/** Lizenz-Feld normalisieren → SPDX-String ("MIT", "Apache-2.0", "MIT OR Apache-2.0", …). */
function licenseOf(manifest) {
  const l = manifest?.license;
  if (typeof l === 'string' && l.trim()) return l.trim();
  if (l && typeof l === 'object' && typeof l.type === 'string') return l.type.trim();
  // Legacy-Feld: licenses: [{ type, url }, …]
  if (Array.isArray(manifest?.licenses)) {
    const parts = manifest.licenses
      .map((x) => (typeof x === 'string' ? x : x?.type))
      .filter((x) => typeof x === 'string' && x.trim());
    if (parts.length) return parts.join(' OR ');
  }
  return 'UNKNOWN';
}

/** Repository-/Homepage-URL normalisieren (git+…, ssh://, .git-Suffix entfernen). */
function urlOf(manifest) {
  const r = manifest?.repository;
  let url = '';
  if (typeof r === 'string') url = r;
  else if (r && typeof r === 'object' && typeof r.url === 'string') url = r.url;
  if (url) {
    url = url
      .replace(/^git\+/, '')
      .replace(/^git:/i, 'https:')
      .replace(/^ssh:\/\/git@/, 'https://')
      .replace(/\.git$/, '');
    if (/^github:/.test(url)) url = `https://github.com/${url.slice('github:'.length)}`;
    if (!/^https?:\/\//i.test(url)) return '';
    return url;
  }
  // Fallback: Homepage
  const hp = manifest?.homepage;
  return typeof hp === 'string' && /^https?:\/\//i.test(hp) ? hp : '';
}

/**
 * Lizenztext aus dem Paketordner lesen. Bevorzugt exakte Treffer
 * (LICENSE/LICENCE/COPYING) vor Suffix-Varianten (LICENSE-MIT, LICENSE.txt).
 */
function findLicenseText(pkgDir) {
  let entries;
  try {
    entries = readdirSync(pkgDir);
  } catch {
    return null;
  }
  let best = null; // { score, file }
  for (const file of entries) {
    const full = join(pkgDir, file);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const lower = file.toLowerCase();
    const stem = lower.replace(/\.(txt|md|markdown|rst)$/, '');
    if (!LICENSE_STEM_RE.test(stem)) continue;
    // Score: exakter Stemm gewinnt, dann kürzerer Dateiname.
    const exact = /^(license|licence|copying)$/.test(stem);
    const score = (exact ? 0 : 1) * 1000 + file.length;
    if (!best || score < best.score) best = { score, file: full };
  }
  if (!best) return null;
  try {
    let text = readFileSync(best.file, 'utf8');
    // Binär-Kippschutz: Null-Bytes oder extrem hoher Anteil an Steuerzeichen → überspringen.
    if (text.includes('\u0000')) return null;
    if (text.length > MAX_LICENSE_TEXT_CHARS) {
      text = `${text.slice(0, MAX_LICENSE_TEXT_CHARS)}\n\n[… truncated at 64 KB …]`;
    }
    return text.trim() || null;
  } catch {
    return null;
  }
}

/** Node-Resolution: <name> ausgehend von fromDir aufwärts in node_modules suchen. */
function resolvePkgDir(fromDir, name) {
  let cur = fromDir;
  for (;;) {
    const cand = join(cur, 'node_modules', name);
    if (existsSync(join(cand, 'package.json'))) return cand;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Hauptfunktion: Inventur erzeugen und nach public/oss-licenses.json schreiben.
 * @param {string} rootDir Projekt-Root (Default: Repo-Root relativ zu diesem Skript)
 * @returns {Promise<{count: number, missingLicenses: string[]}>}
 */
export async function generateOssLicenses(rootDir = resolve(__dirname, '..')) {
  const rootPkg = readJsonSafe(join(rootDir, 'package.json'));
  if (!rootPkg) throw new Error(`package.json nicht gefunden in ${rootDir}`);

  const rootDeps = Object.keys(rootPkg.dependencies ?? {});
  if (!rootDeps.length) throw new Error('package.json hat keine dependencies — nichts zu inventarisieren.');

  /** @type {Map<string, object>} name → Eintrag */
  const collected = new Map();
  /** @type {string[]} nicht auflösbare Pakete (z. B. nicht installiert) */
  const missing = [];
  /** @type {string[]} Pakete ohne erkennbare Lizenzangabe */
  const unknownLicense = [];

  // BFS über den Production-Abhängigkeitsbaum.
  const queue = rootDeps.map((name) => ({ name, from: rootDir }));
  while (queue.length) {
    const { name, from } = queue.shift();
    if (collected.has(name)) continue;
    const dir = resolvePkgDir(from, name);
    if (!dir) {
      missing.push(name);
      continue;
    }
    const manifest = readJsonSafe(join(dir, 'package.json'));
    if (!manifest) {
      missing.push(name);
      continue;
    }
    const license = licenseOf(manifest);
    const entry = {
      name: manifest.name ?? name,
      version: manifest.version ?? '',
      license,
      author: authorOf(manifest),
      homepage: typeof manifest.homepage === 'string' ? manifest.homepage : '',
      repository: urlOf(manifest),
      textKey: textKeyOf(findLicenseText(dir)),
    };
    collected.set(name, entry);
    if (license === 'UNKNOWN') unknownLicense.push(entry.name);

    // Transitive Abhängigkeiten + installierte optionale Abhängigkeiten
    // (z. B. @img/sharp-* Native-Binaries, die im Bundle ausgeliefert werden).
    const next = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ];
    for (const dep of next) queue.push({ name: dep, from: dir });
  }

  const packages = [...collected.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );

  // ── Rust-Crates: das Tauri-Desktop-Bundle kompiliert ALLE Cargo.lock-Crates
  //    mit ein — also gehören auch alle in die Inventur (API-Metadaten + echte
  //    Lizenztexte; Details siehe crate-licenses.mjs).
  /** @type {object[]} */
  let crates = [];
  /** @type {string[]} */
  const crateWarnings = [];
  try {
    const { collectCrateLicenses } = await import('./crate-licenses.mjs');
    const res = await collectCrateLicenses(rootDir);
    crates = res.crates.map((c) => ({
      name: c.name,
      version: c.version,
      license: c.license,
      author: c.author,
      description: c.description,
      homepage: c.homepage,
      repository: c.repository,
      textKey: textKeyOf(c.licenseText),
    }));
    for (const w of res.warnings) crateWarnings.push(w);
  } catch (err) {
    crateWarnings.push(`Crate-Inventur fehlgeschlagen: ${err?.message ?? err}`);
  }

  // ── Mitgelieferte native Runtimes — kein Cargo.lock-Eintrag, aber Teil des
  //    Desktop-Bundles (scripts/download-node.mjs / download-onnxruntime.mjs).
  //    Lizenztexte werden einmalig von der offiziellen Quelle gezogen und in
  //    scripts/.cache/binary-licenses.json gecacht (Build bleibt offline-fähig).
  const runtimeCachePath = join(rootDir, 'scripts', '.cache', 'binary-licenses.json');
  /** @type {Record<string, string|null>} */
  let runtimeTexts = {};
  try {
    runtimeTexts = JSON.parse(readFileSync(runtimeCachePath, 'utf8'));
  } catch { /* noch nicht vorhanden */ }
  /**
   * Remote-Text mit Cache. null = versucht & fehlgeschlagen — wird ebenfalls
   * gecacht, damit ein offline laufender Build nicht bei jedem Lauf erneut
   * probiert (der Eintrag erscheint dann ohne Lizenztext, nie als Buildfehler).
   */
  async function cachedRemoteText(url) {
    if (url in runtimeTexts) return runtimeTexts[url];
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'AfterTenKaraoke-License-Inventory/1.0 (dev@afterten.invalid)' },
        signal: AbortSignal.timeout(12000),
      });
      runtimeTexts[url] = res.ok
        ? (await res.text()).trim().slice(0, MAX_LICENSE_TEXT_CHARS) || null
        : null;
    } catch {
      runtimeTexts[url] = null;
    }
    return runtimeTexts[url];
  }
  const RUNTIME_ENTRIES = [
    {
      name: 'Node.js (bundled runtime)',
      version: '22.14.0', // LTS-Default aus scripts/download-node.mjs
      license: 'MIT',
      author: 'OpenJS Foundation',
      description: 'Bundled JavaScript runtime — runs the local Next.js server inside the desktop app.',
      homepage: 'https://nodejs.org',
      repository: 'https://github.com/nodejs/node',
      textUrl: 'https://raw.githubusercontent.com/nodejs/node/main/LICENSE',
    },
    {
      name: 'ONNX Runtime (bundled, CREPE)',
      version: '1.23.2', // Default aus scripts/download-onnxruntime.mjs
      license: 'MIT',
      author: 'Microsoft',
      description: 'Bundled inference runtime executing the CREPE pitch-detection model.',
      homepage: 'https://onnxruntime.ai',
      repository: 'https://github.com/microsoft/onnxruntime',
      textUrl: 'https://raw.githubusercontent.com/microsoft/onnxruntime/main/LICENSE',
    },
  ];
  for (const r of RUNTIME_ENTRIES) {
    const text = await cachedRemoteText(r.textUrl);
    if (!text) crateWarnings.push(`Kein Lizenztext geladen für ${r.name} (${r.textUrl}).`);
    crates.push({
      name: r.name,
      version: r.version,
      license: r.license,
      author: r.author,
      description: r.description,
      homepage: r.homepage,
      repository: r.repository,
      textKey: textKeyOf(text),
    });
  }
  try {
    mkdirSync(dirname(runtimeCachePath), { recursive: true });
    writeFileSync(runtimeCachePath, JSON.stringify(runtimeTexts));
  } catch { /* Cache schreiben ist optional */ }

  // ── Gebündelte Webfonts: next/font lädt Geist/Geist Mono zur Build-Zeit
  //    selbst-gehostet ins Web-Bundle (Google-Fonts-Kopie → SIL OFL 1.1).
  //    Lizenztexte aus dem google/fonts-Repo — dieselbe Quelle, aus der
  //    next/font beim Build zieht; im selben Text-Cache abgelegt.
  const FONT_ENTRIES = [
    {
      name: 'Geist (bundled webfont)',
      version: '',
      license: 'OFL-1.1',
      author: 'Vercel',
      description: 'Self-hosted UI font (next/font) — the bundled copy comes from Google Fonts.',
      homepage: 'https://fonts.google.com/specimen/Geist',
      repository: 'https://github.com/google/fonts',
      textUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/geist/OFL.txt',
    },
    {
      name: 'Geist Mono (bundled webfont)',
      version: '',
      license: 'OFL-1.1',
      author: 'Vercel',
      description: 'Self-hosted monospace font (next/font) — the bundled copy comes from Google Fonts.',
      homepage: 'https://fonts.google.com/specimen/Geist+Mono',
      repository: 'https://github.com/google/fonts',
      textUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/geistmono/OFL.txt',
    },
  ];
  for (const f of FONT_ENTRIES) {
    const text = await cachedRemoteText(f.textUrl);
    if (!text) crateWarnings.push(`Kein Lizenztext geladen für ${f.name} (${f.textUrl}).`);
    packages.push({
      name: f.name,
      version: f.version,
      license: f.license,
      author: f.author,
      description: f.description,
      homepage: f.homepage,
      repository: f.repository,
      textKey: textKeyOf(text),
    });
  }
  packages.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  crates.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));

  const inventory = {
    generatedAt: new Date().toISOString(),
    appVersion: rootPkg.version ?? '',
    count: packages.length,
    packages,
    crateCount: crates.length,
    crates,
    // Dedup-Tabelle: textKey → vollständiger Lizenztext.
    sharedTexts: Object.fromEntries(sharedTexts),
  };

  const outFile = join(rootDir, 'public', 'oss-licenses.json');
  mkdirSync(dirname(outFile), { recursive: true });
  const json = JSON.stringify(inventory);
  writeFileSync(outFile, json);

  return {
    count: packages.length,
    crateCount: crates.length,
    missingLicenses: unknownLicense,
    missingPackages: missing,
    crateWarnings,
    bytes: Buffer.byteLength(json),
  };
}

// ── CLI-Aufruf (nur wenn direkt gestartet, nicht bei import durch prepare-bundle) ──
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  try {
    const result = await generateOssLicenses();
    console.log(`\x1b[36m[licenses]\x1b[0m public/oss-licenses.json erzeugt: ${result.count} Pakete + ${result.crateCount ?? 0} Crates, ${(result.bytes / 1024).toFixed(1)} KB`);
    if (result.missingPackages.length) {
      console.log(`\x1b[33m[licenses][WARN]\x1b[0m Nicht gefunden (nicht installiert?): ${result.missingPackages.join(', ')}`);
    }
    if (result.missingLicenses.length) {
      console.log(`\x1b[33m[licenses][WARN]\x1b[0m Ohne Lizenzangabe (im About-Tab als „unbekannt" markiert): ${result.missingLicenses.join(', ')}`);
    }
    if (result.crateWarnings?.length) {
      console.log(`\x1b[33m[licenses][WARN]\x1b[0m Crates/Runtimes — ${result.crateWarnings.length} Hinweis(e): ${result.crateWarnings.slice(0, 3).join(' | ')}`);
    }
    console.log('\x1b[36m[licenses]\x1b[0m Fertig.');
  } catch (err) {
    console.error(`\x1b[31m[licenses][FAIL]\x1b[0m ${err?.message ?? err}`);
    process.exit(1);
  }
}
