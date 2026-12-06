'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Difficulty } from '@/types/game';
import { useTranslation } from '@/lib/i18n/translations';
import { detectLocalIP, buildCompanionUrl } from '@/lib/qr-code';
import { useQRCode } from '@/hooks/use-qr-code';
import { useCompanionHttpsInfo } from '@/hooks/use-companion-https-info';
import { QrWlanHint } from '@/components/qr-wlan-hint';
import type { PartyGameConfig, GameSettingConfig } from './unified-party-setup.types';

// ===================== SETTING CONTROL =====================

function SettingControl({
  setting, value, onChange,
}: {
  setting: GameSettingConfig;
  value: string | number | boolean;
  onChange: (_key: string, _value: string | number | boolean) => void;
}) {
  const { t } = useTranslation();
  const label = setting.labelKey ? t(setting.labelKey) : setting.label;
  const rawDescription = setting.descriptionKey ? t(setting.descriptionKey) : setting.description;
  // 6 (user request): einheitliche Typografie über ALLE Setups —
  // Unterpunkt-Überschrift größer & weiß (wie "Dynamische Schwierigkeit"),
  // Erklärung darunter kleiner. Descriptions mit {n}-Platzhalter (z. B.
  // brEliminationIntervalDesc) bekommen den aktuellen Wert eingesetzt,
  // statt den Platzhalter roh anzuzeigen.
  const description = rawDescription && rawDescription.includes('{n}')
    ? rawDescription.replace('{n}', String(value))
    : rawDescription;

  switch (setting.type) {
    case 'slider':
      return (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <label className="text-base font-medium text-white block">{label}</label>
            <span className="text-sm text-cyan-400 font-semibold tabular-nums">
              {value}{setting.unit || ''}
            </span>
          </div>
          {description && <p className="text-sm text-white/60">{description}</p>}
          <input
            type="range" min={setting.min} max={setting.max} step={setting.step}
            value={typeof value === 'boolean' ? (value ? 1 : 0) : value}
            onChange={(e) => onChange(setting.key, Number(e.target.value))}
            className="w-full accent-cyan-500"
          />
          <div className="flex justify-between text-xs text-white/40">
            <span>{setting.min}{setting.unit || ''}</span>
            <span>{setting.max}{setting.unit || ''}</span>
          </div>
        </div>
      );
    case 'toggle':
      return (
        <div className="py-2">
          {/* 3.2.3 (user request): An/Aus-Button steht jetzt LINKS neben dem
              Label (wie die Buttons der Select-Optionen darunter) statt am
              rechten Rand — übersichtlicher. */}
          <div className="flex items-center gap-3 flex-wrap">
            <label className="text-base font-medium text-white">{label}</label>
            <Button
              variant={value ? 'default' : 'outline'}
              size="sm"
              onClick={() => onChange(setting.key, !value)}
              className={value ? 'bg-cyan-500 hover:bg-cyan-600' : 'border-white/20'}
            >
              {value ? t('unifiedSetup.on') : t('unifiedSetup.off')}
            </Button>
          </div>
          {description && <p className="text-sm text-white/60 mt-1">{description}</p>}
        </div>
      );
    case 'select':
      return (
        <div className="space-y-2">
          <label className="text-base font-medium text-white block">{label}</label>
          {/* 3.2.2 (user request): kurze Erklärung auch bei Auswahl-Regeln —
              bisher wurden descriptions nur bei Toggles gerendert. */}
          {description && <p className="text-sm text-white/60">{description}</p>}
          <div className="flex gap-2 flex-wrap">
            {setting.options?.map(opt => (
              <Button
                key={String(opt.value)}
                variant={value === opt.value ? 'default' : 'outline'}
                onClick={() => onChange(setting.key, opt.value)}
                className={value === opt.value ? 'bg-cyan-500 hover:bg-cyan-600' : 'border-white/20'}
              >
                {opt.labelKey ? t(opt.labelKey) : opt.label}
              </Button>
            ))}
          </div>
        </div>
      );
    default:
      return null;
  }
}

// ===================== COMPANION QR CARD =====================

/**
 * QR code card for connecting the Companion App — placed below the game
 * explanation in the setup sidebar so players can join without leaving
 * the settings screen. Includes the "connect to the same Wi-Fi first" hint.
 */
function CompanionQrCard() {
  const { t } = useTranslation();
  const [localIP, setLocalIP] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    detectLocalIP().then(ip => {
      if (!cancelled) setLocalIP(ip);
    }).catch(() => { /* offline — QR stays hidden */ });
    return () => { cancelled = true; };
  }, []);

  // R60-D: Reaktiver HTTPS-Info-Cache — Boot-Hydration/DuckDNS-Änderungen
  // triggern den Re-Render, der Companion-QR baut sich damit automatisch auf
  // die DuckDNS-Domain um (statt auf der IP-URL stehen zu bleiben).
  const httpsInfo = useCompanionHttpsInfo();
  void httpsInfo; // bewusste Re-Render-Abhängigkeit

  const qrCodeSrc = useQRCode(localIP ? buildCompanionUrl(localIP) : '', 160);

  if (!localIP) return null;

  return (
    <Card className="bg-white/5 border-white/10 mt-4">
      <CardContent className="pt-6">
        <h3 className="font-bold text-white/90 mb-1 text-sm">{t('unifiedSetup.qrCompanionTitle')}</h3>
        <p className="text-xs text-white/40 mb-3">{t('unifiedSetup.qrScanToConnect')}</p>
        <div className="flex justify-center">
          {qrCodeSrc ? (
            <img
              src={qrCodeSrc}
              alt={t('unifiedSetup.qrCompanionTitle')}
              className="w-32 h-32 rounded-lg bg-white p-1 shadow-lg"
            />
          ) : (
            <div className="w-32 h-32 rounded-lg bg-white/10 animate-pulse flex items-center justify-center text-white/30 text-xs">
              ⋯
            </div>
          )}
        </div>
        {/* Wi-Fi hint under EVERY companion QR code (user request 1.1) */}
        <QrWlanHint />
      </CardContent>
    </Card>
  );
}

