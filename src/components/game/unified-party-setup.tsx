'use client';

import { useEffect, useRef, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Song, PlayerProfile, GameMode } from '@/types/game';
import { usePartySetup } from './unified-party-setup.hook';
import { useTranslation } from '@/lib/i18n/translations';
import { postGameState } from '@/lib/desktop-instance';
import { getYears, getDecades } from '@/lib/game/song-library';
import { GameSidebar, MobileGameHeader, SettingsPanel, PlayerGrid, SongSelectionGrid, SongFilterSection, ReadySummary, SingingDeviceAssignment, SingleMicSelector, MottoPartyBanner } from './unified-party-setup.components';
import { CompanionAssignPanel } from './companion-assign-panel';
import { useAutoFocus } from '@/hooks/use-roving-focus';
import { useCompanionConnections } from '@/hooks/use-companion-connections';
import { useMottoParty } from '@/hooks/use-motto-party';

// Re-export public API (only exports actually consumed by other modules)
export { SongVotingModal } from './unified-party-setup.components';
export { PARTY_GAME_CONFIGS } from './unified-party-setup.config';
export type { GameSetupResult } from './unified-party-setup.types';

// ===================== UNIFIED PARTY SETUP COMPONENT =====================

interface UnifiedPartySetupProps {
  gameMode: GameMode;
  profiles: PlayerProfile[];
  songs: Song[];
  onStartGame: (result: import('./unified-party-setup.types').GameSetupResult) => void;
  onSelectLibrary: (result: import('./unified-party-setup.types').GameSetupResult) => void;
  onVoteMode: (result: import('./unified-party-setup.types').GameSetupResult, _suggestedSongs: Song[]) => void;
  onBack: () => void;
  /** Pre-selected song from library/vote (user returned after picking a song) */
  preSelectedSong?: Song | null;
  /** Which song-selection method produced the pre-selected song ('library' | 'vote') */
  preSelectedMethod?: import('./unified-party-setup.types').SongSelectionOption | null;
  /** Called when the user switches back to a songless method (random/medley) */
  onClearSelectedSong?: () => void;
  /** Called when user wants to pick a different song (go back to library) */
  onChangePreselectedSong?: () => void;
  /** Restored setup form snapshot after returning from library/voting */
  initialDraft?: import('./unified-party-setup.types').PartySetupDraft | null;
  /** Persist the setup form before leaving to library/voting */
  onSaveDraft?: (_draft: import('./unified-party-setup.types').PartySetupDraft) => void;
}

