'use client';

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import type { MobileSong, MobileProfile, QueueItem, GameResults, JukeboxWishlistItem, GameMode, MobileHighscoreEntry, DailyProfileState, JukeboxMirrorState } from '@/components/screens/mobile/mobile-types';
import { useTranslation } from '@/lib/i18n/translations';

// F19: Opponent profile for duel/duet mode
export interface OpponentProfile {
  id: string;
  name: string;
  avatar?: string;
  color: string;
  connectionCode: string;
  isActive?: boolean;
}

interface UseMobileDataOptions {
  clientId: string | null;
  profile: MobileProfile | null;
  onNavigateToProfile: () => void;
  /** R33/P16: Desktop-Default-Schwierigkeit (aus dem Settings-Snapshot, wird
   *  bei (Re)Connect gezogen und per Push-on-Change aktualisiert). Die Queue-
   * Vorauswahl folgt diesem Wert, bis der Nutzer selbst eine wählt. */
  defaultDifficulty?: 'easy' | 'medium' | 'hard';
}

/**
 * Simple fuzzy match: checks if all query chars appear in order in the target.
 * Returns a score (0 = no match, higher = better match).
 * Scores word-boundary matches and consecutive matches higher.
 */
function fuzzyScore(query: string, text: string): number {
  if (!query || !text) return 0;
  // Normalize for diacritics: ä→a, ö→o, ü→u, é→e, etc.
  const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = normalize(query);
  const t = normalize(text);
  const tOriginal = text.toLowerCase(); // Keep original for exact substring check

  // Exact substring match gets highest priority
  const idx = tOriginal.indexOf(q) !== -1 ? tOriginal.indexOf(q) : t.indexOf(q);
  if (idx !== -1) {
    // Bonus for match at start of string or after a space
    const startsWord = idx === 0 || tOriginal[idx - 1] === ' ' || t[idx - 1] === ' ';
    return startsWord ? 1000 + (100 - idx) : 500 + (100 - idx);
  }

  // Fuzzy character-by-character matching
  let qi = 0; // query index
  let score = 0;
  let lastMatchIdx = -2;
  let consecutiveBonus = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 1;
      // Consecutive matches get bonus
      if (ti === lastMatchIdx + 1) {
        consecutiveBonus += 2;
        score += consecutiveBonus;
      } else {
        consecutiveBonus = 0;
      }
      // Match at word boundary gets bonus
      if (ti === 0 || t[ti - 1] === ' ') {
        score += 5;
      }
      lastMatchIdx = ti;
      qi++;
    }
  }

  // All query chars must be found
  return qi === q.length ? score : 0;
}

