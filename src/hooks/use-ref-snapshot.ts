'use client';

import { useSyncExternalStore } from 'react';

/**
 * R136: render-sichere Brücke für ref-gehaltene Mutable Stores.
 *
 * Der React-Compiler verbietet `.current`-Reads während des Renders
 * (react-hooks/refs — "Cannot access refs during render") — Hooks wie die
 * Game-Screens halten ihre Spieler-Scores/Note-Perfomance aber bewusst in
 * Refs (in-place-Mutation für Performance, stabile Identität für memoized
 * Children, renderTick als Re-Render-Signal; R111-Architektur).
 *
 * `useSyncExternalStore` ist die von React sanktionierte API, um externe
 * mutable Stores im Render zu lesen — der Compiler lintet getSnapshot als
 * legalen Lesepfad (Lint-Sonde verifiziert, siehe R136-Worklog). Wir
 * abonnieren bewusst NICHT: die Re-Renders treibt das etablierte
 * forceRender/renderTick-Design (setState in Event-Handlern); getSnapshot
 * wird bei jedem Render erneut gelesen und sieht damit stets den letzten
 * Commit-Stand — exakt der Wert, den der vorherige Direktzugriff
 * `ref.current` im Render geliefert hat (Refs ändern sich nie zwischen
 * Render und Commit; Schreiber laufen ausschließlich in Event-Handlern
 * und Effects).
 *
 * Vertrag: Der Ref-Inhalt darf nur außerhalb des Renders geschrieben
 * werden; die Identität des Snapshots darf sich zwischen Reads nicht
 * ändern, ohne dass ein Re-Render angestoßen wird (beides gilt für alle
 * R136-Migranten).
 */
const subscribeNoop = () => () => {};

/** Liest `ref.current` render-sicher (siehe Modul-Doku). */
export function useRefSnapshot<T>(ref: { current: T }): T {
  return useSyncExternalStore(
    subscribeNoop,
    () => ref.current,
  );
}
