// POST handlers for R55 DuckDNS / Let's Encrypt: 'https-domain' (save
// config + immediately issue the certificate) and 'https-domain-clear'
// (drop the config, return to the local CA of R54).
import { requireAuth } from '../mobile-state';
import type { HandlerContext } from './types';

// ===================== R55: DUCKDNS / LET'S ENCRYPT =====================
export async function handleHttpsDomain(ctx: HandlerContext, payload: unknown): Promise<Response> {
  const { request } = ctx;
  // DuckDNS-Konfiguration speichern + Zertifikat SOFORT ausstellen.
  // Host-only (requireAuth): Die Settings-UI läuft auf dem Desktop;
  // Handys dürfen die HTTPS-Konfiguration nicht ändern.
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const httpsPayload = payload as { domain?: unknown; token?: unknown };
  const { saveDomainConfig, issueCertificate, getHttpsDomainStatus } = await import('@/lib/server/https-domain');
  try {
    const domain = saveDomainConfig(
      typeof httpsPayload.domain === 'string' ? httpsPayload.domain : '',
      typeof httpsPayload.token === 'string' ? httpsPayload.token : '',
    );
    // Ausstellung läuft synchron (10–60 s: TXT-Record setzen, ACME-
    // Validierung, Finalize). Der Swap-Handler in server.ts tauscht
    // das Zertifikat am laufenden HTTPS-Listener (setSecureContext).
    await issueCertificate({ force: true });
    return Response.json({
      success: true,
      message: `Zertifikat aktiv: ${domain}`,
      ...getHttpsDomainStatus(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ success: false, message, ...getHttpsDomainStatus() }, { status: 400 });
  }
}

export async function handleHttpsDomainClear(ctx: HandlerContext, _payload: unknown): Promise<Response> {
  const { request } = ctx;
  // DuckDNS-Konfiguration entfernen — zurück zur lokalen CA (R54).
  if (!requireAuth(request)) {
    return Response.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const { clearDomainConfig, getHttpsDomainStatus } = await import('@/lib/server/https-domain');
  try {
    clearDomainConfig();
    // Status-Globals sofort zurücksetzen (QR-URLs + Companion-Banner
    // reagieren ohne Neustart: Quelle wieder 'local-ca', Domain weg).
    // Der Listener bedient das LE-Zertifikat bis zum Neustart weiter
    // (in-memory) — bewusst: bestehende Verbindungen bleiben vertrauenswürdig.
    const g = globalThis as typeof globalThis & {
      __karaokeHttpsDomain?: string | null;
      __karaokeHttpsCertSource?: 'letsencrypt' | 'local-ca' | null;
      __karaokeHttpsCertExpiresAt?: string | null;
    };
    g.__karaokeHttpsDomain = null;
    g.__karaokeHttpsCertSource = 'local-ca';
    g.__karaokeHttpsCertExpiresAt = null;
    return Response.json({ success: true, ...getHttpsDomainStatus() });
  } catch (err) {
    return Response.json({ success: false, message: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
