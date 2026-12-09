// Song Library Store - Manages songs with persistent storage
import type { Song } from '@/types/game';
import { isTauri, getSongMediaUrl, clearBlobUrlCache} from '@/lib/tauri-file-storage';
import { StorageKeys, getItem, removeItem, setJson } from '@/lib/storage';
import { getSongMediaUrls, revokeAllSongMediaUrls } from '@/lib/db/media-db';
import { saveCustomSongsToDB, loadCustomSongsFromDB, migrateFromLocalStorage, clearCustomSongsFromDB } from '@/lib/db/custom-songs-db';
// IDs use crypto.randomUUID() for collision-free 128-bit random IDs
import { isAbsolutePath, resolveSongsBaseFolder, normalizeSongPathFields } from './song-paths';
import { splitGenres, normalizeGenreName } from '@/lib/parsers/meta-normalizer';
import { getBigLanguages, getLanguageFilterEntries, songMatchesLanguageFilter } from './language-filter';
import { lyricsIndicateDuet } from '@/lib/parsers/duet-markers';
import { getAvailableDecades, songMatchesEra } from '@/lib/game/era-filter';
import { fuzzyMatch } from '@/lib/fuzzy-search';
// Motto-Party (R24): typed store — no song-library imports inside motto-party.ts,
// so this edge cannot become a circular dependency.
import { mottoParty } from '@/lib/game/motto-party';
import type { MottoPartyConfig } from '@/lib/game/motto-party';
import { filterSongsByMotto as filterSongsByMottoGeneric } from '@/lib/game/motto-party';

// Internal imports (not re-exported — consumers import directly from the source modules)
// NOTE: ensureSongUrls was previously re-exported here but caused a Turbopack
// circular dependency crash (TDZ: "Cannot access 'n' before initialization").
// All consumers now import directly from song-url-restore.ts.
import { restoreSongUrls } from './song-url-restore';
import { loadSongLyrics } from './song-lyrics-loader';

// CUSTOM_SONGS_KEY migrated to StorageKeys.CUSTOM_SONGS

// In-memory song cache
let songCache: Song[] | null = null;
let customSongsCache: Song[] | null = null;
// Cache timestamp for automatic staleness detection
let songCacheTimestamp = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// ── R41 (P1/P2/P3): library snapshot + version ──────────────────────────────
// Previously EVERY getAllSongsAsync() call re-ran the full restore (IndexedDB
// reads per storedMedia song + fresh object URLs) — repeated calls from the
// library re-entry, editor, queue, jukebox and settings tabs made re-entering
// the library slow (P3) and, worse, the old "generation" system revoked the
// object URLs of older calls, killing covers in still-displayed grids (P1/P2:
// empty purple tiles, no error). getSongMediaUrls now returns STABLE URLs
// (media-db per-song cache), so the restore result can be cached here as a
// snapshot: it is only recomputed when the library actually changes. Every
// mutation (add/remove/update/upsert/replace/clear/scan-invalidate) bumps
// libraryVersion; getAllSongsAsync short-circuits on a version match.
let librarySnapshot: { songs: Song[]; version: number } | null = null;
let libraryVersion = 0;

function bumpLibraryVersion(): void {
  libraryVersion++;
}

/** R84: current library version — the online-board session cache keys on it
 *  (a library mutation invalidates the fetched boards). */
export function getLibraryVersion(): number {
  return libraryVersion;
}

/** Drop the snapshot so the next getAllSongsAsync() re-restores. */
export function invalidateLibrarySnapshot(): void {
  librarySnapshot = null;
}

/**
 * Editor-save staleness fix (Video-GAP user report): after updateSong /
 * updateSongs / upsertSong the combined in-memory caches were dropped but the
 * R41 SNAPSHOT was not — getAllSongsAsync() kept serving the STALE snapshot
 * (old videoGap/bpm/gap), so a freshly saved song still started karaoke with
 * the old values until some unrelated library mutation bumped the version.
 * Every targeted mutation must also invalidate the snapshot + version, which
 * effectively re-reads exactly the changed song records (not a whole rescan).
 */
function invalidateSnapshotForMutation(): void {
  bumpLibraryVersion();
  librarySnapshot = null;
}

// Scan lock: prevents loadCustomSongsFromStorage from overwriting cache
// while a Settings scan is in progress (avoids race condition).
// Uses a Promise-based lock instead of a boolean for thread safety.
let scanLock: Promise<void> = Promise.resolve();

/** Acquire the scan lock. Returns a release function that must be called when done. */
export function acquireScanLock(): { release: () => void } {
  let releaseLock!: () => void;
  const nextLock = new Promise<void>(resolve => { releaseLock = resolve; });
  const currentLock = scanLock;
  scanLock = currentLock.then(() => nextLock);
  return {
    release: () => releaseLock(),
  };
}

/** Wait for any in-progress scan to complete. */
function waitForScanLock(): Promise<void> {
  return scanLock;
}

