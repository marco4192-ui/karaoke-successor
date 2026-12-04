// R39/P4: Desktop-Mikrofone für Companions — module helper, extracted from
// src/app/karaoke-app.tsx (Task 2-d split). Reads the persistent MULTI_MIC_CONFIG
// (localStorage) and the verified-live device list; used by the 2s gamestate sync.

import { StorageKeys, getItem } from '@/lib/storage';
import {
  getVerifiedConnectedAudioInputs,
  isSavedMicDeviceLive,
  scheduleStaleMicPrune,
} from '@/lib/audio/mic-device-resolver';

// ===================== R39/P4: Desktop-Mikrofone für Companions =====================
/** Liest die konfigurierten Desktop-Mikrofone (MULTI_MIC_CONFIG) und macht
 *  sie als schlanke {id, name}-Liste für den 2s-Gamestate-Push bereit. Die
 *  Companion-Library nutzt sie für die Gesangs-Gerät-Auswahl (Mic vs.
 *  Companion-App) im Song-Overlay. SSR-sicher (window-Guard) und fail-safe
 *  (kaputtes JSON → leere Liste). */
export function readAvailableMicsForCompanions(): Array<{ id: string; name: string }> {
  if (typeof window === 'undefined') return [];
  try {
    const raw = getItem(StorageKeys.MULTI_MIC_CONFIG);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      assignedMics?: Array<{ id?: string; deviceId?: string; customName?: string; deviceName?: string }>;
    };
    const entries = (parsed.assignedMics ?? [])
      .filter(m => typeof m.id === 'string' && m.id.length > 0);
    const mapMics = (list: typeof entries) =>
      list.map(m => ({ id: m.id as string, name: m.customName || m.deviceName || 'Mikrofon' }));

    // R41/P10: Veraltete Devices rausfiltern — der Push darf nur Mics
    // enthalten, deren Hardware noch angeschlossen ist. Der liveness-Check
    // ist die SYNCHRONE Sicht auf den Resolver-Cache (null = unverifizierbar,
    // z. B. vor Mikrofon-Freigabe im Browser → dann unverändert lassen).
    const connected = getVerifiedConnectedAudioInputs();
    if (!connected) return mapMics(entries);

    const live = entries.filter(m => isSavedMicDeviceLive(m, connected));
    if (live.length > 0) {
      if (live.length < entries.length) {
        // Self-Heal: veraltete Einträge erkannt → persistente Config
        // (gedrosselt, fire-and-forget) aufräumen; der nächste 2s-Tick liest
        // dann saubere Daten.
        scheduleStaleMicPrune();
      }
      return mapMics(live);
    }

    // R51/Bug9 — Der Liveness-Filter würde ALLE konfigurierten Mics streichen
    // (z. B. rotierte deviceIds nach Replug / WebView2-Id-Churn, oder die
    // Enumeration sieht das Gerät kurzzeitig nicht). Die Companion-App darf
    // dann NICHT „kein Mic definiert" melden, während der Desktop konfigurierte
    // Mics hat → Fallback auf die vollständige konfigurierte Liste. Bewusst
    // KEIN destructiver Prune in diesem Fall: Die Einträge können völlig in
    // Ordnung sein, nur die IDs wirken stale. Tote Devices fallen im Spiel
    // ohnehin still auf das Standard-Mikrofon zurück (resolveMicDeviceId).
    if (entries.length > 0) return mapMics(entries);
    return [];
  } catch {
    return [];
  }
}
