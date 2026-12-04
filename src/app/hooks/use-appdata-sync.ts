'use client';

// R14/R50 AppData persistence mount effects — extracted from
// src/app/karaoke-app.tsx (Task 2-d split). Hook order inside matches the
// original component body exactly: two mount-only useEffects (player data,
// then Metadaten Studio config).

import { useEffect } from 'react';
import { useGameStore } from '@/lib/game/store';
import { startAppDataSync } from '@/lib/game/appdata-sync';
import { startTaxonomyAppDataSync } from '@/lib/game/taxonomy-appdata-sync';

export function useAppDataSync(): void {
  // ── R14 (user request 5): AppData persistence for player data ──
  // In the Tauri build, profiles + highscores are mirrored into the SQLite
  // database in the OS app-data directory — they survive app updates and
  // reinstalls (previously a wiped WebView localStorage deleted all players
  // and highscores). Browser builds are a no-op (localStorage only).
  useEffect(() => {
    const stop = startAppDataSync(useGameStore);
    return stop;
  }, []);

  // ── R50 (point 5): AppData persistence for the Metadaten Studio config ──
  // Custom genre/language entries AND the harmonization rule overrides are
  // mirrored into the OS AppData database in the Tauri build — they survive
  // app updates and reinstalls (same protection as the player data above).
  // Browser builds are a no-op (localStorage only).
  useEffect(() => {
    const stop = startTaxonomyAppDataSync();
    return stop;
  }, []);
}