/** Drop a stale blob: URL that can no longer be loaded. Blob URLs never
 *  survive a page reload, and a revoked one renders as the browser's broken
 *  image icon — a clean `undefined` (→ MusicIcon placeholder) is always better.
 *  Non-blob URLs (data:, http(s):, /path) are passed through untouched. */
function dropDeadBlobUrl(url: string | undefined): string | undefined {
  return url && url.startsWith('blob:') ? undefined : url;
}

/** Invalidate all in-memory caches, forcing fresh reads from storage.
 *  R41: NO URL revocation here anymore — the media-db URLs are stable per
 *  song; a folder rescan does not change the blobs, so still-displayed covers
 *  stay alive (this was the P1/P2 cover killer). Full resets use
 *  clearSongCache() which revokes via revokeAllSongMediaUrls(). */
export function clearSongCache(): void {
  songCache = null;
  customSongsCache = null;
  songCacheTimestamp = 0;
  revokeAllSongMediaUrls();
  bumpLibraryVersion();
  librarySnapshot = null;
}

/** Invalidate only the combined song cache, preserving customSongsCache.
 *  Use after replaceCustomSongs() to avoid clearing the freshly set cache. */
export function invalidateSongCache(): void {
  songCache = null;
  songCacheTimestamp = 0;
  // R41: rescan end — the persisted songs were replaced, so the snapshot must
  // be recomputed (covers are re-read via the STABLE media-db URLs → cheap).
  // Object URLs are intentionally NOT revoked (see clearSongCache comment).
  bumpLibraryVersion();
  librarySnapshot = null;
}

// Get all songs (custom/imported)
export function getAllSongs(): Song[] {
  // Auto-expire cache after TTL
  if (songCache && Date.now() - songCacheTimestamp > CACHE_TTL_MS) {
    songCache = null;
  }

  if (songCache) return songCache;

  const customSongs = getCustomSongs();
  songCache = [...customSongs];
  songCacheTimestamp = Date.now();
  return songCache;
}

// Get all non-duet songs (for party modes where duets are excluded)
// Inline duet detection to avoid circular dependency with library/utils.ts
export function getNonDuetSongs(): Song[] {
  return getAllSongs().filter(s => {
    if (s.isDuet === true) return false;
    if (s.title && /\[\s*duet\s*\]/i.test(s.title)) return false;
    if (s.title && /\(\s*duet\s*\)/i.test(s.title)) return false;
    // Any two distinct voices (P1/P2/P4/P8) make a multi-voice song
    if (s.lyrics && s.lyrics.length > 0 && lyricsIndicateDuet(s.lyrics)) return false;
    return true;
  });
}

