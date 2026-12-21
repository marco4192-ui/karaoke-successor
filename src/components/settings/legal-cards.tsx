'use client';

// ─────────────────────────────────────────────────────────────────────────────
// Rechtliche Karten für den About-Tab: Impressum (§ 5 DDG) und
// Datenschutzerklärung (DSGVO).
//
// • Die Rechtstexte selbst leben in src/lib/legal/legal-texts.ts (deutsche
//   Fassung = rechtlich verbindliche Referenz) und werden hier gerendert.
// • Solange die Anbieterangaben dort noch Platzhalter enthalten, zeigt die
//   Impressum-Karte einen Warnhinweis (amber) — das Impressum ist bis dahin
//   unvollständig, § 5 DDG verlangt vollständige Angaben.
// • Bei nicht-deutscher UI-Sprache erscheint ein Hinweis, dass die deutsche
//   Fassung verbindlich ist.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslation } from '@/lib/i18n/translations';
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
  imprintComplete,
  type LegalSection,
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
  sections: LegalSection[];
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

/** Impressum + Datenschutzerklärung als Kartenpaar für den About-Tab. */
export function LegalCards() {
  const { t } = useTranslation();

  return (
    <>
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
      <LegalTextCard
        testId="legal-privacy-card"
        icon={
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden />
        }
        toggleClass="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
        title={t('settingsAbout.legalPrivacyTitle')}
        subtitle={t('settingsAbout.legalPrivacySubtitle')}
        sections={PRIVACY_SECTIONS}
        warnPlaceholder={!imprintComplete}
      />
    </>
  );
}
