/**
 * R144: Additional library sources — hook-level tests for use-folder-scanner.
 *
 * Covers the regression class reported by the user ("Bibliothek hinzugefügt,
 * aber sie wurde nicht geladen"): the additional-sources scan must run
 * standalone AND during a base-folder scan even when the base folder yields
 * zero songs; repeated scans must not duplicate songs (stable IDs); removing
 * a source must remove exactly its songs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useFolderScanner } from '@/hooks/use-folder-scanner';
import { StorageKeys, setJson } from '@/lib/storage';
import { clearSongCache } from '@/lib/game/song-library';
import type { Song } from '@/types/game';
import type { TauriScannedSong, TauriScanResult } from '@/lib/file-storage-types';

// ── Mocks ────────────────────────────────────────────────────────────────────

// Desktop (Tauri) environment with a controllable folder scanner. Everything
// else (normalizeFilePath, isTxtFileSource, getSongMediaUrl, clearBlobUrlCache, …)
// stays real — the barrel is jsdom-safe (pure re-exports, lazy Tauri access).
const scanMock = vi.fn(async (_folder: string): Promise<TauriScanResult> => ({ songs: [], errors: [], scannedFiles: 0 }));
const scanSingleMock = vi.fn(async (_file: string): Promise<TauriScanResult> => ({ songs: [], errors: [], scannedFiles: 1 }));
vi.mock('@/lib/tauri-file-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri-file-storage')>();
  return {
    ...actual,
    isTauri: () => true,
    scanSongsFolderTauri: (folder: string, _onProgress?: unknown) => scanMock(folder),
    scanSingleTxtFileTauri: (file: string) => scanSingleMock(file),
  };
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const PARTY = '/tmp/party-songs';
const BASE = '/tmp/base-songs';

function scannedSong(title: string, folder: string): TauriScannedSong {
  return {
    title,
    artist: 'Testartist',
    folderPath: `${folder}/song-${title}`,
    baseFolder: folder,
    relativeTxtPath: `song-${title}/song.txt`,
    relativeAudioPath: `song-${title}/audio.mp3`,
    bpm: 120,
    gap: 0,
    lyrics: [{ text: title, startTime: 1000, endTime: 60000, pitch: 60, length: 4 } as never],
    end: 120000,
  };
}

function scanResult(songs: TauriScannedSong[]): TauriScanResult {
  return { songs, errors: [], scannedFiles: songs.length };
}

function seedLibrary(songs: Partial<Song>[]): void {
  setJson(StorageKeys.CUSTOM_SONGS, songs);
}

// React render harness for the hook (no @testing-library/react in this repo)
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let hook: ReturnType<typeof useFolderScanner> | undefined;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function renderHook(): Promise<ReturnType<typeof useFolderScanner>> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const mountRoot = root;
  await act(async () => {
    mountRoot.render(createElement(() => {
      hook = useFolderScanner();
      return null;
    }));
  });
  if (!hook) throw new Error('hook not rendered');
  return hook;
}

/**
 * State reads MUST go through the LATEST render's hook object — the object
 * returned by renderHook() captures the FIRST render and never sees state
 * updates (its methods still work: they are closures over setState).
 */
function cur(): ReturnType<typeof useFolderScanner> {
  if (!hook) throw new Error('hook not rendered');
  return hook;
}

