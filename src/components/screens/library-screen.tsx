'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslation } from '@/lib/i18n/translations';
import { Song, Difficulty, GameMode } from '@/types/game';
import { Button } from '@/components/ui/button';
import { useGameStore } from '@/lib/game/store';
import { getAllSongs, getAllSongsAsync, getSongByIdWithLyrics, purgeAbortedNewSongs } from '@/lib/game/song-library';
import { ensureSongUrls } from '@/lib/game/song-url-restore';
import { StorageKeys, getItem, getString, setJson } from '@/lib/storage';
import { 
  getPlaylists, 
  deletePlaylist, 
  removeSongFromPlaylist, 
  getPlaylistById,
  toggleFavorite,
  initializePlaylists,
  Playlist
} from '@/lib/playlist-manager';
import { SongHighscoreModal } from './results-screen';

// Extracted components
import { SongCard } from './library/song-card';
import { VirtualizedSongGrid } from './library/virtualized-song-grid';
import { SongStartModal } from './library/song-start-modal';
import { PlaylistView } from './library/playlist-view';
import { AddToPlaylistModal } from './library/add-to-playlist-modal';
import { CreatePlaylistModal } from './library/create-playlist-modal';
import { LibraryFilters } from './library/library-filters';
import { FolderView } from './library/folder-view';
import { SongCardProps, LibraryViewMode, LibraryGroupBy, LibrarySettings, StartOptions } from './library/types';
import { groupSongs, getGroupDisplayName } from './library/utils';
import { useLibraryFilters } from '@/hooks/use-library-filters';
import { useLibraryPreview } from '@/hooks/use-library-preview';
import { useViralCharts } from '@/hooks/use-viral-charts';
import { useDebouncedValue } from '@/hooks/use-debounce';
import { useMottoParty } from '@/hooks/use-motto-party';

