'use client';

// ─────────────────────────────────────────────────────────────────────────────
// Open-Source-Danksagung (About-Tab)
//
// Die App steht auf den Schultern von 180+ Open-Source-Paketen. MIT/BSD/
// Apache-Lizenzen verlangen bei Auslieferung (Web-Bundle + Tauri-Desktop!)
// Copyright- + Lizenzhinweise — diese Karte macht daraus eine sichtbare
// Danksagung: kuratierte Kern-Module als Chips, darunter die vollständige,
// automatisch generierte Paketliste (public/oss-licenses.json, erzeugt von
// scripts/generate-licenses.mjs) mit Suche + vollem Lizenztext pro Paket.
//
// Die ~330 KB JSON wird bewusst NICHT gebundelt, sondern erst beim ersten
// Aufklappen per fetch() geladen (relativer Pfad — läuft in Dev, Standalone
// und Tauri gleichermaßen, da public/ überall mit ausgeliefert wird).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/lib/i18n/translations';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Heart,
  Loader2,
  PackageOpen,
  Search,
} from 'lucide-react';

/** Eintrag aus public/oss-licenses.json (generiert, nicht handgepflegt). */
interface OssPackage {
  name: string;
  version: string;
  license: string;
  author: string;
  homepage: string;
  repository: string;
  licenseText: string | null;
}

interface OssInventory {
  generatedAt: string;
  appVersion: string;
  count: number;
  packages: OssPackage[];
}

/**
 * Kuratierte Kern-Module für die Danksagungs-Chips — die menschliche
 * „Best-of"-Ebene über der automatischen Vollständigkeit. Reine
 * Projekt-Namen brauchen keine Übersetzung.
 */
const HIGHLIGHT_PROJECTS: { name: string; license: string; url: string }[] = [
  { name: 'React', license: 'MIT', url: 'https://react.dev' },
  { name: 'Next.js', license: 'MIT', url: 'https://nextjs.org' },
  { name: 'TypeScript', license: 'Apache-2.0', url: 'https://www.typescriptlang.org' },
  { name: 'Tailwind CSS', license: 'MIT', url: 'https://tailwindcss.com' },
  { name: 'Radix UI', license: 'MIT', url: 'https://www.radix-ui.com' },
  { name: 'shadcn/ui', license: 'MIT', url: 'https://ui.shadcn.com' },
  { name: 'Zustand', license: 'MIT', url: 'https://github.com/pmndrs/zustand' },
  { name: 'Socket.IO', license: 'MIT', url: 'https://socket.io' },
  { name: 'Tauri', license: 'MIT OR Apache-2.0', url: 'https://tauri.app' },
  { name: 'Lucide Icons', license: 'ISC', url: 'https://lucide.dev' },
  { name: 'pdf.js', license: 'Apache-2.0', url: 'https://mozilla.github.io/pdf.js' },
  { name: 'sharp', license: 'Apache-2.0', url: 'https://sharp.pixelplumbing.com' },
  { name: 'esbuild', license: 'MIT', url: 'https://esbuild.github.io' },
];

/** Farbkodierung der Lizenz-Badges — passt zur Neon-Palette (kein Blau/Indigo). */
function licenseBadgeClass(license: string): string {
  const l = license.toUpperCase();
  if (l === 'UNKNOWN' || l === 'UNLICENSED' || l === 'SEE LICENSE IN') {
    return 'bg-amber-500/10 text-amber-300 border-amber-500/30';
  }
  if (l.includes('GPL')) return 'bg-rose-500/10 text-rose-300 border-rose-500/30';
  if (/^(MIT|ISC|0BSD|ZLIB|UNLICENSE|CC0|CC-BY)/.test(l)) {
    return 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30';
  }
  if (/^(APACHE|BSD|MPL)/.test(l)) return 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30';
  return 'bg-white/5 text-white/70 border-white/20';
}

/** data-testid-sicherer Bezeichner aus einem Paketnamen (@scope/pkg → scope-pkg). */
function testIdOf(name: string): string {
  return name.replace(/[^a-zA-Z0-9]+/g, '-');
}

