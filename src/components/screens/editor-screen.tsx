'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAllSongs, getAllSongsAsync, upsertSong, purgeAbortedNewSongs, getSongByIdWithLyrics } from '@/lib/game/song-library';
import { reconcileLibraryFromFiles } from '@/lib/game/library-reconcile';
import { isDuetSong } from '@/components/screens/library/utils';
import { KaraokeEditor } from '@/components/editor/karaoke-editor';
import { NewSongDialog } from '@/components/editor/new-song-dialog';
import { MetadataStudio } from '@/components/editor/metadata-studio';
import { RuleHarmonizeStatusBar } from '@/components/editor/rule-harmonize-card';
import { Song } from '@/types/game';
import { fuzzyMatch } from '@/lib/fuzzy-search';
import { songHasVideo, songHasCover, songHasBackground } from '@/lib/editor/media-presence';
import { useTranslation } from '@/lib/i18n/translations';
import { SEARCH_ACTIVE_FRAME } from '@/lib/game/filter-highlight';
import { useToast } from '@/hooks/use-toast';
import { FullscreenButton } from '@/components/game/hud/fullscreen-button';
import { BadgeCheck } from 'lucide-react';

export function EditorScreen({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [songs, setSongs] = useState<Song[]>(() => getAllSongs());

  // ── Initial load (R4 point 6): Ladescreen until songs AND covers are ready.
  // The editor now uses the SAME loading path as the Library: getAllSongsAsync()
  // eagerly restores cover URLs (Tauri: shared blobUrlCache; browser: media-db)
  // — previously the editor restored covers itself in slow 20-song batches for
  // only the first 100 songs, which is why covers visibly reloaded here.
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  useEffect(() => {
    // 1.3: purge aborted new-song shells from earlier sessions (`new-` ids
    // that were never saved to a txt file and carry no notes) — cleanup for
    // libraries written by the OLD immediate-addSong behavior. New songs are
    // never added before an explicit save anymore (upsertSong on save).
    purgeAbortedNewSongs();
    let cancelled = false;
    (async () => {
      try {
        const songsWithCovers = await getAllSongsAsync();
        if (!cancelled) setSongs(songsWithCovers);
      } catch {
        // Non-critical — the sync getAllSongs() snapshot stays
      } finally {
        if (!cancelled) setIsInitialLoading(false);
      }
    })();
    return () => { cancelled = true; };

  }, []);

  // Item 4: visible loading state for library (re)loads — the Tauri folder
  // rescan can take seconds and previously gave NO feedback at all.
  const [isLibraryLoading, setIsLibraryLoading] = useState(false);
  // R41 (P11): the light reload now uses the ASYNC path. The old sync
  // getAllSongs() snapshot carries NO restored media URLs for storedMedia
  // songs (covers live only in the restored copies) — after "Speichern" or
  // returning from the editor the grid lost its covers and never reloaded.
  // getAllSongsAsync serves the library snapshot (instant) and re-restores
  // only when the library actually changed (version bump in song-library).
  const refreshSongs = useCallback(() => {
    // LIGHT reload: updateSong() keeps the in-memory customSongsCache (WITH the
    // runtime blob/asset URLs) in sync — reading it back is instant and covers
    // STAY VISIBLE. clearSongCache() must NOT be called here: it revokes the
    // blob URLs the grid is displaying (covers would vanish + reload —
    // the old "why do covers reload?" symptom).
    getAllSongsAsync().then(restored => {
      setSongs(restored);
    }).catch(() => {
      // Non-critical — keep the current (sync) snapshot as fallback
      setSongs(getAllSongs());
    });
  }, []);

  // FULL reload (the "Neu laden" button): reconcile the library with the txt
  // files on disk — genre/language/year/title/artist are reset to the TXT
  // truth. This is what the user expects from a library reload: store-only
  // or stale values (e.g. genre set although the txt has none) are corrected.
  // After the cache reset the covers are restored via the Library's async
  // path (same data basis — R4 point 6).
  const refreshSongsWithReconcile = useCallback(async () => {
    setIsLibraryLoading(true);
    try {
      try {
        if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
          const result = await reconcileLibraryFromFiles();
          if (!result.skipped && (result.updated > 0 || result.removed > 0)) {
            toast({
              title: '🔄 ' + t('editor.reconcileTitle'),
              description: t('editor.reconcileDone')
                .replace('{updated}', String(result.updated))
                .replace('{removed}', String(result.removed))
                .replace('{scanned}', String(result.scanned)),
            });
          }
        }
      } catch {
        // Non-Tauri environment or scan failed — fall back to the light reload
      }
      const songsWithCovers = await getAllSongsAsync();
      setSongs(songsWithCovers);
    } finally {
      setIsLibraryLoading(false);
    }
  }, [t, toast]);

  const [filterMode, setFilterMode] = useState<'all' | 'no-genre' | 'no-language' | 'no-year' | 'no-video' | 'no-cover' | 'no-background' | 'incomplete' | 'unverified' | 'verified'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false); // Loading state for lyrics
  const [showNewSongDialog, setShowNewSongDialog] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50); // Lazy loading for song grid

  // ── Multi-select state (R4 point 7: selection feeds the Metadata Studio) ──
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // ── Metadata Studio (R4 points 7+8: merged AI Harmonize + Rule Harmonize
  // + AI Suggest, placed in the editor library; the old Genre/Language
  // sidebar tab is gone — regular metadata editing covers it) ──
  const [studioOpen, setStudioOpen] = useState(false);
  /** Incremented each time the select bar opens the studio → re-focuses the
   *  "selection" scope even when it was already selected. */
  const [studioSelectionFocus, setStudioSelectionFocus] = useState(0);

  // Reset visibleCount when filters change — adjust-during-render
  // (React-Compiler: kein setState-in-Effect; Initialwert ist bereits 50).
  const editorFilterKey = `${filterMode}:${searchQuery}`;
  const [prevEditorFilterKey, setPrevEditorFilterKey] = useState(editorFilterKey);
  if (editorFilterKey !== prevEditorFilterKey) {
    setPrevEditorFilterKey(editorFilterKey);
    setVisibleCount(50);
  }

  // Filter songs based on filter mode and search
  const filteredSongs = useMemo(() => {
    let filtered = songs;

    // Apply filter mode
    switch (filterMode) {
      case 'no-genre':
        filtered = filtered.filter(s => !s.genre);
        break;
      case 'no-language':
        filtered = filtered.filter(s => !s.language);
        break;
      case 'no-year':
        filtered = filtered.filter(s => !s.year);
        break;
      // R110 (user point 1): media-presence filters — show what the
      // UltraStar txt is MISSING (no #VIDEO / #COVER / #BACKGROUND of any
      // kind). Predicates live in lib/editor/media-presence.ts and are
      // shared with the Metadata Studio missing-count badges.
      case 'no-video':
        filtered = filtered.filter(s => !songHasVideo(s));
        break;
      case 'no-cover':
        filtered = filtered.filter(s => !songHasCover(s));
        break;
      case 'no-background':
        filtered = filtered.filter(s => !songHasBackground(s));
        break;
      case 'incomplete':
        filtered = filtered.filter(s => !s.genre || !s.language);
        break;
      // R60: verified filter (user request) — "unverified" hides all checked
      // songs so what still needs a verify run stays visible; "verified" is
      // the inverse view.
      case 'unverified':
        filtered = filtered.filter(s => !s.metadataVerifiedAt);
        break;
      case 'verified':
        filtered = filtered.filter(s => !!s.metadataVerifiedAt);
        break;
    }

    // Apply search (fuzzy matching — tolerant of typos like "Quen" for "Queen")
    if (searchQuery) {
      filtered = filtered.filter(s =>
        fuzzyMatch(searchQuery, s.title) ||
        fuzzyMatch(searchQuery, s.artist)
      );
    }

    return filtered;
  }, [songs, filterMode, searchQuery]);

  // Count songs without genre/language/year
  const songsWithoutGenre = useMemo(() => songs.filter(s => !s.genre).length, [songs]);
  const songsWithoutLanguage = useMemo(() => songs.filter(s => !s.language).length, [songs]);
  const songsWithoutYear = useMemo(() => songs.filter(s => !s.year).length, [songs]);
  // R110: media-presence counts for the new filters
  const songsWithoutVideo = useMemo(() => songs.filter(s => !songHasVideo(s)).length, [songs]);
  const songsWithoutCover = useMemo(() => songs.filter(s => !songHasCover(s)).length, [songs]);
  const songsWithoutBackground = useMemo(() => songs.filter(s => !songHasBackground(s)).length, [songs]);
  // R60: verified counts for the badge filter (checked by the Metadata
  // Studio's verify mode — see Song.metadataVerifiedAt)
  const verifiedCount = useMemo(() => songs.filter(s => !!s.metadataVerifiedAt).length, [songs]);
  const unverifiedCount = songs.length - verifiedCount;

  // ── Multi-select helpers ──
  const toggleSongSelection = useCallback((songId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(songId)) next.delete(songId);
      else next.add(songId);
      return next;
    });
  }, []);

  /** Songs in the current filter view that are NOT selected yet. */
  const unselectedInFilter = useMemo(
    () => filteredSongs.filter(s => !selectedIds.has(s.id)),
    [filteredSongs, selectedIds],
  );

  /**
   * Select the NEXT batch of up to 20 filtered songs (in list order) that are
   * not selected yet. Fewer available → all remaining get selected.
   *
   * Batch size 20: a convenient working-set size for the Metadata Studio —
   * small enough for quick review rounds, big enough to make progress on
   * large libraries. The button label always shows the actual number of
   * songs it will pick.
   *
   * R50: "Alle übrigen wählen" next to it selects EVERYTHING at once —
   * guarded by a confirmation dialog (editing many songs takes time and
   * can temporarily affect the gameplay experience while jobs run).
   */
  const SELECT_BATCH_SIZE = 20;
  const selectNextBatch = useCallback(() => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      let added = 0;
      for (const s of filteredSongs) {
        if (added >= SELECT_BATCH_SIZE) break;
        if (!next.has(s.id)) {
          next.add(s.id);
          added++;
        }
      }
      return next;
    });
  }, [filteredSongs]);

  /** Confirmation pending for "select ALL remaining filtered songs" (R50). */
  const [confirmSelectAll, setConfirmSelectAll] = useState(false);
  const selectAllRemaining = useCallback(() => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const s of filteredSongs) next.add(s.id);
      return next;
    });
    setConfirmSelectAll(false);
  }, [filteredSongs]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const selectedCount = selectedIds.size;

  // Handle song selection - load lyrics from IndexedDB/filesystem if needed
  const handleSelectSong = useCallback(async (song: Song) => {
    // If song has no lyrics but can load them (IndexedDB cache or filesystem)
    const needsLyrics = !song.lyrics || song.lyrics.length === 0;
    const canLoadLyrics = song.storedTxt || !!song.relativeTxtPath;

    if (needsLyrics && canLoadLyrics) {
      setIsLoadingLyrics(true);

      try {
        const songWithLyrics = await getSongByIdWithLyrics(song.id);
        if (songWithLyrics && songWithLyrics.lyrics && songWithLyrics.lyrics.length > 0) {
          // MERGE instead of replace: the passed song comes from the restored
          // library array (getAllSongsAsync) and carries live blob URLs for
          // audio/video/cover; the cache lookup in getSongByIdWithLyrics does
          // NOT. Taking the loaded object 1:1 dropped the restored audio
          // (editor had no <audio> element after a reload).
          setSelectedSong({
            ...songWithLyrics,
            audioUrl: song.audioUrl || songWithLyrics.audioUrl,
            videoBackground: song.videoBackground || songWithLyrics.videoBackground,
            coverImage: song.coverImage || songWithLyrics.coverImage,
          });
        } else {
          // eslint-disable-next-line no-console
          console.warn('[EditorScreen] Failed to load song with lyrics');
          setSelectedSong(song);
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('[EditorScreen] Error loading lyrics:', error);
        setSelectedSong(song);
      } finally {
        setIsLoadingLyrics(false);
      }
    } else {
      setSelectedSong(song);
    }
  }, []);

  const handleCardClick = useCallback((song: Song) => {
    if (selectMode) {
      toggleSongSelection(song.id);
    } else {
      handleSelectSong(song);
    }
  }, [selectMode, toggleSongSelection, handleSelectSong]);

  // ── Select-mode entry hint ("Wähle Songs aus") ──
  // Entering selection mode right after using a filter needs an explicit
  // prompt — the Metadata Studio (selection scope) needs songs picked first.
  // NOTE: the toast must fire OUTSIDE the setSelectMode updater — calling it
  // inside would setState (Toaster) during React's render phase.
  const handleToggleSelectMode = useCallback(() => {
    const next = !selectMode;
    setSelectMode(next);
    if (next) {
      const filterLabel = filterMode === 'all'
        ? t('editor.selectModeHintAll')
        : t('editor.selectModeHintFiltered').replace('{n}', String(filteredSongs.length));
      toast({
        title: `☑️ ${t('editor.selectModeHintTitle')}`,
        description: `${filterLabel} ${t('editor.aiBatchHint')}`,
      });
    }
  }, [selectMode, filterMode, filteredSongs.length, t, toast]);

  const handleImageError = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    e.currentTarget.style.display = 'none';
  }, []);

  const handleSave = (updatedSong: Song) => {
    // Upsert (1.3): a brand-new song (created via the New Song dialog) is
    // only added to the library at this point — the user actually saved it.
    // Aborting the editor earlier never persists it.
    void upsertSong(updatedSong);
    refreshSongs();
    setSelectedSong(null);
  };

  /** Open the Metadata Studio focused on the current selection. */
  const openStudioWithSelection = useCallback(() => {
    setStudioOpen(true);
    setStudioSelectionFocus(c => c + 1);
    // Scroll the studio into view (it sits above the grid)
    requestAnimationFrame(() => {
      document.querySelector('[data-testid="metadata-studio"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  return (
    <div className="w-full h-full relative theme-container">
      {/* ── Initial loading screen (R4 point 6) ──
          Shown on the FIRST editor open until songs AND their covers are
          imported/visible — same async loading path as the Library. */}
      {isInitialLoading && (
        <div className="absolute inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col items-center justify-center gap-4" data-testid="editor-initial-loading">
          <div className="relative">
            <div className="w-14 h-14 rounded-full border-2 border-cyan-500/30" />
            <div className="absolute inset-0 w-14 h-14 rounded-full border-2 border-transparent border-t-cyan-400 animate-spin" />
            <div className="absolute inset-0 flex items-center justify-center text-xl">🎼</div>
          </div>
          <div className="text-center">
            <p className="text-white/80 text-sm font-medium">{t('editor.loadingLibraryTitle')}</p>
            <p className="text-white/40 text-xs mt-1">{t('editor.loadingCoversDesc')}</p>
          </div>
        </div>
      )}

      {/* Loading Overlay */}
      {isLoadingLyrics && (
        <div className="absolute inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-slate-800 rounded-lg p-6 flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-white">{t('editor.loadingLyrics')}</p>
          </div>
        </div>
      )}

      {!selectedSong ? (
        <div className="w-full h-full overflow-y-auto p-4 space-y-4">
          {/* Header - Consistent with other screens */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-3xl font-bold mb-2">{t('editor.title')}</h1>
              <p className="text-white/60">{t('editor.subtitle')}</p>
            </div>
            {/* Header buttons — wrap on narrow screens (R140, same overflow
                guard as the filter row) */}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={refreshSongsWithReconcile}
                variant="outline"
                className="border-white/20 hover:border-cyan-400/50 hover:shadow-[0_0_16px_rgba(34,211,238,0.25)] active:scale-95"
                title={t('editor.refreshTitle')}
                data-testid="editor-refresh-button"
                disabled={isLibraryLoading}
              >
                {isLibraryLoading ? (
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3.5 h-3.5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                    {t('library.loadingSongs')}
                  </span>
                ) : (
                  <>🔄 {t('editor.refreshBtn')}</>
                )}
              </Button>
              <Button onClick={onBack} variant="outline" className="border-white/20 hover:border-cyan-400/50 hover:shadow-[0_0_16px_rgba(34,211,238,0.25)] active:scale-95" data-testid="editor-back-button">
                ← {t('editor.back')}
              </Button>
              <FullscreenButton />
            </div>
          </div>

          {/* Search and Filter Row */}
          <div className="flex flex-col sm:flex-row gap-3">
            {/* Search */}
            <div className="relative flex-1">
              <Input
                placeholder={t('editor.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`bg-white/5 border-white/10 text-white placeholder:text-white/40 pr-10 ${
                  searchQuery.trim() !== '' ? SEARCH_ACTIVE_FRAME : ''
                }`}
                data-testid="editor-search-input"
              />
              <svg className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </div>

            {/* Filter Buttons - Only for no-genre and no-language
                R140 (user request 3): flex-wrap — on narrow screens the filter
                buttons wrap to the next line instead of overflowing the edge. */}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => setFilterMode(filterMode === 'no-genre' ? 'all' : 'no-genre')}
                variant={filterMode === 'no-genre' ? 'default' : 'outline'}
                className={filterMode === 'no-genre' ? 'bg-orange-500 ring-1 ring-orange-300/60 shadow-[0_0_10px_rgba(249,115,22,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-orange-400/50 hover:shadow-[0_0_12px_rgba(249,115,22,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-nogenre"
              >
                🎸 {t('editor.noGenre')} ({songsWithoutGenre})
              </Button>
              <Button
                onClick={() => setFilterMode(filterMode === 'no-language' ? 'all' : 'no-language')}
                variant={filterMode === 'no-language' ? 'default' : 'outline'}
                className={filterMode === 'no-language' ? 'bg-purple-500 ring-1 ring-purple-300/60 shadow-[0_0_10px_rgba(168,85,247,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-purple-400/50 hover:shadow-[0_0_12px_rgba(168,85,247,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-nolanguage"
              >
                🌐 {t('editor.noLanguage')} ({songsWithoutLanguage})
              </Button>
              <Button
                onClick={() => setFilterMode(filterMode === 'no-year' ? 'all' : 'no-year')}
                variant={filterMode === 'no-year' ? 'default' : 'outline'}
                className={filterMode === 'no-year' ? 'bg-emerald-500 hover:bg-emerald-400 ring-1 ring-emerald-300/60 shadow-[0_0_10px_rgba(16,185,129,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-emerald-400/50 hover:shadow-[0_0_12px_rgba(16,185,129,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-noyear"
              >
                📅 {t('editor.noYear')} ({songsWithoutYear})
              </Button>
              {/* R110 (user point 1): media-presence filters — what the txt
                  is missing on the media axis (video/cover/background). */}
              <Button
                onClick={() => setFilterMode(filterMode === 'no-video' ? 'all' : 'no-video')}
                variant={filterMode === 'no-video' ? 'default' : 'outline'}
                className={filterMode === 'no-video' ? 'bg-rose-500 hover:bg-rose-400 ring-1 ring-rose-300/60 shadow-[0_0_10px_rgba(244,63,94,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-rose-400/50 hover:shadow-[0_0_12px_rgba(244,63,94,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-novideo"
              >
                🎬 {t('editor.noVideo')} ({songsWithoutVideo})
              </Button>
              <Button
                onClick={() => setFilterMode(filterMode === 'no-cover' ? 'all' : 'no-cover')}
                variant={filterMode === 'no-cover' ? 'default' : 'outline'}
                className={filterMode === 'no-cover' ? 'bg-fuchsia-500 hover:bg-fuchsia-400 ring-1 ring-fuchsia-300/60 shadow-[0_0_10px_rgba(217,70,239,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-fuchsia-400/50 hover:shadow-[0_0_12px_rgba(217,70,239,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-nocover"
              >
                🖼️ {t('editor.noCover')} ({songsWithoutCover})
              </Button>
              <Button
                onClick={() => setFilterMode(filterMode === 'no-background' ? 'all' : 'no-background')}
                variant={filterMode === 'no-background' ? 'default' : 'outline'}
                className={filterMode === 'no-background' ? 'bg-teal-500 hover:bg-teal-400 ring-1 ring-teal-300/60 shadow-[0_0_10px_rgba(20,184,166,0.35)] hover:brightness-110' : 'border-white/20 text-white hover:border-teal-400/50 hover:shadow-[0_0_12px_rgba(20,184,166,0.3)] active:scale-95'}
                size="sm"
                data-testid="editor-filter-nobackground"
              >
                🌌 {t('editor.noBackground')} ({songsWithoutBackground})
              </Button>
              {/* R60: verified filter (user request) — compact 3-state choice:
                  All / Unverified (hides the checked songs — shows what still
                  needs a verify run) / Verified. Component-local state, not
                  persisted. */}
              <div
                className="flex items-center h-8 rounded-md border border-white/20 overflow-hidden"
                role="group"
                aria-label={t('editor.filterVerifiedVerified')}
                data-testid="editor-filter-verified-group"
              >
                <button
                  onClick={() => setFilterMode('all')}
                  className={`h-full px-2 text-[11px] font-medium transition-colors ${
                    filterMode === 'all'
                      ? 'bg-white/15 text-white'
                      : 'text-white/50 hover:bg-white/10 hover:text-white/80'
                  }`}
                  data-testid="editor-filter-verified-all"
                >
                  {t('editor.filterVerifiedAll')}
                </button>
                <button
                  onClick={() => setFilterMode(filterMode === 'unverified' ? 'all' : 'unverified')}
                  className={`h-full px-2 text-[11px] font-medium border-l border-white/10 transition-colors ${
                    filterMode === 'unverified'
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'text-white/50 hover:bg-white/10 hover:text-white/80'
                  }`}
                  title={t('editor.filterVerifiedUnverified')}
                  data-testid="editor-filter-unverified"
                >
                  {t('editor.filterVerifiedUnverified')} ({unverifiedCount})
                </button>
                <button
                  onClick={() => setFilterMode(filterMode === 'verified' ? 'all' : 'verified')}
                  className={`h-full px-2 text-[11px] font-medium border-l border-white/10 transition-colors ${
                    filterMode === 'verified'
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : 'text-white/50 hover:bg-white/10 hover:text-white/80'
                  }`}
                  title={t('editor.filterVerifiedVerified')}
                  data-testid="editor-filter-verified"
                >
                  {t('editor.filterVerifiedVerified')} ({verifiedCount})
                </button>
              </div>
            </div>
          </div>

          {/* ── Metadata Studio (R4 points 7+8) ──
              Merged AI Harmonize + Rule Harmonize + AI Suggest hub. The old
              Genre/Language sidebar tab is removed — genre/language/year are
              edited via the regular metadata panel of a song. */}
          {!isInitialLoading && (
            <MetadataStudio
              songs={songs}
              selectedIds={selectedIds}
              open={studioOpen}
              onToggle={() => setStudioOpen(prev => !prev)}
              selectionFocusToken={studioSelectionFocus}
              selectMode={selectMode}
              onToggleSelectMode={handleToggleSelectMode}
              onClearSelection={clearSelection}
              onApplied={refreshSongs}
              t={t}
            />
          )}

          {/* ── Sticky selection bar (R66) ──
              Lives IN the layout flow above the song grid — the old
              fixed-bottom bar covered the Load More button and the last
              song row (user request). Pins to the top of the scroll area
              while the grid scrolls; pushes content instead of overlaying
              it. Shows the selection actions once ≥ 1 song is picked,
              otherwise the select-mode hint. */}
          {selectMode && !isInitialLoading && (
            <div
              className="sticky top-0 z-30 -mx-4 px-4 py-2 bg-gray-900/95 backdrop-blur-md border-b border-violet-500/40 shadow-lg flex items-center gap-2 flex-wrap animate-fade-in"
              data-testid={selectedCount > 0 ? 'editor-select-bar' : 'editor-select-mode-hint'}
            >
              {selectedCount > 0 ? (
                <>
                  <span className="text-sm text-white/80 font-medium whitespace-nowrap">
                    {selectedCount} {t('editor.aiBatchSelected')}
                  </span>
                  <div className="w-px h-6 bg-white/20" />
                  {/* Select the NEXT batch of ≤ 20 filtered songs (not yet
                      selected) — always shows the actual count it will pick. */}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={selectNextBatch}
                    disabled={unselectedInFilter.length === 0}
                    className="border-violet-400/40 text-violet-300 hover:bg-violet-500/15 hover:border-violet-300 hover:shadow-[0_0_14px_rgba(139,92,246,0.35)] active:scale-95 disabled:opacity-40 text-xs h-8 whitespace-nowrap"
                    data-testid="editor-select-all-button"
                  >
                    {t('editor.aiBatchSelectNext').replace('{n}', String(Math.min(SELECT_BATCH_SIZE, unselectedInFilter.length)))}
                  </Button>
                  {/* R50: select ALL remaining filtered songs at once — guarded
                      by the confirmation dialog below (time + temporary
                      gameplay impact). */}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmSelectAll(true)}
                    disabled={unselectedInFilter.length === 0}
                    className="border-violet-400/40 text-violet-300 hover:bg-violet-500/15 hover:border-violet-300 hover:shadow-[0_0_14px_rgba(139,92,246,0.35)] active:scale-95 disabled:opacity-40 text-xs h-8 whitespace-nowrap"
                    data-testid="editor-select-all-remaining-button"
                  >
                    {t('editor.aiBatchSelectRemaining').replace('{n}', String(unselectedInFilter.length))}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={clearSelection}
                    className="border-white/20 text-white/80 hover:bg-white/20 hover:border-white/30 active:scale-95 text-xs h-8"
                    data-testid="editor-clear-selection-button"
                  >
                    {t('editor.aiBatchClear')}
                  </Button>
                  {/* R4 point 7: the old separate "🤖 KI-Vorschlag" button
                      merged into the Metadata Studio — this opens it focused
                      on the selection. */}
                  <Button
                    size="sm"
                    onClick={openStudioWithSelection}
                    className="bg-violet-500 hover:bg-violet-400 hover:shadow-[0_0_16px_rgba(139,92,246,0.45)] active:scale-95 text-white font-semibold text-xs h-8 gap-1.5"
                    data-testid="editor-batch-suggest-button"
                  >
                    <span>🎛️</span>
                    {t('editor.studioTitle')}
                  </Button>
                </>
              ) : !isLibraryLoading ? (
                <div className="flex items-center gap-3 py-0.5">
                  <span className="text-xl" aria-hidden="true">☑️</span>
                  <div>
                    <p className="text-sm text-white/90 font-medium">{t('editor.selectModeHintTitle')}</p>
                    <p className="text-xs text-white/50">
                      {filterMode === 'all'
                        ? t('editor.selectModeHintAll')
                        : t('editor.selectModeHintFiltered').replace('{n}', String(filteredSongs.length))}
                      {' '}{t('editor.aiBatchHint')}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Songs Grid */}
          {isLibraryLoading && filteredSongs.length === 0 && (
            <div className="flex items-center justify-center py-16" data-testid="editor-library-loading">
              <div className="animate-spin w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full mr-3" />
              <span className="text-white/60">{t('library.loadingSongs')}</span>
            </div>
          )}
          <div className={`grid grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-2 ${isLibraryLoading ? 'opacity-50 pointer-events-none' : ''}`}>
            {/* New Song Button - First card (only when not in select mode) */}
            {!selectMode && (
              <button
                onClick={() => setShowNewSongDialog(true)}
                className="border-2 border-dashed border-white/20 hover:border-cyan-500/50 rounded-lg overflow-hidden transition-all group flex flex-col items-center justify-center min-h-[60px] hover:bg-white/5 hover:shadow-[0_0_16px_rgba(34,211,238,0.3)] active:scale-95"
                data-testid="editor-new-song-button"
              >
                <div className="w-8 h-8 rounded-full bg-cyan-500/10 flex items-center justify-center mb-1 group-hover:bg-cyan-500/20 transition-colors">
                  <svg className="w-4 h-4 text-cyan-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </div>
                <span className="text-[10px] font-medium text-white/60 group-hover:text-white/80 transition-colors">{t('editor.newSong')}</span>
              </button>
            )}
            {filteredSongs.slice(0, visibleCount).map(song => (
              <button
                key={song.id}
                onClick={() => handleCardClick(song)}
                data-testid={`editor-song-card-${song.id}`}
                className={`theme-adaptive-bg hover:brightness-110 border rounded-lg overflow-hidden transition-all group relative hover:shadow-[0_0_12px_rgba(34,211,238,0.3)] ${
                  selectMode
                    ? selectedIds.has(song.id)
                      ? 'border-violet-500 ring-2 ring-violet-500/30'
                      : 'border-white/10 hover:border-violet-500/50'
                    : 'border-white/10 hover:border-cyan-500/50'
                }`}
              >
                {/* Checkbox overlay in select mode */}
                {selectMode && (
                  <div
                    className={`absolute top-1 left-1 z-10 w-4 h-4 rounded-sm border-2 flex items-center justify-center transition-all ${
                      selectedIds.has(song.id)
                        ? 'bg-violet-500 border-violet-500'
                        : 'bg-black/40 border-white/40'
                    }`}
                    onClick={(e) => toggleSongSelection(song.id, e)}
                  >
                    {selectedIds.has(song.id) && (
                      <svg className="w-3 h-3 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <path d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                )}
                {/* Duet badge (user request R10-3): mark duet songs so hosts
                    can spot them at a glance when planning pairings. Same
                    detection as the main library (isDuet flag / title markers /
                    P1-P2 lyrics). */}
                {isDuetSong(song) && (
                  <span
                    className="absolute top-1 right-1 z-10 flex items-center gap-0.5 rounded-full bg-violet-500/85 px-1.5 py-[1px] text-[8px] font-bold text-white shadow-sm backdrop-blur-sm"
                    title={t('editor.duetBadge')}
                    data-testid={`editor-duet-badge-${song.id}`}
                  >
                    <span aria-hidden="true">🎭</span>
                    <span className="hidden sm:inline">2</span>
                  </span>
                )}
                {/* Cover Image */}
                <div className="relative aspect-square bg-gradient-to-br from-purple-600/30 to-blue-600/30 overflow-hidden">
                  {song.coverImage ? (
                    <img
                      src={song.coverImage}
                      alt={song.title}
                      className="w-full h-full object-cover"
                      onError={handleImageError}
                    />
                  ) : null}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <span className="text-lg opacity-50">🎵</span>
                  </div>
                  {/* R60: verified badge — the Metadata Studio's Prüfen run (or
                      an applied verify correction) confirmed this song's
                      metadata. Subtle emerald chip on the cover's bottom-right
                      corner (mirrors the duet badge style); title = date. */}
                  {!!song.metadataVerifiedAt && (
                    <span
                      className="absolute bottom-1 right-1 z-10 flex items-center gap-0.5 rounded-full bg-emerald-500/85 px-1.5 py-[1px] text-[8px] font-bold text-white shadow-sm backdrop-blur-sm"
                      title={`${t('editor.verifiedBadge')} — ${t('editor.verifiedBadgeTitle').replace('{date}', new Date(song.metadataVerifiedAt).toLocaleDateString())}`}
                      data-testid={`editor-verified-badge-${song.id}`}
                    >
                      <BadgeCheck className="w-2.5 h-2.5" aria-hidden="true" />
                      <span className="hidden sm:inline">{t('editor.verifiedBadge')}</span>
                    </span>
                  )}
                </div>
                {/* Song Info */}
                <div className="p-1.5">
                  <p className="font-medium truncate text-[10px]">{song.title}</p>
                  <p className="text-[9px] text-white/60 truncate">{song.artist}</p>
                  <div className="flex gap-0.5 mt-0.5">
                    <span className="text-[8px] text-white/40">{song.bpm}</span>
                    {!song.genre && <span className="text-[8px] text-orange-400">🎸</span>}
                    {!song.language && <span className="text-[8px] text-purple-400">🌐</span>}
                    {!song.year && <span className="text-[8px] text-emerald-400">📅</span>}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {visibleCount < filteredSongs.length && (
            <div className="flex justify-center py-6">
              <Button
                onClick={() => setVisibleCount(prev => prev + 50)}
                variant="outline"
                className="border-white/20 text-white/70 hover:bg-white/20 hover:border-cyan-400/50 hover:shadow-[0_0_14px_rgba(34,211,238,0.25)] active:scale-95"
              >
                {t('editor.loadMore')} ({filteredSongs.length - visibleCount})
              </Button>
            </div>
          )}

          {filteredSongs.length === 0 && !isInitialLoading && (
            <div className="text-center py-12 text-white/40">
              <div className="text-4xl mb-2">📝</div>
              <p>{t('editor.noSongsFound')}</p>
              <p className="text-sm">{t('editor.noSongsDesc')}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-full">
          {/* Editor - Full width */}
          <div className="flex-1 min-w-0 overflow-hidden relative">
            <KaraokeEditor
              song={selectedSong}
              onSave={handleSave}
              // 1.3 (upsert flow): an unsaved new song was never added to the
              // library, so cancelling simply discards the editor draft —
              // nothing to remove. Legacy shells are purged on mount above.
              // R41 (P11): leaving the editor refreshes the library view —
              // the grid picks up restored covers instantly (snapshot fast path).
              onCancel={() => {
                setSelectedSong(null);
                refreshSongs();
              }}
            />
          </div>
        </div>
      )}

      {/* Background rule-harmonization status pill (module singleton —
          keeps running when the studio is closed) */}
      <RuleHarmonizeStatusBar t={t} />

      {/* R50: confirmation dialog for "select ALL remaining songs" — editing
          everything at once takes time and can temporarily affect the
          gameplay experience (background jobs, UI load) — explicit OK. */}
      {confirmSelectAll && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-gray-900 border border-white/20 rounded-xl p-5 max-w-md w-full mx-4 space-y-4 shadow-2xl" data-testid="editor-select-all-dialog">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center flex-shrink-0">
                <span className="text-xl">⚠️</span>
              </div>
              <div>
                <h3 className="text-white font-semibold text-sm">{t('editor.selectAllTitle')}</h3>
                <p className="text-white/60 text-xs mt-0.5">
                  {t('editor.selectAllDesc').replace('{n}', String(unselectedInFilter.length))}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-white/50 bg-white/5 border border-white/10 rounded-lg px-3 py-2">
              💡 {t('editor.selectAllHint').replace('{n}', String(SELECT_BATCH_SIZE))}
            </p>
            <div className="flex gap-2 pt-1">
              <Button
                variant="outline"
                onClick={() => setConfirmSelectAll(false)}
                className="flex-1 border-white/20 text-white/80 hover:bg-white/20 hover:border-white/30 active:scale-95 text-xs"
              >
                {t('editor.aiHarmonizeWarnCancel')}
              </Button>
              <Button
                onClick={selectAllRemaining}
                className="flex-1 bg-violet-500 hover:bg-violet-400 hover:shadow-[0_0_16px_rgba(139,92,246,0.45)] active:scale-95 text-white font-semibold text-xs"
                data-testid="editor-select-all-confirm"
              >
                {t('editor.selectAllConfirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* New Song Dialog */}
      {showNewSongDialog && (
        <NewSongDialog
          onSave={(song) => {
            // 1.3: do NOT add the song to the library yet — it has no notes
            // and may still be aborted. It is only persisted (upsertSong)
            // when the user saves from the editor; cancelling the editor
            // discards it entirely instead of leaving a skeleton entry.
            setShowNewSongDialog(false);
            // Immediately open the new song in the editor
            setSelectedSong(song);
          }}
          onCancel={() => setShowNewSongDialog(false)}
        />
      )}
    </div>
  );
}
