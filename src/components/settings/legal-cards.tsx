'use client';

// ─────────────────────────────────────────────────────────────────────────────
// Rechtliche Karten für den About-Tab: Impressum (§ 5 DDG) und
// Datenschutzerklärung (DSGVO) mit internationalem Layered-Modell.
//
// • Die Rechtstexte selbst leben in src/lib/legal/legal-texts.ts (deutsche
//   Fassung = rechtlich verbindliche Referenz) und werden hier gerendert.
// • Solange die Anbieterangaben dort noch Platzhalter enthalten, zeigt die
//   Impressum-Karte einen Warnhinweis (amber) — das Impressum ist bis dahin
//   unvollständig, § 5 DDG verlangt vollständige Angaben.
// • Datenschutzerklärung mehrsprachig (Art. 12 DSGVO Transparenz):
//     1. Kurzfassung in der UI-Sprache (LEGAL_SUMMARIES, en-Fallback)
//     2. Vollständige deutsche Fassung (rechtlich verbindlich)
//     3. Länderhinweise für Nutzer außerhalb Deutschlands (COUNTRY_NOTES)
// • Bei nicht-deutscher UI-Sprache erscheint zusätzlich der Hinweis, dass
//   die deutsche Fassung verbindlich ist.
// • Anstands-Punkt „DSER-Update-Hinweis“: Beim Öffnen des About-Tabs wird das
//   lokal gemerkte Datum der zuletzt gesehenen Fassung mit LEGAL_TEXT_UPDATED
//   verglichen. Bei einer ABWEICHENDEN (älteren) Version erscheint einmalig
//   ein Banner über den Karten; beim allerersten Öffnen wird das Datum still
//   gespeichert (der Nutzer hat nie eine ältere Fassung gesehen).
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslation } from '@/lib/i18n/translations';
import { getItem, setItem, StorageKeys } from '@/lib/storage';
import {
  ChevronDown,
  ChevronRight,
  Landmark,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import {
  IMPRINT_SECTIONS,
  PRIVACY_SECTIONS,
  LEGAL_TEXT_UPDATED,
  LEGAL_COUNTRY_DISCLAIMER,
  COUNTRY_NOTES,
  LEGAL_SUMMARIES,
  imprintComplete,
} from '@/lib/legal/legal-texts';

interface LegalTextCardProps {
  /** data-testid-Stamm („legal-imprint-card“ → -toggle/-body). */
  testId: string;
  /** Titel-Icon (bereits mit Farbe/Größe versehen). */
  icon: ReactNode;
  /** Akzentklasse des Umschalt-Buttons (passt zur Kartenfarbe). */
  toggleClass: string;
  title: string;
  subtitle: string;
  sections: typeof IMPRINT_SECTIONS;
  /** Zeigt den Platzhalter-Warnhinweis (Anbieterangaben fehlen noch). */
  warnPlaceholder: boolean;
}

/** Eine aufklappbare Karte mit einem deutschen Rechtstext. */
function LegalTextCard({
  testId,
  icon,
  toggleClass,
  title,
  subtitle,
  sections,
  warnPlaceholder,
}: LegalTextCardProps) {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Card className="bg-white/5 border-white/10" data-testid={testId}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {icon}
          {title}
        </CardTitle>
        <p className="text-xs text-white/40 mt-1">{subtitle}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          variant="outline"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          data-testid={`${testId}-toggle`}
          className={toggleClass}
        >
          {open ? (
            <ChevronDown className="w-4 h-4 mr-2" aria-hidden />
          ) : (
            <ChevronRight className="w-4 h-4 mr-2" aria-hidden />
          )}
          {open ? t('settingsAbout.legalHide') : t('settingsAbout.legalShow')}
        </Button>

        {open && (
          <div className="space-y-3">
            {/* Anbieterangaben noch nicht eingetragen → Impressum unvollständig */}
            {warnPlaceholder && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-300"
              >
                <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                <span>{t('settingsAbout.legalPlaceholderNote')}</span>
              </div>
            )}

            {/* Nicht-deutsche UI: deutsche Fassung ist verbindlich */}
            {language !== 'de' && (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs leading-relaxed text-white/50">
                {t('settingsAbout.legalGermanNote')}
              </div>
            )}

            {/* Rechtstext — scrollbar (UI-Regel: lange Listen/Texte begrenzen) */}
            <div
              className="max-h-[26rem] overflow-y-auto pr-2 space-y-4"
              data-testid={`${testId}-body`}
            >
              {sections.map((section) => (
                <section key={section.heading} className="space-y-1.5">
                  <h4 className="text-sm font-semibold text-white/85">
                    {section.heading}
                  </h4>
                  {section.paragraphs.map((p, i) => (
                    <p key={i} className="text-xs leading-relaxed text-white/60">
                      {p}
                    </p>
                  ))}
                </section>
              ))}
            </div>

            <p className="text-[11px] text-white/30">
              {t('settingsAbout.legalUpdated')} {LEGAL_TEXT_UPDATED}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Datenschutzerklärung als eigene Karte — erweitert um das Layered-Modell:
 * Kurzfassung in der UI-Sprache → verbindliche deutsche Gesamtfassung →
 * Länderhinweise. Nur diese Karte braucht die zusätzlichen Blöcke, daher
 * kein generischer Slot in LegalTextCard, sondern eine spezialisierte
 * Variante (gleiche Optik, gleiche data-testids).
 */
function PrivacyLegalCard() {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);

  const showTranslated = language !== 'de';
  const summaryLines =
    LEGAL_SUMMARIES[language] ?? LEGAL_SUMMARIES.en ?? [];

  return (
    <Card className="bg-white/5 border-white/10" data-testid="legal-privacy-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden />
          {t('settingsAbout.legalPrivacyTitle')}
        </CardTitle>
        <p className="text-xs text-white/40 mt-1">
          {t('settingsAbout.legalPrivacySubtitle')}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          variant="outline"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          data-testid="legal-privacy-card-toggle"
          className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
        >
          {open ? (
            <ChevronDown className="w-4 h-4 mr-2" aria-hidden />
          ) : (
            <ChevronRight className="w-4 h-4 mr-2" aria-hidden />
          )}
          {open ? t('settingsAbout.legalHide') : t('settingsAbout.legalShow')}
        </Button>

        {open && (
          <div className="space-y-3">
            {/* Anbieterangaben noch nicht eingetragen → Hinweis wie im Impressum */}
            {!imprintComplete && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-300"
              >
                <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                <span>{t('settingsAbout.legalPlaceholderNote')}</span>
              </div>
            )}

            {/* Nicht-deutsche UI: deutsche Fassung ist verbindlich */}
            {showTranslated && (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs leading-relaxed text-white/50">
                {t('settingsAbout.legalGermanNote')}
              </div>
            )}

            {/* 1. Layer: Kurzfassung in der UI-Sprache (Art. 12 Transparenz) */}
            {showTranslated && summaryLines.length > 0 && (
              <div data-testid="legal-privacy-summary">
                <div className="text-[11px] uppercase tracking-wider text-white/40 mb-2">
                  {t('settingsAbout.legalSummaryHeading')}
                </div>
                <ul className="space-y-1.5">
                  {summaryLines.map((line, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 text-xs leading-relaxed text-white/70"
                    >
                      <span
                        className="text-emerald-400 shrink-0 select-none"
                        aria-hidden
                      >
                        •
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 2. Layer: vollständige deutsche Fassung + Länderhinweise */}
            <div
              className="max-h-[26rem] overflow-y-auto pr-2 space-y-4"
              data-testid="legal-privacy-card-body"
            >
              {showTranslated && (
                <h4 className="text-sm font-semibold text-white/85 border-t border-white/10 pt-3">
                  {t('settingsAbout.legalFullHeading')}
                </h4>
              )}

              {PRIVACY_SECTIONS.map((section) => (
                <section key={section.heading} className="space-y-1.5">
                  <h4 className="text-sm font-semibold text-white/85">
                    {section.heading}
                  </h4>
                  {section.paragraphs.map((p, i) => (
                    <p key={i} className="text-xs leading-relaxed text-white/60">
                      {p}
                    </p>
                  ))}
                </section>
              ))}

              {/* 3. Layer: Länderhinweise (immer sichtbar — auch für
                  deutschsprachige Nutzer, z. B. in Österreich/Schweiz) */}
              <div
                className="border-t border-white/10 pt-3 space-y-3"
                data-testid="legal-privacy-countries"
              >
                <div className="text-[11px] uppercase tracking-wider text-white/40">
                  {t('settingsAbout.legalCountriesHeading')}
                </div>
                <p className="text-xs leading-relaxed text-white/50 italic">
                  {LEGAL_COUNTRY_DISCLAIMER}
                </p>
                {COUNTRY_NOTES.map((note) => (
                  <div key={note.region} className="space-y-1">
                    <div className="text-xs font-semibold text-white/80">
                      {note.region}
                    </div>
                    {note.lines.map((line, i) => (
                      <p
                        key={i}
                        className="text-xs leading-relaxed text-white/60"
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <p className="text-[11px] text-white/30">
              {t('settingsAbout.legalUpdated')} {LEGAL_TEXT_UPDATED}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Impressum + Datenschutzerklärung als Kartenpaar für den About-Tab.
 *  Darüber ggf. das einmalige „Datenschutzerklärung aktualisiert“-Banner. */
export function LegalCards() {
  const { t } = useTranslation();

  // ── DSER-Update-Hinweis (Anstands-Punkt) ─────────────────────────────
  // Erster Öffnungsvorgang: still merken, kein Banner. Danach: Banner nur,
  // wenn die lokal gemerkte Fassung von LEGAL_TEXT_UPDATED abweicht.
  const [updateNotice, setUpdateNotice] = useState(false);

  useEffect(() => {
    const seen = getItem(StorageKeys.LEGAL_TEXT_SEEN);
    if (seen === null) {
      setItem(StorageKeys.LEGAL_TEXT_SEEN, LEGAL_TEXT_UPDATED);
    } else if (seen !== LEGAL_TEXT_UPDATED) {
      // React-Compiler (set-state-in-effect): Banner im Microtask setzen —
      // ein Frame später, visuell unmerklich (gleiche Konvention wie R67).
      void Promise.resolve().then(() => setUpdateNotice(true));
    }
  }, []);

  const dismissUpdateNotice = () => {
    setItem(StorageKeys.LEGAL_TEXT_SEEN, LEGAL_TEXT_UPDATED);
    setUpdateNotice(false);
  };

  return (
    <>
      {updateNotice && (
        <div
          role="status"
          data-testid="legal-update-notice"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3"
        >
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-emerald-200">
              {t('settingsAbout.legalUpdateTitle')}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-white/70">
              {t('settingsAbout.legalUpdateBody').replace('{date}', LEGAL_TEXT_UPDATED)}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={dismissUpdateNotice}
            data-testid="legal-update-notice-dismiss"
            className="h-7 shrink-0 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/10"
          >
            {t('settingsAbout.legalUpdateDismiss')}
          </Button>
        </div>
      )}

      <LegalTextCard
        testId="legal-imprint-card"
        icon={
          <Landmark className="w-5 h-5 text-amber-400 shrink-0" aria-hidden />
        }
        toggleClass="border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
        title={t('settingsAbout.legalImprintTitle')}
        subtitle={t('settingsAbout.legalImprintSubtitle')}
        sections={IMPRINT_SECTIONS}
        warnPlaceholder={!imprintComplete}
      />
      <PrivacyLegalCard />
    </>
  );
}