// Get custom/imported songs — reads from IndexedDB cache, falls back to localStorage
function getCustomSongs(): Song[] {
  if (customSongsCache) return customSongsCache;

  // Check if running in browser
  // Try storage first (fast, sync)
  try {
    const stored = getItem(StorageKeys.CUSTOM_SONGS);
    if (stored) {
      const songs = JSON.parse(stored);
      // One-time migration: normalize all path fields to fix HTML entities,
      // percent-encoding, and Unicode normalization (NFC vs NFD)
      let needsResave = false;
      for (const song of songs) {
        const result = normalizeSongPathFields(song);
        if (result.changed) needsResave = true;
      }
      if (needsResave) {
        // eslint-disable-next-line no-console
        try { setJson(StorageKeys.CUSTOM_SONGS, songs); } catch (e) { console.debug('[SongLibrary] Failed to re-save normalized songs:', e); }
      }
      customSongsCache = songs;
      // Trigger background migration to IndexedDB
      if (typeof indexedDB !== 'undefined' && songs.length > 0) {
        migrateFromLocalStorage(songs, StorageKeys.CUSTOM_SONGS).then(migrated => {
          if (migrated) {
            customSongsCache = migrated;
            songCache = null; // Force refresh
          }
        // eslint-disable-next-line no-console
        }).catch(error => { console.debug('[SongLibrary] Background migration to IndexedDB failed:', error); });
      }
      return songs;
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[SongLibrary] Failed to load custom songs from localStorage:', e);
  }
  return [];
}

// Load custom songs from IndexedDB (async — call on app startup)
// IMPORTANT: Waits for any in-progress scan to complete first to prevent race conditions.
// A scan calls clearCustomSongs() → cache=[] → then loadCustomSongsFromStorage
// could overwrite with old IndexedDB data during the async scan loop.
export async function loadCustomSongsFromStorage(): Promise<Song[]> {
  // CRITICAL: Wait for any in-progress scan to finish before loading from IndexedDB.
  await waitForScanLock();

  if (typeof indexedDB === 'undefined') return getCustomSongs();

  try {
    const songs = await loadCustomSongsFromDB();
    // Normalize path fields (fix HTML entities, percent-encoding, Unicode)
    let needsResave = false;
    for (const song of songs) {
      const result = normalizeSongPathFields(song);
      if (result.changed) needsResave = true;
    }
    if (needsResave) {
      saveCustomSongsToDB(songs).catch(() => {});
    }
    // Only overwrite cache if it's empty or has fewer songs.
    if (songs.length > 0 && (!customSongsCache || customSongsCache.length < songs.length)) {
      customSongsCache = songs;
      // CRITICAL FIX: a consumer (e.g. useSongLibrarySync on mount) may have
      // called getAllSongs() BEFORE this async IndexedDB load completed, which
      // cached an empty list in `songCache` (TTL: 5 minutes). Invalidate the
      // stale combined cache so the next getAllSongs() re-reads from
      // customSongsCache instead of returning the stale empty array.
      songCache = null;
      songCacheTimestamp = 0;
      return songs;
    }
    // If cache has data, prefer it (it's more recent)
    if (customSongsCache && customSongsCache.length > 0) {
      return customSongsCache;
    }
    // IndexedDB empty — check localStorage for migration
    const lsSongs = getCustomSongs();
    if (lsSongs.length > 0) {
      await migrateFromLocalStorage(lsSongs, StorageKeys.CUSTOM_SONGS);
    }
    return lsSongs;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[SongLibrary] Failed to load from IndexedDB:', e);
    return getCustomSongs();
  }
}

// Add a song to the library (async internally to await scan lock)
export async function addSong(song: Song): Promise<void> {
  // Wait for any in-progress scan to complete to avoid race condition
  await waitForScanLock();

  const customSongs = getCustomSongs();

  // Check for duplicates — include relativeTxtPath so two .txt files
  // in the same folder (e.g. Single vs Duet) are both kept.
  const exists = customSongs.some(s =>
    s.id === song.id ||
    (s.title === song.title && s.artist === song.artist && s.relativeTxtPath === song.relativeTxtPath)
  );

  if (!exists) {
    const newSong = {
      ...song,
      id: song.id || crypto.randomUUID(),
    };
    customSongs.push(newSong);
    saveCustomSongs(customSongs);

    // Update cache
    songCache = null; // Clear cache to force refresh
  }
}

// Add multiple songs
export async function addSongs(songs: Song[]): Promise<void> {
  // Wait for any in-progress scan to complete to avoid race condition
  await waitForScanLock();

  const customSongs = getCustomSongs();
  let added = false;

  // Build lookup sets for O(1) duplicate detection instead of O(n) per song.
  // Include relativeTxtPath so two .txt files in the same folder are both kept.
  const existingIds = new Set(customSongs.map(s => s.id));
  const existingTitles = new Set(customSongs.map(s => `${s.title}||${s.artist}||${s.relativeTxtPath || ''}`));

  for (const song of songs) {
    const isDuplicate = existingIds.has(song.id) || existingTitles.has(`${song.title}||${song.artist}||${song.relativeTxtPath || ''}`);

    if (!isDuplicate) {
      const newId = song.id || crypto.randomUUID();
      customSongs.push({ ...song, id: newId });
      existingIds.add(newId);
      existingTitles.add(`${song.title}||${song.artist}||${song.relativeTxtPath || ''}`);
      added = true;
    }
  }

  if (added) {
    saveCustomSongs(customSongs);
    songCache = null;
  }
}

// Replace ALL custom songs (used after a full folder scan)
// Unlike addSongs, this does NOT check for duplicates — it replaces everything.
// This prevents the race condition where loadCustomSongsFromStorage overwrites
// the cache with old IndexedDB data during the scan loop.
export function replaceCustomSongs(songs: Song[]): void {
  saveCustomSongs(songs);
  songCache = null;
}

// Save custom songs — primary storage is IndexedDB, localStorage is legacy fallback
function saveCustomSongs(songs: Song[]): void {
  // PERFORMANCE: Keep blob URLs in the in-memory cache for the current session.
  // Blob URLs are valid as long as the page isn't reloaded, and recreating them
  // for all songs (especially videos) is extremely slow.
  customSongsCache = songs.map(s => ({ ...s }));

  // Create minimal versions for persistent storage (remove blob URLs and lyrics)
  const minimalSongs = songs.map(s => {
    return {
      ...s,
      storedTxt: s.storedTxt,
      // Keep the storedMedia flag: it marks that the audio/video blobs live
      // in the media IndexedDB — getAllSongsAsync needs it after a reload to
      // restore the blob URLs (e.g. the sandbox demo song). Forcing false
      // here killed that restore path. Blob URLs themselves are stripped
      // below regardless.
      storedMedia: s.storedMedia,
      baseFolder: s.baseFolder,
      audioUrl: s.audioUrl && !s.audioUrl.startsWith('blob:') ? s.audioUrl : undefined,
      videoBackground: s.videoBackground && !s.videoBackground.startsWith('blob:') ? s.videoBackground : undefined,
      coverImage: s.coverImage && !s.coverImage.startsWith('blob:') ? s.coverImage : undefined,
      lyrics: [],
      relativeAudioPath: s.relativeAudioPath,
      relativeVideoPath: s.relativeVideoPath,
      relativeCoverPath: s.relativeCoverPath,
      relativeTxtPath: s.relativeTxtPath,
    };
  });

  // CRITICAL: Always save to localStorage FIRST (synchronous).
  // getCustomSongs() is synchronous and depends on localStorage as its fallback
  // when customSongsCache is null (e.g., after page reload). If we only save to
  // IndexedDB and clear localStorage, songs disappear until loadCustomSongsFromStorage
  // completes — causing the Library to render empty.
  saveToLocalStorage(minimalSongs);

  // R41: the persisted library changed → the restore snapshot is stale.
  bumpLibraryVersion();
  librarySnapshot = null;

  // Also persist to IndexedDB (async, non-blocking) as the primary large storage.
  if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
    saveCustomSongsToDB(minimalSongs).then(() => {
      // Saved successfully
    }).catch(err => {
      // eslint-disable-next-line no-console
      console.error('[SongLibrary] IndexedDB save failed (localStorage still has data):', err);
    });
  }
}