export function LibraryScreen({ onSelectSong, initialGameMode, preselectMode, onNavigateToEditor, partyPickActive = false, autoStartSong, onAutoStartConsumed }: { onSelectSong: (_song: Song, _gameMode?: GameMode) => void; initialGameMode?: GameMode; /** Start mode preselected from the home "Singen" launcher (session-scoped). */ preselectMode?: 'single' | 'duel' | 'duet'; onNavigateToEditor?: () => void; /** Party pick flow: clicking a song selects it directly (no song-start modal). */ partyPickActive?: boolean; /** R83/F: song handed over from the Highscores screen ("Song starten") — the start dialog opens automatically for it. Consumed once. */ autoStartSong?: Song | null; /** R83/F: called after autoStartSong was consumed (clears the handoff). */ onAutoStartConsumed?: () => void; }) {
  const { t } = useTranslation();

  // Core state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [showSongModal, setShowSongModal] = useState(false);
  const [showHighscoreModal, setShowHighscoreModal] = useState(false);
  const [highscoreSong, setHighscoreSong] = useState<Song | null>(null);
  const [songsLoading, setSongsLoading] = useState(true);
  const [loadedSongs, setLoadedSongs] = useState<Song[]>([]);
  
  const { setDifficulty, gameState, addToQueue, queue, activeProfileId, profiles, setGameMode, highscores, setActiveProfile, addPlayer, setPlayers } = useGameStore();
  const storeDifficulty = gameState.difficulty;
  
  // View state
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const [groupBy, setGroupBy] = useState<LibraryGroupBy>('none');
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [folderBreadcrumb, setFolderBreadcrumb] = useState<string[]>([]);
  
  // Playlist state
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [showCreatePlaylistModal, setShowCreatePlaylistModal] = useState(false);
  const [showAddToPlaylistModal, setShowAddToPlaylistModal] = useState(false);
  const [songToAddToPlaylist, setSongToAddToPlaylist] = useState<Song | null>(null);
  const [favoriteSongIds, setFavoriteSongIds] = useState<Set<string>>(new Set());
  
  // Preview hook
  const { previewSong, previewAudio, previewVideoRefs, handlePreviewStart, handlePreviewStop } = useLibraryPreview();

  // --- Remote song preview from companion (desktop speakers) ---
  useEffect(() => {
    const onPreview = async (e: Event) => {
      const { songId } = (e as CustomEvent).detail;
      if (!songId || loadedSongs.length === 0) return;
      // handlePreviewStart already stops any previous preview
      const song = loadedSongs.find((s) => s.id === songId);
      if (song) handlePreviewStart(song);
    };
    const onPreviewStop = () => handlePreviewStop();
    window.addEventListener('remote-song-preview', onPreview);
    window.addEventListener('remote-song-preview-stop', onPreviewStop);
    return () => {
      window.removeEventListener('remote-song-preview', onPreview);
      window.removeEventListener('remote-song-preview-stop', onPreviewStop);
    };
  }, [loadedSongs, handlePreviewStart, handlePreviewStop]);

  // Viral charts hook — fetches trending songs from Apple Music, Deezer, iTunes
  const viralCharts = useViralCharts();
  
  // Default filter settings (used as fallback and for the debounced baseline).
  const defaultSettings: LibrarySettings = {
    sortBy: 'title', sortOrder: 'asc', filterDifficulty: 'all',
    filterGenre: 'all', filterLanguage: 'all', filterYear: 'all', filterEra: 'all', filterDuet: false, filterViral: false,
  };

  // Settings state with localStorage persistence.
  // Read from localStorage in the initializer to avoid a flash of unfiltered content on mount.
  const [settings, setSettings] = useState<LibrarySettings>(() => {
    try {
      const saved = getItem(StorageKeys.LIBRARY_SETTINGS);
      if (saved) return { ...defaultSettings, ...JSON.parse(saved) };
    } catch { /* ignore malformed stored settings */ }
    return defaultSettings;
  });

  // Debounce the settings used for filtering so that clicking special filters
  // (Duet, Viral, genre, language, year) doesn't cause the song grid to jump
  // erratically. The filter buttons respond instantly in the UI; the song list
  // settles after ~800 ms.
  const debouncedSettings = useDebouncedValue(settings, 800);
  const [startOptions, setStartOptions] = useState<StartOptions>(() => {
    const isPartyMode = initialGameMode && initialGameMode !== 'standard' && initialGameMode !== 'duel' && initialGameMode !== 'duet';
    return {
      difficulty: storeDifficulty,
      // Home launcher preselect wins over the store gameMode ('duet' from
      // initialGameMode is now preserved too — it was silently dropped here
      // and in handleSongClick before, so a duet session fell back to single).
      mode: preselectMode ?? (initialGameMode === 'duel' ? 'duel' : initialGameMode === 'duet' ? 'duet' : 'single'),
      players: [],
      partyMode: isPartyMode ? initialGameMode : undefined,
    };
  });
  // Session-scoped mirror of preselectMode (captured once per mount): keeps
  // the chosen mode for every song click of this library visit. Cleared when
  // the user explicitly turns the Duet filter chip off (onResetStartMode).
  const [sessionPreselect, setSessionPreselect] = useState<'single' | 'duel' | 'duet' | null>(preselectMode ?? null);

  // --- Effects ---
  // React-Compiler (set-state-in-effect): Playlists-Load im Microtask;
  // initializePlaylists (externes System/Store) bleibt synchron.
  useEffect(() => {
    initializePlaylists();
    void Promise.resolve().then(() => setPlaylists(getPlaylists()));
  }, []);

  // R83/F: Start-song handoff from the Highscores screen — open the start
  // dialog for the handed-over song (same defaults as a regular song click:
  // app difficulty, session mode, active profile preselected). Runs once per
  // handed-over song; the consumer callback clears the store handoff.
  const autoStartSongIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoStartSong || partyPickActive) return;
    if (autoStartSongIdRef.current === autoStartSong.id) return; // already consumed
    autoStartSongIdRef.current = autoStartSong.id;
    setSelectedSong(autoStartSong);
    setStartOptions({
      difficulty: storeDifficulty,
      mode: sessionPreselect ?? (initialGameMode === 'duel' ? 'duel' : initialGameMode === 'duet' ? 'duet' : 'single'),
      players: activeProfileId ? [activeProfileId] : [],
      partyMode: undefined,
    });
    setShowSongModal(true);
    onAutoStartConsumed?.();
  }, [autoStartSong, partyPickActive, storeDifficulty, sessionPreselect, initialGameMode, activeProfileId, onAutoStartConsumed]);

  // Auto-refresh viral charts on first library load (only once)
  const viralInitRef = React.useRef(false);
  useEffect(() => {
    if (!songsLoading && loadedSongs.length > 0 && !viralInitRef.current && !viralCharts.status?.lastFetchedAt) {
      viralInitRef.current = true;
      viralCharts.refreshCharts().then(() => {
        viralCharts.matchLibrary(loadedSongs);
      }).catch(() => {});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- viralCharts is intentionally destructured; adding whole object causes re-renders
  }, [songsLoading, loadedSongs.length, viralCharts.status?.lastFetchedAt, viralCharts.refreshCharts, viralCharts.matchLibrary, loadedSongs]);

  // Re-match when songs change (e.g. after import)
  useEffect(() => {
    if (!songsLoading && loadedSongs.length > 0 && viralCharts.status?.lastFetchedAt && viralCharts.viralSongIds.size === 0) {
      viralCharts.matchLibrary(loadedSongs).catch(() => {});
    }
  }, [songsLoading, loadedSongs.length, viralCharts.status?.lastFetchedAt, viralCharts, loadedSongs]);
  
  const updateFavoriteIds = useCallback(() => {
    const favs = new Set<string>();
    const favorites = getPlaylists().find(p => p.id === 'system-favorites');
    if (favorites) favorites.songIds.forEach(id => favs.add(id));
    setFavoriteSongIds(favs);
  }, []);
  
  useEffect(() => {
    if (viewMode === 'playlists') {
      // React-Compiler: Reload im Microtask — beide setStates (setPlaylists,
      // updateFavoriteIds) laufen gebündelt nach dem Commit.
      void Promise.resolve().then(() => {
        setPlaylists(getPlaylists());
        updateFavoriteIds();
      });
    }
  }, [viewMode, updateFavoriteIds]);
  
  useEffect(() => {
    let cancelled = false;
    // R9 (user request 1.3): aborted new songs must not appear in the library.
    // Shells from earlier sessions (new- dialog creations never saved to a
    // txt file, no notes) are purged once when the library mounts.
    purgeAbortedNewSongs();
    const applySongs = (songs: Song[]) => {
      if (cancelled) return;
      setLoadedSongs(songs);
      // NOTE: deliberately NO cleanupPlaylistSongIds / cleanupPlayCounts here.
      // Song IDs are now STABLE across rescans (use-folder-scanner reuses the
      // previous ID for the same file), so a playlist entry that no longer
      // resolves is a song that is TEMPORARILY missing — it must stay in the
      // playlist (greyed out in the playlist view, skipped during playback)
      // and resolve again automatically once the song returns to the library.
      // Stripping "orphans" here — including the historical empty-list race
      // where this effect ran before the async IndexedDB song load completed
      // and cleanupPlaylistSongIds(new Set()) wiped EVERY playlist — would
      // permanently destroy that data.
    };
    const loadSongs = async () => {
      setSongsLoading(true);
      try {
        const songs = await getAllSongsAsync();
        applySongs(songs);
        // Retry when empty: the async IndexedDB startup load
        // (loadCustomSongsFromStorage in useAppEffects) may not have completed
        // when this screen mounts first (child effects run before parent
        // effects). Re-check after a short delay so a refresh directly onto
        // the library screen still shows stored songs.
        if (songs.length === 0) {
          for (const delay of [600, 2000]) {
            await new Promise(r => setTimeout(r, delay));
            if (cancelled) return;
            const retry = await getAllSongsAsync();
            if (retry.length > 0) { applySongs(retry); break; }
          }
        }
      } catch {
        const fallbackSongs = getAllSongs();
        applySongs(fallbackSongs);
      } finally {
        if (!cancelled) setSongsLoading(false);
      }
    };
    loadSongs();
    return () => { cancelled = true; };
  }, []);
  
  // Start-Dialog-Schwierigkeit folgt dem globalen Store — adjust-during-
  // render (Sentinel-Startwert: feuert beim Mount wie die früheren zwei
  // Effects). Netto-Semantik der beiden Vorgänger-Effects kombiniert:
  //  (1) difficulty = storeDifficulty,
  //  (2) sofern ein gespeicherter Default existiert UND der Store noch auf
  //      'medium' steht, gewinnt der gespeicherte Default.
  const [prevLibStoreDifficulty, setPrevLibStoreDifficulty] = useState<Difficulty | null | undefined>(undefined);
  if (storeDifficulty !== prevLibStoreDifficulty) {
    setPrevLibStoreDifficulty(storeDifficulty);
    const savedDefault = getString(StorageKeys.DEFAULT_DIFFICULTY);
    const hasSavedDefault = savedDefault === 'easy' || savedDefault === 'medium' || savedDefault === 'hard';
    const nextDifficulty = hasSavedDefault && storeDifficulty === 'medium'
      ? savedDefault
      : storeDifficulty;
    setStartOptions(prev => (prev.difficulty === nextDifficulty ? prev : { ...prev, difficulty: nextDifficulty }));
  }

  // Persist settings to localStorage (initial values already loaded in the state initializer above)
  useEffect(() => { setJson(StorageKeys.LIBRARY_SETTINGS, settings); }, [settings]);
  
  useEffect(() => {
    const handler = () => {
      const saved = getString(StorageKeys.DEFAULT_DIFFICULTY);
      if (saved === 'easy' || saved === 'medium' || saved === 'hard')
        setStartOptions(prev => ({ ...prev, difficulty: saved as Difficulty }));
    };
    window.addEventListener('storage', handler);
    window.addEventListener('settingsChange', handler);
    return () => { window.removeEventListener('storage', handler); window.removeEventListener('settingsChange', handler); };
  }, []);

  // --- Computed values ---
  const { filteredSongs, availableGenres, availableLanguages, availableYears, availableEras } = useLibraryFilters({
    loadedSongs, searchQuery, settings: debouncedSettings, startMode: startOptions.mode,
    viralSongIds: viralCharts.viralSongIds,
  });

  // Motto-Party (R25): while active, the library song selection follows the
  // motto — the pool is restricted (useLibraryFilters) and the search field +
  // filter chips are replaced by the motto banner (LibraryFilters). Reactive
  // via the motto store, so toggling it in the Settings applies here
  // instantly, even with the library open.
  const motto = useMottoParty();
  
  const groupedSongs = useMemo(() => {
    if (groupBy === 'none' || viewMode === 'grid') return new Map<string, Song[]>();
    return groupSongs(filteredSongs, groupBy);
  }, [filteredSongs, groupBy, viewMode]);
  
  const currentFolderSongs = useMemo(() => {
    if (!currentFolder || groupBy === 'none') return filteredSongs;
    return groupedSongs.get(currentFolder) || [];
  }, [currentFolder, groupBy, filteredSongs, groupedSongs]);
  
  const activeProfile = profiles.find(p => p.id === activeProfileId);
  const playerQueueCount = queue.filter(item => item.playerId === activeProfileId).length;
  const isPartyMode = initialGameMode && initialGameMode !== 'standard' && initialGameMode !== 'duel' && initialGameMode !== 'duet';

  // --- Handlers ---
  const handleClearFolder = () => { setCurrentFolder(null); setFolderBreadcrumb([]); setSelectedPlaylist(null); };
  
  const handleBreadcrumbClick = (index: number) => {
    if (index === -1) { setCurrentFolder(null); setFolderBreadcrumb([]); }
    else { setCurrentFolder(folderBreadcrumb[index]); setFolderBreadcrumb(folderBreadcrumb.slice(0, index + 1)); }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- handleSongClick intentionally not memoized; stable ref is passed to children
  const handleSongClick = async (song: Song) => {
    // Stop any active preview before starting game or opening modal
    handlePreviewStop();

    // ── Party pick flow (unified party setup / PTM next round): selecting a
    // song must NOT open the song-start modal — the song is handed straight
    // to the caller which returns to the party setup (or starts the next
    // round directly). The game is never started from here. ──
    if (partyPickActive) {
      try {
        const songWithLyrics = await getSongByIdWithLyrics(song.id) || song;
        const songWithUrls = await ensureSongUrls(songWithLyrics);
        onSelectSong(songWithUrls, initialGameMode);
      } catch {
        onSelectSong(song, initialGameMode);
      }
      return;
    }

    // Standard flow: open the song-start modal. In the unified party flow,
    // confirming the modal returns the user to the party setup screen with
    // the song pre-selected ("Ready to Play" starts).
    setSelectedSong(song);
    // Use the user's global default difficulty (from the store, which
    // reflects the Settings → Default Difficulty choice) instead of the
    // per-song difficulty, so that the global setting is actually applied.
    setStartOptions({ difficulty: gameState.difficulty, mode: sessionPreselect ?? (initialGameMode === 'duel' ? 'duel' : initialGameMode === 'duet' ? 'duet' : 'single'), players: activeProfileId ? [activeProfileId] : [], partyMode: isPartyMode ? initialGameMode : undefined });
    setShowSongModal(true);
  };

  const handleStartGame = async () => {
    if (!selectedSong) return;
    // Stop any active preview before starting the game
    handlePreviewStop();
    const songWithLyrics = await getSongByIdWithLyrics(selectedSong.id) || selectedSong;
    const songWithUrls = await ensureSongUrls(songWithLyrics);
    const activeProfiles = profiles.filter(p => p.isActive !== false);
    
    if (startOptions.mode === 'single' && !startOptions.partyMode && activeProfiles.length > 1) {
      if (startOptions.players.length === 0) return;
      setActiveProfile(startOptions.players[0]);
    }
    if (startOptions.mode === 'duel' && startOptions.players.length < 2) return;
    if (startOptions.mode === 'duet' && startOptions.players.length < 2) return;
    
    // R95/1: Die Spielerliste VOR dem Befüllen leeren — addPlayer ist ein
    // Upsert (existierende Spieler behalten ihren Index, neue werden hinten
    // angehängt) und resetGame() behält players. Ohne Clear überlebte die
    // Reihenfolge des VORHERIGEN Spiels und überdeckte die Overlay-Zuweisung
    // (zugewiesener "Player 1" erschien im Spiel als "Player 2"). Alle
    // anderen Startpfade (Queue, Party, Turnier, Daily) leeren bereits.
    setPlayers([]);
    const addPlayers = (playerIds: string[]) => playerIds.forEach(id => { const p = profiles.find(x => x.id === id); if (p && p.isActive !== false) addPlayer(p); });
    if (startOptions.partyMode && startOptions.players.length > 0) addPlayers(startOptions.players);
    else if (startOptions.mode === 'single') { const pid = startOptions.players[0] || activeProfileId; if (pid) addPlayers([pid]); }
    else if ((startOptions.mode === 'duel' || startOptions.mode === 'duet') && startOptions.players.length >= 2) addPlayers(startOptions.players);

    const resolvedGameMode: GameMode = startOptions.partyMode || (startOptions.mode === 'duel' ? 'duel' : startOptions.mode === 'duet' ? 'duet' : 'standard');
    setDifficulty(startOptions.difficulty);
    setGameMode(resolvedGameMode);
    // R39/P5: Gesangs-Geräte ins GameState schreiben — steuert im Standard-
    // Spiel, ob die Companion-Pitch-Quelle auf P1/P2 gelegt wird (siehe
    // useDuetP2Pitch + game-screen-hook). COMPANION_DEVICE = Sentinel 'companion'.
    {
      const isDual = resolvedGameMode === 'duel' || resolvedGameMode === 'duet';
      useGameStore.setState(s => ({
        gameState: {
          ...s.gameState,
          deviceAssignment: {
            p1Companion: isDual ? startOptions.micIdP1 === 'companion' : startOptions.micId === 'companion',
            p2Companion: isDual ? startOptions.micIdP2 === 'companion' : false,
          },
        },
      }));
    }
    setShowSongModal(false);
    
    onSelectSong(songWithUrls, resolvedGameMode);
  };

  const handlePlaylistDelete = (id: string) => { deletePlaylist(id); setPlaylists(getPlaylists()); };
  const handleRemoveSongFromPlaylist = (pid: string, sid: string) => { removeSongFromPlaylist(pid, sid); setPlaylists(getPlaylists()); setSelectedPlaylist(getPlaylistById(pid)); };

  const songCardBaseProps = useMemo<Omit<SongCardProps, 'song'>>(() => ({ previewSong, previewAudio, onSongClick: handleSongClick, onPreviewStart: handlePreviewStart, onPreviewStop: handlePreviewStop, previewVideoRefs }), [previewSong, previewAudio, handleSongClick, handlePreviewStart, handlePreviewStop, previewVideoRefs]);

  const renderViralSongCard = useCallback((song: Song) => (
    <SongCard key={song.id} song={song} {...songCardBaseProps} isViralHit={viralCharts.viralSongIds.has(song.id)} />
  ), [songCardBaseProps, viralCharts.viralSongIds]);

  // --- Render ---
  return (
    <div className="w-full px-4 md:px-6 lg:px-8 flex flex-col min-h-0 flex-1">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-2">{t('library.title')}</h1>
          <p className="text-white/60">{songsLoading ? t('library.loadingSongs') : `${loadedSongs.length} ${t('library.songsAvailable')}`}</p>
        </div>
        {onNavigateToEditor && (
          <Button
            onClick={onNavigateToEditor}
            variant="outline"
            className="group bg-white/[0.06] border-white/[0.18] text-white/75 transition-all duration-200 hover:border-cyan-400/60 hover:bg-cyan-400/15 hover:text-cyan-300 hover:shadow-[0_0_18px_rgba(34,211,238,0.3)] active:scale-95 active:bg-cyan-400/25 focus-visible:ring-2 focus-visible:ring-cyan-400/60"
            data-testid="library-editor-button"
          >
            <svg className="w-4 h-4 mr-1.5 transition-transform duration-200 group-hover:rotate-12 group-hover:scale-110 group-active:rotate-0 group-active:scale-90" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
            </svg>
            Editor
            <kbd className="ml-2 text-[10px] text-white/45 bg-white/[0.05] px-1.5 py-0.5 rounded transition-colors group-hover:text-cyan-300/80 group-hover:bg-cyan-400/10">F10</kbd>
          </Button>
        )}
      </div>

      {songsLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full mr-3" />
          <span className="text-white/60">{t('library.loadingSongs')}</span>
        </div>
      )}

      {!songsLoading && (
        <LibraryFilters
          searchQuery={searchQuery} setSearchQuery={setSearchQuery}
          settings={settings} setSettings={setSettings}
          viewMode={viewMode} groupBy={groupBy}
          availableGenres={availableGenres} availableLanguages={availableLanguages} availableYears={availableYears} availableEras={availableEras}
          motto={motto.enabled ? { name: motto.name, matchingSongs: filteredSongs.length, totalSongs: loadedSongs.length } : null}
          onSetViewMode={(mode) => { if (mode !== 'folder') setSelectedPlaylist(null); setViewMode(mode); }}
          onSetGroupBy={setGroupBy} onClearFolder={handleClearFolder}
          folderBreadcrumb={folderBreadcrumb} onBreadcrumbClick={handleBreadcrumbClick}
          getGroupDisplayName={(key) => getGroupDisplayName(key, groupBy)}
          startMode={startOptions.mode}
          onResetStartMode={() => { setStartOptions(prev => ({ ...prev, mode: 'single' })); setSessionPreselect(null); }}
        />
      )}

      {!songsLoading && (
        <div className="flex-1 min-h-0 overflow-y-auto">
          {viewMode === 'playlists' ? (
            <PlaylistView
              playlists={playlists} selectedPlaylist={selectedPlaylist} loadedSongs={loadedSongs}
              onPlaylistSelect={setSelectedPlaylist} onPlaylistDelete={handlePlaylistDelete}
              onRemoveSongFromPlaylist={handleRemoveSongFromPlaylist} onSongClick={handleSongClick}
              onShowCreatePlaylist={() => setShowCreatePlaylistModal(true)}
              songCardProps={songCardBaseProps} activeProfileId={activeProfileId}
              addToQueue={addToQueue}
              activeProfileName={activeProfile?.name || 'Player'}
            />
          ) : filteredSongs.length === 0 ? (
            <div className="text-center py-20">
              {motto.enabled ? (
                <>
                  <p className="text-4xl mb-4" aria-hidden="true">🎉</p>
                  <p className="text-white/60 mb-4">{t('library.mottoNoSongs')}</p>
                  <p className="text-white/40 text-sm">{t('unifiedSetup.mottoPartyHint')}</p>
                </>
              ) : (
                <>
                  <p className="text-white/60 mb-4">{t('library.noSongs')}</p>
                  <p className="text-white/40 text-sm">{t('library.noSongsHint')}</p>
                </>
              )}
            </div>
          ) : viewMode === 'grid' || (viewMode === 'folder' && currentFolder) ? (
            <VirtualizedSongGrid songs={currentFolderSongs} songCardProps={songCardBaseProps} renderSongCard={renderViralSongCard} onSongSelect={(index) => { const song = currentFolderSongs[index]; if (song) handleSongClick(song); }} />
          ) : (
            <FolderView
              groupedSongs={groupedSongs} groupBy={groupBy}
              onOpenFolder={(f) => { setCurrentFolder(f); setFolderBreadcrumb(prev => [...prev, f]); }}
              getGroupDisplayName={(key) => getGroupDisplayName(key, groupBy)}
            />
          )}
        </div>
      )}

      {showSongModal && selectedSong && (
        <SongStartModal
          selectedSong={selectedSong} startOptions={startOptions} setStartOptions={setStartOptions}
          favoriteSongIds={favoriteSongIds} activeProfileId={activeProfileId} playerQueueCount={playerQueueCount}
          showSongModal={showSongModal} setShowSongModal={setShowSongModal}
          setShowHighscoreModal={setShowHighscoreModal} setHighscoreSong={setHighscoreSong}
          addToQueue={addToQueue} toggleFavorite={toggleFavorite}
          setPlaylists={setPlaylists} getPlaylists={getPlaylists}
          setShowAddToPlaylistModal={setShowAddToPlaylistModal} setSongToAddToPlaylist={setSongToAddToPlaylist}
          onStartGame={handleStartGame} profiles={profiles} highscores={highscores}
        />
      )}

      {highscoreSong && (
        <SongHighscoreModal
          song={highscoreSong}
          isOpen={showHighscoreModal}
          onClose={() => { setShowHighscoreModal(false); setHighscoreSong(null); }}
          /* R83/F: "Song starten" — the scores modal is always opened FROM
             the song-start dialog in the Library, so starting = closing the
             scores overlay and revealing the ready-to-confirm start dialog. */
          onStartSong={() => { setShowHighscoreModal(false); setHighscoreSong(null); }}
        />
      )}

      <CreatePlaylistModal
        show={showCreatePlaylistModal} onClose={setShowCreatePlaylistModal}
        onSuccess={() => { setPlaylists(getPlaylists()); updateFavoriteIds(); }}
      />

      <AddToPlaylistModal
        show={showAddToPlaylistModal}
        onClose={(open) => { setShowAddToPlaylistModal(open); if (!open) setSongToAddToPlaylist(null); }}
        song={songToAddToPlaylist} playlists={playlists}
        onSongAdded={() => { setPlaylists(getPlaylists()); updateFavoriteIds(); }}
        onCreateNewPlaylist={() => setShowCreatePlaylistModal(true)}
      />
    </div>
  );
}
