'use client';

import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Search, X } from 'lucide-react';
import { PlayerProfile, Difficulty } from '@/types/game';
import { SONG_SELECTION_CONFIG } from './unified-party-setup.config';
import type { PartyGameConfig, SongSelectionOption, InputMode } from './unified-party-setup.types';
import { INPUT_MODE_CONFIG } from './unified-party-setup.types';
import { LANGUAGE_NAMES } from '@/lib/i18n/translations';
import { LANGUAGE_FILTER_OTHERS } from '@/lib/game/language-filter';
import type { Language } from '@/lib/i18n/translations';
import { useTranslation } from '@/lib/i18n/translations';
import { decadeShortLabel } from '@/lib/game/era-filter';
import { FILTER_ACTIVE_FRAME_SELECT, SEARCH_ACTIVE_FRAME } from '@/lib/game/filter-highlight';
import { ConnectionStatusBadge } from './connection-status-badge';
import { useRovingFocus } from '@/hooks/use-roving-focus';
import type { PlayerDeviceChoice } from './unified-party-setup.types';

// ===================== PLAYER GRID =====================

export function PlayerGrid({
  config, activeProfiles, selectedPlayers, togglePlayer, inputMode,
  connectedProfileIds, deviceAssignments,
}: {
  config: PartyGameConfig;
  activeProfiles: PlayerProfile[];
  selectedPlayers: string[];
  togglePlayer: (_id: string) => void;
  inputMode?: InputMode;
  /** Profile ids that currently have a connected companion device (live status). */
  connectedProfileIds?: Set<string>;
  /** Per-player device choice ('mic' | 'companion') — replaces the inputMode split. */
  deviceAssignments?: Record<string, PlayerDeviceChoice>;
}) {

  const { t } = useTranslation();

  // Companion status shown whenever the mode allows companion players
  const showConnectionStatus = config.supportsCompanionApp === true;

  const { containerProps: playerContainerProps, getItemProps: getPlayerProps } = useRovingFocus({
    itemCount: activeProfiles.length,
    columns: 4,
    onSelect: (index) => togglePlayer(activeProfiles[index].id),
    orientation: 'grid',
    role: 'grid',
    ariaLabel: t('unifiedSetup.playerSelection'),
  });

  return (
    <Card className="bg-white/5 border-white/10 mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="text-xl">👥</span>
          {t('unifiedSetup.playerSelectionCount').replace('{n}', String(selectedPlayers.length)).replace('{m}', String(config.maxPlayers))}
          {showConnectionStatus && (
            <span className="text-xs text-white/40 font-normal ml-2">
              {/* 2.4 (user request): Companion-only-Modi (CPTM) zeigen nur den
                  Companion-Hinweis — "Mikrofon-Spieler" ergibt dort keinen
                  Sinn, gesungen wird ausschließlich per App. */}
              {config.forceInputMode === 'companion'
                ? t('unifiedSetup.companionPlayersOnly')
                : t('unifiedSetup.micPlayersCompanion')}
            </span>
          )}
        </CardTitle>
        {/* 3 + 3.2.1 (user request): Erklärung zur Spielerwahl — die maximale
            Spielerzahl ("Maximal 32 Spieler" im Turnier-Setup) plus, beim
            Turnier, wie die Bracket-Größe automatisch daraus entsteht
            (Freirunden per Los). */}
        {config.mode === 'tournament' ? (
          <p className="text-xs text-white/50 mt-1.5 leading-relaxed">
            {t('unifiedSetup.tournamentPlayerHint').replace('{n}', String(config.maxPlayers))}
          </p>
        ) : config.maxPlayers > config.minPlayers ? (
          <p className="text-xs text-white/50 mt-1.5">
            {t('unifiedSetup.maxPlayersHint').replace('{n}', String(config.maxPlayers))}
          </p>
        ) : null}
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3" {...playerContainerProps}>
          {activeProfiles.map((profile, index) => {
            const isSelected = selectedPlayers.includes(profile.id);
            // Device per player: from Singing Device Assignment (fallback: legacy inputMode split)
            const device: PlayerDeviceChoice | undefined = deviceAssignments?.[profile.id];
            const selectedIdx = selectedPlayers.indexOf(profile.id);
            const isCompanionInMixed = inputMode === 'mixed' && selectedIdx >= 0 && selectedIdx >= Math.ceil(selectedPlayers.length / 2);
            const isCompanionPlayer = device === 'companion' || (device === undefined && (inputMode === 'companion' || isCompanionInMixed));
            const isCompanionConnected = !!connectedProfileIds?.has(profile.id);

            return (
              <div
                key={profile.id}
                {...getPlayerProps(index, isSelected)}
                onClick={() => togglePlayer(profile.id)}
                className={`p-4 rounded-lg cursor-pointer transition-all focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none ${
                  isSelected
                    ? `bg-gradient-to-br ${config.color} border-2 border-white/50`
                    : 'bg-white/5 border border-white/10 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center gap-3">
                  {/* Avatar with optional connection ring */}
                  <div className="relative flex-shrink-0">
                    {profile.avatar ? (
                      <img src={profile.avatar} alt={profile.name} className="w-10 h-10 rounded-full object-cover" />
                    ) : (
                      <div className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold"
                        style={{ backgroundColor: profile.color }}>
                        {profile.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    {/* Show connection status badge for companion players when selected */}
                    {isSelected && isCompanionPlayer && showConnectionStatus && (
                      <div className="absolute -bottom-0.5 -right-0.5">
                        <ConnectionStatusBadge
                          player={{
                            id: profile.id,
                            name: profile.name,
                            color: profile.color,
                            playerType: 'companion',
                            isConnected: isCompanionConnected,
                          }}
                          size="sm"
                        />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium truncate">{profile.name}</span>
                    {isSelected && !config.sharedMic && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] opacity-70">
                          {isCompanionPlayer ? '📱' : '🎤'}
                        </span>
                        {isCompanionPlayer && (
                          <span className={`text-[10px] ${isCompanionConnected ? 'text-emerald-400' : 'text-white/40'}`}>
                            {isCompanionConnected ? t('unifiedSetup.connected') : t('unifiedSetup.notConnected')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {isSelected && <span className="ml-auto text-white">✓</span>}
                </div>
              </div>
            );
          })}
        </div>
        {activeProfiles.length < config.minPlayers && (
          <p className="text-yellow-400 mt-4">
            {t('unifiedSetup.minPlayersRequired').replace('{n}', String(config.minPlayers))}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ===================== SONG FILTER SECTION =====================

interface SongFilterSectionProps {
  filterGenre: string;
  filterLanguage: string;
  filterCombined: boolean;
  availableGenres: string[];
  availableLanguages: string[];
  totalSongs: number;
  filteredSongs: number;
  onFilterGenreChange: (_genre: string) => void;
  onFilterLanguageChange: (_language: string) => void;
  onFilterCombinedChange: (_combined: boolean) => void;
  filterReleaseYear: string;
  availableYears: number[];
  onFilterReleaseYearChange: (_year: string) => void;
  /** Era/decade filter (decade start year, e.g. '1980') */
  filterEra: string;
  /** Decade options (start years as strings, ascending, no 'all') */
  availableDecades: string[];
  onFilterEraChange: (_era: string) => void;
  /** Free-text filter (artist/title, fuzzy-matched — e.g. "ABBA") */
  filterSearch: string;
  onFilterSearchChange: (_search: string) => void;
}

export function SongFilterSection({
  filterGenre,
  filterLanguage,
  filterCombined,
  availableGenres,
  availableLanguages,
  totalSongs,
  filteredSongs,
  onFilterGenreChange,
  onFilterLanguageChange,
  onFilterCombinedChange,
  filterReleaseYear,
  availableYears,
  onFilterReleaseYearChange,
  filterEra,
  availableDecades,
  onFilterEraChange,
  filterSearch,
  onFilterSearchChange,
}: SongFilterSectionProps) {
  const { t } = useTranslation();
  const hasActiveFilter = filterGenre !== 'all' || filterLanguage !== 'all' || filterReleaseYear !== 'all' || filterEra !== 'all' || filterSearch.trim() !== '';

  return (
    <Card className="bg-white/5 border-white/10 mb-6">
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span className="flex items-center gap-2"><span className="text-xl">🔍</span>{t('unifiedSetup.songFilter')}</span>
          {hasActiveFilter && (
            <Badge className="bg-indigo-500/20 text-indigo-400">
              {t('unifiedSetup.songsOfTotal').replace('{n}', String(filteredSongs)).replace('{m}', String(totalSongs))}
            </Badge>
          )}
        </CardTitle>
        {/* 3.3 (user request): kurze Erklärung, wofür der Song-Filter steht —
            welchen Song-Pool Zufall/Abstimmung/Medley daraus ziehen. */}
        <p className="text-xs text-white/50 mt-1.5 leading-relaxed">{t('unifiedSetup.songFilterDesc')}</p>
      </CardHeader>
      <CardContent>
        {/* Free-text search (artist/title, fuzzy) — first control, full-width row above the dropdowns */}
        <div className="mb-4">
          <label htmlFor="party-filter-search" className="text-sm text-white/60 mb-1 block">
            {t('unifiedSetup.searchFilter')}
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40 pointer-events-none" aria-hidden="true" />
            <Input
              id="party-filter-search"
              type="text"
              value={filterSearch}
              onChange={(e) => onFilterSearchChange(e.target.value)}
              placeholder={t('unifiedSetup.searchFilterPlaceholder')}
              autoComplete="off"
              data-testid="party-filter-search-input"
              className={`h-auto w-full bg-gray-800 border border-white/10 rounded-lg pl-9 pr-9 py-2 text-sm text-white placeholder:text-white/30 focus-visible:ring-cyan-400/50 ${
                filterSearch.trim() !== '' ? SEARCH_ACTIVE_FRAME : ''
              }`}
            />
            {filterSearch !== '' && (
              <button
                type="button"
                onClick={() => onFilterSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white/50 hover:text-white transition-all"
                aria-label={t('unifiedSetup.resetFilter')}
                title={t('unifiedSetup.resetFilter')}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-4 items-end">
          {/* Genre Dropdown */}
          <div className="flex-1 min-w-[180px]">
            <label className="text-sm text-white/60 mb-1 block">{t('unifiedSetup.genre')}</label>
            <select
              value={filterGenre}
              onChange={(e) => onFilterGenreChange(e.target.value)}
              className={`w-full rounded-lg px-3 py-2 text-sm text-white border ${
                filterGenre !== 'all'
                  ? FILTER_ACTIVE_FRAME_SELECT
                  : 'bg-gray-800 border-white/10'
              }`}
            >
              <option value="all" className="bg-gray-800 text-white">{t('unifiedSetup.allGenres')}</option>
              {availableGenres.map(g => (
                <option key={g} value={g} className="bg-gray-800 text-white">{g}</option>
              ))}
            </select>
          </div>

          {/* Language Dropdown */}
          <div className="flex-1 min-w-[180px]">
            <label className="text-sm text-white/60 mb-1 block">{t('unifiedSetup.language')}</label>
            <select
              value={filterLanguage}
              onChange={(e) => onFilterLanguageChange(e.target.value)}
              className={`w-full rounded-lg px-3 py-2 text-sm text-white border ${
                filterLanguage !== 'all'
                  ? FILTER_ACTIVE_FRAME_SELECT
                  : 'bg-gray-800 border-white/10'
              }`}
            >
              <option value="all" className="bg-gray-800 text-white">{t('unifiedSetup.allLanguages')}</option>
              {availableLanguages.map(l => (
                <option key={l} value={l} className="bg-gray-800 text-white">{l === LANGUAGE_FILTER_OTHERS ? t('libraryFilters.othersLanguages') : (LANGUAGE_NAMES[l as Language] || l)}</option>
              ))}
            </select>
          </div>

          {/* Release Year Dropdown */}
          <div className="flex-1 min-w-[180px]">
            <label className="text-sm text-white/60 mb-1 block">{t('unifiedSetup.releaseYear')}</label>
            <select
              value={filterReleaseYear}
              onChange={(e) => onFilterReleaseYearChange(e.target.value)}
              className={`w-full rounded-lg px-3 py-2 text-sm text-white border ${
                filterReleaseYear !== 'all'
                  ? FILTER_ACTIVE_FRAME_SELECT
                  : 'bg-gray-800 border-white/10'
              }`}
            >
              <option value="all" className="bg-gray-800 text-white">{t('unifiedSetup.allYears')}</option>
              {availableYears.map(y => (
                <option key={y} value={String(y)} className="bg-gray-800 text-white">{y}</option>
              ))}
            </select>
          </div>

          {/* Era (Decade) Dropdown — for themed parties ("Motto-Party") */}
          <div className="flex-1 min-w-[180px]">
            <label className="text-sm text-white/60 mb-1 block">{t('unifiedSetup.releaseEra')}</label>
            <select
              value={filterEra}
              onChange={(e) => onFilterEraChange(e.target.value)}
              className={`w-full rounded-lg px-3 py-2 text-sm text-white border ${
                filterEra !== 'all'
                  ? FILTER_ACTIVE_FRAME_SELECT
                  : 'bg-gray-800 border-white/10'
              }`}
            >
              <option value="all" className="bg-gray-800 text-white">{t('unifiedSetup.allEras')}</option>
              {availableDecades.map(d => (
                <option key={d} value={d} className="bg-gray-800 text-white">
                  {t('library.eraOption').replace('{decade}', decadeShortLabel(Number(d)))}
                </option>
              ))}
            </select>
          </div>

          {/* Combined Toggle */}
          <div className="min-w-[160px]">
            <label className="text-sm text-white/60 mb-1 block">{t('unifiedSetup.filterLogic')}</label>
            <div className="flex gap-1">
              <button
                onClick={() => onFilterCombinedChange(true)}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                  filterCombined
                    ? 'bg-indigo-600 text-white'
                    : 'bg-gray-700 text-white/60 hover:bg-gray-600'
                }`}
              >
                {t('unifiedSetup.combined')}
              </button>
              <button
                onClick={() => onFilterCombinedChange(false)}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                  !filterCombined
                    ? 'bg-indigo-600 text-white ring-1 ring-indigo-300/60 shadow-[0_0_10px_rgba(99,102,241,0.35)]'
                    : 'bg-gray-700 text-white/60 hover:bg-gray-600'
                }`}
              >
                {t('unifiedSetup.independent')}
              </button>
            </div>
          </div>

          {/* Clear Filter */}
          {hasActiveFilter && (
            <button
              onClick={() => {
                onFilterGenreChange('all');
                onFilterLanguageChange('all');
                onFilterReleaseYearChange('all');
                onFilterEraChange('all');
                onFilterSearchChange('');
              }}
              className="px-3 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg text-sm text-white/60 hover:text-white transition-all"
              title={t('unifiedSetup.resetFilter')}
            >
              ✕
            </button>
          )}
        </div>

        {/* Song count when filter is active */}
        {hasActiveFilter && (
          <div className="mt-3 pt-3 border-t border-white/10">
            <p className="text-xs text-white/40">
              {filteredSongs === totalSongs
                ? t('unifiedSetup.noFilterActive')
                : (filterCombined ? t('unifiedSetup.songsMatchFilter') : t('unifiedSetup.songsMatchAnyFilter')).replace('{n}', String(filteredSongs))
              }
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ===================== MOTTO-PARTY BANNER (R24) =====================

/**
 * Replaces the entire Song Filter section while the Motto-Party is active:
 * all search fields and filters are hidden and represented by this single
 * festive banner (user request R24: "Ist die Motto-Party aktiviert, werden
 * alle Suchfelder und Filter ausgeblendet und durch Motto-Party ‚80er Jahre'
 * ersetzt").
 */
export function MottoPartyBanner({
  name, matchingSongs, totalSongs,
}: {
  /** Motto name from the settings (e.g. „80er Jahre") — may be empty. */
  name: string;
  /** Songs matching the motto config (filterSongsByMotto). */
  matchingSongs: number;
  /** Total songs in the library. */
  totalSongs: number;
}) {
  const { t } = useTranslation();
  const displayName = name.trim() || t('unifiedSetup.mottoPartyLabel');

  return (
    <Card
      className="mb-6 border-purple-400/30 bg-gradient-to-r from-purple-500/15 via-pink-500/10 to-amber-500/15"
      data-testid="motto-party-banner"
    >
      <CardContent className="pt-6">
        <div className="flex items-center gap-4">
          <div
            className="w-14 h-14 rounded-xl bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-3xl shrink-0 shadow-lg shadow-purple-500/30"
            aria-hidden="true"
          >
            🎉
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-purple-300 font-semibold uppercase tracking-wider">
              {t('unifiedSetup.mottoPartyLabel')}
            </p>
            <h3 className="text-white font-bold text-xl truncate" data-testid="motto-party-banner-name">
              {displayName}
            </h3>
            <p className="text-white/50 text-sm">
              {t('unifiedSetup.mottoPartySongs').replace('{n}', String(matchingSongs)).replace('{m}', String(totalSongs))}
            </p>
          </div>
          <Badge className="bg-purple-500/25 text-purple-300 border border-purple-400/30 shrink-0">
            🎉 {t('settingsMotto.activeBadge')}
          </Badge>
        </div>
        <p className="text-xs text-white/40 mt-3 pt-3 border-t border-white/10">
          {t('unifiedSetup.mottoPartyHint')}
        </p>
      </CardContent>
    </Card>
  );
}

// ===================== SONG SELECTION GRID =====================

export function SongSelectionGrid({
  config, selectedPlayerCount, onSongSelection, selectedOption,
}: {
  config: PartyGameConfig;
  selectedPlayerCount: number;
  onSongSelection: (_option: SongSelectionOption) => void;
  /** Currently chosen song-selection method (highlighted) */
  selectedOption?: SongSelectionOption | null;
}) {
  const { t } = useTranslation();

  const { containerProps: songContainerProps, getItemProps: getSongOptionProps } = useRovingFocus({
    itemCount: config.songSelectionOptions.length,
    columns: 4,
    onSelect: (index) => {
      if (selectedPlayerCount >= config.minPlayers) {
        onSongSelection(config.songSelectionOptions[index]);
      }
    },
    orientation: 'grid',
    role: 'grid',
    ariaLabel: t('unifiedSetup.songSelection'),
  });

  return (
    <Card className="bg-white/5 border-white/10 mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><span className="text-xl">🎵</span>{t('unifiedSetup.songSelection')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4" {...songContainerProps}>
          {config.songSelectionOptions.map((option, index) => {
            const optConfig = SONG_SELECTION_CONFIG[option];
            const enabled = selectedPlayerCount >= config.minPlayers;
            const isSelected = selectedOption === option;
            const lockReason = !enabled
              ? t('unifiedSetup.songSelectionLocked').replace('{n}', String(config.minPlayers))
              : undefined;
            return (
              <button
                key={option}
                {...getSongOptionProps(index, isSelected)}
                onClick={() => onSongSelection(option)}
                disabled={!enabled}
                data-selected={isSelected ? 'true' : 'false'}
                data-testid={`song-selection-${option}`}
                data-locked={!enabled ? 'true' : 'false'}
                title={lockReason}
                aria-label={lockReason ? `${t(optConfig.labelKey)} — ${lockReason}` : undefined}
                className={`group relative p-4 rounded-xl text-center transition-all focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none ${
                  enabled
                    ? `${optConfig.color} text-white hover:scale-105 hover:shadow-lg hover:shadow-white/10`
                    : 'song-card-locked bg-white/5 text-white/30 cursor-not-allowed'
                } ${isSelected ? 'ring-4 ring-white/70 scale-[1.03] shadow-lg' : ''}`}
              >
                {isSelected && (
                  <span className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-white text-black text-sm font-bold shadow" aria-hidden="true">✓</span>
                )}
                {!enabled && (
                  <span
                    className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/40 border border-white/10 text-white/50 text-xs"
                    aria-hidden="true"
                    data-testid={`song-selection-locked-badge-${option}`}
                  >🔒</span>
                )}
                <div className={`text-4xl mb-2 ${enabled ? 'drop-shadow-md transition-transform group-hover:scale-110' : 'opacity-40 grayscale'}`}>{optConfig.icon}</div>
                <div className="font-bold">{t(optConfig.labelKey)}</div>
                <div className="text-xs opacity-80 mt-1">{t(optConfig.descriptionKey)}</div>
              </button>
            );
          })}
        </div>
        {selectedPlayerCount < config.minPlayers ? (
          <p className="text-xs text-amber-200/70 mt-3 flex items-center gap-1.5" data-testid="song-selection-locked-hint">
            <span aria-hidden="true">🔒</span>
            {t('unifiedSetup.songSelectionLocked').replace('{n}', String(config.minPlayers))}
          </p>
        ) : (
          <p className="text-xs text-white/40 mt-3">{t('unifiedSetup.selectMethodHint')}</p>
        )}
      </CardContent>
    </Card>
  );
}

// ===================== READY SUMMARY =====================

export function ReadySummary({
  config, selectedPlayerCount, difficulty, inputMode,
  songSelection, selectedSong, readyToPlay, onReadyToPlay,
  deviceBlockReason, micCount,
}: {
  config: PartyGameConfig;
  selectedPlayerCount: number;
  difficulty: Difficulty;
  inputMode?: InputMode;
  /** Chosen song-selection method */
  songSelection?: SongSelectionOption | null;
  /** Explicitly chosen song (library/vote) — shown when set */
  selectedSong?: import('@/types/game').Song | null;
  /** Whether all preconditions for starting are met */
  readyToPlay?: boolean;
  /** "Ready to Play" start handler — the ONLY start trigger */
  onReadyToPlay?: () => void;
  /** Why devices are not ready yet (Singing Device Assignment) */
  deviceBlockReason?: string | null;
  /** Number of connected microphones (device summary) */
  micCount?: number;
}) {
  const { t } = useTranslation();
  const canStart = selectedPlayerCount >= config.minPlayers;
  const modeLabel = inputMode
    ? t(INPUT_MODE_CONFIG[inputMode].labelKey)
    : t('unifiedSetup.fallbackMicrophones');
  const missingReason = !canStart
    ? t('unifiedSetup.minPlayersRequired').replace('{n}', String(config.minPlayers))
    : !readyToPlay
      ? (deviceBlockReason || t('unifiedSetup.chooseSongFirst'))
      : null;

  const methodLabel = songSelection ? t(SONG_SELECTION_CONFIG[songSelection].labelKey) : null;

  return (
    <Card className={readyToPlay ? `bg-gradient-to-r ${config.color} border-0 mb-6` : 'bg-white/5 border border-white/10 mb-6 opacity-90'} data-testid="party-ready-summary">
      <CardContent className="py-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className={readyToPlay ? 'font-bold text-lg text-white' : 'font-bold text-lg text-white/50'}>
              {readyToPlay ? t('unifiedSetup.readyToPlay') : t('unifiedSetup.playerSelection')}
            </h3>
            {readyToPlay ? (
              <div className="text-sm text-white/80 space-y-0.5 min-w-0">
                <p className="truncate">
                  {methodLabel && <>🎲 {methodLabel} • </>}
                  {selectedSong ? (
                    <span className="font-medium text-white">🎵 {selectedSong.title} — {selectedSong.artist}</span>
                  ) : songSelection === 'medley' ? (
                    <span>{t('unifiedSetup.medleyMixDesc')}</span>
                  ) : (
                    <span>{t('unifiedSetup.randomSongDesc')}</span>
                  )}
                </p>
                <p className="truncate">
                  {selectedPlayerCount} {t('unifiedSetup.playerCountLabel')} • {difficulty} • {modeLabel}
                  {typeof micCount === 'number' && micCount > 0 ? ` • 🎤×${micCount}` : ''}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-sm text-white/30">{missingReason}</p>
                {deviceBlockReason && canStart && (
                  <p className="text-xs text-amber-300/80 flex items-center gap-1.5">
                    <span aria-hidden="true">🎤</span>{deviceBlockReason}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right">
              <div className={readyToPlay ? 'text-3xl font-bold text-white' : 'text-3xl font-bold text-white/30'}>{selectedPlayerCount}</div>
              <div className="text-xs text-white/60">{t('unifiedSetup.playerCountLabel')}</div>
            </div>
            <Button
              id="party-start-btn"
              size="lg"
              onClick={onReadyToPlay}
              disabled={!readyToPlay}
              className={`px-8 py-6 text-lg font-bold focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none ${
                readyToPlay
                  ? 'bg-white text-gray-900 hover:bg-white/90 animate-pulse'
                  : 'bg-white/10 text-white/30 cursor-not-allowed'
              }`}
              data-testid="party-setup-start-button"
            >
              🎤 {t('unifiedSetup.readyToPlayButton')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