/** Legacy localStorage save — used as fallback when IndexedDB is unavailable. */
function saveToLocalStorage(songs: Song[]): void {
  try {
    setJson(StorageKeys.CUSTOM_SONGS, songs);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[SongLibrary] Failed to save custom songs to localStorage:', e);
    // Try ultra-minimal save as last resort
    try {
      const ultraMinimalSongs = songs.map(s => ({
        id: s.id,
        title: s.title,
        artist: s.artist,
        duration: s.duration,
        bpm: s.bpm,
        difficulty: s.difficulty,
        rating: s.rating,
        gap: s.gap,
        genre: s.genre,
        language: s.language,
        year: s.year,
        metadataVerifiedAt: s.metadataVerifiedAt, // R60 verified badge (survives the ultra-minimal fallback)
        folderPath: s.folderPath,
        baseFolder: s.baseFolder,
        relativeAudioPath: s.relativeAudioPath,
        relativeVideoPath: s.relativeVideoPath,
        relativeCoverPath: s.relativeCoverPath,
        relativeTxtPath: s.relativeTxtPath,
        storedTxt: s.storedTxt,
        storedMedia: s.storedMedia,
        isDuet: s.isDuet,
        hasEmbeddedAudio: s.hasEmbeddedAudio,
        youtubeUrl: s.youtubeUrl,
        dailymotionUrl: s.dailymotionUrl,
        vimeoUrl: s.vimeoUrl,
        rutubeUrl: s.rutubeUrl,
        vkVideoUrl: s.vkVideoUrl,
        bilibiliUrl: s.bilibiliUrl,
        nicovideoUrl: s.nicovideoUrl,
        videoGap: s.videoGap,
        videoFile: s.videoFile,
        mp3File: s.mp3File,
        coverFile: s.coverFile,
        backgroundFile: s.backgroundFile,
        relativeBackgroundPath: s.relativeBackgroundPath,
        lyrics: [],
      }));
      setJson(StorageKeys.CUSTOM_SONGS, ultraMinimalSongs);
    } catch (e2) {
      // eslint-disable-next-line no-console
      console.error('[SongLibrary] Failed to save even ultra-minimal data — storage is full!', e2);
    }
  }
}

// Get song by ID (used internally by getSongByIdWithLyrics)
function getSongById(id: string): Song | undefined {
  const songs = getAllSongs();
  return songs.find(song => song.id === id);
}

// Get song by ID with lyrics loaded from IndexedDB if needed
// This is the PREFERRED way to get a song when you need lyrics (editor, game, etc.)
// Also restores media URLs for Tauri if needed
export async function getSongByIdWithLyrics(id: string): Promise<Song | undefined> {
  const song = getSongById(id);
  if (!song) return undefined;

  // In Tauri, restore media URLs if the song has relative paths but URLs are missing
  // Check EACH media type individually - don't require ALL to be missing
  let restoredSong = song;
  if (isTauri() && (song.relativeAudioPath || song.relativeVideoPath || song.relativeCoverPath)) {
    const needsAudioRestore = song.relativeAudioPath && !song.audioUrl;
    const needsVideoRestore = song.relativeVideoPath && !song.videoBackground;
    const needsCoverRestore = song.relativeCoverPath && !song.coverImage;

    if (needsAudioRestore || needsVideoRestore || needsCoverRestore) {
      restoredSong = await restoreSongUrls(song, updateSong);
    }
  }

  // If lyrics are already loaded, return the song as-is
  if (restoredSong.lyrics && restoredSong.lyrics.length > 0) {
    return restoredSong;
  }

  // If lyrics are missing, try to load them.
  // Trigger loading if storedTxt is set (IndexedDB cache) OR if relativeTxtPath exists (filesystem).
  // This ensures lyrics are loaded even if storedTxt was never set (e.g. scan cache miss).
  const canLoadLyrics = restoredSong.storedTxt || !!restoredSong.relativeTxtPath;
  if (canLoadLyrics) {
    const lyrics = await loadSongLyrics(restoredSong);
    if (lyrics.length > 0) {
      // Update storedTxt flag since we successfully loaded lyrics
      if (!restoredSong.storedTxt) {
        // eslint-disable-next-line no-console
        try { updateSong(id, { storedTxt: true }); } catch (e) { console.debug('[SongLibrary] Failed to update storedTxt flag:', e); }
      }
      let merged: Song = { ...restoredSong, lyrics, storedTxt: true };

      // Duet repair: entries scanned with the old header-only detection keep
      // isDuet=false even though their lyrics carry P1/P2 markers. Derive the
      // flag from the loaded lyrics so the editor recognizes the duet and
      // the txt export never strips the player markers.
      if (!merged.isDuet && lyricsIndicateDuet(lyrics)) {
        merged = {
          ...merged,
          isDuet: true,
          duetPlayerNames: merged.duetPlayerNames ?? ['Player 1', 'Player 2'],
        };
        try { updateSong(id, { isDuet: true, duetPlayerNames: merged.duetPlayerNames }); } catch (e) {
          // eslint-disable-next-line no-console -- best-effort repair debug, project convention
          console.debug('[SongLibrary] Failed to repair duet flag:', e);
        }
      }
      return merged;
    } else {
      // eslint-disable-next-line no-console
      console.warn('[SongLibrary] getSongByIdWithLyrics: Failed to load lyrics for song', id);
    }
  }

  // eslint-disable-next-line no-console
  console.warn('[SongLibrary] getSongByIdWithLyrics: No lyrics available for song', id);
  return restoredSong;
}

