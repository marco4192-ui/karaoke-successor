'use client';

// ─────────────────────────────────────────────────────────────────────────────
// „Eigene Inhalte & Medien“ (About-Tab)
//
// Klärt den Lizenzstatus der mitgelieferten Medien:
//   • „infinity-clock“ — Intro-Video des Startbildschirms: KI-generiert
//   • „Under the Glare“ — Titelmusik des Startbildschirms: KI-generiert
//   • UI, Themes & Brand-Assets — Eigenentwicklung der App
//
// Die Kennzeichnung als KI-generiert ist bewusst sichtbar (Transparenz; die
// Rechtstexte erwähnen es zusätzlich unter „Urheberrecht“/„KI-generierte
// Inhalte“). Badge-Farben folgen der Neon-Palette (Fuchsia = KI, Emerald =
// Eigenentwicklung — kein Blau/Indigo).
// ─────────────────────────────────────────────────────────────────────────────

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslation } from '@/lib/i18n/translations';
import { Clapperboard, FileAudio, Palette, Sparkles } from 'lucide-react';

/** Badge: KI-generiert (Fuchsia-Akzent). */
const AI_BADGE_CLASS =
  'bg-fuchsia-500/10 text-fuchsia-300 border-fuchsia-500/30';
/** Badge: Eigenentwicklung (Emerald-Akzent). */
const OWN_BADGE_CLASS =
  'bg-emerald-500/10 text-emerald-300 border-emerald-500/30';

/** Eine Medien-Zeile: Icon, Name, Rolle, Badge. */
function MediaRow({
  icon,
  name,
  nameClass,
  role,
  badge,
  badgeClass,
}: {
  icon: React.ReactNode;
  name: string;
  nameClass: string;
  role: string;
  badge: string;
  badgeClass: string;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5 flex items-start gap-3">
      <span className="shrink-0 mt-0.5">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className={nameClass}>{name}</span>
          <span
            className={`ml-auto text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${badgeClass}`}
          >
            {badge}
          </span>
        </div>
        <div className="text-xs text-white/40 mt-0.5">{role}</div>
      </div>
    </div>
  );
}

/** Medien- und Inhalts-Herkunft für den About-Tab. */
export function MediaCreditsCard() {
  const { t } = useTranslation();

  return (
    <Card className="bg-white/5 border-white/10" data-testid="media-credits-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-fuchsia-400 shrink-0" aria-hidden />
          {t('settingsAbout.mediaTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-white/60 leading-relaxed">
          {t('settingsAbout.mediaIntro')}
        </p>

        <div className="space-y-1.5" data-testid="media-credits-list">
          <MediaRow
            icon={
              <Clapperboard className="w-4 h-4 text-cyan-400" aria-hidden />
            }
            name="infinity-clock"
            nameClass="font-mono text-sm text-white/90"
            role={t('settingsAbout.mediaIntroVideo')}
            badge={t('settingsAbout.mediaAiBadge')}
            badgeClass={AI_BADGE_CLASS}
          />
          <MediaRow
            icon={<FileAudio className="w-4 h-4 text-pink-400" aria-hidden />}
            name="Under the Glare"
            nameClass="text-sm font-medium text-white/90"
            role={t('settingsAbout.mediaTitleMusic')}
            badge={t('settingsAbout.mediaAiBadge')}
            badgeClass={AI_BADGE_CLASS}
          />
          <MediaRow
            icon={<Palette className="w-4 h-4 text-amber-400" aria-hidden />}
            name={t('settingsAbout.mediaOwnRowName')}
            nameClass="text-sm font-medium text-white/90"
            role={t('settingsAbout.mediaOwnRowDesc')}
            badge={t('settingsAbout.mediaOwnBadge')}
            badgeClass={OWN_BADGE_CLASS}
          />
        </div>

        <p className="text-xs leading-relaxed text-white/50">
          {t('settingsAbout.mediaAiNote')}
        </p>
        <p className="text-xs leading-relaxed text-white/40">
          {t('settingsAbout.mediaUiNote')}
        </p>
      </CardContent>
    </Card>
  );
}
