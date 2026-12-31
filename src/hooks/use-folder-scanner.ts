'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { StorageKeys, getString, setItem, removeItem, clearAll, getJsonOptional, getJson, setJson } from '@/lib/storage';
import { getAllSongs, clearCustomSongs, replaceCustomSongs, acquireScanLock, invalidateSongCache, clearSongCache } from '@/lib/game/song-library';
import { remapSongIdsInPlaylists, remapPlayCountIds, getAllReferencedSongIds } from '@/lib/playlist-manager';
import { clearCustomSongsFromDB } from '@/lib/db/custom-songs-db';
import { Song } from '@/types/game';
import { TauriScannedSong } from '@/lib/file-storage-types';
import { isTauri, normalizeFilePath, isTxtFileSource } from '@/lib/tauri-file-storage';
import { safeAlert, safeConfirm, safePrompt } from '@/lib/safe-dialog';
import { useTranslation } from '@/lib/i18n/translations';
import { nativePickFolder } from '@/lib/native-fs';

interface ScanProgress {
  stage: 'scanning' | 'importing' | 'complete' | 'error';
  message: string;
  count: number;
}

/** Result of adding a source (folder or single .txt file) to the additional
 *  library sources. */
export type AddSourceStatus = 'added' | 'duplicate' | 'nested';

interface UseFolderScannerReturn {
  songsFolder: string;
  setSongsFolder: (_folder: string) => void;
  songCount: number;
  setSongCount: (_count: number) => void;
  isScanning: boolean;
  scanProgress: ScanProgress | null;
  folderSaveComplete: boolean;
  isResetting: boolean;
  resetComplete: boolean;
  handleSaveFolder: () => Promise<void>;
  handleBrowseFolder: () => Promise<void>;
  handleResetLibrary: () => Promise<void>;
  handleClearAllData: () => Promise<void>;
  executeResetLibrary: () => Promise<void>;
  executeClearAllData: () => Promise<void>;
  initializeFromStorage: () => void;
  // ── Additional library sources (additive, removable) ──
  /** Sources may be FOLDERS (scanned recursively) or single .txt FILES
   *  (the AllPartyKaraoke streaming concept — one txt, no folder). */
  additionalSources: string[];
  /** Songs currently in the library per additional source. */
  additionalSongCounts: Record<string, number>;
  /** Adds a source (validated, persisted) — no scan. */
  addAdditionalSource: (_path: string) => Promise<AddSourceStatus>;
  /** Removes a source AND its songs from the library. */
  removeAdditionalSource: (_source: string) => Promise<void>;
  /** Scans ONLY the additional sources (additive, no reset). */
  handleScanAdditionalSources: () => Promise<void>;
}

// ── Module-level helpers ─────────────────────────────────────────────────────

/** Read the configured additional library sources from localStorage.
 *  Entries are FOLDER paths (scanned recursively) or single .txt FILE paths
 *  (AllPartyKaraoke streaming txts — see isTxtFileSource). */
function getAdditionalSources(): string[] {
  return getJsonOptional<string[]>(StorageKeys.ADDITIONAL_SONG_FOLDERS) ?? [];
}

/** Songs currently in the library, grouped per additional source.
 *  Folder sources match by song.baseFolder; file sources match by the song's
 *  full txt path (`${baseFolder}/${relativeTxtPath}`) — exactly the identity
 *  scanSingleTxtFileTauri produces. */
function countAdditionalSongsBySource(songs: Song[], sources: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  const folderSources = new Set(sources.filter(s => !isTxtFileSource(s)));
  const fileSources = new Set(sources.filter(s => isTxtFileSource(s)));
  for (const song of songs) {
    if (!song.baseFolder) continue;
    if (folderSources.has(song.baseFolder)) {
      counts[song.baseFolder] = (counts[song.baseFolder] ?? 0) + 1;
    } else if (song.relativeTxtPath) {
      const pathKey = `${song.baseFolder}/${song.relativeTxtPath}`;
      if (fileSources.has(pathKey)) {
        counts[pathKey] = (counts[pathKey] ?? 0) + 1;
      }
    }
  }
  return counts;
}

/** Duration priority: #END tag → last lyric end + buffer → 3 min fallback. */
function calculateScannedDuration(scanned: TauriScannedSong): number {
  if (scanned.end && scanned.end > 0) return scanned.end;
  if (scanned.lyrics && scanned.lyrics.length > 0) {
    return Math.max(...scanned.lyrics.map(l => l.endTime)) + 5000;
  }
  return 180000;
}

/**
 * Stable-ID resolver: REUSES a previous scan's ID when the identity matches,
 * so playlists / play counts / favorites survive a rescan. Built from the
 * songs that existed BEFORE the scan (snapshot) plus the PERSISTENT identity
 * map (survives scans in which the song was missing).
 */
