'use client';

import { useState, useEffect, useCallback, useMemo, useRef, useDeferredValue } from 'react';
import { Song } from '@/types/game';
import { getAllSongsAsync, getSongByIdWithLyrics } from '@/lib/game/song-library';
import { ensureSongUrls } from '@/lib/game/song-url-restore';
import { getSongLoudnessGainDb, applyLoudnessVolume, createSongMediaFallback } from '@/lib/audio/loudness';
import { getPlaylistById } from '@/lib/playlist-manager';
import { getAvailableDecades, songMatchesEra } from '@/lib/game/era-filter';
import { useNowMs } from '@/hooks/use-now';
import { useRefSnapshot } from '@/hooks/use-ref-snapshot';
import { getActiveJukeboxPoolId, setJukeboxPool } from './jukebox-pool';
import { fuzzyScore } from '@/lib/fuzzy-search';
import { getJsonOptional, setJson } from '@/lib/storage';
import { StorageKeys } from '@/lib/storage';
import { RepeatMode } from './jukebox-types';
import type { JukeboxSongSuggestion, UseJukeboxReturn } from './jukebox-types';
import {
  createVideoBreakSong,
  getSongPlatformVideo,
  isVideoBreak,
} from './video-break';

/** Track recently played songs for F7 exclusion */
interface RecentlyPlayedEntry {
  songId: string;
  playedAt: number;
}

// ==================== R33/P8: MIRROR SNAPSHOT (module singleton) ====================
// Read access for the global jukebox-state push in karaoke-app.tsx: the hook
// below (re)writes its filter/playback config into this module-level snapshot
// whenever it changes; the getter additionally derives the ACTIVE POOL fresh
// from storage so pool changes from ANY jukebox surface are always seen.

/** Compact jukebox config for the companion Jukebox mirror. */
export interface JukeboxMirrorSnapshot {
  filters: { genre: string; artist: string; era: string; year: string };
  poolPlaylistId: string;
  poolPlaylistName: string | null;
  shuffle: boolean;
  repeat: RepeatMode;
}

// Module singleton — defaults mirror the hook's initial state so the very
// first push (before the jukebox screen was ever opened) reports sane values.
let mirrorSnapshot: JukeboxMirrorSnapshot = {
  filters: { genre: 'all', artist: '', era: 'all', year: 'all' },
  poolPlaylistId: '',
  poolPlaylistName: null,
  shuffle: true,
  repeat: 'all',
};

/**
 * Current jukebox config for the companion mirror (R33/P8). The POOL part is
 * derived FRESH from storage on every call (cheap localStorage read) — the
 * pool may be changed by other jukebox surfaces (player header, controls bar,
 * fullscreen header) or reset when this screen unmounts, none of which run
 * through this hook's state.
 */
export function getJukeboxMirrorSnapshot(): JukeboxMirrorSnapshot {
  let poolPlaylistId = '';
  let poolPlaylistName: string | null = null;
  try {
    poolPlaylistId = getActiveJukeboxPoolId();
    if (poolPlaylistId) poolPlaylistName = getPlaylistById(poolPlaylistId)?.name ?? null;
  } catch {
    /* storage unavailable — report an empty pool */
  }
  return { ...mirrorSnapshot, poolPlaylistId, poolPlaylistName };
}

// ==================== R33/P8: REMOTE-OP QUEUE (companion commands) ====================
// jukebox_set_filter / jukebox_set_pool / jukebox_enqueue_playlist arrive as
// window CustomEvents fired by use-global-remote-control RIGHT AFTER it
// navigates to the jukebox screen — the event may fire while this screen is
// still MOUNTING (React render + effects are async). The module-level
// listeners below buffer the ops; the mounted hook instance drains the queue
// on mount AND on every new op, so nothing is lost in the navigation gap.

/** One buffered remote operation from the companion. */
export type JukeboxRemoteOp =
  | { kind: 'filter'; field: string; value: unknown }
  | { kind: 'pool'; playlistId: string }
  | { kind: 'enqueue'; playlistId: string };

const pendingRemoteOps: JukeboxRemoteOp[] = [];
const remoteOpSubscribers = new Set<() => void>();

function bufferRemoteOp(op: JukeboxRemoteOp) {
  pendingRemoteOps.push(op);
  // Live hook instances drain immediately; without subscribers the op stays
  // buffered until the next hook instance mounts.
  remoteOpSubscribers.forEach(fn => fn());
}

if (typeof window !== 'undefined') {
  // HMR guard: a hot reload re-evaluates this module — without the flag the
  // OLD listeners would stay on window and every op would be buffered twice.
  const w = window as Window & { __karaokeR33JukeboxOps?: boolean };
  if (!w.__karaokeR33JukeboxOps) {
    w.__karaokeR33JukeboxOps = true;
    // 'jukebox:set-filter' — detail { field: 'genre'|'artist'|'era'|'year', value }
    // (value null/''/'all' clears the filter)
    window.addEventListener('jukebox:set-filter', ((e: Event) => {
      const detail = (e as CustomEvent<{ field?: string; value?: unknown }>).detail;
      if (!detail?.field) return;
      bufferRemoteOp({ kind: 'filter', field: detail.field, value: detail.value });
    }) as EventListener);
    // 'jukebox:set-pool' — detail { playlistId } ('' = all songs / pool cleared)
    window.addEventListener('jukebox:set-pool', ((e: Event) => {
      const detail = (e as CustomEvent<{ playlistId?: string }>).detail;
      if (typeof detail?.playlistId !== 'string') return;
      bufferRemoteOp({ kind: 'pool', playlistId: detail.playlistId });
    }) as EventListener);
    // 'jukebox:enqueue-playlist' — detail { playlistId } → all playlist songs
    // go into the jukebox queue (fresh start when idle, enqueued when running)
    window.addEventListener('jukebox:enqueue-playlist', ((e: Event) => {
      const detail = (e as CustomEvent<{ playlistId?: string }>).detail;
      if (!detail?.playlistId) return;
      bufferRemoteOp({ kind: 'enqueue', playlistId: detail.playlistId });
    }) as EventListener);
  }
}

