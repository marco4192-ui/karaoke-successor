'use client';

import { useEffect, useCallback, useRef } from 'react';
import { getAllSongs } from '@/lib/game/song-library';
import { getMedia } from '@/lib/db/media-db';
import type { PlayerProfile, Song } from '@/types/game';
import { StorageKeys, setJson } from '@/lib/storage';
import { getPlaylists } from '@/lib/playlist-manager';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { isDuetSong } from '@/components/screens/library/utils';

/**
 * Syncs song library, host profiles, playlists and cover thumbnails to the
 * mobile companion server.
 *
 * Extracted from use-mobile-client.ts (Q9) to reduce responsibility count.
 * - Syncs song library to server on mount and every 30 seconds
 * - Publishes host profiles (incl. achievements/XP/stats, R33) on change + 60 s
 * - Syncs playlists (incl. songs for the jukebox playlist browser, R33/P8)
 *   every 30 seconds (for companion playlist picker)
 * - Uploads mini cover thumbnails (96 px JPEG, R33/P13) for the companion
 *   library — generated in small batches, only changed covers are sent
 */

/** Max songs per playlist pushed for the companion playlist browser. */
const PLAYLIST_SONGS_CAP = 50;

// ── R110 (user point 3): rotating cover-upload window ──
// Libraries bigger than one window no longer hit the old hard 2000-cover cap
// (which silently prevented EVER completing). Instead a persisted cursor
// rotates through the library: every app start CONTINUES where the previous
// one left off, so the companion library fills up incrementally and is
// eventually complete — no matter its size.
const COVER_WINDOW = 600;
const COVER_CURSOR_KEY = 'karaoke-cover-upload-cursor';
// Module-level (not useRef — the hook is a singleton in the app): survives
// hook re-mounts within a session; localStorage carries it across sessions.
let coverCursor: number | null = null;
const healRequestedIds = new Set<string>();

function loadCoverCursor(): number {
  if (coverCursor !== null) return coverCursor;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(COVER_CURSOR_KEY) : null;
    const n = raw ? parseInt(raw, 10) : 0;
    coverCursor = Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    coverCursor = 0;
  }
  return coverCursor;
}

function saveCoverCursor(n: number): void {
  coverCursor = n;
  try { localStorage.setItem(COVER_CURSOR_KEY, String(n)); } catch { /* storage blocked */ }
}

/** Downscale a cover image to a small JPEG data-URL for the companion app. */
async function generateCoverThumbnail(src: string, size = 96, quality = 0.6): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timeout = setTimeout(() => resolve(null), 4000);
      img.onload = () => {
        clearTimeout(timeout);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => { clearTimeout(timeout); resolve(null); };
      img.src = src;
    } catch {
      resolve(null);
    }
  });
}