export function OssLicensesCard() {
  const { t, language } = useTranslation();

  const [open, setOpen] = useState(false);
  const [data, setData] = useState<OssInventory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  /** Namen des aktuell aufgeklappten Pakets (Accordion: immer max. eines). */
  const [expanded, setExpanded] = useState<string | null>(null);

  // Lazy-Fetch — bewusst im Click-Handler statt in einem Effect gestartet
  // (kein synchrones setState im Effect → keine kaskadierenden Renders).
  // Relative URL → funktioniert in Dev, Standalone-Bundle und Tauri
  // (public/ wird überall mitgeliefert). loading-Guard verhindert doppelte
  // Fetches; nach einem Fehler lädt ein erneutes Öffnen die Liste neu.
  const handleToggle = useCallback(() => {
    const next = !open;
    setOpen(next);
    if (next && !data && !loading) {
      setLoading(true);
      setError(null);
      fetch('oss-licenses.json')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<OssInventory>;
        })
        .then((json) => setData(json))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => setLoading(false));
    }
  }, [open, data, loading]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.packages;
    return data.packages.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.license.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q),
    );
  }, [data, query]);

  const generatedLabel = useMemo(() => {
    if (!data?.generatedAt) return '';
    try {
      return new Date(data.generatedAt).toLocaleDateString(language);
    } catch {
      return '';
    }
  }, [data, language]);

  return (
    <Card className="bg-white/5 border-white/10" data-testid="oss-licenses-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Heart className="w-5 h-5 text-pink-400 shrink-0" aria-hidden />
          {t('settingsAbout.ossTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Danksagungstext */}
        <p className="text-sm text-white/60 leading-relaxed">
          {t('settingsAbout.ossIntro')}
        </p>

        {/* Kuratierte Kern-Module */}
        <div>
          <div className="text-[11px] uppercase tracking-wider text-white/40 mb-2">
            {t('settingsAbout.ossHighlights')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {HIGHLIGHT_PROJECTS.map((p) => (
              <a
                key={p.name}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex items-baseline gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/70 transition-colors hover:border-pink-400/40 hover:text-pink-300"
              >
                <span className="font-medium">{p.name}</span>
                <span className="text-[10px] text-white/30 group-hover:text-pink-300/60">
                  {p.license}
                </span>
              </a>
            ))}
          </div>
        </div>

        {/* Vollständige Lizenzliste ein-/ausblenden */}
        <Button
          variant="outline"
          onClick={handleToggle}
          disabled={loading}
          data-testid="oss-toggle"
          className="border-pink-500/40 text-pink-300 hover:bg-pink-500/10"
        >
          {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden />}
          {open || loading
            ? t('settingsAbout.ossHide')
            : t('settingsAbout.ossShow')}
        </Button>

        {open && (
          <div className="space-y-3" data-testid="oss-list-section">
            {/* Fehlerzustand */}
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
              >
                {t('settingsAbout.ossLoadError')} ({error})
              </div>
            )}

            {data && (
              <>
                {/* Suche + Zähler */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="relative flex-1">
                    <Search
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30 pointer-events-none"
                      aria-hidden
                    />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t('settingsAbout.ossSearchPlaceholder')}
                      aria-label={t('settingsAbout.ossSearchPlaceholder')}
                      data-testid="oss-search"
                      className="pl-8 bg-white/5 border-white/10"
                    />
                  </div>
                  <Badge
                    variant="outline"
                    className="border-white/10 bg-white/5 text-white/50 shrink-0 self-start sm:self-center"
                  >
                    <PackageOpen className="w-3 h-3 mr-1" aria-hidden />
                    {filtered.length} / {data.count} {t('settingsAbout.ossPackages')}
                  </Badge>
                </div>

                {/* Paketliste — scrollbar mit globaler Custom-Scrollbar */}
                {filtered.length === 0 ? (
                  <p className="text-sm text-white/40 italic py-4 text-center">
                    {t('settingsAbout.ossNoResults')}
                  </p>
                ) : (
                  <div
                    className="max-h-96 overflow-y-auto pr-1 space-y-1.5"
                    data-testid="oss-list"
                  >
                    {filtered.map((pkg) => {
                      const link = pkg.homepage || pkg.repository || '';
                      const isOpen = expanded === pkg.name;
                      return (
                        <div
                          key={pkg.name}
                          className="rounded-lg border border-white/10 bg-white/[0.03] overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => setExpanded(isOpen ? null : pkg.name)}
                            aria-expanded={isOpen}
                            data-testid={`oss-row-${testIdOf(pkg.name)}`}
                            className="w-full flex items-start gap-2 px-3 py-2.5 text-left hover:bg-white/5 transition-colors"
                          >
                            {isOpen ? (
                              <ChevronDown className="w-4 h-4 text-white/40 shrink-0 mt-0.5" aria-hidden />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-white/40 shrink-0 mt-0.5" aria-hidden />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="font-mono text-sm text-white/90 break-all">
                                  {pkg.name}
                                </span>
                                <span className="text-xs text-white/40 shrink-0">
                                  v{pkg.version}
                                </span>
                                <span
                                  className={`ml-auto text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${licenseBadgeClass(pkg.license)}`}
                                >
                                  {pkg.license}
                                </span>
                              </span>
                              {pkg.author && (
                                <span className="block text-xs text-white/40 truncate mt-0.5">
                                  {pkg.author}
                                </span>
                              )}
                            </span>
                          </button>

                          {isOpen && (
                            <div className="px-3 pb-3 pt-2 border-t border-white/10">
                              {link && (
                                <a
                                  href={link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 underline underline-offset-2 break-all mb-2"
                                >
                                  {link}
                                  <ExternalLink className="w-3 h-3 shrink-0" aria-hidden />
                                </a>
                              )}
                              {pkg.licenseText ? (
                                <>
                                  <div className="text-[10px] uppercase tracking-wider text-white/30 mb-1">
                                    {t('settingsAbout.ossLicenseText')}
                                  </div>
                                  <pre
                                    data-testid="oss-license-text"
                                    className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-white/60 bg-black/20 rounded-lg p-3 border border-white/5"
                                  >
                                    {pkg.licenseText}
                                  </pre>
                                </>
                              ) : (
                                <p className="text-xs text-white/40 italic">
                                  {t('settingsAbout.ossNoLicenseText')}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Fußnote: Stand der Generierung */}
                <p className="text-[11px] text-white/30 leading-relaxed">
                  {t('settingsAbout.ossNote')}
                  {generatedLabel ? ` · ${generatedLabel}` : ''}
                </p>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