export function UnifiedPartySetup({
  gameMode, profiles, songs, onStartGame, onSelectLibrary, onVoteMode, onBack,
  preSelectedSong, preSelectedMethod, onClearSelectedSong, onChangePreselectedSong,
  initialDraft, onSaveDraft,
}: UnifiedPartySetupProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-focus first interactive element when setup screen appears or gameMode changes
  useAutoFocus(containerRef, gameMode);

  // Also auto-focus on initial mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const timer = setTimeout(() => {
      const btn = container.querySelector<HTMLElement>('button:not([disabled])');
      // preventScroll: autofocus must not yank the viewport — returning
      // from the vote overlay should keep the user's scroll position.
      btn?.focus({ preventScroll: true });
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  // Live companion connection status — needed for Singing Device Assignment
  // (companion players must be connected) and the player grid status dots.
  // R34: `clients` additionally exposes devices WITHOUT a profile claim —
  // they never matched a player before ("not connected" although online);
  // the assign panel lets the host bind them explicitly.
  const { connectedProfileIds, clients: companionClients } = useCompanionConnections(true);

  // Motto-Party (R24): while active, the whole Song Filter section is hidden
  // and replaced by the motto banner; filterSongs (song-library) restricts
  // every song pool to the motto-matching songs.
  const motto = useMottoParty();

  // R34: which CPTM player's assign panel is open (device binding / profile QR)
  const [cptmAssignOpen, setCptmAssignOpen] = useState<string | null>(null);

  const {
    config, activeProfiles, selectedPlayers, settings, setSettings,
    error, difficulty, setDifficulty, togglePlayer, handleSongSelection,
    songSelection, setSongSelection, resolvedSong, setResolvedSong, readyToPlay, handleReadyToPlay,
    inputMode,
    deviceMode, deviceAssignments, setPlayerDevice,
    micAssignments, assignMic, removeMicAssignment,
    savedMics, micCount,
    playersWithoutDevice, deviceBlockReason,
    selectedMicId, selectedMicName, setSelectedMicId, setSelectedMicName,
    tournamentMic1Id, tournamentMic1Name, tournamentMic2Id, tournamentMic2Name, setTournamentMic,
    filterGenre, filterLanguage, filterCombined, filterReleaseYear, filterEra,
    setFilterGenre, setFilterLanguage, setFilterCombined, setFilterReleaseYear, setFilterEra,
    filterSearch, setFilterSearch,
    availableGenres, availableLanguages, filteredSongs,
  } = usePartySetup({
    gameMode, profiles, songs, onStartGame, onSelectLibrary, onVoteMode,
    initialSongSelection: preSelectedMethod ?? null,
    initialSelectedSong: preSelectedSong ?? null,
    onClearSelectedSong,
    initialDraft,
    onSaveDraft,
    connectedProfileIds,
  });

  // Keep the hook's song state in sync when the parent (party store) updates
  // the pre-selected song (e.g. after returning from library or voting).
  useEffect(() => {
    setResolvedSong(preSelectedSong ?? null);
  }, [preSelectedSong, setResolvedSong]);
  useEffect(() => {
    if (preSelectedMethod) setSongSelection(preSelectedMethod);
  }, [preSelectedMethod, setSongSelection]);

  const onSettingChange = (key: string, value: string | number | boolean) =>
    setSettings(prev => ({ ...prev, [key]: value }));

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const availableYears = useMemo(() => getYears(), [songs.length]);
  // Era (decade) options for the era dropdown — derived from the library years
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const availableDecades = useMemo(() => getDecades(), [songs.length]);

  // ── LIVE SETUP PUSH (user request item 7) ──────────────────────────────
  // Push the current setup form to all companions whenever it changes so
  // everyone can follow the selection live. Event-driven (debounced 400ms),
  // NOT polling: only actual changes trigger a POST, which the Socket.IO
  // server broadcasts to connected companions instantly.
  // NOTE: connectedProfileIds is a NEW Set every poll — use a stable string
  // key as dep so the 2s connection poll does not re-trigger the POST.
  const connectedKey = Array.from(connectedProfileIds).sort().join(',');
  useEffect(() => {
    // R39/P6: Der Setup-Push läuft jetzt IMMER solange der Setup-Screen
    // gemountet ist — auch wenn noch nichts ausgewählt ist. Vorher kehrte er
    // bei leerer Auswahl früh zurück: Die Companion-Party-Settings zeigten
    // dann KEINE verfügbaren Mics und erkannten Companion-verbundene Spieler
    // nicht (mics + connectedProfileIds kamen schlicht nie an). Die Debounce-
    // Logik (400 ms, deps nur bei echten Änderungen) verhindert Spam.
    const connectedIds = connectedKey ? connectedKey.split(',') : [];
    const timer = setTimeout(() => {
      // Alias once — replaces the former (preSelectedSong ?? resolvedSong)!
      // non-null assertions in the selectedSong payload below.
      const selectedSongInfo = preSelectedSong ?? resolvedSong;
      const payload = {
        partySetupState: {
          selectedPlayers: selectedPlayers.map(pid => {
            const profile = activeProfiles.find(p => p.id === pid);
            return {
              id: pid,
              name: profile?.name || 'Player',
              color: profile?.color,
              hasAvatar: !!profile?.avatar,
            };
          }),
          deviceAssignments,
          micAssignments,
          mics: savedMics.map(m => ({ id: m.id, name: m.customName || m.deviceName || m.id })),
          selectedMicId: deviceMode === 'shared-mic' ? selectedMicId : null,
          selectedMicName: deviceMode === 'shared-mic' ? selectedMicName : null,
          connectedProfileIds: connectedIds,
          difficulty,
          settings,
          songSelection: songSelection ?? undefined,
          selectedSong: selectedSongInfo
            ? { id: selectedSongInfo.id, title: selectedSongInfo.title, artist: selectedSongInfo.artist }
            : null,
          filterGenre,
          filterLanguage,
          filterReleaseYear,
          filterEra,
          filterCombined,
          filterSearch,
          mottoParty: { enabled: motto.enabled, name: motto.name },
          availableGenres,
          availableLanguages,
          availableYears,
          availableDecades,
        },
      };
      // R43: unified gamestate POST — senderId + 409 single-writer backoff
      // (the pre-R43 bare fetch had no senderId and ignored 409s, which
      // spammed the console every 2 s whenever another window owned the feed).
      postGameState(payload);
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- values read fresh; a dep array listing all would be equivalent
  }, [
    selectedPlayers, deviceAssignments, micAssignments, difficulty, settings,
    songSelection, preSelectedSong, resolvedSong, filterGenre, filterLanguage,
    filterReleaseYear, filterEra, filterCombined, filterSearch, connectedKey, savedMics,
    selectedMicName, deviceMode, motto.enabled, motto.name,
  ]);

  return (
    <div className="flex gap-4" data-focus-container="party-setup">
      <GameSidebar config={config} />

      <div className="flex-1 min-w-0" ref={containerRef}>
        {/* ── A. Header: Back-Button + Title ── */}
        <div className="flex items-center gap-4 mb-6">
          <Button variant="ghost" onClick={onBack} className="text-white/60 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none" data-testid="party-setup-back-button">{t('unifiedSetup.back')}</Button>
          <div>
            <h1 className="text-3xl font-bold">{config.icon} {config.titleKey ? t(config.titleKey) : config.title}</h1>
            <p className="text-white/60">{config.descriptionKey ? t(config.descriptionKey) : config.description}</p>
          </div>
        </div>

        <MobileGameHeader config={config} />

        {error && (
          <div className="bg-red-500/20 border border-red-500/30 rounded-lg p-4 mb-6 text-red-400">{error}</div>
        )}

        {/* ── B. Player Selection ── */}
        <PlayerGrid
          config={config} activeProfiles={activeProfiles}
          selectedPlayers={selectedPlayers} togglePlayer={togglePlayer}
          inputMode={inputMode}
          connectedProfileIds={connectedProfileIds}
          deviceAssignments={deviceAssignments}
        />

        {/* ── D. Singing Device Assignment ── */}
        {/* D1. Shared mic (PTM): single dropdown for the mic that gets passed around */}
        {deviceMode === 'shared-mic' && selectedPlayers.length > 0 && (
          <SingleMicSelector
            selectedMicId={selectedMicId}
            onMicChange={(micId, micName) => {
              setSelectedMicId(micId);
              setSelectedMicName(micName);
            }}
          />
        )}

        {/* D2. Per-player device assignment (exclusive: BR + Medley; flexible: duel modes; tournament-duel: Tournament) */}
        {(deviceMode === 'exclusive' || deviceMode === 'flexible' || deviceMode === 'tournament-duel') && selectedPlayers.length > 0 && (
          <SingingDeviceAssignment
            mode={deviceMode}
            selectedPlayers={selectedPlayers}
            profiles={activeProfiles}
            savedMics={savedMics}
            micAssignments={micAssignments}
            deviceAssignments={deviceAssignments}
            connectedProfileIds={connectedProfileIds}
            clients={companionClients}
            onAssignMic={assignMic}
            onRemoveMic={removeMicAssignment}
            onSetPlayerDevice={setPlayerDevice}
            tournamentMic1Id={tournamentMic1Id}
            tournamentMic1Name={tournamentMic1Name}
            tournamentMic2Id={tournamentMic2Id}
            tournamentMic2Name={tournamentMic2Name}
            onTournamentMicChange={setTournamentMic}
          />
        )}

        {/* D3. CPTM: no Singing Device Assignment section — every player sings
            via Companion App. Show the connection requirement instead.
            R34: not-connected chips now open the assign panel (device list +
            per-player profile QR) so unclaimed phones can be bound. */}
        {deviceMode === 'none' && selectedPlayers.length > 0 && (
          <div className="bg-purple-500/10 border border-purple-500/30 rounded-xl p-4 mb-6">
            <p className="text-sm font-semibold text-purple-300 flex items-center gap-2">
              <span aria-hidden="true">📱</span>
              {t('unifiedSetup.singingDeviceAssignment')} — {t('unifiedSetup.deviceCompanion')}
            </p>
            <p className="text-xs text-white/50 mt-1">{t('unifiedSetup.deviceNeedAllCompanion')}</p>
            {playersWithoutDevice.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-3">
                {playersWithoutDevice.map(pid => {
                  const profile = activeProfiles.find(p => p.id === pid);
                  if (!profile) return null;
                  const open = cptmAssignOpen === pid;
                  return (
                    <span
                      key={pid}
                      className={`flex items-center gap-1.5 text-xs rounded-full px-2.5 py-1 border ${
                        open
                          ? 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30'
                          : 'text-amber-300 bg-amber-500/10 border-amber-500/30'
                      }`}
                    >
                      <span aria-hidden="true">⚠</span>
                      {profile.name} — {t('unifiedSetup.deviceNotConnected')}
                      <button
                        type="button"
                        onClick={() => setCptmAssignOpen(prev => prev === pid ? null : pid)}
                        aria-expanded={open}
                        className="ml-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 px-2 py-0.5 text-[10px] font-semibold hover:bg-cyan-500/30 transition-colors"
                        data-testid={`cptm-connect-${profile.name}`}
                      >
                        🔗 {t('unifiedSetup.deviceConnect')}
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            {cptmAssignOpen && (() => {
              const target = activeProfiles.find(p => p.id === cptmAssignOpen);
              if (!target) return null;
              return (
                <div className="mt-3">
                  <CompanionAssignPanel playerProfile={target} clients={companionClients} />
                </div>
              );
            })()}
          </div>
        )}

        {/* ── E. Game Settings ── */}
        <SettingsPanel
          config={config} settings={settings} difficulty={difficulty}
          onSettingChange={onSettingChange} onDifficultyChange={setDifficulty}
        />

        {/* ── F. Song Filter ── */}
        {/* While the Motto-Party is active (R24) every search field and filter
            is hidden and replaced by the motto banner — the song pool is
            restricted to the motto-matching songs via filterSongs(). */}
        {motto.enabled ? (
          <MottoPartyBanner
            name={motto.name}
            matchingSongs={filteredSongs.length}
            totalSongs={songs.length}
          />
        ) : (
          <SongFilterSection
            filterGenre={filterGenre}
            filterLanguage={filterLanguage}
            filterCombined={filterCombined}
            availableGenres={availableGenres}
            availableLanguages={availableLanguages}
            totalSongs={songs.length}
            filteredSongs={filteredSongs.length}
            onFilterGenreChange={setFilterGenre}
            onFilterLanguageChange={setFilterLanguage}
            onFilterCombinedChange={setFilterCombined}
            filterReleaseYear={filterReleaseYear}
            availableYears={availableYears}
            onFilterReleaseYearChange={setFilterReleaseYear}
            filterEra={filterEra}
            availableDecades={availableDecades}
            onFilterEraChange={setFilterEra}
            filterSearch={filterSearch}
            onFilterSearchChange={setFilterSearch}
          />
        )}

        {/* ── G. Song Selection ── */}
        {/* Pre-selected Library/Vote Song Banner (display-only — the "Ready to Play" button below starts the game) */}
        {preSelectedSong && (
          <div className="bg-gradient-to-r from-green-500/20 to-emerald-500/20 border border-green-500/30 rounded-xl p-4 mb-6">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-lg bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-3xl shrink-0">
                🎵
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs text-green-400 font-medium uppercase tracking-wider">{t('unifiedSetup.songSelected')}</p>
                <h3 className="text-white font-bold text-lg truncate">{preSelectedSong.title}</h3>
                <p className="text-white/60 text-sm truncate">{preSelectedSong.artist}</p>
              </div>
              <div className="flex gap-2 shrink-0">
                {onChangePreselectedSong && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onChangePreselectedSong}
                    className="border-white/20 text-white/80 hover:bg-white/10"
                    data-testid="party-setup-change-song-button"
                  >
                    {t('unifiedSetup.change')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        <SongSelectionGrid
          config={config} selectedPlayerCount={selectedPlayers.length}
          onSongSelection={handleSongSelection}
          selectedOption={songSelection ?? null}
        />

        {/* ── H. Ready to Play ── */}
        <ReadySummary
          config={config} selectedPlayerCount={selectedPlayers.length}
          difficulty={difficulty} inputMode={inputMode}
          songSelection={songSelection ?? null}
          selectedSong={preSelectedSong ?? resolvedSong ?? null}
          readyToPlay={readyToPlay}
          onReadyToPlay={handleReadyToPlay}
          deviceBlockReason={deviceBlockReason}
          micCount={micCount}
        />
      </div>
    </div>
  );
}