export function useSongLibrarySync(profiles: PlayerProfile[]): {
  syncSongLibrary: () => Promise<void>;
} {
  // Track last synced song count to avoid redundant syncs when library hasn't changed
  const lastSyncedCountRef = useRef(-1);

  // R33/P13: cover thumbnail state — last uploaded data-URL per songId
  const uploadedCoversRef = useRef<Record<string, string>>({});

  // R34: failed thumbnail generations per src (CORS-tainted http URLs,
  // timeouts, …). After 3 failed attempts a src is skipped for good, so the
  // 10-per-tick budget isn't eaten by permanent failures (head-of-line
  // blocking). A new src (e.g. a fresh blob: URL after a rescan) gets a
  // fresh budget, and a successful generation clears the counter.
  const coverFailCountsRef = useRef<Map<string, number>>(new Map());

  // R34: cached blob: URLs for storedMedia covers. getAllSongs() (the sync
  // cache the upload reads) does NOT carry restored cover URLs — they are
  // only materialized in getAllSongsAsync() COPIES for the library grid.
  // Without this map, Converter-imported songs (cover in media DB) were
  // never uploaded to the companion. Loaded once per song, revoked on
  // unmount. R51/Bug4: also caches the Tauri folder-song cover URLs
  // (relativeCoverPath) — same reason: getAllSongs() doesn't materialize them.
  const coverBlobUrlsRef = useRef<Map<string, string>>(new Map());

  // Sync song library to server for companion clients
  const syncSongLibrary = useCallback(async () => {
    try {
      perfDiag.mark('liederSync');
      const allSongs = getAllSongs();

      // Skip sync if song count hasn't changed since last sync.
      // Companion clients get the full library on initial connect anyway.
      // (Server-restart self-healing resets lastSyncedCountRef below.)
      if (allSongs.length === lastSyncedCountRef.current) {
        return;
      }
      lastSyncedCountRef.current = allSongs.length;

      const simplifiedSongs = allSongs
        .filter(song => song.id && song.title) // Skip songs without id or title
        .map(song => ({
          id: song.id,
          title: song.title,
          artist: song.artist || 'Unknown',
          duration: song.duration || 0,
          genre: song.genre,
          language: song.language,
          // Release year (#YEAR: tag) — used for the era/decade filter
          year: song.year,
          // #TAGS: list — used by the motto tag filter (R66)
          tags: song.tags || undefined,
          // Don't send coverImage if it's a blob: URL — companions can't access main app blobs
          coverImage: song.coverImage && !song.coverImage.startsWith('blob:')
            ? song.coverImage
            : undefined,
          isDuet: isDuetSong(song),
        }));

      await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'setsongs',
          payload: simplifiedSongs,
        }),
      });

    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[SongLibrarySync] Error syncing songs:', error);
    }
  }, []);

  // Sync songs on mount and when songs change
  useEffect(() => {
    syncSongLibrary();

    // Also sync periodically (every 30 seconds)
    const syncInterval = setInterval(syncSongLibrary, 30000);
    return () => clearInterval(syncInterval);
  }, [syncSongLibrary]);

  // ── R33/P13: Mini cover thumbnails for the companion library ──
  // Generate 96 px JPEG thumbnails (canvas) for songs with a usable cover
  // image and upload ONLY the changed ones (hash-compared against the last
  // upload). Small batches (10 per tick) keep the main thread free.
  // R34: blob: srcs are now INCLUDED for thumbnail generation — canvas can
  // read same-origin blob: URLs, and the generated result is a data: URL
  // the phone can load. (The setsongs POST above still must NOT send blob:
  // URLs as coverImage — companions cannot access main-app blobs.)
  useEffect(() => {
    let cancelled = false;
    // R53 — Überlappungs-Schutz: Der Drain-Loop kann länger laufen als das
    // 15s-Intervall (Backlog-Abarbeitung). Ein laufender Upload überspringt
    // einfach den nächsten Tick, statt parallel einen zweiten zu starten.
    let uploadRunning = false;

    const uploadCovers = async () => {
      if (uploadRunning) return;
      uploadRunning = true;
      try {
        perfDiag.mark('coverTick');
        const allSongs = getAllSongs() as Song[];
        // R34: resolve cover srcs — inline covers (data:/http:/blob:) directly,
        // storedMedia songs load their cover blob ONCE from the media DB
        // (getAllSongs() doesn't carry the restored URLs — see note above).
        // R53: Die Auflösung läuft PARALLEL (Pool von 24, vorher sequenziell
        // pro Song) — der erste Tick einer großen Bibliothek blockierte
        // vorher minutenlang auf media-DB-Lesungen, bevor ÜBERHAUPT ein
        // Thumbnail erzeugt wurde.
        const candidates: Array<{ id: string; src: string }> = [];
        const RESOLVE_POOL = 24;
        let resolveIdx = 0;
        const resolveWorker = async () => {
          while (!cancelled && resolveIdx < allSongs.length) {
            const s = allSongs[resolveIdx++];
            if (!s.id) continue;
            if (s.coverImage) {
              candidates.push({ id: s.id, src: s.coverImage });
            } else if (s.storedMedia) {
              let url = coverBlobUrlsRef.current.get(s.id);
              if (!url) {
                try {
                  const blob = await getMedia(s.id, 'cover');
                  if (blob && blob.size > 0) {
                    url = URL.createObjectURL(blob);
                    coverBlobUrlsRef.current.set(s.id, url);
                  }
                } catch { /* no cover in media DB — song stays without thumbnail */ }
              }
              if (url) candidates.push({ id: s.id, src: url });
            } else if (s.relativeCoverPath && typeof s.baseFolder !== 'undefined') {
              // R51/Bug4 — Tauri folder-scanned songs: cover file on disk,
              // resolved to a blob URL ONCE via the same loader the desktop
              // library grid uses (getAllSongs() doesn't materialize these
              // URLs). Previously these songs were skipped entirely → the
              // companion never got thumbnails for folder imports.
              let url = coverBlobUrlsRef.current.get(s.id);
              if (!url) {
                try {
                  const { getSongMediaUrl } = await import('@/lib/file-storage-media');
                  const fresh = await getSongMediaUrl(s.relativeCoverPath, s.baseFolder);
                  if (fresh) {
                    url = fresh;
                    coverBlobUrlsRef.current.set(s.id, url);
                  }
                } catch { /* cover not loadable — song stays without thumbnail */ }
              }
              if (url) candidates.push({ id: s.id, src: url });
            } else if (s.relativeCoverPath) {
              // No baseFolder on the song record — resolve via the stored
              // songs folder (getSongMediaUrl falls back to it internally).
              let url = coverBlobUrlsRef.current.get(s.id);
              if (!url) {
                try {
                  const { getSongMediaUrl } = await import('@/lib/file-storage-media');
                  const fresh = await getSongMediaUrl(s.relativeCoverPath, undefined);
                  if (fresh) {
                    url = fresh;
                    coverBlobUrlsRef.current.set(s.id, url);
                  }
                } catch { /* cover not loadable — song stays without thumbnail */ }
              }
              if (url) candidates.push({ id: s.id, src: url });
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(RESOLVE_POOL, Math.max(allSongs.length, 1)) }, resolveWorker),
        );
        // R110 (user point 3): rotierendes Fenster statt hartem Cut. Die
        // hohe Kandidatenliste wird nicht mehr auf 2000 gekappt (große
        // Bibliotheken wurden STILLSCHWEIGEND nie vollständig versorgt) —
        // stattdessen arbeitet jeder 15s-Tick ein ~600-Cover-Fenster ab und
        // ein persistierter Cursor sorgt dafür, dass der NÄCHSTE App-Start
        // dort weitermacht, wo der vorige aufhörte. Kleine Bibliotheken
        // (≤ 600 Cover-Kandidaten) laufen unverändert in einem Rutsch durch.
        const total = candidates.length;
        let cursor = loadCoverCursor();
        if (cursor >= total) cursor = 0;
        let windowCandidates: Array<{ id: string; src: string }>;
        if (total > COVER_WINDOW) {
          const end = cursor + COVER_WINDOW;
          windowCandidates = end <= total
            ? candidates.slice(cursor, end)
            : [...candidates.slice(cursor), ...candidates.slice(0, end - total)];
        } else {
          windowCandidates = candidates;
        }
        // Server-Restart-Healing: ids, die der Self-Heal-Effekt unten als
        // „auf dem Server fehlend" markiert hat, kommen IMMER in den Upload
        // (unabhängig vom Fenster) — sonst würde ihr Nachladen auf die
        // nächste Cursor-Runde warten.
        if (healRequestedIds.size > 0) {
          const inWindow = new Set(windowCandidates.map(c => c.id));
          const byId = new Map(candidates.map(c => [c.id, c] as const));
          for (const id of healRequestedIds) {
            const c = byId.get(id);
            if (c && !inWindow.has(id)) {
              windowCandidates.push(c);
              inWindow.add(id);
            }
          }
        }

        // R53 — Kein Per-Tick-Cut mehr: Das GESAMTE Backlog wird in diesem
        // Tick abgearbeitet (Chunks + Pausen unten). Vorher wurden pro 15s-
        // Tick nur 48 Covers erzeugt — eine 600-Song-Bibliothek brauchte
        // > 3 Minuten NUR fürs Hochladen, und das Handy gab seine Cover-
        // Retries auf, bevor die Bilder überhaupt ankamen („es fehlen sehr
        // viele Thumbnails").
        const pendingUpload = windowCandidates.filter(({ id, src }) =>
          uploadedCoversRef.current[id] !== src &&
          (coverFailCountsRef.current.get(src) ?? 0) < 3,
        );

        // R53 — Back-to-Back-Drain: Chunks von 72 Covers direkt hinterein-
        // ander, ~350ms Pause zwischen den Chunks hält den Main-Thread
        // responsiv (6 parallele Bild-Decodierungen). 600 Covers sind statt
        // in > 3 Minuten jetzt in ~10–15s vollständig hochgeladen.
        const CHUNK_SIZE = 72;
        const PARALLEL_DECODES = 6;
        const CHUNK_PAUSE_MS = 350;

        let processed = 0;
        while (!cancelled && processed < pendingUpload.length) {
          const chunk = pendingUpload.slice(processed, processed + CHUNK_SIZE);
          processed += CHUNK_SIZE;

          const changed: Record<string, string> = {};
          let queueIdx = 0;
          const uploadWorker = async () => {
            while (!cancelled && queueIdx < chunk.length) {
              const { id: songId, src } = chunk[queueIdx++];
              const thumb = await generateCoverThumbnail(src);
              if (cancelled) return;
              if (thumb) {
                changed[songId] = thumb;
                uploadedCoversRef.current[songId] = src;
                coverFailCountsRef.current.delete(src);
                healRequestedIds.delete(songId);
              } else {
                coverFailCountsRef.current.set(src, (coverFailCountsRef.current.get(src) ?? 0) + 1);
              }
            }
          };
          await Promise.all(
            Array.from({ length: Math.min(PARALLEL_DECODES, Math.max(chunk.length, 1)) }, uploadWorker),
          );
          if (cancelled) return;
          if (Object.keys(changed).length > 0) {
            await fetch('/api/mobile', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'songcovers', payload: { covers: changed } }),
            }).catch(() => { /* ignore */ });
          }
          if (processed < pendingUpload.length) {
            // Kurze Pause zwischen den Chunks — Canvas-Arbeit bleibt spürbar,
            // aber der UI-Thread bekommt regelmäßig Luft.
            await new Promise<void>(resolve => setTimeout(resolve, CHUNK_PAUSE_MS));
          }
        }

        // R110: Cursor erst NACH vollständiger Abarbeitung des Fensters
        // weiterschieben — ein abgebrochener Tick (Unmount) wiederholt das
        // aktuelle Fenster beim nächsten Start, statt Lücken zu hinterlassen.
        if (!cancelled && total > COVER_WINDOW && pendingUpload.length > 0) {
          saveCoverCursor((cursor + Math.min(COVER_WINDOW, total)) % total);
        }
      } catch {
        // Non-critical — covers are a progressive enhancement
      } finally {
        uploadRunning = false;
      }
    };

    uploadCovers();
    const interval = setInterval(uploadCovers, 15000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  // R34: revoke the cached cover blob: URLs on unmount (no leak)
  useEffect(() => () => {
    for (const url of coverBlobUrlsRef.current.values()) {
      try { URL.revokeObjectURL(url); } catch { /* already revoked */ }
    }
    coverBlobUrlsRef.current.clear();
  }, []);

  // ── R34: Self-Healing nach Server-Restart ──
  // Uploaded covers live in the server's memory (mutableState.songCovers) —
  // a server restart throws them away without the desktop noticing. Every
  // 60 s a lightweight GET songcoverids fetches the list of songIds present
  // on the server. Any locally tracked cover-songId that is NOT in that
  // list is deleted from uploadedCoversRef, so the next 15 s upload tick
  // re-uploads it. This heals the state after a server restart without
  // requiring a desktop reload.
  // R110: fehlende ids werden zusätzlich im healRequestedRef markiert — der
  // Upload-Tick nimmt sie unabhängig vom rotierenden Cursor sofort mit.
  useEffect(() => {
    let cancelled = false;
    const healAfterServerRestart = async () => {
      try {
        const res = await fetch('/api/mobile?action=songcoverids', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json() as { ok?: boolean; ids?: string[] };
        if (cancelled || !data.ok || !Array.isArray(data.ids)) return;
        const serverIds = new Set<string>(data.ids);
        for (const songId of Object.keys(uploadedCoversRef.current)) {
          if (!serverIds.has(songId)) {
            delete uploadedCoversRef.current[songId];
            healRequestedIds.add(songId);
          }
        }
      } catch {
        // Server unreachable — try again on the next tick
      }
    };
    healAfterServerRestart();
    const interval = setInterval(healAfterServerRestart, 60000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  // ── R51/Bug4: Song-List-Self-Healing nach Server-Restart ──
  // Die Songliste lebt im Server-Speicher (mutableState.songLibrary). Nach
  // einem Server-Restart ist sie leer, aber der Count-Guard oben würde den
  // Re-Push überspringen (lokale Anzahl unverändert). Alle 60 s wird der
  // Server-Stand per GET songcount abgeglichen; bei Abweichung wird der
  // Guard zurückgesetzt und die Liste neu gepusht.
  useEffect(() => {
    let cancelled = false;
    const healSongListAfterRestart = async () => {
      try {
        const res = await fetch('/api/mobile?action=songcount', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json() as { ok?: boolean; count?: number };
        if (cancelled || !data.ok || typeof data.count !== 'number') return;
        const localCount = getAllSongs().length;
        if (data.count !== localCount) {
          lastSyncedCountRef.current = -1; // force re-push on next sync tick
        }
      } catch {
        // Server unreachable — try again on the next tick
      }
    };
    healSongListAfterRestart();
    const interval = setInterval(healSongListAfterRestart, 60000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  // Publish host profiles to server memory for companion app to fetch via API
  // (localStorage is NOT available in API routes, so we POST to server)
  // Also re-sync periodically (every 60s) to survive server restarts
  useEffect(() => {
    if (profiles.length === 0) return;

    // R33/P9: include achievements/XP/level/stats so the companion
    // Achievements mirror can render the player's own achievement list.
    const hostProfiles = profiles.map(p => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      color: p.color,
      createdAt: p.createdAt,
      isActive: p.isActive ?? true,
      achievements: (p.achievements ?? []).map(a => a.id),
      xp: p.xp ?? 0,
      level: p.level ?? 1,
      songsPlayed: p.songsCompleted ?? 0,
      gamesPlayed: p.gamesPlayed ?? 0,
    }));
    // Also keep localStorage for any legacy use
    try {
      setJson(StorageKeys.HOST_PROFILES, hostProfiles);
    } catch { /* ignore */ }

    const pushProfiles = () => {
      fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'sethostprofiles',
          payload: hostProfiles,
        }),
      }).catch(() => { /* ignore */ });
    };

    // Push immediately when profiles change
    pushProfiles();

    // Re-push every 60s to survive server restarts (in-memory state is lost)
    const interval = setInterval(pushProfiles, 60000);
    return () => clearInterval(interval);
  }, [profiles]);

  // Sync playlists to server every 30 seconds (for companion playlist picker)
  // R33/P8: include each playlist's songs (id/title/artist, capped) so the
  // companion Jukebox "Browse Playlist" dialog can list them.
  useEffect(() => {
    const syncPlaylists = () => {
      try {
        perfDiag.mark('playlistSync');
        const playlists = getPlaylists();
        // Song lookup map (id → title/artist) — one pass, no per-song scans
        const songMap = new Map<string, { title: string; artist: string }>();
        for (const s of getAllSongs() as Song[]) {
          if (s.id) songMap.set(s.id, { title: s.title, artist: s.artist || '' });
        }
        const simplified = playlists.map((p) => ({
          id: p.id,
          name: p.name,
          isSystem: p.isSystem,
          songCount: p.songIds?.length ?? 0,
          songs: (p.songIds ?? []).slice(0, PLAYLIST_SONGS_CAP).map((songId) => {
            const song = songMap.get(songId);
            return {
              id: songId,
              title: song?.title ?? songId,
              artist: song?.artist ?? '',
            };
          }),
        }));
        fetch('/api/mobile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'setplaylists', payload: simplified }),
        }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }
    };
    syncPlaylists();
    const interval = setInterval(syncPlaylists, 30000);
    return () => clearInterval(interval);
  }, []);

  return { syncSongLibrary };
}
