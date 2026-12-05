'use client';

import { useMemo, useDeferredValue, useState, useEffect } from 'react';
import { Song } from '@/types/game';
import { LibrarySettings, StartOptions } from '@/components/screens/library/types';
import { isDuetSong } from '@/components/screens/library/utils';
import { fuzzyMatch } from '@/lib/fuzzy-search';
import { useDebouncedValue } from './use-debounce';
import { splitGenres, normalizeGenreName } from '@/lib/parsers/meta-normalizer';
import { getBigLanguages, getLanguageFilterEntries, songMatchesLanguageFilter } from '@/lib/game/language-filter';
import { getAvailableDecades, songMatchesEra } from '@/lib/game/era-filter';
import { CHRISTMAS_FILTER_VALUE, isChristmasSong, isChristmasSeasonEnabled } from '@/lib/seasonal';
import { useMottoParty } from '@/hooks/use-motto-party';
import { filterSongsByMotto } from '@/lib/game/motto-party';

interface UseLibraryFiltersParams {
  loadedSongs: Song[];
  searchQuery: string;
  settings: LibrarySettings;
  startMode: StartOptions['mode'];
  viralSongIds?: Set<string>;
}

export function useLibraryFilters({ loadedSongs, searchQuery, settings, startMode, viralSongIds }: UseLibraryFiltersParams) {
  // Motto-Party (R25): when active, the motto config is the single source of
  // truth for the library song pool — search query and filter settings are
  // ignored (their UI is hidden and replaced by the motto banner, exactly
  // like the party setup in R24). Sorting and the functional duet-mode
  // constraint stay active (presentation/game requirement, not filters).
  const motto = useMottoParty();

  // Seasonal easter egg: the 🎄 Christmas filter is only offered in December
  // (or via ?xmas=1). Evaluated post-mount so SSR and client agree on the
  // initial render — no hydration mismatch across timezone edges.
  // React-Compiler (set-state-in-effect): Microtask statt synchronem
  // setState — läuft nach dem Commit (Hydration-safe), vor dem Paint.
  const [xmasSeason, setXmasSeason] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setXmasSeason(isChristmasSeasonEnabled()));
  }, []);

  // B.1: Debounce search — wait 200ms after last keystroke before filtering.
  // This prevents expensive fuzzy matching on every single character typed.
  const debouncedQuery = useDebouncedValue(searchQuery, 200);

  // B.2: Deferred value — lets React keep the search input responsive
  // while the filter/sort computation runs at lower priority.
  const deferredQuery = useDeferredValue(debouncedQuery);
  const isFilterStale = deferredQuery !== debouncedQuery;

  // Languages with ≥ 5 songs (shared language-filter rules — used for the
  // "Others" bucket matching below and declared BEFORE the filter that
  // consumes it).
  const bigLanguages = useMemo(() => getBigLanguages(loadedSongs), [loadedSongs]);

  const filteredSongs = useMemo(() => {
    // ── Motto-Party (R25): the motto pool replaces search + ALL filter
    // settings. The search field and filter chips are hidden while the motto
    // is active (replaced by the motto banner), so their values cannot carry
    // user intent — identical semantics to the R24 party pools. Sorting and
    // the functional duet-mode constraint (startMode) still apply. ──
    if (motto.enabled) {
      let mottoSongs = filterSongsByMotto(loadedSongs, motto);
      // Functional constraint (NOT a filter chip): duet mode requires duet
      // songs — kept on top of the motto pool so a preselected duet session
      // stays playable.
      if (startMode === 'duet') {
        mottoSongs = mottoSongs.filter(s => isDuetSong(s));
      }
      return sortSongs(mottoSongs, settings);
    }

    let songs = loadedSongs;
    
    // Use the deferred (lower-priority) search query for filtering.
    // The raw searchQuery drives the input; deferredQuery drives the grid.
    if (deferredQuery) {
      songs = songs.filter(s =>
        fuzzyMatch(deferredQuery, s.title) ||
        fuzzyMatch(deferredQuery, s.artist) ||
        (s.genre && fuzzyMatch(deferredQuery, s.genre)) ||
        (s.album && fuzzyMatch(deferredQuery, s.album))
      );
    }
    
    // Difficulty filter
    if (settings.filterDifficulty !== 'all') {
      songs = songs.filter(s => s.difficulty === settings.filterDifficulty);
    }
    
    // Genre filter - reads from #Genre: tag in txt files
    // Supports comma-separated genres (e.g., "Soundtrack, K-Pop")
    if (settings.filterGenre === CHRISTMAS_FILTER_VALUE) {
      // Seasonal easter egg: heuristic (title/genre), NOT a canonical genre —
      // Christmas songs keep their real genre in the metadata.
      songs = songs.filter(s => isChristmasSong(s));
    } else if (settings.filterGenre && settings.filterGenre !== 'all') {
      const normalizedFilter = normalizeGenreName(settings.filterGenre).toLowerCase();
      songs = songs.filter(s => {
        if (!s.genre) return false;
        const parts = splitGenres(s.genre);
        return parts.some(g => normalizeGenreName(g).toLowerCase() === normalizedFilter);
      });
    }
    
    // Language filter - shared rules: a multilingual song ("German/English")
    // matches EVERY listed language; "Others" matches languages below the
    // 5-song own-entry threshold.
    // Const alias — narrowing survives into the filter callback (former
    // settings.filterLanguage! assertion).
    const languageFilter = settings.filterLanguage;
    if (languageFilter && languageFilter !== 'all') {
      songs = songs.filter(s => songMatchesLanguageFilter(s, languageFilter, bigLanguages));
    }
    
    // Year filter
    if (settings.filterYear && settings.filterYear !== 'all') {
      const yr = parseInt(settings.filterYear, 10);
      if (!isNaN(yr)) {
        songs = songs.filter(s => s.year === yr);
      }
    }
    
    // Era filter (decade bucket from #YEAR:, e.g. '1980' = 1980-1989).
    // AND-combined with the exact-year filter above for themed parties.
    if (settings.filterEra && settings.filterEra !== 'all') {
      songs = songs.filter(s => songMatchesEra(s, settings.filterEra));
    }
    
    // Duet filter - show only duet songs when enabled
    if (settings.filterDuet) {
      songs = songs.filter(s => isDuetSong(s));
    }
    
    // Duet mode filter - show only duet-compatible songs when in duet mode (NOT duel mode)
    // Duet mode: Two players sing different parts (need duet songs)
    // Duel mode: Two players compete on the same song (any song works)
    if (startMode === 'duet') {
      songs = songs.filter(s => isDuetSong(s));
    }

    // Viral hits filter - show only songs that are matched as trending
    if (settings.filterViral && viralSongIds && viralSongIds.size > 0) {
      songs = songs.filter(s => viralSongIds.has(s.id));
    }
    
    // Sort (shared with the motto pool — presentation, not a filter)
    return sortSongs(songs, settings);
  }, [loadedSongs, deferredQuery, settings, startMode, viralSongIds, bigLanguages, motto]);
  
  // Get unique genres from loaded songs (read from #Genre: in txt files, normalized).
  // In December the seasonal 🎄 Christmas entry is injected right after "all".
  const availableGenres = useMemo(() => {
    const genreSet = new Set<string>();
    loadedSongs.forEach(s => {
      if (s.genre) {
        const parts = splitGenres(s.genre);
        parts.forEach(g => genreSet.add(normalizeGenreName(g)));
      }
    });
    return [
      'all',
      ...(xmasSeason ? [CHRISTMAS_FILTER_VALUE] : []),
      ...Array.from(genreSet).sort(),
    ];
  }, [loadedSongs, xmasSeason]);
  
  // Get unique languages from loaded songs — shared language-filter rules:
  // multilingual songs ("German/English") appear under EVERY language (never
  // as a combined entry) and languages with < 5 songs collapse into "Others"
  // (auto-promoted once they reach 5). See lib/game/language-filter.ts.
  const availableLanguages = useMemo(
    () => getLanguageFilterEntries(loadedSongs, true),
    [loadedSongs],
  );
  
  // Get unique years from loaded songs
  const availableYears = useMemo(() => {
    const years = new Set<number>();
    loadedSongs.forEach(s => { if (s.year) years.add(s.year); });
    return ['all', ...Array.from(years).sort((a, b) => b - a).map(String)];
  }, [loadedSongs]);
  
  // Get unique eras (decades) from loaded songs, ascending —
  // derived dynamically so e.g. a 1948 song adds a '40s' entry
  const availableEras = useMemo(() => {
    return ['all', ...getAvailableDecades(loadedSongs)];
  }, [loadedSongs]);
  
  return { filteredSongs, availableGenres, availableLanguages, availableYears, availableEras, isFilterStale, mottoEnabled: motto.enabled };
}

/** Sort a song pool by the persisted library sort setting (presentation —
 *  also applied to the Motto-Party pool so A-Z / Z-A / recently-added keep
 *  working while the motto replaces the filters). */
function sortSongs<T extends { title: string; artist: string; dateAdded?: number }>(songs: T[], settings: LibrarySettings): T[] {
  return [...songs].sort((a, b) => {
    let comparison = 0;
    switch (settings.sortBy) {
      case 'title':
        comparison = a.title.localeCompare(b.title);
        break;
      case 'artist':
        comparison = a.artist.localeCompare(b.artist);
        break;
      case 'dateAdded':
        comparison = (b.dateAdded || 0) - (a.dateAdded || 0);
        break;
    }
    return settings.sortOrder === 'asc' ? comparison : -comparison;
  });
}