// Update a song
export function updateSong(songId: string, updates: Partial<Song>): void {
  const customSongs = getCustomSongs();
  const index = customSongs.findIndex(s => s.id === songId);

  if (index !== -1) {
    customSongs[index] = { ...customSongs[index], ...updates };
    saveCustomSongs(customSongs);
    songCache = null;
    invalidateSnapshotForMutation();
  }
}

/**
 * Batch variant of updateSong — ONE save for many songs (R60: a verify run
 * marks every clean song as verified; doing that per-song via updateSong
 * would write the whole library N times). Unknown ids are skipped, exactly
 * like updateSong.
 */
export function updateSongs(entries: ReadonlyArray<{ songId: string; updates: Partial<Song> }>): void {
  if (entries.length === 0) return;
  const customSongs = getCustomSongs();
  const updatesById = new Map(entries.map(e => [e.songId, e.updates] as const));
  let changed = false;
  for (let i = 0; i < customSongs.length; i++) {
    const updates = updatesById.get(customSongs[i].id);
    if (!updates) continue;
    customSongs[i] = { ...customSongs[i], ...updates };
    changed = true;
  }
  if (changed) {
    saveCustomSongs(customSongs);
    songCache = null;
    invalidateSnapshotForMutation();
  }
}

/**
 * Remove a song from the custom library (persisted: IndexedDB + localStorage).
 * R9 (user request 1.3): used to drop aborted "New Song" creations that were
 * never actively saved by the user — they must not linger in the library.
 * Kept alongside the upsert flow: purgeAbortedNewSongs uses it for legacy
 * shells, and future delete features build on it.
 */
export function removeSong(songId: string): void {
  try {
    const customSongs = getCustomSongs();
    const next = customSongs.filter(s => s.id !== songId);
    if (next.length === customSongs.length) return; // not present — nothing to do
    saveCustomSongs(next);
    songCache = null;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[SongLibrary] Failed to remove song:', e);
  }
}

/**
 * R9 (user request 1.3): purge PRE-EXISTING aborted new-song shells from
 * earlier sessions. A "shell" is a New-Song-Dialog creation (`new-` id) that
 * was never actively saved: no txt file reference (relativeTxtPath) and no
 * notes. Returns the number of removed entries so callers can refresh state.
 */
export function purgeAbortedNewSongs(): number {
  try {
    const customSongs = getCustomSongs();
    // R26: a song with storedTxt=true (or a relativeTxtPath) HAS been saved
    // to a txt file — it is a legitimate library entry, not an aborted shell,
    // and must survive the purge (previously a saved-but-note-less song was
    // dropped here, taking its saved media/cover records with it).
    const shells = customSongs.filter(s =>
      s.id.startsWith('new-') &&
      !s.relativeTxtPath &&
      !s.storedTxt &&
      (!s.lyrics || s.lyrics.length === 0),
    );
    if (shells.length === 0) return 0;
    const shellIds = new Set(shells.map(s => s.id));
    saveCustomSongs(customSongs.filter(s => !shellIds.has(s.id)));
    songCache = null;
    return shells.length;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[SongLibrary] Failed to purge aborted new songs:', e);
    return 0;
  }
}