async function flush() {
  await act(async () => { await Promise.resolve(); });
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('additional library sources (use-folder-scanner)', () => {
  beforeEach(() => {
    localStorage.clear();
    clearSongCache();
    scanMock.mockReset();
    scanMock.mockResolvedValue(scanResult([]));
    scanSingleMock.mockReset();
    scanSingleMock.mockResolvedValue(scanResult([]));
  });

  afterEach(() => {
    act(() => { root?.unmount(); });
    container?.remove();
    hook = undefined;
  });

  it('loads additional sources via the dedicated scan button', async () => {
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [PARTY]);
    seedLibrary([{ id: 'base-1', title: 'Base Song', artist: 'A', duration: 1000, baseFolder: BASE }]);
    scanMock.mockImplementation(async (folder: string) =>
      folder === PARTY ? scanResult([scannedSong('Party Hit', PARTY), scannedSong('Party Banger', PARTY)]) : scanResult([]));

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await flush();

    expect(cur().additionalSources).toEqual([PARTY]);
    await act(async () => { await cur().handleScanAdditionalSources(); });

    expect(cur().songCount).toBe(3); // 1 base + 2 party
    expect(cur().additionalSongCounts[PARTY]).toBe(2);
    expect(cur().scanProgress?.stage).toBe('complete');
    expect(cur().scanProgress?.count).toBe(2); // 2 NEW songs from additional sources
  });

  it('repeated scans never duplicate songs and keep stable IDs', async () => {
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [PARTY]);
    seedLibrary([]);
    scanMock.mockImplementation(async (folder: string) =>
      folder === PARTY ? scanResult([scannedSong('Party Hit', PARTY), scannedSong('Party Banger', PARTY)]) : scanResult([]));

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(cur().songCount).toBe(2);

    const idsAfterFirst = (await import('@/lib/game/song-library')).getAllSongs().map(s => s.id).sort();

    // Second scan — same folder, same songs: must NOT add duplicates
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(cur().songCount).toBe(2);
    expect(cur().scanProgress?.count).toBe(0); // nothing new
    expect(cur().scanProgress?.message).not.toMatch(/importiert!|imported/);

    const { getAllSongs } = await import('@/lib/game/song-library');
    const idsAfterSecond = getAllSongs().map(s => s.id).sort();
    expect(idsAfterSecond).toEqual(idsAfterFirst); // stable IDs → playlists survive
  });

  it('removing a source removes exactly its songs from the library', async () => {
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [PARTY]);
    seedLibrary([{ id: 'base-1', title: 'Base Song', artist: 'A', duration: 1000, baseFolder: BASE, relativeTxtPath: 's/song.txt' }]);
    scanMock.mockImplementation(async (folder: string) =>
      folder === PARTY ? scanResult([scannedSong('Party Hit', PARTY)]) : scanResult([]));

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(cur().songCount).toBe(2);

    await act(async () => { await cur().removeAdditionalSource(PARTY); });

    expect(cur().songCount).toBe(1); // only the base song remains
    expect(cur().additionalSources).toEqual([]);
    expect(cur().additionalSongCounts[PARTY]).toBeUndefined();

    const { getAllSongs } = await import('@/lib/game/song-library');
    const remaining = getAllSongs();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].baseFolder).toBe(BASE);
  });

  it('addAdditionalSource validates duplicates and base-folder overlaps (folders)', async () => {
    setItem(StorageKeys.SONGS_FOLDER, BASE);
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, []);

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });

    let statuses: string[] = [];
    await act(async () => {
      statuses = [
        await cur().addAdditionalSource(BASE),        // equals base
        await cur().addAdditionalSource('/tmp/other'), // fine
        await cur().addAdditionalSource('/tmp/other'), // already a source
        await cur().addAdditionalSource(`${BASE}/sub`), // inside base
        await cur().addAdditionalSource('/tmp'),       // contains base
      ];
    });

    expect(statuses).toEqual(['duplicate', 'added', 'duplicate', 'nested', 'nested']);
    expect(cur().additionalSources).toEqual(['/tmp/other']);
    // Persisted for the next app start
    expect(JSON.parse(localStorage.getItem(StorageKeys.ADDITIONAL_SONG_FOLDERS) || '[]')).toEqual(['/tmp/other']);
  });

  it('single .txt file sources: add → scan → count → remove (AllPartyKaraoke concept)', async () => {
    const FILE = '/downloads/apk-song.txt';
    setItem(StorageKeys.SONGS_FOLDER, BASE);
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, []);
    seedLibrary([]);

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });

    // File inside the base folder is rejected (nested); a loose file is added
    let status = '';
    await act(async () => { status = await cur().addAdditionalSource(`${BASE}/song.txt`); });
    expect(status).toBe('nested');
    await act(async () => { status = await cur().addAdditionalSource(FILE); });
    expect(status).toBe('added');
    expect(cur().additionalSources).toEqual([FILE]);

    // Scan: the single-file scanner runs (NOT the folder scanner)
    scanSingleMock.mockImplementation(async (file: string) =>
      file === FILE
        ? scanResult([{
            ...scannedSong('APK Stream', '/downloads'),
            relativeTxtPath: 'apk-song.txt',
          }])
        : scanResult([]));
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(scanSingleMock).toHaveBeenCalledWith(FILE);

    expect(cur().songCount).toBe(1);
    // Counted per FILE source via the path identity
    expect(cur().additionalSongCounts[FILE]).toBe(1);
    expect(cur().scanProgress?.stage).toBe('complete');
    expect(cur().scanProgress?.count).toBe(1);

    // Removing the file source removes its song
    await act(async () => { await cur().removeAdditionalSource(FILE); });
    expect(cur().songCount).toBe(0);
    expect(cur().additionalSources).toEqual([]);
  });

  it('a file source and its parent folder source deduplicate against each other', async () => {
    const FILE = '/downloads/apk-song.txt';
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [FILE]);
    seedLibrary([]);

    // The FILE source imports the song (pathKey /downloads/apk-song.txt)
    scanSingleMock.mockImplementation(async (file: string) =>
      file === FILE
        ? scanResult([{ ...scannedSong('APK Stream', '/downloads'), relativeTxtPath: 'apk-song.txt' }])
        : scanResult([]));
    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(cur().songCount).toBe(1);

    // A FOLDER scan that finds the SAME txt must not duplicate it — the
    // folder scan produces the identical pathKey (/downloads/apk-song.txt).
    scanMock.mockImplementation(async (folder: string) =>
      folder === '/downloads'
        ? scanResult([{ ...scannedSong('APK Stream', '/downloads'), relativeTxtPath: 'apk-song.txt' }])
        : scanResult([]));
    await act(async () => { await cur().addAdditionalSource('/downloads'); });
    // Re-scan BOTH sources (file + folder) — the song must exist only once.
    await act(async () => { await cur().handleScanAdditionalSources(); });
    expect(cur().songCount).toBe(1); // still 1 — deduped across source types
  });

  it('base-folder scan with 0 base songs still loads additional sources (regression)', async () => {
    setItem(StorageKeys.SONGS_FOLDER, BASE);
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [PARTY]);
    seedLibrary([]);

    // Base folder yields NOTHING — previously the additional scan was nested
    // inside `if (result.songs.length > 0)` and never ran.
    scanMock.mockImplementation(async (folder: string) =>
      folder === BASE ? scanResult([]) : scanResult([scannedSong('Party Hit', PARTY), scannedSong('Party Banger', PARTY)]));

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await act(async () => { await cur().handleSaveFolder(); });

    expect(cur().songCount).toBe(2); // ← the actual regression: was 0 before
    expect(cur().additionalSongCounts[PARTY]).toBe(2);
    expect(cur().scanProgress?.stage).toBe('complete');
    expect(cur().scanProgress?.count).toBe(2);
  });

  it('base-folder rescan keeps additional songs and reports them separately', async () => {
    setItem(StorageKeys.SONGS_FOLDER, BASE);
    setJson(StorageKeys.ADDITIONAL_SONG_FOLDERS, [PARTY]);
    seedLibrary([]);

    scanMock.mockImplementation(async (folder: string) =>
      folder === BASE
        ? scanResult([scannedSong('Base Song', BASE)])
        : scanResult([scannedSong('Party Hit', PARTY)]));

    await renderHook();
    await act(async () => { cur().initializeFromStorage(); });
    await act(async () => { await cur().handleSaveFolder(); });

    expect(cur().songCount).toBe(2);
    expect(cur().additionalSongCounts[PARTY]).toBe(1);
    // Complete message reports base + additional separately (R144)
    expect(cur().scanProgress?.message).toMatch(/\+1/);
    expect(cur().scanProgress?.count).toBe(2);
  });
});

// localStorage.setItem alias used in one test for clarity
function setItem(key: string, value: string): void {
  localStorage.setItem(key, value);
}