export function useJukebox(refs?: {
  containerRef?: React.RefObject<HTMLDivElement | null>;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
}): UseJukeboxReturn {
  // ==================== STATE ====================

  // --- Filter / Config State ---
  const [filterGenre, setFilterGenre] = useState<string>('all');
  const [filterArtist, setFilterArtist] = useState<string>('');
  // Era/decade filter (decade start year, e.g. '1980') — for themed parties
  const [filterEra, setFilterEra] = useState<string>('all');
  // Exact year filter (e.g. '1985') — finer than the era/decade filter
  const [filterYear, setFilterYear] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [shuffle, setShuffle] = useState(true);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  // F11: Duration filter bounds (seconds)
  const [minDuration, setMinDuration] = useState(0);
  const [maxDuration, setMaxDuration] = useState(0);
  // F10: Max songs in playlist (0 = unlimited)
  const [maxSongs, setMaxSongs] = useState(0);
  // N4: Auto-stop timer in minutes (0 = no timer)
  const [timerMinutes, setTimerMinutes] = useState(0);
  // F7: Recently played exclusion in minutes (0 = off)
  const [recentlyPlayedMinutes, setRecentlyPlayedMinutes] = useState(30);

  // Pool change counter — incremented by PoolSelector to trigger re-filtering
  const [poolChangeCounter, setPoolChangeCounter] = useState(0);

  // --- Playback State ---
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [playlist, setPlaylist] = useState<Song[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [youtubeTime, setYoutubeTime] = useState(0);
  // #12: Tracked playback time & duration (seconds)
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // F3: Mute state
  const [isMuted, setIsMuted] = useState(false);
  const [previousVolume, setPreviousVolume] = useState(0.7);
  const [hidePlaylist, setHidePlaylist] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [currentLyricIndex, setCurrentLyricIndex] = useState(0);
  // #3: Loading state for song switching
  const [isLoading, setIsLoading] = useState(false);
  // N8: Wishlist song attribution
  const [currentSongRequestedBy, setCurrentSongRequestedBy] = useState<string | null>(null);
  // Pause flag for streaming-platform videos (driven via isPlaying prop)
  const [platformPaused, setPlatformPaused] = useState(false);
  // Repeat-one restart counter for platform videos — bumping the key remounts
  // the platform player which restarts playback from the beginning.
  const [platformRestartKey, setPlatformRestartKey] = useState(0);

  // --- Song Library ---
  const [songs, setSongs] = useState<Song[]>([]);

  // --- N4: Timer ---
  const [timerRemaining, setTimerRemaining] = useState<number | null>(null);

  // --- N9: Statistics ---
  const [songsPlayed, setSongsPlayed] = useState(0);
  // R136: genre/requester counts and the F7 history were ref-held stores
  // whose render-path reads (topGenres/topRequesters/filteredSongs memos)
  // tripped react-hooks/refs. They are React state now: event-time setState
  // (play/insert/queue-clear) replaces in-place ref mutation, and the memos
  // get real deps instead of the songsPlayed invalidation signal.
  const [genreCounts, setGenreCounts] = useState<Map<string, number>>(new Map());
  const [requesterCounts, setRequesterCounts] = useState<Map<string, number>>(new Map());
  // F7: Recently played history (songId + playedAt, newest last) — pruned
  // inside the playNext state updater (the R135 prune effect folded in).
  const [recentlyPlayed, setRecentlyPlayed] = useState<RecentlyPlayedEntry[]>([]);

  // ==================== REFS ====================

  // Track manual vs random song IDs
  const manualIdsRef = useRef(new Set<string>());
  // Track already-processed wishlist items to avoid duplicates
  const processedWishlistRef = useRef(new Set<string>());
  // Map songId → requester name for N8 attribution (event-time only)
  const songRequesterRef = useRef<Map<string, string>>(new Map());
  // Stable refs for use inside callbacks without re-triggering effects
  const defaultContainerRef = useRef<HTMLDivElement | null>(null);
  const defaultVideoRef = useRef<HTMLVideoElement | null>(null);
  const defaultAudioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = refs?.containerRef ?? defaultContainerRef;
  const videoRef = refs?.videoRef ?? defaultVideoRef;
  const audioRef = refs?.audioRef ?? defaultAudioRef;
  // react-hooks/preserve-manual-memoization: videoRef/audioRef sind UNION-Refs
  // (optional extern ODER lokal) — für Fremd-Refs leitet der Compiler
  // `ref.current` als Callback-Dep ab, was zu "Differences in ref.current
  // access" führt. Die synchronen Media-Callbacks (stopJukebox/togglePlayPause/
  // seekTo) lesen deshalb die render-sichere Snapshot-Identität (R136-Brücke);
  // Element-Swaps laufen immer über Renders, Event-Handler laufen post-Commit —
  // der Snapshot ist zum Event-Zeitpunkt das Live-Element. Die async-Callbacks
  // (prepareSong & Co.) behalten den Direktzugriff (Event-zeit, unbedenklich).
  const videoEl = useRefSnapshot(videoRef);
  const audioEl = useRefSnapshot(audioRef);
  // Refs for stable access inside callbacks
  const songsRef = useRef(songs);
  const playlistRef = useRef(playlist);
  const currentIndexRef = useRef(currentIndex);
  const isPlayingRef = useRef(isPlaying);
  const currentSongRef = useRef(currentSong);
  const shuffleRef = useRef(shuffle);
  const repeatRef = useRef(repeat);
  // R136: mirror refs sync AFTER commit in a dep-less effect instead of
  // during render (react-hooks/refs — "Cannot update ref during render").
  // All readers are event-time (callbacks/effects), so the one-commit delay
  // is invisible to them. Event callbacks keep their imperative same-tick
  // writes (each paired with the matching setState) — this effect converges
  // the refs on the committed state afterwards.
  useEffect(() => {
    songsRef.current = songs;
    playlistRef.current = playlist;
    currentIndexRef.current = currentIndex;
    isPlayingRef.current = isPlaying;
    currentSongRef.current = currentSong;
    shuffleRef.current = shuffle;
    repeatRef.current = repeat;
  });

  // ==================== LOAD SONGS ====================

  useEffect(() => {
    const loadSongs = async () => {
      const allSongs = await getAllSongsAsync();
      setSongs(allSongs);
    };
    loadSongs();
  }, []);

  // ==================== GENRES & ARTISTS ====================

  const genres = useMemo(() => {
    const genreSet = new Set<string>();
    songs.forEach(s => { if (s.genre) genreSet.add(s.genre); });
    return ['all', ...Array.from(genreSet).sort()];
  }, [songs]);

  const artists = useMemo(() => {
    const artistSet = new Set<string>();
    songs.forEach(s => { if (s.artist) artistSet.add(s.artist); });
    return Array.from(artistSet).sort();
  }, [songs]);

  // Era (decade) options derived from the library years, ascending
  const eras = useMemo(() => ['all', ...getAvailableDecades(songs)], [songs]);

  // Exact year options derived from the library years, newest first
  const years = useMemo(() => {
    const yearSet = new Set<number>();
    songs.forEach(s => { if (s.year) yearSet.add(s.year); });
    return ['all', ...Array.from(yearSet).sort((a, b) => b - a).map(String)];
  }, [songs]);

  // ==================== SEARCH SUGGESTIONS (fuzzy ranking) ====================

  // Deferred query keeps typing smooth while the fuzzy scoring of the whole
  // library catches up (React renders the input with the fresh value first).
  const deferredSearchQuery = useDeferredValue(searchQuery);

  /** Best fuzzy matches for the current search query (descending score, max 8). */
  const searchSuggestions = useMemo<JukeboxSongSuggestion[]>(() => {
    const q = deferredSearchQuery.trim();
    if (!q) return [];
    const scored: JukeboxSongSuggestion[] = [];
    for (const song of songs) {
      const score = Math.max(
        fuzzyScore(q, song.title),
        fuzzyScore(q, song.artist) * 0.98,
        song.album ? fuzzyScore(q, song.album) * 0.9 : 0,
      );
      if (score > 0) scored.push({ song, score });
    }
    scored.sort((a, b) => b.score - a.score || a.song.title.localeCompare(b.song.title));
    return scored.slice(0, 8);
  }, [deferredSearchQuery, songs]);

  // ==================== FILTER SONGS ====================

  // R135: „Jetzt" als State statt Date.now() im Memo-Body (react-hooks/
  // purity). Nur getaktet, während der F7-Filter aktiv ist (Minuten-Granular-
  // lität genügt dem Ausschlussfenster). Nebeneffekt: Der Ausschluss aktualisiert
  // sich jetzt laufend — zuvor wurde Date.now() nur bei sonstigen Dep-Änderungen
  // neu bewertet und blieb dazwischen stehn.
  const recentNowMs = useNowMs(recentlyPlayedMinutes > 0 ? 60_000 : null);

  // R136: das R135-Aufräumen der F7-Historie (Einträge hinter dem
  // Ausschlussfenster +1 h) läuft jetzt INLINE im playNext-State-Updater —
  // die Historie ist State, kein Ref mehr. Das recentIds-Filtern im Memo
  // wendet seine eigene playedAt > cutoff-Bedingung an; das Pruning hält
  // nur den Speicher kompakt (Memo-Ausgabe in beiden Fällen identisch).

  const filteredSongs = useMemo(() => {
    let filtered = songs;

    // F8: If a saved playlist exists, filter to those IDs
    const savedPlaylistIds = getJsonOptional<string[]>(StorageKeys.JUKEBOX_PLAYLIST);
    if (savedPlaylistIds && savedPlaylistIds.length > 0) {
      const idSet = new Set(savedPlaylistIds);
      filtered = filtered.filter(s => idSet.has(s.id));
    }

    // Genre filter
    if (filterGenre !== 'all') {
      filtered = filtered.filter(s => s.genre?.toLowerCase().includes(filterGenre.toLowerCase()));
    }
    // Artist filter
    if (filterArtist) {
      filtered = filtered.filter(s => s.artist === filterArtist);
    }
    // Era (decade) filter — matches songs whose year falls into the decade
    if (filterEra !== 'all') {
      filtered = filtered.filter(s => songMatchesEra(s, filterEra));
    }
    // Year filter — exact year match (finer than the era/decade filter)
    if (filterYear !== 'all') {
      const year = parseInt(filterYear, 10);
      filtered = filtered.filter(s => s.year === year);
    }
    // Search query
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(s =>
        s.title.toLowerCase().includes(query) ||
        s.artist.toLowerCase().includes(query) ||
        s.album?.toLowerCase().includes(query)
      );
    }
    // F11: Duration filter
    if (minDuration > 0) {
      filtered = filtered.filter(s => (s.duration / 1000) >= minDuration);
    }
    if (maxDuration > 0) {
      filtered = filtered.filter(s => (s.duration / 1000) <= maxDuration);
    }
    // F7: Recently played exclusion
    if (recentlyPlayedMinutes > 0) {
      const cutoff = recentNowMs - recentlyPlayedMinutes * 60 * 1000;
      const recentIds = new Set(
        recentlyPlayed
          .filter(e => e.playedAt > cutoff)
          .map(e => e.songId)
      );
      if (recentIds.size > 0) {
        filtered = filtered.filter(s => !recentIds.has(s.id));
      }
    }
    return filtered;
  // poolChangeCounter ist ein BEWUSSTER Re-Run-Trigger: Der PoolSelector
  // bump't ihn nach Pool-/Playlist-Änderungen (localStorage ist nicht reaktiv,
  // die gespeicherte Playlist kann nicht direkt als Dep dienen). Der Wert
  // wird im Body nicht gelesen — deshalb das dokumentierte Disable.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs, filterGenre, filterArtist, filterEra, filterYear, searchQuery, minDuration, maxDuration, recentlyPlayedMinutes, recentNowMs, recentlyPlayed, poolChangeCounter]);

  // ==================== DERIVED STATE ====================

  /** Effective playback state: platform videos pause via platformPaused,
   *  HTML5 media via the media elements themselves (isPlaying stays true). */
  const isMediaPlaying = isPlaying && !platformPaused;

  const upNext = useMemo(() => {
    return playlist.slice(currentIndex + 1, currentIndex + 6);
  }, [playlist, currentIndex]);

  // N9: Top genres (R136: derived from state — real deps instead of the
  // songsPlayed invalidation signal)
  const topGenres = useMemo(() => {
    return Array.from(genreCounts.entries())
      .map(([genre, count]) => ({ genre, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [genreCounts]);

  // N9: Top requesters
  const topRequesters = useMemo(() => {
    return Array.from(requesterCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [requesterCounts]);

  // ==================== PREPARE SONG ====================

  const prepareSong = useCallback(async (song: Song): Promise<Song> => {
    const withLyrics = await getSongByIdWithLyrics(song.id);
    return withLyrics || await ensureSongUrls(song);
  }, []);

  // ==================== GENERATE PLAYLIST ====================

  const generatePlaylist = useCallback(async () => {
    if (filteredSongs.length === 0) return false;

    let newPlaylist = [...filteredSongs];

    // Shuffle if enabled
    if (shuffle) {
      for (let i = newPlaylist.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [newPlaylist[i], newPlaylist[j]] = [newPlaylist[j], newPlaylist[i]];
      }
    }

    // #1 FIX: Mark ALL songs that are known wishlist items in manualIdsRef
    // Use processedWishlistRef to know which are wishlist songs
    for (const song of newPlaylist) {
      if (processedWishlistRef.current.has(song.id)) {
        manualIdsRef.current.add(song.id);
      }
    }

    // N1: Interleave wishlist songs in round-robin order among random songs
    // Collect wishlist songs that are in the pool and their requesters
    const wishlistSongs: { song: Song; requester: string }[] = [];
    const randomSongs: Song[] = [];

    for (const song of newPlaylist) {
      const requester = songRequesterRef.current.get(song.id);
      if (requester && manualIdsRef.current.has(song.id)) {
        wishlistSongs.push({ song, requester });
      } else {
        randomSongs.push(song);
      }
    }

    // Interleave: one random, one wishlist, one random, ...
    if (wishlistSongs.length > 0) {
      const interleaved: Song[] = [];
      const maxLen = Math.max(randomSongs.length, wishlistSongs.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < randomSongs.length) interleaved.push(randomSongs[i]);
        if (i < wishlistSongs.length) interleaved.push(wishlistSongs[i].song);
      }
      newPlaylist = interleaved;
    }

    // #15 FIX: No separate wishlist fetch here — polling effect handles live insertion

    // F10: Limit playlist size
    if (maxSongs > 0) {
      newPlaylist = newPlaylist.slice(0, maxSongs);
    }

    // Prepare first song
    const firstSong = newPlaylist[0];
    if (firstSong) {
      const preparedSong = await prepareSong(firstSong);
      newPlaylist = [preparedSong, ...newPlaylist.slice(1)];
    }

    setPlaylist(newPlaylist);
    setCurrentIndex(0);
    setCurrentSong(newPlaylist[0] || null);
    setCurrentTime(0);
    setDuration(newPlaylist[0]?.duration ? newPlaylist[0].duration / 1000 : 0);
    return true;
  }, [filteredSongs, shuffle, prepareSong, maxSongs]);

  // ==================== INSERT MANUAL SONG ====================

  const insertManualSongRef = useRef<(song: Song, requester?: string) => void>(() => {});

  const insertManualSong = useCallback((song: Song, requester?: string) => {
    // Don't insert duplicates
    if (playlistRef.current.some(s => s.id === song.id)) return;

    // Track requester
    if (requester) {
      songRequesterRef.current.set(song.id, requester);
      setRequesterCounts(prev => {
        const next = new Map(prev);
        next.set(requester, (next.get(requester) || 0) + 1);
        return next;
      });
    }

    setPlaylist(prev => {
      const newPlaylist = [...prev];
      const ci = currentIndexRef.current;
      // N1: Find the first 'random' song after currentIndex to insert before it
      const insertIdx = newPlaylist.findIndex((s, idx) => idx > ci && !manualIdsRef.current.has(s.id));
      if (insertIdx === -1) {
        newPlaylist.push(song);
      } else {
        newPlaylist.splice(insertIdx, 0, song);
      }
      manualIdsRef.current.add(song.id);
      return newPlaylist;
    });
  }, []);

  // R136: callback ref sync after commit (react-hooks/refs) — event-time
  // readers (wishlist polling) see the last committed callback.
  useEffect(() => {
    insertManualSongRef.current = insertManualSong;
  });

  // ==================== VIDEO QUEUE (Video Breaks) ====================

  const playNextRef = useRef<() => Promise<void>>(() => Promise.resolve());

  /**
   * Insert a song into the queue AFTER the last user-requested song (i.e.
   * before the next random song) — ref-synced so sequential inserts in the
   * same tick (link lists!) keep their order and are immediately visible to
   * playNext(). Returns the insert position or -1 when skipped (duplicate).
   */
  const insertSongIntoQueue = useCallback((song: Song, requester?: string): number => {
    const currentPlaylist = playlistRef.current;
    if (currentPlaylist.some(s => s.id === song.id)) return -1;

    if (requester) {
      songRequesterRef.current.set(song.id, requester);
    }

    const newPlaylist = [...currentPlaylist];
    const ci = currentIndexRef.current;
    const insertIdx = newPlaylist.findIndex((s, idx) => idx > ci && !manualIdsRef.current.has(s.id));
    const target = insertIdx === -1 ? newPlaylist.length : insertIdx;
    newPlaylist.splice(target, 0, song);
    manualIdsRef.current.add(song.id);

    // Keep the ref in sync IMMEDIATELY — setState is async and same-tick
    // callers (list inserts, playNext) must see the new queue.
    playlistRef.current = newPlaylist;
    setPlaylist(newPlaylist);
    return target;
  }, []);

  const addVideoToQueue = useCallback((url: string, label?: string, requester?: string): boolean => {
    const video = createVideoBreakSong(url, label);
    if (!video) return false;

    const running = isPlayingRef.current && playlistRef.current.length > 0;

    if (!running && playlistRef.current.length === 0) {
      // No queue at all → the video starts immediately
      if (requester) songRequesterRef.current.set(video.id, requester);
      manualIdsRef.current.add(video.id);
      playlistRef.current = [video];
      currentSongRef.current = video;
      currentIndexRef.current = 0;
      isPlayingRef.current = true;
      setPlaylist([video]);
      setCurrentIndex(0);
      setCurrentSong(video);
      setCurrentSongRequestedBy(requester ?? null);
      setCurrentTime(0);
      setDuration(0);
      setPlatformPaused(false);
      setIsPlaying(true);
      setSongsPlayed(prev => prev + 1);
      return true;
    }

    if (!running) {
      // Stopped jukebox with an existing queue → the video becomes the next
      // item and playback resumes with it right away.
      insertSongIntoQueue(video, requester);
      isPlayingRef.current = true;
      setPlatformPaused(false);
      setIsPlaying(true);
      playNextRef.current();
      return true;
    }

    // Running → insert after the last user song (before the next random song)
    insertSongIntoQueue(video, requester);
    return true;
  }, [insertSongIntoQueue]);

  const addVideoToQueueRef = useRef(addVideoToQueue);
  // R136: callback ref sync after commit (react-hooks/refs).
  useEffect(() => {
    addVideoToQueueRef.current = addVideoToQueue;
  });

  const addVideoListToQueue = useCallback((links: Array<{ url: string; label?: string }>): number => {
    let queued = 0;
    for (const link of links) {
      if (!link?.url?.trim()) continue;
      if (addVideoToQueueRef.current(link.url, link.label)) queued++;
    }
    return queued;
  }, []);

  // ==================== SONG QUEUE (search suggestions) ====================

  /**
   * Queue a library song following the same rules as addVideoToQueue():
   * running jukebox → inserted after the last user song; idle jukebox →
   * the song starts playing immediately (preparing it first so media URLs
   * exist). Returns false for duplicates.
   */
  const addSongToQueue = useCallback(async (song: Song, requester?: string): Promise<boolean> => {
    const running = isPlayingRef.current && playlistRef.current.length > 0;

    if (!running && playlistRef.current.length === 0) {
      // No queue at all → the song starts immediately
      try {
        const prepared = await prepareSong(song);
        if (requester) songRequesterRef.current.set(prepared.id, requester);
        manualIdsRef.current.add(prepared.id);
        playlistRef.current = [prepared];
        currentSongRef.current = prepared;
        currentIndexRef.current = 0;
        isPlayingRef.current = true;
        setPlaylist([prepared]);
        setCurrentIndex(0);
        setCurrentSong(prepared);
        setCurrentSongRequestedBy(requester ?? null);
        setCurrentTime(0);
        setDuration(prepared.duration ? prepared.duration / 1000 : 0);
        setPlatformPaused(false);
        setIsPlaying(true);
        setSongsPlayed(prev => prev + 1);
        return true;
      } catch (error) {
        // eslint-disable-next-line no-console
        console.debug('[useJukebox] addSongToQueue failed:', error);
        return false;
      }
    }

    if (!running) {
      // Stopped jukebox with an existing queue → the song becomes the next
      // item and playback resumes with it right away.
      const inserted = insertSongIntoQueue(song, requester);
      if (inserted === -1) return false;
      isPlayingRef.current = true;
      setPlatformPaused(false);
      setIsPlaying(true);
      playNextRef.current();
      return true;
    }

    // Running → insert after the last user song (before the next random song)
    return insertSongIntoQueue(song, requester) !== -1;
  }, [insertSongIntoQueue, prepareSong]);

  const addSongToQueueRef = useRef(addSongToQueue);
  // R136: callback ref sync after commit (react-hooks/refs).
  useEffect(() => {
    addSongToQueueRef.current = addSongToQueue;
  });

  /** Queue a list of library songs in order (search "add all").
   *  Sequential awaits keep the order and make each insert visible to the
   *  next call. Returns the number of successfully queued songs. */
  const addSongsToQueue = useCallback(async (songsToQueue: Song[], requester?: string): Promise<number> => {
    let queued = 0;
    for (const song of songsToQueue) {
      if (await addSongToQueueRef.current(song, requester)) queued++;
    }
    return queued;
  }, []);

  const removeQueueVideo = useCallback((songId: string): boolean => {
    const currentPlaylist = playlistRef.current;
    const idx = currentPlaylist.findIndex(s => s.id === songId);
    if (idx === -1) return false;
    // Never remove the currently playing item (use Next instead)
    if (idx === currentIndexRef.current) return false;

    const newPlaylist = currentPlaylist.filter(s => s.id !== songId);
    playlistRef.current = newPlaylist;
    setPlaylist(newPlaylist);
    if (idx < currentIndexRef.current) {
      const shifted = currentIndexRef.current - 1;
      currentIndexRef.current = shifted;
      setCurrentIndex(shifted);
    }
    manualIdsRef.current.delete(songId);
    songRequesterRef.current.delete(songId);
    return true;
  }, []);

  /** Library playlist → jukebox: fresh start (stored order) or enqueue while running. */
  const enqueueLibraryPlaylist = useCallback(async (playlistId: string): Promise<boolean> => {
    const pl = getPlaylistById(playlistId);
    if (!pl || pl.songIds.length === 0) return false;

    const full = pl.songIds
      .map(id => songsRef.current.find(s => s.id === id))
      .filter((s): s is Song => !!s);
    if (full.length === 0) return false;

    const running = isPlayingRef.current && playlistRef.current.length > 0;

    if (!running && playlistRef.current.length === 0) {
      // Fresh start: play EXACTLY this playlist in stored order
      const prepared = await prepareSong(full[0]);
      const newPlaylist = [prepared, ...full.slice(1)];
      full.forEach(s => manualIdsRef.current.add(s.id));
      playlistRef.current = newPlaylist;
      currentSongRef.current = prepared;
      currentIndexRef.current = 0;
      isPlayingRef.current = true;
      setPlaylist(newPlaylist);
      setCurrentIndex(0);
      setCurrentSong(prepared);
      setCurrentSongRequestedBy(null);
      setCurrentTime(0);
      setDuration(prepared.duration ? prepared.duration / 1000 : 0);
      setPlatformPaused(false);
      setIsPlaying(true);
      setSongsPlayed(0);
      setGenreCounts(new Map());
      setRequesterCounts(new Map());
      if (timerMinutes > 0) setTimerRemaining(timerMinutes * 60);
      return true;
    }

    if (!running) {
      // Stopped with an existing queue → enqueue after the current position and resume
      full.forEach(s => insertSongIntoQueue(s));
      isPlayingRef.current = true;
      setPlatformPaused(false);
      setIsPlaying(true);
      playNextRef.current();
      return true;
    }

    // Running → enqueue all songs after the last user song, in stored order
    full.forEach(s => insertSongIntoQueue(s));
    return true;
  }, [prepareSong, insertSongIntoQueue, timerMinutes]);

  // Ref-synced access for the R33/P8 remote-op drain below (enqueueLibrary
  // depends on timerMinutes — the drain effect must not re-run for that).
  const enqueueLibraryPlaylistRef = useRef(enqueueLibraryPlaylist);
  // R136: callback ref sync after commit (react-hooks/refs).
  useEffect(() => {
    enqueueLibraryPlaylistRef.current = enqueueLibraryPlaylist;
  });

  // ==================== R33/P8: COMPANION FILTER/POOL/ENQUEUE OPS ====================
  // Applies buffered remote ops (see the module-level queue above). The events
  // are fired by use-global-remote-control AFTER the server verified the
  // remote lock (CONTROL classification) — no extra permission check needed.
  const applyRemoteOp = useCallback((op: JukeboxRemoteOp) => {
    if (op.kind === 'filter') {
      const raw = op.value;
      // null / undefined / '' / 'all' → clear the filter (desktop defaults)
      const clear = raw === null || raw === undefined || raw === '' || raw === 'all';
      const value = clear ? '' : String(raw);
      switch (op.field) {
        case 'genre': setFilterGenre(clear ? 'all' : value); break;
        case 'artist': setFilterArtist(value); break;
        case 'era': setFilterEra(clear ? 'all' : value); break;
        case 'year': setFilterYear(clear ? 'all' : value); break;
        default: break; // unknown filter field — ignore
      }
      return;
    }
    if (op.kind === 'pool') {
      // '' clears the pool (all songs); setJukeboxPool notifies every
      // mounted pool indicator (and our poolChangeCounter) via its event.
      setJukeboxPool(op.playlistId);
      return;
    }
    // 'enqueue' — playlist songs into the jukebox queue; starts playback
    // when the jukebox is idle (existing enqueueLibraryPlaylist semantics).
    // The library loads ASYNC on mount — when the companion triggered the
    // navigation to this screen the songs may not be resolved yet, so retry
    // briefly (the op would otherwise resolve zero songs and be lost).
    const tryEnqueue = async (attempt: number): Promise<void> => {
      const ok = await enqueueLibraryPlaylistRef.current(op.playlistId);
      if (!ok && attempt < 10 && songsRef.current.length === 0) {
        setTimeout(() => { void tryEnqueue(attempt + 1); }, 500);
      }
    };
    void tryEnqueue(0);
  }, []);

  const applyRemoteOpRef = useRef(applyRemoteOp);
  // R136: callback ref sync after commit (react-hooks/refs).
  useEffect(() => {
    applyRemoteOpRef.current = applyRemoteOp;
  });

  useEffect(() => {
    const drain = () => {
      while (pendingRemoteOps.length > 0) {
        const op = pendingRemoteOps.shift();
        if (op) applyRemoteOpRef.current(op);
      }
    };
    remoteOpSubscribers.add(drain);
    drain(); // apply ops buffered while this screen was mounting / unmounted
    return () => { remoteOpSubscribers.delete(drain); };
  }, []);

  // ==================== R33/P8: MIRROR SNAPSHOT SYNC ====================
  // Write the filter/playback config into the module singleton so karaoke-app's
  // jukebox-state push (3 s JSON-compare loop) sees changes. The pool is NOT
  // written here — getJukeboxMirrorSnapshot() derives it fresh from storage.
  useEffect(() => {
    mirrorSnapshot = {
      ...mirrorSnapshot,
      filters: { genre: filterGenre, artist: filterArtist, era: filterEra, year: filterYear },
      shuffle,
      repeat,
    };
  }, [filterGenre, filterArtist, filterEra, filterYear, shuffle, repeat]);

  // Companion App: video link arrives via the remote-command bridge
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ url?: string; label?: string; requester?: string }>).detail;
      if (!detail?.url) return;
      addVideoToQueueRef.current(detail.url, detail.label, detail.requester);
    };
    window.addEventListener('jukebox:video-add', handler as EventListener);
    return () => window.removeEventListener('jukebox:video-add', handler as EventListener);
  }, []);

  // ==================== WISHLIST POLLING ====================

  useEffect(() => {
    if (songsRef.current.length === 0) return;
    let active = true;
    const pollWishlist = async () => {
      try {
        const res = await fetch('/api/mobile?action=getjukebox');
        const data = await res.json();
        if (!active || !data.success || !Array.isArray(data.wishlist)) return;
        for (const item of data.wishlist) {
          const key = `${item.songId}-${item.addedBy}`;
          if (processedWishlistRef.current.has(key)) continue;
          processedWishlistRef.current.add(key);
          // Mark as manual
          manualIdsRef.current.add(item.songId);
          // Track requester for N8
          songRequesterRef.current.set(item.songId, item.addedBy);
          // Resolve wishlist item to full Song object
          const fullSong = songsRef.current.find(s => s.id === item.songId);
          if (fullSong && playlistRef.current.length > 0) {
            insertManualSongRef.current(fullSong, item.addedBy);
          }
        }
      } catch (error) {
        // #25 FIX: Log instead of ignoring
        // eslint-disable-next-line no-console
        console.debug('[useJukebox] Wishlist poll failed:', error);
      }
    };
    pollWishlist();
    const interval = setInterval(pollWishlist, 5000);
    return () => { active = false; clearInterval(interval); };
  // #2 FIX: Only run once when songs are first loaded
   
  }, []); // Intentionally empty — songsRef is always current

  // ==================== PLAY NEXT ====================

  const playNext = useCallback(async () => {
    if (playlistRef.current.length === 0) return;
    let nextIndex = currentIndexRef.current + 1;
    if (nextIndex >= playlistRef.current.length) {
      // A queue that contains ONLY video links ends after the last video —
      // looping a video list like a song pool is almost never wanted.
      const onlyVideoBreaks = playlistRef.current.every(s => isVideoBreak(s));
      if (repeat === 'all' && !onlyVideoBreaks) {
        nextIndex = 0;
      } else {
        isPlayingRef.current = false;
        setIsPlaying(false);
        return;
      }
    }
    setIsLoading(true);
    try {
      const nextSong = playlistRef.current[nextIndex];
      const preparedSong = await prepareSong(nextSong);
      // F7: Track as recently played (R136: history is state; the updater
      // prunes entries beyond the exclusion window + 1 h — the former R135
      // prune effect folded in, result identical: the memo's cutoff filter
      // excludes them either way).
      const playedAt = Date.now();
      setRecentlyPlayed(prev => {
        const next = [...prev, { songId: nextSong.id, playedAt }];
        if (recentlyPlayedMinutes > 0) {
          const horizon = playedAt - recentlyPlayedMinutes * 60 * 1000 - 60 * 60 * 1000;
          return next.filter(e => e.playedAt > horizon);
        }
        return next;
      });
      // N9: Update statistics
      setSongsPlayed(prev => prev + 1);
      if (nextSong.genre) {
        const genre = nextSong.genre;
        setGenreCounts(prev => {
          const next = new Map(prev);
          next.set(genre, (next.get(genre) || 0) + 1);
          return next;
        });
      }
      // N8: Set requester attribution
      const requester = songRequesterRef.current.get(nextSong.id) || null;
      setCurrentSongRequestedBy(requester);
      if (requester) {
        setRequesterCounts(prev => {
          const next = new Map(prev);
          next.set(requester, (next.get(requester) || 0) + 1);
          return next;
        });
      }
      currentSongRef.current = preparedSong;
      currentIndexRef.current = nextIndex;
      setCurrentIndex(nextIndex);
      setCurrentSong(preparedSong);
      setCurrentTime(0);
      setPlatformPaused(false);
      setDuration(preparedSong.duration ? preparedSong.duration / 1000 : 0);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useJukebox] playNext failed:', error);
    } finally {
      setIsLoading(false);
    }
  // playlist/currentIndex sind bewusst ÜBER-spezifiziert: Der Body liest nur
  // die Refs (playlistRef/currentIndexRef), aber ohne die State-Werte im
  // Array kann der React Compiler die Memoization nicht erhalten.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist, currentIndex, repeat, prepareSong, recentlyPlayedMinutes]);

  // R136: callback ref sync after commit (react-hooks/refs) — event-time
  // callers (addVideoToQueue/addSongToQueue/enqueueLibraryPlaylist) see the
  // last committed callback.
  useEffect(() => {
    playNextRef.current = playNext;
  });

  // ==================== PLAY PREVIOUS ====================

  const playPrevious = useCallback(async () => {
    if (playlistRef.current.length === 0) return;
    // #10 FIX: At index 0, restart current song instead of wrapping
    if (currentIndexRef.current === 0) {
      // Restart current song
      if (videoRef.current) videoRef.current.currentTime = 0;
      if (audioRef.current) audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    setIsLoading(true);
    try {
      const prevIndex = currentIndexRef.current - 1;
      const prevSong = playlistRef.current[prevIndex];
      const preparedSong = await prepareSong(prevSong);
      const requester = songRequesterRef.current.get(prevSong.id) || null;
      setCurrentSongRequestedBy(requester);
      currentSongRef.current = preparedSong;
      currentIndexRef.current = prevIndex;
      setPlatformPaused(false);
      setCurrentIndex(prevIndex);
      setCurrentSong(preparedSong);
      setCurrentTime(0);
      setDuration(preparedSong.duration ? preparedSong.duration / 1000 : 0);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useJukebox] playPrevious failed:', error);
    } finally {
      setIsLoading(false);
    }
  // playlist/currentIndex: bewusst über-spezifiziert (s. playNext-Kommentar).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist, currentIndex, prepareSong, videoRef, audioRef]);

  // ==================== HANDLE MEDIA END ====================

  const handleMediaEnd = useCallback(() => {
    if (repeat === 'one' && currentSongRef.current) {
      const videoHasEmbeddedAudio = currentSongRef.current.hasEmbeddedAudio || !currentSongRef.current.audioUrl;
      // Streaming-platform videos: restart via player remount (key bump)
      if (getSongPlatformVideo(currentSongRef.current)) {
        setPlatformPaused(false);
        setCurrentTime(0);
        setPlatformRestartKey(k => k + 1);
        return;
      }
      if (currentSongRef.current.videoBackground && videoRef.current) {
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {});
      }
      if (currentSongRef.current.audioUrl && !videoHasEmbeddedAudio && audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
      }
    } else {
      playNext();
    }
  // audioRef/videoRef bewusst NICHT in den Deps: Refs haben stabile Identität
  // (kein Re-Run-Effekt), aber ihre Nennung im Array lässt den React-Compiler
  // die Memoization dieses Callbacks nicht mehr erhalten (preserve-manual-
  // memoization). Gelesen wird .current ohnehin nur zur Event-Zeit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repeat, playNext]);

  // ==================== START / STOP JUKEBOX ====================

  const startJukebox = useCallback(async () => {
    setIsLoading(true);
    try {
      // #5 FIX: Catch errors from generatePlaylist
      const success = await generatePlaylist();
      if (success) {
        setIsPlaying(true);
        setSongsPlayed(0);
        setGenreCounts(new Map());
        setRequesterCounts(new Map());
        // N4: Start timer if configured
        if (timerMinutes > 0) {
          setTimerRemaining(timerMinutes * 60);
        }
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useJukebox] startJukebox failed:', error);
    } finally {
      setIsLoading(false);
    }
  }, [generatePlaylist, timerMinutes]);

  const stopJukebox = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPlatformPaused(false);
    // Snapshot-Elemente (siehe Deklarationskommentar videoEl/audioEl) —
    // Element-Mutation im Event-Handler über die lokalen Variablen.
    if (videoEl) videoEl.pause();
    if (audioEl) audioEl.pause();
    setTimerRemaining(null);
  }, [videoEl, audioEl]);

  // ==================== N4: TIMER ====================

  useEffect(() => {
    if (timerRemaining === null || timerRemaining <= 0) return;
    const interval = setInterval(() => {
      setTimerRemaining(prev => {
        if (prev === null || prev <= 1) {
          stopJukebox();
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [timerRemaining, stopJukebox]);

  // ==================== JUKEBOX START EVENT LISTENER ====================

  useEffect(() => {
    const handleStartSignal = () => {
      startJukebox();
    };
    window.addEventListener('jukebox:start', handleStartSignal);
    return () => window.removeEventListener('jukebox:start', handleStartSignal);
  }, [startJukebox]);

  // ==================== POOL CHANGE EVENT LISTENER ====================

  useEffect(() => {
    const handlePoolChange = () => {
      setPoolChangeCounter(c => c + 1);
    };
    window.addEventListener('jukebox-pool-changed', handlePoolChange);
    return () => window.removeEventListener('jukebox-pool-changed', handlePoolChange);
  }, []);

  // ==================== FULLSCREEN ====================

  // R51/Bug7 — CSS-Fullscreen-Ref: toggleFullscreen muss den AKTUELLEN Zustand
  // lesen können, ohne bei jedem Wechsel neu erstellt zu werden (der Callback
  // hängt in vielen Memo-Abhängigkeiten).
  const isFullscreenRef = useRef(false);
  useEffect(() => { isFullscreenRef.current = isFullscreen; }, [isFullscreen]);

  const toggleFullscreen = useCallback(() => {
    // ── EXIT ── DOM-Fullscreen aktiv → verlassen (fullscreenchange-Handler
    // setzt isFullscreen danach automatisch zurück).
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    // CSS-/Tauri-Fullscreen aktiv (Fallback-Pfad unten) → zurücksetzen und
    // ggf. auch das native Tauri-Fenster aus dem Vollbild holen.
    if (isFullscreenRef.current) {
      setIsFullscreen(false);
      void import('@/hooks/use-app-effects').then(({ exitFullscreen }) => exitFullscreen()).catch(() => {});
      return;
    }

    // ── ENTER ── Bevorzugt: DOM-Vollbild des Video-Containers (klappt bei
    // echten Klicks mit User-Geste). Ohne Geste — z. B. beim Fullscreen-
    // Button der COMPANION-App, dessen Kommando asynchron per Socket/HTTP
    // ankommt — lehnt Chromium requestFullscreen() mit NotAllowedError ab.
    // Dann: CSS-Fullscreen (fixed inset-0) + natives Tauri-Fenster-Vollbild.
    const el = containerRef.current;
    if (el?.requestFullscreen) {
      el.requestFullscreen()
        .then(() => { setIsFullscreen(true); })
        .catch(() => {
          setIsFullscreen(true);
          void import('@/hooks/use-app-effects').then(({ enterFullscreen }) => enterFullscreen()).catch(() => {});
        });
    } else {
      setIsFullscreen(true);
      void import('@/hooks/use-app-effects').then(({ enterFullscreen }) => enterFullscreen()).catch(() => {});
    }
  }, [containerRef]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [containerRef]);

  // Listen for jukebox:fullscreen event from companion remote control
  useEffect(() => {
    const handleJukeboxFullscreen = () => {
      toggleFullscreen();
    };
    window.addEventListener('jukebox:fullscreen', handleJukeboxFullscreen);
    return () => window.removeEventListener('jukebox:fullscreen', handleJukeboxFullscreen);
  }, [toggleFullscreen]);

  // ==================== PLAY / PAUSE ====================

  const togglePlayPause = useCallback(() => {
    const song = currentSongRef.current;
    if (!song) return;

    // Streaming-platform videos (video break or platform #VIDEO) are driven
    // via the isPlaying prop — pause them through the platformPaused flag.
    if (getSongPlatformVideo(song)) {
      setPlatformPaused(p => !p);
      return;
    }

    // #18 FIX: Only play the correct media element
    const videoHasEmbeddedAudio = song.hasEmbeddedAudio || !song.audioUrl;

    // Snapshot-Elemente (siehe Deklarationskommentar videoEl/audioEl).
    if (song.videoBackground && videoEl) {
      if (videoEl.paused) videoEl.play().catch(() => {});
      else videoEl.pause();
    }
    if (song.audioUrl && !videoHasEmbeddedAudio && audioEl) {
      if (audioEl.paused) audioEl.play().catch(() => {});
      else audioEl.pause();
    }
  }, [videoEl, audioEl]);

  // Reset the platform pause flag whenever the current media changes —
  // adjust-during-render (React-Compiler: kein setState-in-Effect).
  const currentSongId = currentSong?.id;
  const [prevJbSongId, setPrevJbSongId] = useState(currentSongId);
  if (currentSongId !== prevJbSongId) {
    setPrevJbSongId(currentSongId);
    setPlatformPaused(false);
  }

  // ==================== F3: MUTE TOGGLE ====================

  const toggleMute = useCallback(() => {
    if (isMuted) {
      // Unmute: restore previous volume
      setVolume(previousVolume);
      setIsMuted(false);
    } else {
      // Mute: save current volume and set to 0
      setPreviousVolume(volume);
      setVolume(0);
      setIsMuted(true);
    }
  }, [isMuted, volume, previousVolume]);

  // ==================== F1: SEEK TO ====================
  // Kein manuelles useCallback: Der React-Compiler kann die manuelle
  // Memoization über die UNION-Refs (refs?.videoRef ?? defaultVideoRef) nicht
  // erhalten ("Differences in ref.current access" — inferred videoRef.current
  // vs. Ref-Objekt-Deps), und Property-Writes auf dem Snapshot-Wert wären
  // "Modifying a value returned from a hook". Als schlichte Funktion
  // memoisiert der Compiler sie selbst; die Element-Writes laufen als direkte
  // ref.current-Member-Expressions (Event-zeit, compiler-legal).
  const seekTo = (fraction: number) => {
    const song = currentSongRef.current;
    if (!song) return;
    const songDuration = song.duration / 1000; // ms to seconds
    const targetTime = Math.max(0, Math.min(fraction, 1)) * songDuration;

    if (videoRef.current) {
      videoRef.current.currentTime = targetTime;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = targetTime;
    }
    setCurrentTime(targetTime);
  };

  // ==================== VOLUME ====================

  // Loudness normalization: per-song gain toward the 89 dB reference,
  // applied via the SAME pipeline the game screen uses (applyLoudnessVolume):
  // attenuation folds into element.volume, quiet-song BOOSTS run through the
  // shared Web Audio gain node (R58 — previously boosts were capped away
  // here with factor 1). Analysis failures yield gain 0 and never block
  // playback. R58 ("keine Ausnahmen"): unconditional — no toggle gate.
  // State is tagged with the analyzed songId so a stale (previous song's)
  // gain is ignored while the new song's analysis is still running.
  const [loudnessGain, setLoudnessGain] = useState<{ songId: string | null; gainDb: number }>({ songId: null, gainDb: 0 });
  const jukeboxSongId = currentSong?.id;
  const loudnessGainDb = loudnessGain.songId === jukeboxSongId ? loudnessGain.gainDb : 0;
  useEffect(() => {
    let cancelled = false;
    // Embedded-Audio-Songs (kein separates audioUrl) über die Video-Datei
    // analysieren (decodeAudioData extrahiert die Tonspur) — vorher liefen
    // diese Songs in der Jukebox unnormalisiert.
    const mediaUrl = currentSong?.audioUrl
      ?? currentSong?.videoBackground
      ?? currentSong?.videoUrl;
    if (!jukeboxSongId || !mediaUrl) return;
    getSongLoudnessGainDb(
      jukeboxSongId,
      mediaUrl,
      createSongMediaFallback(currentSong, currentSong?.audioUrl ? 'audio' : 'video'),
    )
      .then((gainDb) => {
        if (cancelled) return;
        setLoudnessGain({ songId: jukeboxSongId, gainDb });
      })
      .catch(() => {
        // Never throw — analysis failure means gain 0.
      });
    return () => { cancelled = true; };
  }, [jukeboxSongId, currentSong, currentSong?.audioUrl, currentSong?.videoBackground, currentSong?.videoUrl]);

  useEffect(() => {
    // Audio element: full pipeline (attenuation + Web Audio boost).
    if (audioRef.current) {
      applyLoudnessVolume(audioRef.current, volume * 100, loudnessGainDb);
    }
    // Video element: element-level attenuation only (mirrors the game screen
    // — no Web Audio graph for the background video; it is muted anyway when
    // a separate audio file exists).
    if (videoRef.current) {
      const factor = loudnessGainDb <= 0 ? Math.pow(10, loudnessGainDb / 20) : 1;
      videoRef.current.volume = Math.min(1, Math.max(0, volume * factor));
    }
    // If user moves slider while muted, unmute
    if (volume > 0 && isMuted) {
      // React-Compiler: Unmute im Microtask — die Element-Volume-Sync oben
      // bleibt synchron (externes System).
      void Promise.resolve().then(() => setIsMuted(false));
    }
  }, [volume, loudnessGainDb, videoRef, audioRef, isMuted]);

  // ==================== #4 FIX: ROBUST AUTO-PLAY ====================

  useEffect(() => {
    if (!isPlaying || !currentSong) return;
    const videoHasEmbeddedAudio = currentSong.hasEmbeddedAudio || !currentSong.audioUrl;

    let retries = 0;
    const maxRetries = 15;

    const attemptPlay = () => {
      let played = false;
      if (currentSong.videoBackground && videoRef.current) {
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {});
        played = true;
      }
      if (currentSong.audioUrl && !videoHasEmbeddedAudio && audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
        played = true;
      }
      return played;
    };

    // Try immediately, then retry if media not ready
    const played = attemptPlay();
    if (!played) {
      const retryInterval = setInterval(() => {
        const didPlay = attemptPlay();
        retries++;
        if (didPlay || retries >= maxRetries) {
          clearInterval(retryInterval);
        }
      }, 100);
      return () => clearInterval(retryInterval);
    }
  }, [isPlaying, currentSong, videoRef, audioRef]);

  // ==================== #12: TIME TRACKING ====================

  useEffect(() => {
    const audioEl = audioRef.current;
    const videoEl = videoRef.current;
    if (!audioEl && !videoEl) return;

    const handleTimeUpdate = () => {
      // Use audio/video time (YouTube uses youtubeTime)
      const time = (audioEl?.currentTime || 0) || (videoEl?.currentTime || 0);
      setCurrentTime(time);
      if (audioEl?.duration) setDuration(audioEl.duration);
      if (videoEl?.duration) setDuration(videoEl.duration);
    };

    const handleLoadedMetadata = () => {
      if (audioEl?.duration) setDuration(audioEl.duration);
      if (videoEl?.duration) setDuration(videoEl.duration);
    };

    audioEl?.addEventListener('timeupdate', handleTimeUpdate);
    audioEl?.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl?.addEventListener('timeupdate', handleTimeUpdate);
    videoEl?.addEventListener('loadedmetadata', handleLoadedMetadata);

    return () => {
      audioEl?.removeEventListener('timeupdate', handleTimeUpdate);
      audioEl?.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl?.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl?.removeEventListener('loadedmetadata', handleLoadedMetadata);
    };
    // currentSong is needed because audioRef/videoRef are stable ref objects;
    // the <audio>/<video> DOM elements only mount when a song is set, so
    // we must re-run this effect each time currentSong changes to attach
    // listeners to the newly mounted elements.
  }, [audioRef, videoRef, currentSong]);

  // ==================== F5: ENERGY SAVING ====================

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        // Tab is hidden — we don't pause, but reduce processing
        // The lyrics interval will still run but do less work
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // ==================== LYRICS TRACKING ====================

  useEffect(() => {
    // F5: Skip lyrics updates when tab is hidden
    if (document.hidden) return;
    if (!showLyrics || !currentSong || !currentSong.lyrics?.length) return;

    const updateCurrentLyric = () => {
      const currentTimeMs = youtubeTime > 0
        ? youtubeTime
        : (audioRef.current?.currentTime || videoRef.current?.currentTime || 0) * 1000;
      for (let i = currentSong.lyrics.length - 1; i >= 0; i--) {
        if (currentTimeMs >= currentSong.lyrics[i].startTime) {
          setCurrentLyricIndex(i);
          break;
        }
      }
    };
    const interval = setInterval(updateCurrentLyric, 100);
    return () => clearInterval(interval);
  }, [showLyrics, currentSong, youtubeTime, audioRef, videoRef]);

  // ==================== CLEANUP ON UNMOUNT ====================

  useEffect(() => {
    const audioEl = audioRef.current;
    const videoEl = videoRef.current;
    // Map-Capture: die Identität der Requester-Map ist stabil (nur
    // set/get/delete/clear, nie ersetzt) — der Cleanup malt damit nicht auf
    // ref.current herum (react-hooks/exhaustive-deps-Cleanup-Heuristik).
    const requesterMap = songRequesterRef.current;
    return () => {
      if (audioEl) audioEl.pause();
      if (videoEl) videoEl.pause();
      setPlaylist([]);
      setCurrentSong(null);
      setCurrentIndex(0);
      setIsPlaying(false);
      setTimerRemaining(null);
      manualIdsRef.current = new Set();
      processedWishlistRef.current = new Set();
      requesterMap.clear();
      // R136: state-held statistics/history reset (same cleanup semantics
      // as the setPlaylist([]) et al. above — relevant for the StrictMode
      // double-mount, whose second effect run must start fresh).
      setRecentlyPlayed([]);
      setGenreCounts(new Map());
      setRequesterCounts(new Map());
      // Clear saved playlist
      try { setJson(StorageKeys.JUKEBOX_PLAYLIST, []); } catch { /* ignore */ }
    };
  }, [audioRef, videoRef]);

  // ==================== #17: LIVE SHUFFLE TOGGLE ====================

  const handleSetShuffle = useCallback((newShuffle: boolean) => {
    setShuffle(newShuffle);
    if (!newShuffle || !isPlayingRef.current) return;

    // Reshuffle remaining songs (from currentIndex+1 onward) while keeping current song
    setPlaylist(prev => {
      const alreadyPlayed = prev.slice(0, currentIndexRef.current + 1);
      const remaining = prev.slice(currentIndexRef.current + 1);

      if (remaining.length <= 1) return prev;

      // Fisher-Yates shuffle on remaining
      const shuffled = [...remaining];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      return [...alreadyPlayed, ...shuffled];
    });
  }, []);

  // ==================== N10: EXPORT PLAYLIST ====================

  const exportPlaylist = useCallback(() => {
    return JSON.stringify(playlistRef.current.map(s => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      duration: s.duration,
    })), null, 2);
  }, []);

  // ==================== COMPANION REMOTE CONTROL EVENTS ====================

  useEffect(() => {
    const handlers: Array<[string, EventListener]> = [
      ['jukebox:stop', () => { stopJukebox(); }],
      ['jukebox:toggle_play', () => { togglePlayPause(); }],
      ['jukebox:next', () => { playNext(); }],
      ['jukebox:prev', () => { playPrevious(); }],
      ['jukebox:shuffle', () => { handleSetShuffle(!shuffleRef.current); }],
      ['jukebox:repeat', () => {
        const modes: RepeatMode[] = ['all', 'none', 'one'];
        const curIdx = modes.indexOf(repeatRef.current);
        setRepeat(modes[(curIdx + 1) % modes.length]);
      }],
      ['jukebox:volume_up', () => { setVolume(v => Math.min(1, v + 0.1)); }],
      ['jukebox:volume_down', () => { setVolume(v => Math.max(0, v - 0.1)); }],
      ['jukebox:lyrics_toggle', () => { setShowLyrics(s => !s); }],
      ['jukebox:playlist_toggle', () => { setHidePlaylist(h => !h); }],
    ];
    handlers.forEach(([evt, fn]) => window.addEventListener(evt, fn));
    return () => { handlers.forEach(([evt, fn]) => window.removeEventListener(evt, fn)); };
  }, [stopJukebox, togglePlayPause, playNext, playPrevious, handleSetShuffle, setRepeat, setVolume, setShowLyrics, setHidePlaylist]);

  // ==================== YOUTUBE TIME → STATE TIME ====================
  // Adjust-during-render (React-Compiler: kein setState-in-Effect): die
  // YouTube-Zeit ist bereits React-State — der Spiegel wird beim Rendern
  // nachgezogen, bevor irgendetwas committet wird.
  const [prevYoutubeTime, setPrevYoutubeTime] = useState(youtubeTime);
  if (youtubeTime !== prevYoutubeTime) {
    setPrevYoutubeTime(youtubeTime);
    if (youtubeTime > 0 && currentSong) {
      setCurrentTime(youtubeTime / 1000);
      // Video breaks have duration 0 until the player reports it — never
      // stomp a player-reported duration back to the (unknown) song duration.
      if (currentSong.duration > 0) {
        setDuration(currentSong.duration / 1000);
      }
    }
  }

  // ==================== RETURN ====================

  return {
    // Filters
    filterGenre, filterArtist, filterEra, filterYear, searchQuery, shuffle, repeat,
    minDuration, maxDuration, maxSongs, timerMinutes, recentlyPlayedMinutes,
    setFilterGenre, setFilterArtist, setFilterEra, setFilterYear, setSearchQuery,
    setShuffle: handleSetShuffle, setRepeat,
    setMinDuration, setMaxDuration, setMaxSongs, setTimerMinutes, setRecentlyPlayedMinutes,
    // Playback
    isPlaying, isMediaPlaying, currentSong, playlist, currentIndex, platformPaused, platformRestartKey,
    youtubeTime, currentTime, duration, isAdPlaying,
    volume, isFullscreen, isMuted, previousVolume,
    hidePlaylist, showLyrics, currentLyricIndex, isLoading,
    currentSongRequestedBy,
    setVolume, setHidePlaylist, setShowLyrics,
    setCurrentLyricIndex, setCurrentSong, setCurrentIndex,
    setIsAdPlaying, setYoutubeTime, setCurrentTime, setDuration,
    // Derived
    genres, artists, eras, years, filteredSongs, upNext, searchSuggestions,
    songsPlayed, topGenres, topRequesters, timerRemaining,
    // Video queue (video breaks) + library playlists
    addVideoToQueue, addVideoListToQueue, removeQueueVideo, enqueueLibraryPlaylist,
    // Song queue (search suggestions)
    addSongToQueue, addSongsToQueue,
    // Actions
    startJukebox, stopJukebox, playNext, playPrevious,
    handleMediaEnd, toggleFullscreen, togglePlayPause,
    toggleMute, seekTo,
    exportPlaylist,
    // Library
    songs,
  };
}