// Upsert a FULL song object: update it when it already exists in the
// library, add it when it doesn't.
// This is the persistence primitive for the editor save flow (1.3): a NEW
// song created via the New Song dialog is deliberately NOT added to the
// library up front — it only lands here once the user actually SAVES from
// the editor. Aborting the editor discards the song instead of leaving a
// note-less skeleton in the library. `updateSong` alone would silently
// no-op for such songs (index not found).
export async function upsertSong(song: Song): Promise<void> {
  // Wait for any in-progress scan to complete to avoid race condition
  await waitForScanLock();

  const customSongs = getCustomSongs();
  const index = customSongs.findIndex(s => s.id === song.id);

  if (index !== -1) {
    const prev = customSongs[index];
    // R60: a saved song whose genre/language/year CHANGED loses its verified
    // badge — the check verdict no longer refers to the current values.
    // Unchanged values keep the library's CURRENT flag (the editor draft may
    // carry an older copy of it).
    const metaChanged = prev.genre !== song.genre
      || prev.language !== song.language
      || prev.year !== song.year;
    const merged: Song = { ...prev, ...song };
    merged.metadataVerifiedAt = metaChanged
      ? undefined
      : (prev.metadataVerifiedAt ?? song.metadataVerifiedAt);
    customSongs[index] = merged;
  } else {
    customSongs.push({ ...song, id: song.id || crypto.randomUUID() });
  }
  saveCustomSongs(customSongs);
  songCache = null;
  invalidateSnapshotForMutation();
}

// Get unique genres
export function getGenres(): string[] {
  const songs = getAllSongs();
  const genres = new Set<string>();

  songs.forEach(song => {
    if (song.genre) {
      // Split comma-separated genres and normalize each one
      const parts = splitGenres(song.genre);
      parts.forEach(g => genres.add(normalizeGenreName(g)));
    }
  });

  return Array.from(genres).sort();
}

// Get unique languages (normalized) — shared language-filter rules:
// multilingual songs ("German/English") appear under EVERY language, never
// as a combined entry; languages with < 5 songs collapse into "Others"
// (auto-promoted to their own entry once they reach 5). See
// lib/game/language-filter.ts.
export function getLanguages(): string[] {
  const songs = getAllSongs();
  return getLanguageFilterEntries(songs, false);
}

// Get unique release years (for filtering)
export function getYears(): number[] {
  const songs = getAllSongs();
  const years = new Set<number>();
  songs.forEach(song => {
    if (song.year) {
      years.add(song.year);
    }
  });
  return Array.from(years).sort((a, b) => b - a); // Newest first
}

// Get unique decades (era filter options) from the song library, ascending.
// Decade start years as strings (e.g. '1980'), WITHOUT an 'all' entry —
// derived dynamically from the available years (a 1948 song adds '1940').
export function getDecades(): string[] {
  return getAvailableDecades(getAllSongs());
}

// Filter songs by the Motto-Party config (user request R24: „Motto-Party").
// R25: the implementation moved to motto-party.ts as a GENERIC filter
// (works for the desktop Song[] AND the companion MobileSong[]) — this is a
// thin typed wrapper so existing importers keep working. Semantics are
// unchanged (see motto-party.ts → filterSongsByMotto).
export function filterSongsByMotto(songs: Song[], motto: MottoPartyConfig): Song[] {
  return filterSongsByMottoGeneric(songs, motto);
}

// Filter songs by genre and/or language (with normalization).
// Optional releaseYear (exact year) and era (decade bucket, e.g. '1980' =
// 1980-1989) filters are AND-combined with genre/language — for themed
// parties ("Motto-Party": Genre=Pop + Era=80s).
// Optional free-text `search` (artist/title, e.g. "ABBA") is applied FIRST
// and AND-combined with every other filter. Matching is fuzzy (typos are
// tolerated via Levenshtein — "Koldplay" still finds "Coldplay").
//
// Motto-Party (R24): when the motto party is ENABLED, its config is the
// single source of truth for EVERY song pool in the game — the passed
// individual filters are ignored (the filter UI is hidden while the motto is
// active, so those values cannot carry user intent). Every filterSongs call
// site (party setup, vote suggestions, medley snippets, Battle Royale
// rounds, tournament picks, PTM next song, companion song list) therefore
// respects the motto without knowing about it.
export function filterSongs(
  songs: Song[],
  genre?: string,
  language?: string,
  combined?: boolean,
  releaseYear?: string,
  era?: string,
  search?: string
): Song[] {
  const motto = mottoParty.getConfig();
  if (motto.enabled) {
    return filterSongsByMotto(songs, motto);
  }
  return filterSongsStandard(songs, genre, language, combined, releaseYear, era, search);
}