// ===================== GAME SIDEBAR =====================

export function GameSidebar({ config }: { config: PartyGameConfig }) {
  const { t } = useTranslation();

  // Build extended description from indexed translation keys
  const extendedDesc = useMemo(() => {
    const lines: string[] = [];
    for (let i = 0; i < 10; i++) {
      const key = `extendedDesc.${config.extendedDescriptionKey}.${i}`;
      const val = t(key);
      if (val === key) break; // key not found — t() returns the key itself as fallback
      lines.push(val);
    }
    return lines;
  }, [t, config.extendedDescriptionKey]);

  return (
    <div className="hidden lg:block w-64 flex-shrink-0">
      <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-1 sidebar-scroll">
        <Card className={`bg-gradient-to-br ${config.color} border-0`}>
          <CardContent className="pt-6">
            <div className="text-6xl mb-4">{config.icon}</div>
            <h2 className="text-2xl font-bold text-white mb-2">{config.titleKey ? t(config.titleKey) : config.title}</h2>
            <p className="text-white/80 mb-4">{config.descriptionKey ? t(config.descriptionKey) : config.description}</p>
            <div className="bg-black/20 rounded-lg p-4 space-y-2">
              <h3 className="font-bold text-white/90 mb-2">{t('unifiedSetup.howItWorks')}</h3>
              {extendedDesc.map((desc, i) => (
                <p key={i} className="text-sm text-white/70">{desc}</p>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <Badge className="bg-white/20 text-white">{config.minPlayers}-{config.maxPlayers} {t('unifiedSetup.playerCountLabel')}</Badge>
              {config.supportsCompanionApp && (
                <Badge className="bg-purple-500/30 text-purple-200">📱 {t('unifiedSetup.companionBadge')}</Badge>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Companion QR below the game explanation — join without leaving the setup.
            R83/H: ONLY for modes that actually support the companion app.
            Pass-the-Mic (and Duel) sing exclusively via desktop microphones —
            a companion QR there is confusing, so it is not rendered. */}
        {config.supportsCompanionApp && <CompanionQrCard />}
      </div>
    </div>
  );
}

// ===================== MOBILE GAME HEADER =====================

export function MobileGameHeader({ config }: { config: PartyGameConfig }) {
  const { t } = useTranslation();
  return (
    <div className="lg:hidden mb-6">
      <Card className={`bg-gradient-to-br ${config.color} border-0`}>
        <CardContent className="py-4">
          <div className="flex items-center gap-4">
            <div className="text-5xl">{config.icon}</div>
            <div>
              <h3 className="font-bold text-lg text-white">{config.titleKey ? t(config.titleKey) : config.title}</h3>
              <p className="text-white/80 text-sm">{config.descriptionKey ? t(config.descriptionKey) : config.description}</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ===================== SETTINGS PANEL =====================

export function SettingsPanel({
  config, settings, difficulty, onSettingChange, onDifficultyChange,
}: {
  config: PartyGameConfig;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  settings: Record<string, any>;
  difficulty: Difficulty;
  onSettingChange: (_key: string, _value: string | number | boolean) => void;
  onDifficultyChange: (_d: Difficulty) => void;
}) {
  const { t } = useTranslation();
  // 1.1 (user request): der Difficulty-Regler wird jetzt IMMER gerendert —
  // vorher kehrte das Panel bei modes ohne Extra-Einstellungen (Pass the
  // Mic) früh mit null zurück und die Schwierigkeit fehlte komplett im
  // Setup, obwohl sie Teil des Start-Ergebnisses ist.
  return (
    <Card className="bg-white/5 border-white/10 mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><span className="text-xl">⚙️</span>{t('unifiedSetup.gameSettings')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {config.settings.map(s => (
          <SettingControl key={s.key} setting={s} value={settings[s.key]} onChange={onSettingChange} />
        ))}
        <div className={config.settings.length > 0 ? 'pt-4 border-t border-white/10' : undefined}>
          <label className="text-base font-medium text-white mb-2 block">{t('unifiedSetup.difficulty')}</label>
          <div className="flex gap-2">
            {(['easy', 'medium', 'hard'] as Difficulty[]).map(diff => (
              <Button
                key={diff}
                variant={difficulty === diff ? 'default' : 'outline'}
                onClick={() => onDifficultyChange(diff)}
                className={difficulty === diff ? `bg-gradient-to-r ${config.color}` : 'border-white/20'}
              >
                {t(`difficulty.${diff}`)}
              </Button>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
