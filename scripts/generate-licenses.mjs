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
 *   4. Sortiert als JSON nach public/ schreiben. Die About-Karte lädt die
 *      Datei lazy per fetch() — sie landet damit NICHT im JS-Bundle.
 *
 * Aufruf:
 *   node scripts/generate-licenses.mjs        (Standalone)
 *   — oder via prepare-bundle.mjs (Step 1.5), das vor jedem Build neu generiert.
 *
 * Das Skript ist bewusst abhängigkeitsfrei (nur node:fs/node:path/node:url).
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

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
      licenseText: findLicenseText(dir),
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

  const inventory = {
    generatedAt: new Date().toISOString(),
    appVersion: rootPkg.version ?? '',
    count: packages.length,
    packages,
  };

  const outFile = join(rootDir, 'public', 'oss-licenses.json');
  mkdirSync(dirname(outFile), { recursive: true });
  const json = JSON.stringify(inventory);
  writeFileSync(outFile, json);

  return {
    count: packages.length,
    missingLicenses: unknownLicense,
    missingPackages: missing,
    bytes: Buffer.byteLength(json),
  };
}

// ── CLI-Aufruf (nur wenn direkt gestartet, nicht bei import durch prepare-bundle) ──
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  try {
    const result = await generateOssLicenses();
    console.log(`\x1b[36m[licenses]\x1b[0m public/oss-licenses.json erzeugt: ${result.count} Pakete, ${(result.bytes / 1024).toFixed(1)} KB`);
    if (result.missingPackages.length) {
      console.log(`\x1b[33m[licenses][WARN]\x1b[0m Nicht gefunden (nicht installiert?): ${result.missingPackages.join(', ')}`);
    }
    if (result.missingLicenses.length) {
      console.log(`\x1b[33m[licenses][WARN]\x1b[0m Ohne Lizenzangabe (im About-Tab als „unbekannt" markiert): ${result.missingLicenses.join(', ')}`);
    }
    console.log('\x1b[36m[licenses]\x1b[0m Fertig.');
  } catch (err) {
    console.error(`\x1b[31m[licenses][FAIL]\x1b[0m ${err?.message ?? err}`);
    process.exit(1);
  }
}