function filterSongsStandard(
  songs: Song[],
  genre?: string,
  language?: string,
  combined?: boolean,
  releaseYear?: string,
  era?: string,
  search?: string
): Song[] {
  // Narrowed active filters (null = inactive) — the booleans keep the
  // early-return compact, the narrowed strings replace the former
  // genre!/language! non-null assertions.
  const activeGenre = genre && genre !== 'all' ? genre : null;
  const activeLanguage = language && language !== 'all' ? language : null;
  const hasGenre = activeGenre != null;
  const hasLanguage = activeLanguage != null;
  const hasYear = releaseYear && releaseYear !== 'all';
  const hasEra = era && era !== 'all';
  const searchQuery = search?.trim() ?? '';
  const hasSearch = searchQuery.length > 0;

  // No filters active
  if (!hasGenre && !hasLanguage && !hasYear && !hasEra && !hasSearch) return songs;

  // Free-text search (artist/title) — applied first so it ANDs with all
  // other filters regardless of the combined/independent genre-language logic
  let searchFiltered = songs;
  if (hasSearch) {
    searchFiltered = songs.filter(s =>
      fuzzyMatch(searchQuery, s.title) || fuzzyMatch(searchQuery, s.artist)
    );
  }

  // Helper: check if a song's genre matches the filter genre
  // Handles comma-separated genres (e.g., "Soundtrack, K-Pop")
  const songGenreMatches = (song: Song, filterGenre: string): boolean => {
    if (!song.genre) return false;
    const normalizedFilter = normalizeGenreName(filterGenre).toLowerCase();
    const parts = splitGenres(song.genre);
    return parts.some(g => normalizeGenreName(g).toLowerCase() === normalizedFilter);
  };

  // Helper: check if a song's language matches the filter language —
  // multilingual songs match EVERY listed language; "Others" matches any
  // language below the 5-song own-entry threshold (shared rules).
  const bigLanguages = getBigLanguages(songs);
  const songLanguageMatches = (song: Song, filterLanguage: string): boolean =>
    songMatchesLanguageFilter(song, filterLanguage, bigLanguages);

  // Independent mode (combined=false): OR logic — songs matching either
  // genre or language are included. Year/era filters are applied in
  // addition (AND) — the early return previously skipped them (bug).
  let filtered = searchFiltered;
  if (combined === false && hasGenre && hasLanguage) {
    filtered = searchFiltered.filter(s =>
      songGenreMatches(s, activeGenre) ||
      songLanguageMatches(s, activeLanguage)
    );
  } else {
    // Default (combined=true or only one filter): AND logic — both must match
    if (hasGenre) {
      filtered = filtered.filter(s => songGenreMatches(s, activeGenre));
    }

    if (hasLanguage) {
      filtered = filtered.filter(s => songLanguageMatches(s, activeLanguage));
    }
  }

  // Year filter (applied in addition to genre/language)
  if (releaseYear && releaseYear !== 'all') {
    const year = parseInt(releaseYear, 10);
    if (!isNaN(year)) {
      filtered = filtered.filter(s => s.year === year);
    }
  }

  // Era filter (decade bucket, e.g. '1980' matches 1980-1989) —
  // AND-combined with the exact-year filter for themed parties
  if (era && era !== 'all') {
    filtered = filtered.filter(s => songMatchesEra(s, era));
  }

  return filtered;
}

/** Run async tasks with a concurrency limit */
async function asyncPool<T>(concurrency: number, items: T[], fn: (item: T, index: number) => Promise<void>): Promise<void> {
  const results: Promise<void>[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    results.push(...batch.map((item, j) => fn(item, i + j)));
    await Promise.all(results.splice(0, results.length));
  }
}

// Clear all custom songs
export function clearCustomSongs(): void {
  // eslint-disable-next-line no-console
  try { removeItem(StorageKeys.CUSTOM_SONGS); } catch (e) { console.debug('[SongLibrary] Failed to clear localStorage:', e); }
  customSongsCache = [];
  songCache = null;
  // Clear blob URL cache in Tauri to force fresh loads
  if (isTauri()) {
    clearBlobUrlCache();
  }
  // R41: drop the restore snapshot as well (full reset).
  bumpLibraryVersion();
  librarySnapshot = null;
  // Also clear IndexedDB
  if (typeof indexedDB !== 'undefined') {
    clearCustomSongsFromDB().catch(e => {
      // eslint-disable-next-line no-console
      console.warn('[SongLibrary] Failed to clear IndexedDB:', e);
    });
  }
}

