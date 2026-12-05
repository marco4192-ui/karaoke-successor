'use client';

import { useEffect, useState } from 'react';

/**
 * R135: „Jetzt" für Render-Pfade — Date.now() direkt im Component-/Hook-Body
 * ist für den React-Compiler eine impure-Funktion (react-hooks/purity) und
 * zwischen Re-Renders zudem unstabil. Der Hook kapselt die Uhrzeit als State:
 *
 *  - Lazy-Initializer: echte Zeit einmalig pro Mount — der vom Compiler
 *    sanktionierte Ort für initialen Nicht-Determinismus (praktisch: der
 *    allererste Render sieht bereits die korrekte Zeit).
 *  - `intervalMs` > 0 hält den Wert für laufende Frische-/Zeitfenster-Checks
 *    aktuell (eigener Timer; der setState läuft im Interval-Callback, nicht
 *    synchron im Effect-Body → keine set-state-in-effect-Warnung).
 *  - `intervalMs = null` (Default) friert den Mount-Zeitpunkt ein — für
 *    Tages-Präzision (z. B. „läuft noch N Tage"), wo ein Tick unsinnig wäre.
 *
 * Nutzer müssen den Wert wie jeden anderen State in Memo-/Deps-Arrays
 * aufnehmen, damit abgeleitete Berechnungen mitschwenken.
 */
export function useNowMs(intervalMs: number | null = null): number {
  // Lazy-Initializer: einmalig pro Mount — die vom Compiler sanktionierte
  // Stelle, um einen initialen Nicht-Determinismus zu etablieren.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (intervalMs == null) return;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}