function makeStableIdResolver(preScanSongs: Song[]) {
  const preScanIds = new Set(preScanSongs.map(s => s.id));
  // `${baseFolder}/${relativeTxtPath}` → old song ID (songs WITH file info)
  const oldIdByPathKey = new Map<string, string>();
  // `title|artist|Math.round(duration)` → old song ID (fallback: songs WITHOUT file info)
  const oldIdByMetaKey = new Map<string, string>();
  for (const s of preScanSongs) {
    if (s.baseFolder && s.relativeTxtPath) {
      const key = `${s.baseFolder}/${s.relativeTxtPath}`;
      if (!oldIdByPathKey.has(key)) oldIdByPathKey.set(key, s.id);
    } else {
      const key = `${s.title}|${s.artist}|${Math.round(s.duration || 0)}`;
      if (!oldIdByMetaKey.has(key)) oldIdByMetaKey.set(key, s.id);
    }
  }
  const persistentIdByPathKey = getJson<Record<string, string>>(StorageKeys.SONG_IDENTITY_MAP, {});
  // Old IDs already handed out in THIS scan — guarantees uniqueness when
  // duplicate identities exist (two files with the same title/artist/duration).
  const reusedOldIds = new Set<string>();

  const resolve = (
    baseFolder: string,
    relativeTxtPath: string | undefined,
    title: string,
    artist: string,
    duration: number,
  ): string => {
    if (relativeTxtPath) {
      const pathKey = `${baseFolder}/${relativeTxtPath}`;
      // 1. Same file in the pre-scan library → keep its ID
      const oldId = oldIdByPathKey.get(pathKey);
      if (oldId && !reusedOldIds.has(oldId)) {
        reusedOldIds.add(oldId);
        return oldId;
      }
      // 2. Song was missing in a previous scan but its file is back →
      //    restore the ORIGINAL ID so playlist/play-count refs resolve again
      const persistentId = persistentIdByPathKey[pathKey];
      if (persistentId && !reusedOldIds.has(persistentId)) {
        reusedOldIds.add(persistentId);
        return persistentId;
      }
    } else {
      // No file info — fall back to title/artist/duration identity
      const oldId = oldIdByMetaKey.get(`${title}|${artist}|${Math.round(duration || 0)}`);
      if (oldId && !reusedOldIds.has(oldId)) {
        reusedOldIds.add(oldId);
        return oldId;
      }
    }
    return `song-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  };

  return {
    resolve,
    reusedOldIds,
    persistentIdByPathKey,
    preScanIds,
    preScanSongs,
  };
}

/**
 * R60: carry the ✓-verified flag across a rescan. A rescan rebuilds the
 * song objects from the txt headers, so runtime-only fields would be
 * lost. The flag stays valid when the txt still carries the SAME
 * genre/language/year the verify run confirmed — any change drops it.
 */
function makeCarryVerifiedAt(preScanSongs: Song[]) {
  const preScanById = new Map(preScanSongs.map(s => [s.id, s] as const));
  return (
    songId: string,
    scanned: { genre?: string; language?: string; year?: number },
  ): number | undefined => {
    const prev = preScanById.get(songId);
    if (!prev?.metadataVerifiedAt) return undefined;
    return prev.genre === scanned.genre
      && prev.language === scanned.language
      && prev.year === scanned.year
      ? prev.metadataVerifiedAt
      : undefined;
  };
}

/**
 * Convert a scanned song into the runtime Song format. Shared by the main
 * folder scan and the additional-sources scan (identical mapping).
 */
function buildSongFromScanned(
  scanned: TauriScannedSong,
  baseFolder: string,
  songId: string,
  opts: { coverImage?: string; storedTxt?: boolean; metadataVerifiedAt?: number },
): Song {
  return {
    id: songId,
    title: scanned.title,
    artist: scanned.artist,
    duration: calculateScannedDuration(scanned),
    bpm: scanned.bpm,
    difficulty: 'medium',
    rating: 3,
    gap: scanned.gap,
    baseFolder,
    folderPath: scanned.folderPath,
    relativeTxtPath: scanned.relativeTxtPath,
    relativeAudioPath: scanned.relativeAudioPath,
    relativeVideoPath: scanned.relativeVideoPath,
    relativeCoverPath: scanned.relativeCoverPath,
    relativeBackgroundPath: scanned.relativeBackgroundPath,
    videoBackground: scanned.videoFile &&
      (scanned.videoFile.startsWith('http://') || scanned.videoFile.startsWith('https://'))
      ? scanned.videoFile : undefined,
    coverImage: opts.coverImage,
    genre: scanned.genre,
    language: scanned.language,
    year: scanned.year,
    creator: scanned.creator,
    version: scanned.version,
    edition: scanned.edition,
    tags: scanned.tags,
    start: scanned.start,
    end: scanned.end,
    videoGap: scanned.videoGap,
    videoStart: scanned.videoStart,
    preview: scanned.previewStart ? {
      startTime: scanned.previewStart * 1000,
      duration: (scanned.previewDuration || 15) * 1000,
    } : undefined,
    previewStart: scanned.previewStart,
    previewDuration: scanned.previewDuration,
    medleyStartBeat: scanned.medleyStartBeat,
    medleyEndBeat: scanned.medleyEndBeat,
    isDuet: scanned.isDuet,
    duetPlayerNames: scanned.duetPlayerNames,
    lyrics: scanned.lyrics || [],
    storedTxt: opts.storedTxt ?? false,
    storedMedia: false,
    hasEmbeddedAudio: scanned.hasEmbeddedAudio ?? (!scanned.relativeAudioPath && !!scanned.relativeVideoPath),
    // Raw TXT metadata file references (for editor metadata tab)
    mp3File: scanned.mp3File,
    coverFile: scanned.coverFile,
    backgroundFile: scanned.backgroundFile,
    videoFile: scanned.videoFile,
    dateAdded: Date.now(),
    // R60: keep the verified badge across the rescan when the txt
    // values are unchanged
    metadataVerifiedAt: opts.metadataVerifiedAt,
  };
}

/**
 * Persist the song identity map (path → ID). Records the identity of every
 * scanned song so a song that goes missing and returns in a LATER scan reuses
 * its ORIGINAL ID. Entries for songs that are gone AND no longer referenced
 * anywhere are pruned to keep the map bounded.
 */
function persistIdentityMap(finalSongs: Song[], persistentIdByPathKey: Record<string, string>): void {
  const finalIdSet = new Set(finalSongs.map(s => s.id));
  const referencedIds = getAllReferencedSongIds();
  for (const s of finalSongs) {
    if (s.baseFolder && s.relativeTxtPath) {
      persistentIdByPathKey[`${s.baseFolder}/${s.relativeTxtPath}`] = s.id;
    }
  }
  for (const pathKey of Object.keys(persistentIdByPathKey)) {
    const id = persistentIdByPathKey[pathKey];
    if (!finalIdSet.has(id) && !referencedIds.has(id)) {
      delete persistentIdByPathKey[pathKey];
    }
  }
  setJson(StorageKeys.SONG_IDENTITY_MAP, persistentIdByPathKey);
}

/**
 * Hook that encapsulates all folder scanning, browsing, and library reset logic.
 * Extracted from settings-screen.tsx to reduce component size.
 */
export function useFolderScanner(): UseFolderScannerReturn {
  const [songsFolder, setSongsFolder] = useState<string>('');
  const [songCount, setSongCount] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [folderSaveComplete, setFolderSaveComplete] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetComplete, setResetComplete] = useState(false);

  // ── Additional library sources (additive, removable) ──
  const [additionalSources, setAdditionalSources] = useState<string[]>([]);
  const [additionalSongCounts, setAdditionalSongCounts] = useState<Record<string, number>>({});

  /** Refresh the per-source song counts from the current library. */
  const refreshAdditionalCounts = useCallback(() => {
    setAdditionalSongCounts(countAdditionalSongsBySource(getAllSongs(), getAdditionalSources()));
  }, []);

  const { t } = useTranslation();

  // Refs for setTimeout cleanup
  const scanProgressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (scanProgressTimerRef.current) clearTimeout(scanProgressTimerRef.current);
      if (resetCompleteTimerRef.current) clearTimeout(resetCompleteTimerRef.current);
    };
  }, []);

  // Initialize folder and song count from localStorage
  const initializeFromStorage = useCallback(() => {
    try {
      let savedFolder = getString(StorageKeys.SONGS_FOLDER);
      // CRITICAL: Normalize HTML entities in stored folder path
      // (e.g. &amp; → &) that may have been introduced during serialization
      if (savedFolder) {
        savedFolder = normalizeFilePath(savedFolder);
        setItem(StorageKeys.SONGS_FOLDER, savedFolder);
      }
      setSongsFolder(savedFolder);
      setSongCount(getAllSongs().length);

      // Check if songs have baseFolder but localStorage is empty (migration needed)
      const songs = getAllSongs();
      if (songs.length > 0 && songs[0].baseFolder && !savedFolder) {
        setItem(StorageKeys.SONGS_FOLDER, songs[0].baseFolder);
        setSongsFolder(songs[0].baseFolder);
      }

      // Additional library sources + per-source song counts.
      // CRITICAL: only update state when the CONTENT actually changed — this
      // runs from an effect keyed on the (per-render) hook return object, so
      // an unconditional fresh-array/-object setState would loop infinitely.
      const sources = getAdditionalSources();
      setAdditionalSources(prev =>
        JSON.stringify(prev) === JSON.stringify(sources) ? prev : sources);
      const counts = countAdditionalSongsBySource(getAllSongs(), sources);
      setAdditionalSongCounts(prev =>
        JSON.stringify(prev) === JSON.stringify(counts) ? prev : counts);
    } catch {
      // Ignore errors
    }
  }, []);

  /**
   * Scan ALL additional library sources and add their songs to the CURRENT
   * library (additive — never resets the library). Sources may be folders
   * (recursive scan) or single .txt files (AllPartyKaraoke streaming txts).
   * Songs already present (same file path, same stable ID, or same
   * title/artist/duration) are skipped, so repeated scans — or a source that
   * overlaps the base folder — never produce duplicate entries.
   * Returns the number of newly imported songs plus non-fatal scan errors.
   */
  const scanAdditionalSources = useCallback(async (opts: {
    progressBase: number;
    idResolver: ReturnType<typeof makeStableIdResolver>;
    carryVerifiedAt: ReturnType<typeof makeCarryVerifiedAt>;
  }): Promise<{ imported: number; errors: string[] }> => {
    const sources = getAdditionalSources();
    if (sources.length === 0) return { imported: 0, errors: [] };

    const { scanSongsFolderTauri, scanSingleTxtFileTauri, getSongMediaUrl } = await import('@/lib/tauri-file-storage');

    // Dedupe basis: everything already in the library (grows per imported batch)
    const existing = getAllSongs();
    const existingIds = new Set(existing.map(s => s.id));
    const existingPathKeys = new Set<string>(
      existing.filter(s => s.baseFolder && s.relativeTxtPath).map(s => `${s.baseFolder}/${s.relativeTxtPath}`)
    );
    const existingMetaKeys = new Set(existing.map(s => `${s.title}|${s.artist}|${Math.round(s.duration || 0)}`));

    const scanErrors: string[] = [];
    let imported = 0;

    for (const source of sources) {
      try {
        const sourceName = source.split(/[/\\]/).pop() || source;
        const isFileSource = isTxtFileSource(source);
        const baseMessage = t('library.scanProgress.scanningAdditional').replace('{source}', sourceName);
        setScanProgress({
          stage: 'scanning',
          message: baseMessage,
          count: opts.progressBase + imported,
        });
        // Folder sources get live progress (dir/file counters) so a large or
        // slow source never looks like a frozen scan.
        const onProgress = (stats: { dirs: number; files: number }) => {
          setScanProgress({
            stage: 'scanning',
            message: `${baseMessage} — ${t('library.scanProgress.scanningProgress')
              .replace('{dirs}', String(stats.dirs))
              .replace('{files}', String(stats.files))}`,
            count: opts.progressBase + imported,
          });
        };
        const result = isFileSource
          ? await scanSingleTxtFileTauri(source)
          : await scanSongsFolderTauri(normalizeFilePath(source), onProgress);
        if (result.errors.length > 0) {
          scanErrors.push(...result.errors.map(e => `${sourceName}: ${e}`));
        }
        if (result.songs.length === 0) continue;
        const extraSongs: Song[] = [];
        for (const scanned of result.songs) {
          try {
            const calculatedDuration = calculateScannedDuration(scanned);
            // baseFolder of the SONG: the scanned folder for folder sources,
            // the file's parent directory for single-file sources — media
            // resolution (baseFolder + relativePath) works for both.
            const songBaseFolder = scanned.baseFolder;
            // REUSE the previous scan's ID when the identity matches
            // (keeps playlist / play-count references alive).
            const songId = opts.idResolver.resolve(songBaseFolder, scanned.relativeTxtPath, scanned.title, scanned.artist, calculatedDuration);

            // Skip songs that are already in the library — a repeated scan
            // must never duplicate entries. File sources produce pathKeys
            // identical to the folder-scan ones, so a song added via a single
            // file is recognized again when its folder becomes a source.
            const pathKey = scanned.relativeTxtPath ? `${songBaseFolder}/${scanned.relativeTxtPath}` : undefined;
            const metaKey = `${scanned.title}|${scanned.artist}|${Math.round(calculatedDuration || 0)}`;
            if (pathKey && existingPathKeys.has(pathKey)) continue;
            if (existingIds.has(songId)) continue;
            if (existingMetaKeys.has(metaKey)) continue;

            let coverImage: string | undefined = undefined;
            try {
              if (scanned.relativeCoverPath) {
                coverImage = await getSongMediaUrl(scanned.relativeCoverPath, songBaseFolder) || undefined;
              }
            } catch {
              // Cover loading failed for this song — continue without cover
            }

            extraSongs.push(buildSongFromScanned(scanned, songBaseFolder, songId, {
              coverImage,
              metadataVerifiedAt: opts.carryVerifiedAt(songId, scanned),
            }));
            existingIds.add(songId);
            if (pathKey) existingPathKeys.add(pathKey);
            existingMetaKeys.add(metaKey);
            imported++;
          } catch {
            // Skip individual song errors in additional sources
          }
        }
        if (extraSongs.length > 0) {
          replaceCustomSongs([...getAllSongs(), ...extraSongs]);
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn(`[Settings] Failed to scan additional source: ${source}`, e);
        scanErrors.push(`${source}: ${e instanceof Error ? e.message : 'Scan failed'}`);
      }
    }
    return { imported, errors: scanErrors };
  }, [t]);

  // Perform folder scan and import songs
  const performFolderScan = useCallback(async (folderPath: string) => {
    setIsScanning(true);
    setScanProgress({ stage: 'scanning', message: t('library.scanProgress.scanning'), count: 0 });

    // CRITICAL: Acquire scan lock to prevent loadCustomSongsFromStorage race condition
    const scanLock = acquireScanLock();

    // CRITICAL: Always save the songs folder to localStorage (normalized)
    const normalizedFolder = normalizeFilePath(folderPath);
    setItem(StorageKeys.SONGS_FOLDER, normalizedFolder);

    // ── Stable song IDs across rescans ──
    // Snapshot the CURRENT library BEFORE clearCustomSongs() wipes it below.
    // Each snapshot song is keyed by stable identity (file location), so scanned
    // songs can REUSE their previous ID — keeping playlist / play-count /
    // favorites references alive across a rescan instead of orphaning them.
    const preScanSongs = getAllSongs();
    const idResolver = makeStableIdResolver(preScanSongs);
    const { resolve: resolveStableSongId, reusedOldIds, persistentIdByPathKey, preScanIds } = idResolver;
    const carryVerifiedAt = makeCarryVerifiedAt(preScanSongs);

    try {
      // Import the Tauri scanner
      const { scanSongsFolderTauri, isTauri: checkTauri } = await import('@/lib/tauri-file-storage');

      if (!checkTauri()) {
        safeAlert(t('library.scanProgress.folderScanningDesktopOnly'));
        setIsScanning(false);
        return;
      }

      // Run the scan with the normalized path (live dir/file counters keep
      // the progress card moving on large libraries)
      // eslint-disable-next-line no-console
      console.log('[FolderScanner] Starting scan:', normalizedFolder);
      const onScanProgress = (stats: { dirs: number; files: number }) => {
        setScanProgress({
          stage: 'scanning',
          message: `${t('library.scanProgress.scanning')} — ${t('library.scanProgress.scanningProgress')
            .replace('{dirs}', String(stats.dirs))
            .replace('{files}', String(stats.files))}`,
          count: 0,
        });
      };
      const result = await scanSongsFolderTauri(normalizedFolder, onScanProgress);
      // eslint-disable-next-line no-console
      console.log('[FolderScanner] Scan result:', result.songs.length, 'songs,', result.scannedFiles, 'files scanned,', result.errors.length, 'errors');
      if (result.errors.length > 0) {
        // eslint-disable-next-line no-console
        console.warn('[FolderScanner] Scan errors:', result.errors);
      }

      setScanProgress({
        stage: 'importing',
        message: t('library.scanProgress.foundSongs').replace('{n}', String(result.songs.length)),
        count: result.songs.length
      });

      let imported = 0;
      if (result.songs.length > 0) {
        // Clear existing songs first
        clearCustomSongs();

        // Convert scanned songs to Song format
        const { storeMedia } = await import('@/lib/db/media-db');
        const { getSongMediaUrl } = await import('@/lib/tauri-file-storage');

        const songsToImport: Song[] = [];

        for (const scanned of result.songs) {
          try {
            // Calculate actual song duration (needed BEFORE the ID resolution —
            // the stable-ID fallback identity uses the rounded duration):
            // #END tag → last lyric end + buffer → 3 min fallback.
            const calculatedDuration = calculateScannedDuration(scanned);

            // Song ID — REUSED from the previous scan when the identity matches,
            // so playlists / play counts / favorites survive a rescan.
            const songId = resolveStableSongId(folderPath, scanned.relativeTxtPath, scanned.title, scanned.artist, calculatedDuration);

            // PERFORMANCE: Load TXT cache and cover image in parallel per song.
            // Audio/video URLs are deferred — loaded lazily when played.
            let storedTxt = false;
            let coverImage: string | undefined = undefined;

            const [txtResult, coverResult] = await Promise.allSettled([
              // Cache TXT content in IndexedDB
              (async () => {
                if (!scanned.relativeTxtPath) return false;
                const { nativeReadFileText } = await import('@/lib/native-fs');
                const txtContent = await nativeReadFileText(
                  `${normalizeFilePath(folderPath)}/${normalizeFilePath(scanned.relativeTxtPath)}`
                );
                if (txtContent) {
                  const txtBlob = new Blob([txtContent], { type: 'text/plain' });
                  await storeMedia(songId, 'txt', txtBlob);
                  return true;
                }
                return false;
              })(),
              // Load cover image blob URL
              (async () => {
                if (!scanned.relativeCoverPath) return undefined;
                return await getSongMediaUrl(scanned.relativeCoverPath, folderPath) || undefined;
              })(),
            ]);

            if (txtResult.status === 'fulfilled') storedTxt = txtResult.value;
            // eslint-disable-next-line no-console
            else console.warn('Could not cache TXT for', scanned.title);

            if (coverResult.status === 'fulfilled') coverImage = coverResult.value;
            // eslint-disable-next-line no-console
            else console.warn(`[Import] Failed to create cover URL for ${scanned.title}`);

            // Create song object with relative paths and cover blob URL.
            // Audio/video URLs are NOT set here — they are loaded lazily
            // by ensureSongUrls() / restoreSongUrls() when a song is played.
            songsToImport.push(buildSongFromScanned(scanned, folderPath, songId, {
              coverImage,
              storedTxt,
              metadataVerifiedAt: carryVerifiedAt(songId, scanned),
            }));
            imported++;

            setScanProgress({
              stage: 'importing',
              message: t('library.scanProgress.importing').replace('{current}', String(imported)).replace('{total}', String(result.songs.length)),
              count: imported
            });
          } catch (e) {
            // eslint-disable-next-line no-console
            console.error('Failed to import song:', scanned.title, e);
          }
        }

        // Replace ALL songs (not addSongs — avoids duplicate detection race condition)
        if (songsToImport.length > 0) {
          replaceCustomSongs(songsToImport);
        }
      }

      // ── Scan additional library sources (additive, no reset) ──
      // ALWAYS runs — also when the base folder yielded nothing, so a library
      // can be extended by (or consist of) additional sources alone.
      const {
        imported: additionalImported,
        errors: additionalErrors,
      } = await scanAdditionalSources({
        progressBase: imported,
        // Reuse the resolver built from the PRE-scan snapshot — additional
        // songs keep their previous IDs the same way base-folder songs do.
        idResolver,
        carryVerifiedAt,
      });
      if (additionalErrors.length > 0) {
        // eslint-disable-next-line no-console
        console.warn('[FolderScanner] Additional source scan notices:', additionalErrors);
      }

      // CRITICAL: Only invalidate songCache, NOT customSongsCache.
      // replaceCustomSongs already set customSongsCache correctly.
      // reloadLibrary() would clear it, causing getAllSongs() to return [].
      // Note: blob URL cache was already cleared by clearCustomSongs() at scan
      // start (R41: with a 30 s DELAYED revoke — covers currently displayed
      // survive the rescan). New blob URLs created during scan are valid.
      // R41: invalidateSongCache no longer revokes media URLs at all — covers
      // stay alive across rescans; the library snapshot is recomputed lazily.
      invalidateSongCache();
      const finalSongs = getAllSongs();

      // ── Remap references for songs whose ID changed (e.g. file moved) ──
      // An old song that was NOT re-detected at its old path but matches a
      // freshly scanned song by title/artist/duration is the same song that
      // moved: transfer its playlist / play-count references to the new ID.
      // Nothing is dropped — old IDs without a counterpart stay in playlists
      // and render there as greyed-out "missing" entries until the song
      // returns to the library.
      if (result.songs.length > 0 && finalSongs.length > 0) {
        const freshByMetaKey = new Map<string, string>();
        for (const s of finalSongs) {
          // Only brand-new IDs can be remap targets (reused IDs — snapshot
          // or persistent-map — already carry their references with them).
          if (preScanIds.has(s.id) || reusedOldIds.has(s.id)) continue;
          const key = `${s.title}|${s.artist}|${Math.round(s.duration || 0)}`;
          if (!freshByMetaKey.has(key)) freshByMetaKey.set(key, s.id);
        }
        if (freshByMetaKey.size > 0) {
          const idChanges = new Map<string, string>();
          for (const old of preScanSongs) {
            if (reusedOldIds.has(old.id)) continue; // identity already preserved directly
            const key = `${old.title}|${old.artist}|${Math.round(old.duration || 0)}`;
            const newId = freshByMetaKey.get(key);
            if (newId !== undefined) {
              idChanges.set(old.id, newId);
              freshByMetaKey.delete(key); // one-to-one matching only
            }
          }
          if (idChanges.size > 0) {
            const remappedPlaylists = remapSongIdsInPlaylists(idChanges);
            const remappedCounts = remapPlayCountIds(idChanges);
            // eslint-disable-next-line no-console
            console.log(`[FolderScanner] Remapped ${idChanges.size} song ID(s) after rescan (${remappedPlaylists} playlist refs, ${remappedCounts} play-count entries)`);
          }
        }
      }

      // ── Persist the song identity map (path → ID) ──
      // Records the identity of every scanned song so a song that goes
      // missing and returns in a LATER scan reuses its ORIGINAL ID (its
      // playlist entries / play counts then resolve again automatically).
      // Entries for songs that are gone AND no longer referenced anywhere
      // are pruned to keep the map bounded.
      persistIdentityMap(finalSongs, persistentIdByPathKey);

      const finalCount = finalSongs.length;
      // eslint-disable-next-line no-console
      console.log('[FolderScanner] Scan complete. Final song count:', finalCount,
        `(${imported} from base folder, ${additionalImported} from additional sources)`);
      setSongCount(finalCount);
      refreshAdditionalCounts();
      setFolderSaveComplete(true);

      // ── Completion message ──
      if (imported > 0 && additionalImported > 0) {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.importSuccess').replace('{n}', String(imported)) +
            t('library.scanProgress.importSuccessAdditional').replace('{n}', String(additionalImported)),
          count: imported + additionalImported
        });
      } else if (imported > 0) {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.importSuccess').replace('{n}', String(imported)),
          count: imported
        });
      } else if (additionalImported > 0) {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.additionalScanComplete').replace('{n}', String(additionalImported)),
          count: additionalImported
        });
      } else if (additionalErrors.length > 0) {
        // Nothing new AND the sources reported problems (unreadable path,
        // no playable media, …) — surface the first one instead of a bare
        // "no new songs", which reads like success.
        setScanProgress({
          stage: 'error',
          message: t('library.scanProgress.scanFailed').replace('{error}', additionalErrors[0]),
          count: 0
        });
      } else if (getAdditionalSources().length > 0) {
        // Base folder empty AND additional sources yielded nothing new
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.additionalScanNoNew'),
          count: 0
        });
      } else {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.noSongsFound'),
          count: 0
        });
      }

      if (result.errors.length > 0) {
        // eslint-disable-next-line no-console
        console.warn('Scan errors:', result.errors);
      }

    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Folder scan failed:', error);
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      setScanProgress({
        stage: 'error',
        message: t('library.scanProgress.scanFailed').replace('{error}', errMsg),
        count: 0
      });
    } finally {
      // Always release the scan lock
      scanLock.release();
    }

    setIsScanning(false);
    if (scanProgressTimerRef.current) clearTimeout(scanProgressTimerRef.current);
    scanProgressTimerRef.current = setTimeout(() => {
      setFolderSaveComplete(false);
      setScanProgress(null);
    }, 5000);
  }, [t, scanAdditionalSources, refreshAdditionalCounts]);

  /**
   * Add a source to the additional library sources. A source is a FOLDER
   * (scanned recursively) or — the AllPartyKaraoke streaming concept — a
   * single .txt FILE. Validates against the base folder and existing sources
   * (exact duplicate or path overlap) and persists the list — does NOT scan
   * (the caller triggers the scan, mirroring the base-folder flow where
   * adding a folder immediately loads it).
   */
  const addAdditionalSource = useCallback(async (path: string): Promise<AddSourceStatus> => {
    const normalized = normalizeFilePath(path.trim());
    if (!normalized) return 'duplicate';
    const base = normalizeFilePath(songsFolder);
    const current = getAdditionalSources();
    if (current.includes(normalized)) {
      return 'duplicate';
    }
    if (isTxtFileSource(normalized)) {
      // Single-file source: reject when it lies inside the base folder or an
      // existing folder source — those scans already import it.
      const containers = [base, ...current.filter(s => !isTxtFileSource(s))];
      for (const container of containers) {
        if (container && normalized.startsWith(`${container}/`)) {
          return 'nested';
        }
      }
    } else {
      // Folder source: reject exact base match and parent/child overlap.
      if (normalized === base) {
        return 'duplicate';
      }
      if (base && (normalized.startsWith(`${base}/`) || base.startsWith(`${normalized}/`))) {
        return 'nested';
      }
      // A folder source that CONTAINS an existing single-file source would
      // swallow it — reject explicitly.
      if (current.some(s => isTxtFileSource(s) && s.startsWith(`${normalized}/`))) {
        return 'nested';
      }
    }
    const updated = [...current, normalized];
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, updated);
    setAdditionalSources(updated);
    return 'added';
  }, [songsFolder]);

  /**
   * Remove an additional source AND its songs from the library. Sources are
   * temporary by design (party songs, special selections) — removing the
   * source therefore also removes what it contributed. Playlist references
   * stay intact and render as greyed-out "missing" entries (same behavior
   * as songs vanishing from the base folder).
   */
  const removeAdditionalSource = useCallback(async (source: string) => {
    const remaining = getAdditionalSources().filter(s => s !== source);
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, remaining);
    setAdditionalSources(remaining);

    const all = getAllSongs();
    // Folder sources own their songs via baseFolder; single-file sources via
    // the song's full txt path (`${baseFolder}/${relativeTxtPath}`).
    const kept = isTxtFileSource(source)
      ? all.filter(s => !(s.baseFolder && s.relativeTxtPath && `${s.baseFolder}/${s.relativeTxtPath}` === source))
      : all.filter(s => s.baseFolder !== source);
    if (kept.length !== all.length) {
      replaceCustomSongs(kept);
      invalidateSongCache();
    }
    const finalSongs = getAllSongs();
    setSongCount(finalSongs.length);
    refreshAdditionalCounts();
  }, [refreshAdditionalCounts]);

  /**
   * Scan ONLY the additional library sources (additive, no reset) — the
   * "Scannen" button in the Additional Library Sources card.
   */
  const handleScanAdditionalSources = useCallback(async () => {
    if (getAdditionalSources().length === 0) {
      setScanProgress({ stage: 'complete', message: t('settingsLibrary.noAdditionalSources'), count: 0 });
      return;
    }
    if (!isTauri()) {
      safeAlert(t('library.scanProgress.folderScanningDesktopOnly'));
      return;
    }

    setIsScanning(true);
    setScanProgress({ stage: 'scanning', message: t('library.scanProgress.scanning'), count: 0 });

    // CRITICAL: Acquire scan lock — same race-condition guard as the main scan
    const scanLock = acquireScanLock();
    try {
      const currentSongs = getAllSongs();
      const idResolver = makeStableIdResolver(currentSongs);
      const carryVerifiedAt = makeCarryVerifiedAt(currentSongs);

      const { imported, errors } = await scanAdditionalSources({ progressBase: 0, idResolver, carryVerifiedAt });

      invalidateSongCache();
      const finalSongs = getAllSongs();
      persistIdentityMap(finalSongs, idResolver.persistentIdByPathKey);

      setSongCount(finalSongs.length);
      refreshAdditionalCounts();
      setFolderSaveComplete(true);
      if (imported > 0) {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.additionalScanComplete').replace('{n}', String(imported)),
          count: imported,
        });
      } else if (errors.length > 0) {
        // Nothing new AND problems reported (unreadable path, no playable
        // media, …) — surface the first one instead of a bare "no new songs",
        // which reads like success.
        // eslint-disable-next-line no-console
        console.warn('[FolderScanner] Additional source scan notices:', errors);
        setScanProgress({
          stage: 'error',
          message: t('library.scanProgress.scanFailed').replace('{error}', errors[0]),
          count: 0,
        });
      } else {
        setScanProgress({
          stage: 'complete',
          message: t('library.scanProgress.additionalScanNoNew'),
          count: 0,
        });
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Additional sources scan failed:', error);
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      setScanProgress({
        stage: 'error',
        message: t('library.scanProgress.scanFailed').replace('{error}', errMsg),
        count: 0,
      });
    } finally {
      // Always release the scan lock
      scanLock.release();
    }

    setIsScanning(false);
    if (scanProgressTimerRef.current) clearTimeout(scanProgressTimerRef.current);
    scanProgressTimerRef.current = setTimeout(() => {
      setFolderSaveComplete(false);
      setScanProgress(null);
    }, 5000);
  }, [t, scanAdditionalSources, refreshAdditionalCounts]);

  // Save songs folder and reload library
  const handleSaveFolder = useCallback(async () => {
    if (!songsFolder.trim()) {
      safeAlert(t('library.scanProgress.pleaseEnterPath'));
      return;
    }

    const normalized = normalizeFilePath(songsFolder);
    setItem(StorageKeys.SONGS_FOLDER, normalized);
    await performFolderScan(normalized);
  }, [songsFolder, performFolderScan, t]);

  // Browse folder using native Tauri command (bypasses ACL restrictions)
  const handleBrowseFolder = useCallback(async () => {
    if (!isTauri()) {
      safeAlert(t('library.scanProgress.folderPickerDesktopOnly'));
      return;
    }

    try {
      // Use native command instead of plugin dialog — bypasses ACL
      const selected = await nativePickFolder('Select Songs Folder');

      if (selected) {
        setSongsFolder(selected);
        setItem(StorageKeys.SONGS_FOLDER, selected);
        await performFolderScan(selected);
      } else {
        // user cancelled folder picker
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[Settings] Error in handleBrowseFolder:', e);
      const errorMessage = e instanceof Error ? e.message : String(e);
      safeAlert(t('library.scanProgress.couldNotOpenPicker').replace('{error}', errorMessage));
    }
  }, [performFolderScan, t]);

  /** Execute the actual library reset — no confirmation dialog. */
  const executeResetLibrary = useCallback(async () => {
    setIsResetting(true);
    setResetComplete(false);

    try {
      clearCustomSongs();

      const allKeys = Object.keys(localStorage);
      for (const key of allKeys) {
        if (key.startsWith('karaoke-songs') || key.startsWith('imported-song-') || key === 'karaoke-library') {
          removeItem(key);
        }
      }

      clearSongCache();

      try {
        await clearCustomSongsFromDB();
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[Settings] Failed to clear custom songs from IndexedDB:', e);
      }

      try {
        const { clearCache: clearLibraryCache } = await import('@/lib/game/library-cache');
        await clearLibraryCache();
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[Settings] Failed to clear library cache:', e);
      }

      // Also drop the harmonize suggestion cache (localStorage) — otherwise
      // stale suggestions from BEFORE the reset survive and get re-applied
      // to the freshly scanned library (was dead code before, never called).
      try {
        const { clearHarmonizeCache } = await import('@/lib/editor/harmonize-cache');
        clearHarmonizeCache();
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[Settings] Failed to clear harmonize cache:', e);
      }

      setSongCount(0);
      setResetComplete(true);

      if (resetCompleteTimerRef.current) clearTimeout(resetCompleteTimerRef.current);
      resetCompleteTimerRef.current = setTimeout(() => setResetComplete(false), 3000);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to reset library:', error);
    } finally {
      setIsResetting(false);
    }
  }, []);

  /** Execute the actual clear-all — no confirmation dialog. */
  const executeClearAllData = useCallback(async () => {
    setIsResetting(true);
    try {
      clearAll();
      window.location.reload();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to clear data:', error);
      setIsResetting(false);
    }
  }, []);

  // Reset library without deleting highscores
  const handleResetLibrary = useCallback(async () => {
    if (!(await safeConfirm(t('library.scanProgress.confirmResetLibrary')))) {
      return;
    }
    await executeResetLibrary();
  }, [executeResetLibrary, t]);

  // Clear all data including highscores
  const handleClearAllData = useCallback(async () => {
    if (!(await safeConfirm(t('library.scanProgress.confirmClearAllData')))) {
      return;
    }

    const confirmation = await safePrompt(t('library.scanProgress.typeDeleteConfirm'));
    if (confirmation !== 'DELETE') {
      return;
    }
    await executeClearAllData();
  }, [executeClearAllData, t]);

  return {
    songsFolder,
    setSongsFolder,
    songCount,
    setSongCount,
    isScanning,
    scanProgress,
    folderSaveComplete,
    isResetting,
    resetComplete,
    handleSaveFolder,
    handleBrowseFolder,
    handleResetLibrary,
    handleClearAllData,
    executeResetLibrary,
    executeClearAllData,
    initializeFromStorage,
    // ── Additional library sources (folders + single .txt files) ──
    additionalSources,
    additionalSongCounts,
    addAdditionalSource,
    removeAdditionalSource,
    handleScanAdditionalSources,
  };
}