export function useMobileData({ clientId, profile, onNavigateToProfile, defaultDifficulty }: UseMobileDataOptions) {
  // R36: i18n für Queue-Fehlermeldungen (vorher englische Hardcoded-Strings).
  // tRef statt t in den Deps: Callbacks behalten stabile Identitäten, nutzen
  // aber immer die aktuelle Sprache (Sprachwechsel wirkt sofort).
  const { t } = useTranslation();
  const tRef = useRef(t);
  // R136: mirror sync after commit (react-hooks/refs) — readers are the
  // callbacks below (event-time).
  useEffect(() => {
    tRef.current = t;
  });

  // Song library state
  const [songs, setSongs] = useState<MobileSong[]>([]);
  const [songSearch, setSongSearch] = useState('');
  const [songsLoading, setSongsLoading] = useState(true);
  const [songsError, setSongsError] = useState<string | null>(null);

  // Queue state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [slotsRemaining, setSlotsRemaining] = useState(3);
  const [queueError, setQueueError] = useState<string | null>(null);

  // Ref for queue-error dismissal timer
  const queueErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // R51/Bug14 — Zeitstempel der letzten lokalen Queue-Aktion (Hinzufügen/
  // Entfernen/Sortieren). Der 5s-Poll liefert kurz danach oft noch den ALTEN
  // Server-Stand; loadQueue hält deshalb eigene optimistische Items während
  // der Grace fest, statt sie zu entfernen. Kürzlich entfernte IDs werden
  // während der Grace zusätzlich aus dem (veralteten) Server-Stand gefiltert.
  const lastQueueActionAtRef = useRef(0);
  const recentlyRemovedIdsRef = useRef<Set<string>>(new Set());

  // Clear queue-error timer on unmount
  useEffect(() => {
    return () => { if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current); };
  }, []);

  // Partner and game mode selection
  const [selectedPartner, setSelectedPartner] = useState<{ id: string; name: string } | null>(null);
  const [selectedGameMode, setSelectedGameMode] = useState<GameMode>('single');
  const [availablePartners, setAvailablePartners] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [showSongOptions, setShowSongOptions] = useState<MobileSong | null>(null);

  // Queue wizard: difficulty, mic source, duet parts
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  // R33/P16: Sobald der Nutzer die Schwierigkeit selbst wählt, folgt die
  // Vorauswahl nicht mehr dem Desktop-Default (bis zur nächsten Anmeldung).
  const difficultyTouchedRef = useRef(false);
  useEffect(() => {
    if (!difficultyTouchedRef.current && defaultDifficulty) {
      setDifficulty(defaultDifficulty);
    }
  }, [defaultDifficulty]);
  const setDifficultyUser = useCallback((d: 'easy' | 'medium' | 'hard') => {
    difficultyTouchedRef.current = true;
    setDifficulty(d);
  }, []);
  const [playerMicSource, setPlayerMicSource] = useState<'companion' | 'microphone'>('companion');
  const [partnerMicSource, setPartnerMicSource] = useState<'companion' | 'microphone'>('companion');
  const [duetPartsSwapped, setDuetPartsSwapped] = useState(false);
  const [addedQueuePosition, setAddedQueuePosition] = useState<number>(0);

  // F19: Enhanced opponent list (with profiles)
  const [opponents, setOpponents] = useState<OpponentProfile[]>([]);
  const [availableProfiles, setAvailableProfiles] = useState<OpponentProfile[]>([]);

  // Game results
  const [gameResults, setGameResults] = useState<GameResults | null>(null);

  // Jukebox wishlist
  const [jukeboxWishlist, setJukeboxWishlist] = useState<JukeboxWishlistItem[]>([]);

  // ---- Song library ----
  const loadSongs = useCallback(async () => {
    setSongsLoading(true);
    setSongsError(null);
    try {
      const response = await fetch('/api/songs');
      if (response.ok) {
        const data = await response.json();
        setSongs(data.songs || []);
      } else {
        // eslint-disable-next-line no-console
        console.error('[MobileClient] Failed to load songs, status:', response.status);
        setSongsError('Failed to load songs. Please try again.');
        setSongs([]);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[MobileClient] Error loading songs:', error);
      setSongsError('Network error while loading songs. Check your connection.');
      setSongs([]);
    }
    setSongsLoading(false);
  }, []);

  const filteredSongs = useMemo(() => {
    if (!songSearch) return songs;
    const query = songSearch.trim();
    if (!query) return songs;

    return songs
      .map(song => {
        const titleScore = fuzzyScore(query, song.title);
        const artistScore = fuzzyScore(query, song.artist);
        const genreScore = fuzzyScore(query, song.genre || '');
        const languageScore = fuzzyScore(query, song.language || '');
        const combinedScore = Math.max(titleScore, artistScore, genreScore, languageScore);
        // Weight title and artist matches higher than genre/language
        const weightedScore = Math.max(titleScore * 1.5, artistScore * 1.2, genreScore * 0.8, languageScore * 0.8);
        return { song, score: combinedScore, weighted: weightedScore };
      })
      .filter(item => item.score > 0)
      .sort((a, b) => b.weighted - a.weighted)
      .map(item => item.song);
  }, [songs, songSearch]);

  // ---- Partners ----
  const loadAvailablePartners = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=status');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.clients) {
        const partners = data.clients
          .filter((c: { id: string; connectionCode: string; profile?: { name: string } }) =>
            c.id !== clientId && c.profile
          )
          .map((c: { id: string; connectionCode: string; profile?: { name: string } }) => ({
            id: c.connectionCode,
            name: c.profile?.name || 'Unknown',
            code: c.connectionCode,
          }));
        setAvailablePartners(partners);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadAvailablePartners failed:', error);
    }
  }, [clientId]);

  // F19: Load opponents with full profile data (avatar, color)
  const loadOpponents = useCallback(async () => {
    if (!clientId) return;
    try {
      const response = await fetch(`/api/mobile?action=getopponents&clientId=${encodeURIComponent(clientId)}`);
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        setOpponents(data.opponents || []);
        setAvailableProfiles(data.availableProfiles || []);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadOpponents failed:', error);
    }
  }, [clientId]);

  // ---- Queue ----
  const addToQueue = useCallback(async (song: MobileSong) => {
    if (!profile || !clientId) {
      onNavigateToProfile();
      return;
    }
    if (slotsRemaining <= 0) {
      setQueueError(tRef.current('mobile.queueErrorMax3Full') || 'Maximum 3 songs in queue. Wait for a song to finish!');
      if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
      queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
      return;
    }
    setQueueError(null);

    const gameMode = selectedGameMode;
    const partnerId = selectedPartner?.id;
    const partnerName = selectedPartner?.name;

    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'queue',
          clientId,
          payload: { songId: song.id, songTitle: song.title, songArtist: song.artist, playerId: profile.id, playerName: profile.name, partnerId, partnerName, gameMode, difficulty, playerMicSource, partnerMicSource, duetPartsSwapped },
        }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        // Calculate position in the full queue
        const position = data.queue ? data.queue.findIndex((q: QueueItem) => q.id === data.queueItem.id) + 1 : queue.length + 1;
        setAddedQueuePosition(position);
        lastQueueActionAtRef.current = Date.now(); // R51/Bug14 — optimistic Grace
        setQueue(prev => [...prev, {
          id: data.queueItem.id, songId: song.id, songTitle: song.title, songArtist: song.artist,
          addedBy: profile.name, status: 'pending', partnerId, partnerName, gameMode,
          optimistic: true, // R51/Bug14 — client-side Flag für die Poll-Grace
        } as QueueItem]);
        setSlotsRemaining(data.slotsRemaining ?? Math.max(0, slotsRemaining - 1));
        setShowSongOptions(null);
        setSelectedPartner(null);
        setSelectedGameMode('single');
        // R33/P16: Zurücksetzen auf den Desktop-Default (nicht hart 'medium')
        setDifficulty(defaultDifficulty ?? 'medium');
        difficultyTouchedRef.current = false;
        setPlayerMicSource('companion');
        setPartnerMicSource('companion');
        setDuetPartsSwapped(false);
      } else if (data.queueFull) {
        setQueueError(tRef.current('mobile.queueErrorMax3') || 'Maximum 3 songs in queue!');
        setSlotsRemaining(0);
        if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
        queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData]: addToQueue failed', error);
      setQueueError(tRef.current('mobile.queueErrorAddFailed') || 'Failed to add song');
      if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
      queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
    }
  }, [profile, clientId, slotsRemaining, selectedGameMode, selectedPartner, onNavigateToProfile, difficulty, playerMicSource, partnerMicSource, duetPartsSwapped, queue, defaultDifficulty]);

  const reorderQueue = useCallback(async (orderedIds: string[]) => {
    if (!clientId) return;
    lastQueueActionAtRef.current = Date.now(); // R51/Bug14 — optimistic Grace
    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'reorderqueue', clientId, payload: { orderedIds } }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        setQueue(prev => {
          // Rebuild full queue using server-confirmed order
          const orderedSet = new Set(orderedIds);
          const reordered = orderedIds
            .map(id => prev.find(q => q.id === id))
            .filter(Boolean) as typeof prev;

          const newQueue: typeof prev = [];
          let inserted = false;
          for (const item of prev) {
            if (orderedSet.has(item.id)) {
              if (!inserted) {
                newQueue.push(...reordered);
                inserted = true;
              }
            } else {
              newQueue.push(item);
            }
          }
          return newQueue;
        });
      } else {
        setQueueError(data.message || tRef.current('mobile.queueErrorReorderFailed') || 'Failed to reorder queue');
        if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
        queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData]: reorderQueue failed', error);
      setQueueError(tRef.current('mobile.queueErrorReorderFailed') || 'Failed to reorder queue');
      if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
      queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
    }
  }, [clientId]);

  const removeFromQueue = useCallback(async (itemId: string) => {
    if (!clientId) return;
    lastQueueActionAtRef.current = Date.now(); // R51/Bug14 — optimistic Grace
    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'removequeue', clientId, payload: { itemId } }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        recentlyRemovedIdsRef.current.add(itemId); // R51/Bug14 — Poll-Grace
        setQueue(prev => prev.filter(q => q.id !== itemId));
        setSlotsRemaining(prev => Math.min(3, prev + 1));
      } else {
        setQueueError(data.message || tRef.current('mobile.queueErrorRemoveFailed') || 'Failed to remove song');
        if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
        queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData]: removeFromQueue failed', error);
      setQueueError(tRef.current('mobile.queueErrorRemoveFailed') || 'Failed to remove song');
      if (queueErrorTimerRef.current) clearTimeout(queueErrorTimerRef.current);
      queueErrorTimerRef.current = setTimeout(() => setQueueError(null), 3000);
    }
  }, [clientId]);

  const loadQueue = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=getqueue');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        const serverQueue = data.queue || [];
        // R51/Bug14 — Grace nach lokaler Queue-Aktion (Hinzufügen/Entfernen):
        // Der 5s-Poll liefert oft noch den ALTEN Server-Stand, während die
        // eigene Aktion unterwegs ist — das hat frisch hinzugefügte Songs
        // kurz entfernt („springt zurück"). Während der Grace werden eigene
        // optimistische Items (client-side Flag) mit dem Server-Stand
        // zusammengeführt, statt ihn blind zu übernehmen.
        const sinceLocalQueueAction = Date.now() - lastQueueActionAtRef.current;
        if (sinceLocalQueueAction < 6000) {
          // Kürzlich entfernte IDs: aus dem Server-Stand filtern (noch nicht
          // bestätigt) und aufräumen, sobald der Server sie nicht mehr liefert.
          const effectiveServerQueue = serverQueue.filter((q: QueueItem) => {
            if (recentlyRemovedIdsRef.current.has(q.id)) return false;
            return true;
          });
          for (const id of Array.from(recentlyRemovedIdsRef.current)) {
            if (!serverQueue.some((q: QueueItem) => q.id === id)) {
              recentlyRemovedIdsRef.current.delete(id);
            }
          }
          setQueue(prev => {
            const serverIds = new Set(effectiveServerQueue.map((q: QueueItem) => q.id));
            const optimistic = prev.filter(q => (q as QueueItem & { optimistic?: boolean }).optimistic && !serverIds.has(q.id));
            return [...effectiveServerQueue, ...optimistic];
          });
        } else {
          recentlyRemovedIdsRef.current.clear();
          setQueue(serverQueue);
        }
        // R39/P7: Slots zählen nur Handy-Wünsche — die gespiegelten Desktop-
        // Items (isDesktop) belegen keine Companion-Slots.
        const pendingCount = serverQueue.filter((q: { status: string; isDesktop?: boolean }) => q.status === 'pending' && !q.isDesktop).length;
        setSlotsRemaining(Math.max(0, 3 - pendingCount));
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadQueue failed:', error);
    }
  }, []);

  const loadGameResults = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=results');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.results) {
        setGameResults(data.results);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadGameResults failed:', error);
    }
  }, []);

  // ---- Song Challenge (chat-based, for duel/duet) ----
  const sendSongChallenge = useCallback(async (song: MobileSong) => {
    if (!profile || !clientId) return;
    const gameMode = selectedGameMode === 'duel' ? 'duel' : 'duet';
    const partnerId = selectedPartner?.id || null;
    try {
      await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'song_challenge',
          clientId,
          payload: { songId: song.id, songTitle: song.title, songArtist: song.artist, gameMode, challengedPartnerId: partnerId },
        }),
      });
    } catch {
      // Ignore challenge send errors
    }
  }, [profile, clientId, selectedGameMode, selectedPartner]);

  // ---- Jukebox ----
  const addToJukeboxWishlist = useCallback(async (song: MobileSong) => {
    if (!profile || !clientId) {
      onNavigateToProfile();
      return;
    }
    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'jukebox', clientId,
          payload: { songId: song.id, songTitle: song.title, songArtist: song.artist, coverImage: song.coverImage, duration: song.duration },
        }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.wishlistItem) {
        setJukeboxWishlist(prev => [...prev, data.wishlistItem]);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] addToJukeboxWishlist failed:', error);
    }
  }, [profile, clientId, onNavigateToProfile]);

  const loadJukeboxWishlist = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=getjukebox');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        setJukeboxWishlist(data.wishlist || []);
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadJukeboxWishlist failed:', error);
    }
  }, []);

  const removeFromJukeboxWishlist = useCallback(async (itemId: string) => {
    if (!clientId) return;
    try {
      const response = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'jukebox_wishlist_remove', clientId, payload: { itemId } }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success) {
        setJukeboxWishlist(prev => prev.filter(item => item.id !== itemId));
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] removeFromJukeboxWishlist failed:', error);
    }
  }, [clientId]);

  // ---- R33/P10: Highscores (Top-100, nur lesend — eigene Scores filterbar) ----
  const [highscores, setHighscores] = useState<MobileHighscoreEntry[]>([]);
  const loadHighscores = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=gethighscores');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && Array.isArray(data.highscores)) {
        setHighscores(data.highscores);
      }
    } catch {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadHighscores failed');
    }
  }, []);

  // ---- R33/P12: Daily-Challenge-Snapshots je Profil ----
  const [dailyState, setDailyState] = useState<Record<string, DailyProfileState> | null>(null);
  const loadDailyState = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=getdailystate');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.daily && typeof data.daily === 'object') {
        setDailyState(data.daily as Record<string, DailyProfileState>);
      }
    } catch {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadDailyState failed');
    }
  }, []);

  // ---- R33/P8: Jukebox-Spiegelzustand (Filter/Pool/Shuffle/Repeat) ----
  const [jukeboxState, setJukeboxState] = useState<JukeboxMirrorState | null>(null);
  const loadJukeboxState = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=getjukeboxstate');
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && data.jukebox && typeof data.jukebox === 'object') {
        setJukeboxState(data.jukebox as JukeboxMirrorState);
      }
    } catch {
      // eslint-disable-next-line no-console
      console.debug('[useMobileData] loadJukeboxState failed');
    }
  }, []);

  // ---- Helpers ----
  const formatDuration = (ms: number) => {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  return {
    // Song library
    songs,
    songSearch,
    setSongSearch,
    songsLoading,
    songsError,
    filteredSongs,
    loadSongs,
    // Queue
    queue,
    slotsRemaining,
    queueError,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    loadQueue,
    // Partners
    selectedPartner,
    selectedGameMode,
    availablePartners,
    showSongOptions,
    setSelectedPartner,
    setSelectedGameMode,
    setShowSongOptions,
    loadAvailablePartners,
    // F19: Opponents
    opponents,
    availableProfiles,
    loadOpponents,
    // Queue wizard
    difficulty,
    setDifficulty: setDifficultyUser,
    playerMicSource,
    setPlayerMicSource,
    partnerMicSource,
    setPartnerMicSource,
    duetPartsSwapped,
    setDuetPartsSwapped,
    addedQueuePosition,
    // Results
    gameResults,
    loadGameResults,
    // Jukebox
    jukeboxWishlist,
    addToJukeboxWishlist,
    removeFromJukeboxWishlist,
    loadJukeboxWishlist,
    // R33/P8: Jukebox-Spiegelzustand
    jukeboxState,
    loadJukeboxState,
    // R33/P10: Highscores
    highscores,
    loadHighscores,
    // R33/P12: Daily-Challenge
    dailyState,
    loadDailyState,
    // Song Challenge (chat)
    sendSongChallenge,
    // Helpers
    formatDuration,
  };
}