// Get all songs asynchronously (with URL restoration for Tauri and IndexedDB for browser)
export async function getAllSongsAsync(): Promise<Song[]> {
  // R41 (P3): fast path — an unchanged library returns the cached snapshot
  // immediately. Covers stay valid (stable URLs), no IndexedDB reads, no
  // object-URL allocation. Re-entering the library is now instant.
  if (librarySnapshot && librarySnapshot.version === libraryVersion) {
    return librarySnapshot.songs.slice();
  }

  const songs = getAllSongs();

  // Resolve localStorage folder using shared utility
  const localStorageFolder = resolveSongsBaseFolder();

  // CRITICAL: If songs have no baseFolder or a RELATIVE baseFolder, fix them
  // A relative baseFolder (e.g. "Songs") cannot be used for file access.
  // Check if ANY song needs fixing (not just the first one).
  if (songs.length > 0) {
    const needsMigration = songs.some(s => {
      if (s.baseFolder && !isAbsolutePath(s.baseFolder)) return true;
      if (!s.baseFolder && localStorageFolder &&
        (s.relativeAudioPath || s.relativeVideoPath || s.relativeCoverPath)) return true;
      return false;
    });

    if (needsMigration && localStorageFolder && isAbsolutePath(localStorageFolder)) {
      const updatedSongs = songs.map(s => ({
        ...s,
        baseFolder: (s.baseFolder && isAbsolutePath(s.baseFolder)) ? s.baseFolder : (localStorageFolder || undefined),
      }));
      saveCustomSongs(updatedSongs);
    }
  }

  if (isTauri()) {
    // PERFORMANCE: Only restore COVER URLs eagerly (small images for library grid).
    // Audio/Video URLs are restored lazily when a song is actually played (via ensureSongUrls).
    // This avoids loading potentially hundreds of MB of video data at library load time.
    // R44 (cover-bug fix): a song whose coverImage is a blob: URL is ALSO
    // re-derived — blob: URLs never survive a page reload, and even in-session
    // they can die (cache eviction edge cases). The old `!song.coverImage`
    // filter skipped them, so a dead blob: string reached the <img> tiles
    // (net::ERR_FILE_NOT_FOUND). Re-deriving is cheap: getSongMediaUrl returns
    // the cached (alive) URL on a hit and only loads from disk when needed.
    const songsNeedingCover = songs.filter(song =>
      song.relativeCoverPath &&
      (!song.coverImage || song.coverImage.startsWith('blob:'))
    );
    const coverUrlMap = new Map<string, string>();
    // Load covers in batches to avoid filesystem I/O spikes
    await asyncPool(20, songsNeedingCover, async (song) => {
      if (song.relativeCoverPath && song.baseFolder) {
        try {
          const url = await getSongMediaUrl(song.relativeCoverPath, song.baseFolder);
          if (url) coverUrlMap.set(song.id, url);
        } catch {
          // Non-critical — cover just won't show
        }
      }
    });
    // R46 (Tauri-Lücke): storedMedia-Songs (Converter-Importe mit Cover in der
    // media IndexedDB) bekamen im TAURI-Zweig NIE ihr Bibliotheks-Cover — der
    // Zweig restaurierte ausschließlich relativeCoverPath-Songs, gespeicherte
    // Medien wurden nur im Browser-Zweig wiederhergestellt. Ergebnis: im Tauri-
    // Library-Grid zeigten Converter-Importe dauerhaft den Platzhalter (nur das
    // Voting-Modal lud die Cover via getSongMediaUrls nach). Jetzt restauriert
    // der Tauri-Zweig beide Quellen.
    const storedMediaSongs = songs.filter(song =>
      song.storedMedia &&
      !coverUrlMap.has(song.id) &&
      (!song.coverImage || song.coverImage.startsWith('blob:'))
    );
    await asyncPool(20, storedMediaSongs, async (song) => {
      try {
        const mediaUrls = await getSongMediaUrls(song.id);
        if (mediaUrls.coverUrl) coverUrlMap.set(song.id, mediaUrls.coverUrl);
      } catch {
        // Non-critical — cover just won't show
      }
    });
    const restoredTauri = songs.map(song => {
      const coverUrl = coverUrlMap.get(song.id);
      if (coverUrl) return { ...song, coverImage: coverUrl };
      // No cover loaded → drop a stale/dead blob: URL so the card shows the
      // clean placeholder instead of a broken image icon.
      if (song.coverImage?.startsWith('blob:')) return { ...song, coverImage: undefined };
      return song;
    });
    librarySnapshot = { songs: restoredTauri, version: libraryVersion };
    return restoredTauri;
  }

  // In browser mode, restore URLs from IndexedDB for songs that have storedMedia flag.
  // R41: getSongMediaUrls returns STABLE cached URLs — repeated restores reuse
  // the exact same object URLs, so covers can no longer be invalidated by a
  // later getAllSongsAsync() call (the old generation system did exactly that).
  // Stale blob: fallbacks are still dropped so a dead URL can never reach an
  // <img> (the „Bild konnte nicht geladen werden“ cover bug).
  const restoredSongsCopy = [...songs];
  await asyncPool(20, songs, async (song, index) => {
    if (song.storedMedia) {
      try {
        const mediaUrls = await getSongMediaUrls(song.id);
        // storedMedia songs: the media-db is the single source of truth. When a
        // record is missing there, any cached blob: URL is stale (revoked or
        // from a previous session) — drop it instead of rendering a broken
        // image. Non-blob URLs (data:/http) stay valid and are kept.
        restoredSongsCopy[index] = {
          ...song,
          audioUrl: mediaUrls.audioUrl || dropDeadBlobUrl(song.audioUrl),
          videoBackground: mediaUrls.videoUrl || dropDeadBlobUrl(song.videoBackground),
          coverImage: mediaUrls.coverUrl || dropDeadBlobUrl(song.coverImage)
        };
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(`Failed to restore media for song ${song.id}:`, error);
      }
    }
  });
  const restoredSongs = restoredSongsCopy;

  librarySnapshot = { songs: restoredSongs, version: libraryVersion };
  return restoredSongs;
}
