'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/i18n/translations';
import { setItem, getItem } from '@/lib/storage';

// ===================== R54: Zertifikat-Einrichtung (Cert Setup) =====================
// Einmalige Einrichtung auf dem Handy: Root-CA des Karaoke-Servers herunter-
// laden und installieren → der Browser vertraut der HTTPS-Verbindung dauer-
// haft (KEINE Zertifikats-Warnung mehr, auch nach IP-Wechseln nicht, weil
// nur der Leaf neu signiert wird).
//
// Sichtbarkeit:
//  - unsicherer Kontext (http://<LAN-IP>): Banner bleibt (nach Wegklick)
//    pro Session sichtbar — hier ist die Einrichtung am relevantesten.
//  - sicherer Kontext (https://): wird EINMAL angeboten (persistent weg-
//    klickbar) — wer die Warnung schon umgangen hat, kann sie dauerhaft
//    loswerden.

const STORAGE_KEY_DISMISSED_HTTPS = 'kz-cert-setup-dismissed-https';
const STORAGE_KEY_DISMISSED_HTTP = 'kz-cert-setup-dismissed-http';

export interface MobileCertSetupProps {
  /** HTTPS-Port des Servers (null = kein HTTPS-Listener aktiv). */
  httpsPort: number | null;
  /** true, wenn die Seite über http://<LAN-IP> geladen wurde. */
  insecureContext: boolean;
  /** R55: DuckDNS-Domain mit aktivem ECHTEM Zertifikat (Lets Encrypt)
   * oder null. Ist sie gesetzt, gibt es nichts zu installieren — das
   * Banner bleibt komplett weg (jedes Handy vertraut automatisch). */
  trustedDomain?: string | null;
}

export function MobileCertSetup({ httpsPort, insecureContext, trustedDomain }: MobileCertSetupProps) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  const [isIos, setIsIos] = useState(false);
  const [showSteps, setShowSteps] = useState(false);

  // Dismiss-Status aus dem localStorage (persistent über HTTPS, pro Session
  // über HTTP — je nach Kontext) + Plattform-Erkennung.
  // React-Compiler (set-state-in-effect): alle Werte im Microtask nach dem
  // Commit setzen (SSR-safe; insecureContext-Wechsel gibt es praktisch nie).
  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        setDismissed(insecureContext
          ? sessionStorage.getItem(STORAGE_KEY_DISMISSED_HTTP) === '1'
          : getItem(STORAGE_KEY_DISMISSED_HTTPS) === '1');
      } catch {
        setDismissed(false);
      }
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      setIsIos(/iPad|iPhone|iPod/.test(ua));
      setShowSteps(false);
    });
  }, [insecureContext]);

  // Ohne HTTPS-Listener gibt es nichts einzurichten; nach dem Wegklicken
  // bleibt das Banner weg (HTTPS: dauerhaft; HTTP: bis zur nächsten Session).
  // R55: Mit aktivem Let's-Encrypt-Zertifikat gibt es ÜBERHAUPT nichts zu
  // tun — kein Banner (die Installations-Schritte wären verwirrend, da
  // nichts installiert werden muss und keine Warnung erscheint).
  if (httpsPort === null || dismissed === true || trustedDomain) return null;

  const dismiss = () => {
    try {
      if (insecureContext) sessionStorage.setItem(STORAGE_KEY_DISMISSED_HTTP, '1');
      else setItem(STORAGE_KEY_DISMISSED_HTTPS, '1');
    } catch { /* localStorage gesperrt — nur State setzen */ }
    setDismissed(true);
  };

  const openHttps = () => {
    if (typeof window === 'undefined') return;
    // R55: Bevorzugt auf die vertrauenswürdige DuckDNS-Domain wechseln —
    // dort gilt das echte Zertifikat OHNE Warnung. Fallback (lokale CA):
    // gleicher Hostname + HTTPS-Port.
    if (trustedDomain) {
      const portPart = httpsPort && httpsPort !== 443 ? ':' + httpsPort : '';
      window.location.href = `https://${trustedDomain}${portPart}${window.location.pathname}${window.location.search}`;
      return;
    }
    const port = httpsPort ? ':' + httpsPort : '';
    window.location.href = 'https://' + window.location.hostname + port + window.location.pathname + window.location.search;
  };

  return (
    <div
      data-testid="mobile-cert-setup"
      className="mx-3 mb-3 rounded-2xl border border-cyan-500/30 bg-cyan-950/60 p-3.5 backdrop-blur-md"
    >
      <div className="flex items-start gap-3">
        <span className="shrink-0 text-xl leading-none" aria-hidden="true">🔒</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-white">
            {t('mobile.certSetupTitle')}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-white/65">
            {t('mobile.certSetupWhy')}
          </p>

          {/* Plattform-abhängige Schritt-für-Schritt-Anleitung (einklappbar) */}
          {!showSteps ? (
            <button
              type="button"
              onClick={() => setShowSteps(true)}
              className="mt-2 text-xs font-semibold text-cyan-300 underline underline-offset-2 active:opacity-70"
            >
              {t('mobile.certSetupShowSteps')}
            </button>
          ) : (
            <ol className="mt-2.5 space-y-1.5 text-xs text-white/75">
              {isIos ? (
                <>
                  <li className="flex gap-2"><span className="shrink-0 font-bold text-cyan-300">1.</span><span>{t('mobile.certSetupIos1')}</span></li>
                  <li className="flex gap-2"><span className="shrink-0 font-bold text-cyan-300">2.</span><span>{t('mobile.certSetupIos2')}</span></li>
                  <li className="flex gap-2"><span className="shrink-0 font-bold text-cyan-300">3.</span><span>{t('mobile.certSetupIos3')}</span></li>
                </>
              ) : (
                <>
                  <li className="flex gap-2"><span className="shrink-0 font-bold text-cyan-300">1.</span><span>{t('mobile.certSetupAndroid1')}</span></li>
                  <li className="flex gap-2"><span className="shrink-0 font-bold text-cyan-300">2.</span><span>{t('mobile.certSetupAndroid2')}</span></li>
                </>
              )}
            </ol>
          )}

          {/* Aktionen */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a
              href="/api/mobile?action=ca-cert"
              download="afterten-karaoke-ca.crt"
              onClick={() => {
                if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(10);
              }}
              className="flex-1 rounded-xl bg-cyan-500/90 px-3.5 py-2.5 text-center text-sm font-bold text-black active:scale-[0.98] transition-transform"
            >
              ⬇️ {t('mobile.certSetupDownload')}
            </a>
            {insecureContext && (
              <button
                type="button"
                onClick={openHttps}
                className="flex-1 rounded-xl bg-white/10 border border-white/20 px-3.5 py-2.5 text-sm font-bold text-white/80 active:scale-[0.98] transition-transform"
              >
                {t('mobile.certSetupContinueHttps')} →
              </button>
            )}
          </div>
          {insecureContext && (
            <p className="mt-2 text-[11px] leading-relaxed text-white/50">
              {t('mobile.certSetupDoneHint')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('mobile.certSetupLater')}
          title={t('mobile.certSetupLater')}
          className="shrink-0 rounded-full bg-white/10 p-1.5 text-xs text-white/60 active:scale-90 transition-transform"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
