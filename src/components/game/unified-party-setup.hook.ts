import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Song, PlayerProfile, PLAYER_COLORS, Difficulty, GameMode } from '@/types/game';
import { PARTY_GAME_CONFIGS } from './unified-party-setup.config';
import type { SongSelectionOption, SelectedPlayer, GameSetupResult, InputMode, GameModeSettingsMap, PartySetupDraft, PlayerDeviceChoice } from './unified-party-setup.types';
import { getGenres, getLanguages, filterSongs } from '@/lib/game/song-library';
import { useGameStore } from '@/lib/game/store';
import { StorageKeys, setItem, removeItem, setJson, getJson, getJsonOptional, getString } from '@/lib/storage';
import { isMicIdConnected } from '@/lib/audio/mic-device-resolver';
import { useSavedMicsLiveSync } from '@/hooks/use-saved-mics-live-sync';
// 3.1-Fix: der Hook nutzte das STANDALONE t() (Default-Sprache EN) —
// Fehler- und Block-Grund-Texte blieben dadurch immer Englisch, obwohl
// deutsche Übersetzungen existierten (wirkt wie hartkodiertes Englisch).
// Die reaktive useTranslation-t() folgt dagegen der App-Sprache.
import { useTranslation } from '@/lib/i18n/translations';

/** Saved mic entry shape from MULTI_MIC_CONFIG */
interface SavedMic {
  id: string;
  deviceId?: string;
  customName?: string;
  deviceName?: string;
  config?: { stereoSplitMode?: boolean; stereoChannel?: string };
}

/** Read the saved mic list from localStorage (synchronous — used for validation). */
function loadSavedMics(): SavedMic[] {
  try {
    const parsed = getJsonOptional<{ assignedMics?: SavedMic[] }>(StorageKeys.MULTI_MIC_CONFIG);
    return parsed?.assignedMics ?? [];
  } catch {
    return [];
  }
}

interface UsePartySetupArgs {
  gameMode: GameMode;
  profiles: PlayerProfile[];
  songs: Song[];
  onStartGame: (_result: GameSetupResult) => void;
  onSelectLibrary: (_result: GameSetupResult) => void;
  onVoteMode: (_result: GameSetupResult, _suggestedSongs: Song[]) => void;
  /** Song-selection method restored after returning from library/voting (party store) */
  initialSongSelection?: SongSelectionOption | null;
  /** Explicitly selected song (library pick / vote winner) restored after navigation */
  initialSelectedSong?: Song | null;
  /** Called when the user switches back to a songless method (random/medley) so the parent can clear the pre-selected song */
  onClearSelectedSong?: () => void;
  /** Restored setup form snapshot (players/settings/filters) after returning from library/voting */
  initialDraft?: PartySetupDraft | null;
  /** Persist the setup form before leaving to library/voting so it can be restored */
  onSaveDraft?: (_draft: PartySetupDraft) => void;
  /** Profile ids with a connected companion device (live status, for device validation) */
  connectedProfileIds?: Set<string>;
}

export function usePartySetup({
  gameMode,
  profiles,
  songs,
  onStartGame,
  onSelectLibrary,
  onVoteMode,
  initialSongSelection = null,
  initialSelectedSong = null,
  onClearSelectedSong,
  initialDraft = null,
  onSaveDraft,
  connectedProfileIds,
}: UsePartySetupArgs) {
  const config = PARTY_GAME_CONFIGS[gameMode] || PARTY_GAME_CONFIGS['pass-the-mic'];
  const { t } = useTranslation();
  const deviceMode = config.deviceAssignmentMode
    ?? (config.sharedMic ? 'shared-mic' : config.forceInputMode === 'companion' ? 'none' : 'flexible');

  const activeProfiles = useMemo(() => profiles.filter(p => p.isActive !== false), [profiles]);

  // NOTE: Settings use Record<string, any> to accommodate dynamic game-mode configs
  // whose keys and value types vary at runtime. This trades compile-time type safety
  // for flexibility; individual consumers should validate specific settings as needed.
  const initialSettings = useMemo(() => {
    const s: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    config.settings.forEach(setting => { s[setting.key] = setting.defaultValue; });
    return s;
  }, [config]);

  const [selectedPlayers, setSelectedPlayers] = useState<string[]>(initialDraft?.selectedPlayers ?? []);
  const [settings, setSettings] = useState<Record<string, any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
    initialDraft ? { ...initialSettings, ...initialDraft.settings } : initialSettings
  );
  const [error, setError] = useState<string | null>(null);
  const storeDifficulty = useGameStore((state) => state.gameState.difficulty);
  const [difficulty, setDifficulty] = useState<Difficulty>(initialDraft?.difficulty ?? storeDifficulty ?? 'medium');

  // ── Input Mode (legacy — derived for the result; the selector UI is removed) ──
  const [inputMode, setInputMode] = useState<InputMode>(
    initialDraft?.inputMode ?? (config.forceInputMode || (config.supportsCompanionApp ? 'mixed' : 'microphone'))
  );

  // ── Saved mic list (synchronous read; re-read on mount) ──
  const [savedMics, setSavedMics] = useState<SavedMic[]>(() => loadSavedMics());
  // React-Compiler (set-state-in-effect): Re-Read nach dem Mount in einem
  // Microtask (fängt Änderungen aus anderen Tabs auf); der Updater bleibt
  // konvergent (identische Liste → prev).
  useEffect(() => {
    void Promise.resolve().then(() => {
      setSavedMics(prev => {
        const mics = loadSavedMics();
        if (prev.length === mics.length && prev.every((m, i) => m.id === mics[i]?.id)) return prev;
        return mics;
      });
    });
  }, []);
  const micCount = savedMics.length;

  // ── Per-player device choice (profileId → 'mic' | 'companion') ──
  const [deviceAssignments, setDeviceAssignments] = useState<Record<string, PlayerDeviceChoice>>(
    () => initialDraft?.deviceAssignments ?? (getJson<Record<string, PlayerDeviceChoice>>(StorageKeys.PLAYER_DEVICE_PREFERENCES, {}) || {})
  );

  // ── Mic-to-Player assignment (micId → profileId) — used for exclusive modes
  //    and the single-mic case of flexible modes ──
  const [micAssignments, setMicAssignments] = useState<Record<string, string>>(() => {
    return getJson<Record<string, string>>(StorageKeys.PLAYER_MIC_PREFERENCES, {}) || {};
  });

  // ── Shared single mic (for modes like pass-the-mic) ──
  const [selectedMicId, setSelectedMicId] = useState<string | null>(() => {
    return initialDraft?.selectedMicId ?? getString(StorageKeys.PTM_SHARED_MIC_ID) ?? null;
  });
  const [selectedMicName, setSelectedMicName] = useState<string | null>(() => {
    return initialDraft?.selectedMicName ?? getString(StorageKeys.PTM_SHARED_MIC_NAME) ?? null;
  });

  // ── Tournament Mode: the TWO shared microphones (user spec) ──
  // Duels only ever need two simultaneous singers — both mics are usable by
  // ALL players. Companion-chosen players always sing via their phone.
  const [tournamentMic1Id, setTournamentMic1Id] = useState<string | null>(() => {
    return initialDraft?.tournamentMic1Id ?? getString(StorageKeys.TOURNAMENT_MIC_1_ID) ?? null;
  });
  const [tournamentMic1Name, setTournamentMic1Name] = useState<string | null>(() => {
    return initialDraft?.tournamentMic1Name ?? getString(StorageKeys.TOURNAMENT_MIC_1_NAME) ?? null;
  });
  const [tournamentMic2Id, setTournamentMic2Id] = useState<string | null>(() => {
    return initialDraft?.tournamentMic2Id ?? getString(StorageKeys.TOURNAMENT_MIC_2_ID) ?? null;
  });
  const [tournamentMic2Name, setTournamentMic2Name] = useState<string | null>(() => {
    return initialDraft?.tournamentMic2Name ?? getString(StorageKeys.TOURNAMENT_MIC_2_NAME) ?? null;
  });
  /** Select a tournament mic slot (index 1 or 2). Same-mic-exclusivity: the
   *  other slot is cleared when it held the same mic. */
  const setTournamentMic = useCallback((slot: 1 | 2, micId: string | null, micName: string | null) => {
    if (slot === 1) {
      setTournamentMic1Id(micId);
      setTournamentMic1Name(micName);
      if (micId && micId === tournamentMic2Id) {
        setTournamentMic2Id(null);
        setTournamentMic2Name(null);
      }
    } else {
      setTournamentMic2Id(micId);
      setTournamentMic2Name(micName);
      if (micId && micId === tournamentMic1Id) {
        setTournamentMic1Id(null);
        setTournamentMic1Name(null);
      }
    }
  }, [tournamentMic1Id, tournamentMic2Id]);

  // Persist tournament mics to localStorage
  useEffect(() => {
    try {
      if (tournamentMic1Id) setItem(StorageKeys.TOURNAMENT_MIC_1_ID, tournamentMic1Id);
      else removeItem(StorageKeys.TOURNAMENT_MIC_1_ID);
      if (tournamentMic1Name) setItem(StorageKeys.TOURNAMENT_MIC_1_NAME, tournamentMic1Name);
      else removeItem(StorageKeys.TOURNAMENT_MIC_1_NAME);
      if (tournamentMic2Id) setItem(StorageKeys.TOURNAMENT_MIC_2_ID, tournamentMic2Id);
      else removeItem(StorageKeys.TOURNAMENT_MIC_2_ID);
      if (tournamentMic2Name) setItem(StorageKeys.TOURNAMENT_MIC_2_NAME, tournamentMic2Name);
      else removeItem(StorageKeys.TOURNAMENT_MIC_2_NAME);
    } catch { /* ignore */ }
  }, [tournamentMic1Id, tournamentMic1Name, tournamentMic2Id, tournamentMic2Name]);

  // Persist shared mic selection to localStorage
  useEffect(() => {
    try {
      if (selectedMicId) setItem(StorageKeys.PTM_SHARED_MIC_ID, selectedMicId);
      else removeItem(StorageKeys.PTM_SHARED_MIC_ID);
      if (selectedMicName) setItem(StorageKeys.PTM_SHARED_MIC_NAME, selectedMicName);
      else removeItem(StorageKeys.PTM_SHARED_MIC_NAME);
    } catch { /* ignore */ }
  }, [selectedMicId, selectedMicName]);

  // ── Liveness re-validation of the persisted shared-mic choice ──
  // PTM_SHARED_MIC_ID can go stale: unplugging / re-plugging a mic usually
  // yields a NEW browser deviceId, so the saved internal id no longer points
  // at a connected device. Instead of restoring (and rendering) a dead
  // placeholder selection that would silently sing on the default mic,
  // validate the restored choice once on mount and clear it when the device
  // is gone. Fresh in-session choices (initialDraft) are trusted as-is.
  useEffect(() => {
    if (!selectedMicId || initialDraft?.selectedMicId) return;
    let cancelled = false;
    isMicIdConnected(selectedMicId).then(connected => {
      if (cancelled || connected) return;
      // Stale: clear the restored choice (the persist effect above removes
      // the localStorage keys; the explicit removals are belt-and-braces).
      setSelectedMicId(null);
      setSelectedMicName(null);
      removeItem(StorageKeys.PTM_SHARED_MIC_ID);
      removeItem(StorageKeys.PTM_SHARED_MIC_NAME);
      // The liveness check pruned the dead entry from MULTI_MIC_CONFIG —
      // re-sync the saved-mic list so the dropdown stops offering it.
      setSavedMics(loadSavedMics());
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot mount validation of the restored value (state setters + loaders are stable)
  }, []);

  // ── R41/P10: Live-Sync der gespeicherten Mic-Liste ──
  // MULTI_MIC_CONFIG behielt Einträge für abgezogene/ne gesteckte Hardware
  // (neue deviceId) dauerhaft — die Dropdowns (Shared-Mic + Singing Device
  // Assignment) boten tote Devices an. Beim Mount + auf jeden devicechange
  // wird die Config gegen die Live-Hardware geprüft, veraltete Einträge
  // entfernt (mic-device-resolver) und die Liste neu gelesen. Verschwindet
  // dabei der gewählte Shared-Mic (PTM), wird die Auswahl zurückgesetzt
  // (gleiche Behandlung wie die Mount-Validierung oben).
  useSavedMicsLiveSync(useCallback(() => {
    const mics = loadSavedMics();
    setSavedMics(prev => {
      if (prev.length === mics.length && prev.every((m, i) => m.id === mics[i]?.id)) return prev;
      return mics;
    });
    if (selectedMicId && !mics.some(m => m.id === selectedMicId)) {
      setSelectedMicId(null);
      setSelectedMicName(null);
      removeItem(StorageKeys.PTM_SHARED_MIC_ID);
      removeItem(StorageKeys.PTM_SHARED_MIC_NAME);
    }

  }, [selectedMicId]));

  // ── Song selection state ──
  // The chosen song-selection method ('random' | 'library' | 'vote' | 'medley').
  // Picking a method NEVER starts the game — the explicit "Ready to Play"
  // button (handleReadyToPlay) is the only start trigger.
  // 3.4 (user request): for the TOURNAMENT, 'vote' means per-match song
  // voting (settings.songSelectionMode) — a restored draft with vote mode
  // pre-selects the Abstimmung button.
  const [songSelection, setSongSelection] = useState<SongSelectionOption | null>(
    initialSongSelection ?? (
      gameMode === 'tournament' && (initialDraft?.settings as { songSelectionMode?: 'random' | 'vote' } | undefined)?.songSelectionMode === 'vote'
        ? 'vote'
        : null
    )
  );
  // Explicitly chosen song (library pick / vote winner) — null for random/medley.
  const [resolvedSong, setResolvedSong] = useState<Song | null>(initialSelectedSong);

  // ── Song filter state ──
  const [filterGenre, setFilterGenre] = useState(initialDraft?.filterGenre ?? 'all');
  const [filterLanguage, setFilterLanguage] = useState(initialDraft?.filterLanguage ?? 'all');
  const [filterCombined, setFilterCombined] = useState(initialDraft?.filterCombined ?? true);
  const [filterReleaseYear, setFilterReleaseYear] = useState(initialDraft?.filterReleaseYear ?? 'all');
  // Era/decade filter (decade start year, e.g. '1980') — for themed parties
  const [filterEra, setFilterEra] = useState(initialDraft?.filterEra ?? 'all');
  // Free-text filter (artist/title, fuzzy-matched — e.g. "ABBA") — narrows
  // the song pool for random/vote/medley picks
  const [filterSearch, setFilterSearch] = useState(initialDraft?.filterSearch ?? '');

  // eslint-disable-next-line react-hooks/exhaustive-deps -- songs.length is a proxy for songs identity change; songs itself would cause infinite loop
  const availableGenres = useMemo(() => getGenres(), [songs.length]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- songs.length is a proxy for songs identity change
  const availableLanguages = useMemo(() => getLanguages(), [songs.length]);

  const filteredSongs = useMemo(() => {
    return filterSongs(songs, filterGenre, filterLanguage, filterCombined, filterReleaseYear, filterEra, filterSearch);
  }, [songs, filterGenre, filterLanguage, filterCombined, filterReleaseYear, filterEra, filterSearch]);

  // Sync difficulty from global store — adjust-during-render mit Sentinel-
  // Startwert (undefined): feuert wie der frühere Mount-Effect auch beim
  // ersten Render, danach nur bei echten Wertänderungen. Kein synchrones
  // setState im Effect-Body (react-hooks/set-state-in-effect).
  const [prevStoreDifficulty, setPrevStoreDifficulty] = useState<Difficulty | null | undefined>(undefined);
  if (storeDifficulty !== prevStoreDifficulty) {
    setPrevStoreDifficulty(storeDifficulty);
    if (storeDifficulty) setDifficulty(storeDifficulty);
  }

  // Persist mic assignments to localStorage
  const persistMicAssignments = useCallback((assignments: Record<string, string>) => {
    try {
      setJson(StorageKeys.PLAYER_MIC_PREFERENCES, assignments);
    } catch { /* ignore */ }
  }, []);

  const persistDeviceAssignments = useCallback((assignments: Record<string, PlayerDeviceChoice>) => {
    try {
      setJson(StorageKeys.PLAYER_DEVICE_PREFERENCES, assignments);
    } catch { /* ignore */ }
  }, []);

  /** Default device choice for a newly selected player (mode-dependent). */
  const defaultDeviceFor = useCallback((playerId: string, currentPlayers: string[]): PlayerDeviceChoice => {
    if (deviceMode === 'none') return 'companion';
    if (deviceMode === 'shared-mic') return 'mic'; // irrelevant — shared mic, no per-player choice
    if (deviceMode === 'flexible') {
      if (micCount >= 2) return 'mic';
      if (micCount === 1) {
        // Only ONE player can hold the single mic — first selected player defaults to mic.
        const firstPlayer = currentPlayers[0];
        return firstPlayer === playerId ? 'mic' : 'companion';
      }
      return 'companion';
    }
    // exclusive: prefer mic when a saved preference exists, otherwise mic when available
    return 'mic';
  }, [deviceMode, micCount]);

  const togglePlayer = useCallback((playerId: string) => {
    setSelectedPlayers(prev => {
      if (prev.includes(playerId)) {
        // Remove device + mic assignments when deselecting
        setDeviceAssignments(prevDev => {
          const updated = { ...prevDev };
          delete updated[playerId];
          persistDeviceAssignments(updated);
          return updated;
        });
        setMicAssignments(prevMic => {
          const updated = { ...prevMic };
          for (const [mic, pid] of Object.entries(updated)) {
            if (pid === playerId) delete updated[mic];
          }
          persistMicAssignments(updated);
          return updated;
        });
        return prev.filter(id => id !== playerId);
      }
      if (prev.length >= config.maxPlayers) {
        setError(t('unifiedSetup.errorMaxPlayers').replace('{n}', String(config.maxPlayers)));
        return prev;
      }
      setError(null);
      // Auto-restore this player's last mic assignment from localStorage
      // (only if the mic still exists in saved mic configs)
      try {
        const preferences = getJsonOptional<Record<string, string>>(StorageKeys.PLAYER_MIC_PREFERENCES);
        if (preferences && deviceMode === 'exclusive') {
          const preferredMicId = preferences[playerId];
          if (preferredMicId && loadSavedMics().some(m => m.id === preferredMicId)) {
            setMicAssignments(prevMic => {
              const updated = { ...prevMic };
              // Don't steal the mic from another SELECTED player — but a
              // remembered assignment held by a player who is NOT part of
              // this game is stale and gets reclaimed (user report).
              const holder = updated[preferredMicId];
              if (!holder || !prev.includes(holder) || holder === playerId) {
                updated[preferredMicId] = playerId;
                persistMicAssignments(updated);
              }
              return updated;
            });
          }
        }
      } catch { /* ignore */ }
      // Set a default device choice
      setDeviceAssignments(prevDev => {
        const updated = { ...prevDev, [playerId]: defaultDeviceFor(playerId, prev) };
        persistDeviceAssignments(updated);
        return updated;
      });
      return [...prev, playerId];
    });
  }, [config.maxPlayers, persistMicAssignments, persistDeviceAssignments, deviceMode, defaultDeviceFor, t]);

  /** Switch a player's singing device between 'mic' and 'companion'. */
  const setPlayerDevice = useCallback((playerId: string, choice: PlayerDeviceChoice) => {
    setDeviceAssignments(prev => {
      const updated = { ...prev, [playerId]: choice };
      persistDeviceAssignments(updated);
      return updated;
    });
    if (choice === 'companion') {
      // Free the mic this player held (if any)
      setMicAssignments(prev => {
        const held = Object.entries(prev).find(([, pid]) => pid === playerId);
        if (!held) return prev;
        const updated = { ...prev };
        delete updated[held[0]];
        persistMicAssignments(updated);
        return updated;
      });
    }
    // Switching to 'mic' does NOT auto-assign a concrete mic — the user
    // picks one in the dropdown (exclusive/single-mic modes) or sings on a
    // shared/auto mic (flexible with ≥2 mics).
  }, [persistDeviceAssignments, persistMicAssignments]);

  // Assign a mic to a player (persists to localStorage)
  const assignMic = useCallback((micId: string, playerId: string) => {
    setMicAssignments(prev => {
      const updated = { ...prev };
      // Remove any existing assignment for this mic (from a different player)
      for (const [m, _p] of Object.entries(updated)) {
        if (m === micId) delete updated[m];
      }
      // Remove any existing mic assignment for this player (player switches mic)
      for (const [m, p] of Object.entries(updated)) {
        if (p === playerId) delete updated[m];
      }
      updated[micId] = playerId;
      persistMicAssignments(updated);
      return updated;
    });
    // Choosing a mic makes the player a mic player
    setDeviceAssignments(prev => {
      if (prev[playerId] === 'mic') return prev;
      const updated: Record<string, PlayerDeviceChoice> = { ...prev, [playerId]: 'mic' };
      persistDeviceAssignments(updated);
      return updated;
    });
  }, [persistMicAssignments, persistDeviceAssignments]);

  // Remove a mic assignment (persists to localStorage)
  const removeMicAssignment = useCallback((micId: string) => {
    setMicAssignments(prev => {
      const updated = { ...prev };
      delete updated[micId];
      persistMicAssignments(updated);
      return updated;
    });
  }, [persistMicAssignments]);

  // ── Device validation ──────────────────────────────────────────────────
  // A player "has a device" when:
  //   exclusive:  a concrete mic is assigned OR the companion is connected
  //   flexible:   mic choice valid (≥2 mics → auto mic, 1 mic → holds it)
  //               OR companion choice AND connected
  //   shared-mic: (single dropdown — validated separately: selectedMicId)
  //   none:       companion connected (CPTM)
  const playerHasDevice = useCallback((playerId: string): boolean => {
    const choice = deviceAssignments[playerId];
    const connected = !!connectedProfileIds?.has(playerId);
    switch (deviceMode) {
      case 'none':
        return connected;
      case 'shared-mic':
        return true; // validated via selectedMicId below
      case 'exclusive': {
        if (choice === 'mic') {
          return Object.entries(micAssignments).some(([micId, pid]) => pid === playerId && !!savedMics.find(m => m.id === micId));
        }
        return connected;
      }
      case 'flexible': {
        if (choice === 'mic') {
          if (micCount >= 2) return true; // no fixed mic needed
          if (micCount === 1) {
            const singleMicId = savedMics[0]?.id;
            return !!singleMicId && micAssignments[singleMicId] === playerId;
          }
          return false; // no mics at all
        }
        return connected;
      }
      case 'tournament-duel': {
        // Companion-chosen players ALWAYS sing via their companion (must be
        // connected). Mic-chosen players share the two tournament mics —
        // whether enough micks are DEFINED is validated in devicesReady.
        if (choice === 'companion') return connected;
        return !!(tournamentMic1Id || tournamentMic2Id);
      }
      default:
        return true;
    }
  }, [deviceMode, deviceAssignments, micAssignments, savedMics, micCount, connectedProfileIds, tournamentMic1Id, tournamentMic2Id]);

  const allPlayersHaveDevices = selectedPlayers.length > 0 && selectedPlayers.every(pid => playerHasDevice(pid));
  const playersWithoutDevice = useMemo(
    () => selectedPlayers.filter(pid => !playerHasDevice(pid)),
    [selectedPlayers, playerHasDevice]
  );

  // ── Ready-to-Play validation (players + song + devices) ──
  const songReady =
    songSelection === 'random' ||
    songSelection === 'medley' ||
    // 3.4: Turnier-Abstimmung = pro Match Voten (kein fester Song im Setup)
    (gameMode === 'tournament' && songSelection === 'vote') ||
    ((songSelection === 'library' || songSelection === 'vote') && !!resolvedSong);

  const devicesReady = (() => {
    switch (deviceMode) {
      case 'shared-mic':
        return !!selectedMicId;
      case 'tournament-duel': {
        // Every companion-chosen player must be connected (checked via
        // allPlayersHaveDevices). Mic supply: 0 mic players → no mic needed;
        // ≥1 → at least one mic; ≥2 mic players can face each other in a
        // duel → BOTH mics must be defined.
        if (!allPlayersHaveDevices) return false;
        const micPlayerCount = selectedPlayers.filter(pid => deviceAssignments[pid] !== 'companion').length;
        if (micPlayerCount === 0) return true;
        if (micPlayerCount === 1) return !!(tournamentMic1Id || tournamentMic2Id);
        return !!(tournamentMic1Id && tournamentMic2Id);
      }
      case 'none':
      case 'exclusive':
      case 'flexible':
        return selectedPlayers.length > 0 && allPlayersHaveDevices;
      default:
        return true;
    }
  })();

  const readyToPlay =
    selectedPlayers.length >= config.minPlayers &&
    songReady &&
    devicesReady;

  /** Human-readable reason why the game cannot start yet (for ReadySummary). */
  const deviceBlockReason = useMemo<string | null>(() => {
    if (selectedPlayers.length === 0) return null;
    if (devicesReady) return null;
    switch (deviceMode) {
      case 'shared-mic':
        return t('unifiedSetup.deviceNeedSharedMic');
      case 'none':
        return t('unifiedSetup.deviceNeedAllCompanion');
      case 'exclusive':
        return t('unifiedSetup.deviceNeedExclusive').replace('{n}', String(playersWithoutDevice.length));
      case 'flexible':
        if (micCount === 0 && config.supportsCompanionApp) return t('unifiedSetup.deviceNoMicsHint');
        if (micCount === 1) return t('unifiedSetup.deviceSingleMicHint');
        return t('unifiedSetup.deviceNeedFlexible').replace('{n}', String(playersWithoutDevice.length));
      case 'tournament-duel': {
        const micPlayerCount = selectedPlayers.filter(pid => deviceAssignments[pid] !== 'companion').length;
        if (micPlayerCount >= 2 && !(tournamentMic1Id && tournamentMic2Id)) {
          return t('unifiedSetup.deviceNeedTournamentTwoMics');
        }
        if (micPlayerCount >= 1 && !(tournamentMic1Id || tournamentMic2Id)) {
          return t('unifiedSetup.deviceNeedTournamentOneMic');
        }
        return t('unifiedSetup.deviceNeedFlexible').replace('{n}', String(playersWithoutDevice.length));
      }
      default:
        return null;
    }
  }, [devicesReady, deviceMode, playersWithoutDevice.length, micCount, config.supportsCompanionApp, selectedPlayers, deviceAssignments, tournamentMic1Id, tournamentMic2Id, t]);

  const createPlayers = useCallback((): SelectedPlayer[] => {
    // Shared mic mode: all players use the same mic
    if (config.sharedMic && selectedMicId) {
      return selectedPlayers.map((id, index) => {
        const profile = profiles.find(p => p.id === id);
        // Resolve stereo channel from saved mic config
        const sharedMicEntry = savedMics.find(m => m.id === selectedMicId);
        const sharedStereoChannel = sharedMicEntry?.config?.stereoSplitMode
          ? (sharedMicEntry.config.stereoChannel === 'right' ? 1 : 0)
          : undefined;
        return {
          id,
          name: profile?.name || 'Unknown',
          avatar: profile?.avatar,
          color: profile?.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
          playerType: 'microphone' as const,
          micId: selectedMicId,
          micName: selectedMicName || undefined,
          stereoChannel: sharedStereoChannel,
        };
      });
    }

    if (deviceMode === 'none') {
      // CPTM: all players are companion players
      return selectedPlayers.map((id, index) => {
        const profile = profiles.find(p => p.id === id);
        return {
          id,
          name: profile?.name || 'Unknown',
          avatar: profile?.avatar,
          color: profile?.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
          playerType: 'companion' as const,
        };
      });
    }

    // Tournament: playerType from the per-player Mic|Companion choice; mic
    // players alternate between the two shared mics (display — the
    // AUTHORITATIVE per-duel assignment happens in launchTournamentMatch).
    if (deviceMode === 'tournament-duel') {
      const tournamentMics: Array<{ id: string; name?: string }> = [];
      if (tournamentMic1Id) tournamentMics.push({ id: tournamentMic1Id, name: tournamentMic1Name ?? undefined });
      if (tournamentMic2Id) tournamentMics.push({ id: tournamentMic2Id, name: tournamentMic2Name ?? undefined });
      let micCursor = 0;
      return selectedPlayers.map((id, index) => {
        const profile = profiles.find(p => p.id === id);
        const choice = deviceAssignments[id] === 'companion' ? 'companion' as const : 'microphone' as const;
        const mic = choice === 'microphone' ? (tournamentMics[micCursor++ % tournamentMics.length] ?? null) : null;
        const micEntry = mic ? savedMics.find(m => m.id === mic.id) : undefined;
        const stereoChannel = micEntry?.config?.stereoSplitMode
          ? (micEntry.config.stereoChannel === 'right' ? 1 : 0)
          : undefined;
        return {
          id,
          name: profile?.name || 'Unknown',
          avatar: profile?.avatar,
          color: profile?.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
          playerType: choice,
          micId: mic?.id,
          micName: mic?.name,
          stereoChannel,
          isConnected: choice === 'companion' ? !!connectedProfileIds?.has(id) : undefined,
        };
      });
    }

    // exclusive / flexible: player type comes from the per-player device choice
    // Item 8.2: auto-assignment must never hand out a mic that is already
    // explicitly assigned to another player — otherwise two players share one
    // device while a configured mic stays unused (looks like "only 3 mics
    // accepted" with 4 mics connected). Track used mic ids and pick the first
    // FREE configured mic for auto-assigned players.
    // User report ("geblockte Mics"): only mics held by SELECTED, mic-singing
    // players count as used — remembered choices of players who are NOT in
    // this game (or sing via companion) must not block auto-assignment.
    const usedMicIds = new Set(
      Object.entries(micAssignments)
        .filter(([, pid]) =>
          selectedPlayers.includes(pid) &&
          deviceAssignments[pid] !== 'companion')
        .map(([micId]) => micId),
    );

    return selectedPlayers.map((id, index) => {
      const profile = profiles.find(p => p.id === id);
      const choice = deviceAssignments[id] === 'companion' ? 'companion' as const : 'microphone' as const;

      // Explicit mic assignment for this player
      const micEntry = Object.entries(micAssignments).find(([, pid]) => pid === id);
      const assignedMic = micEntry ? savedMics.find(m => m.id === micEntry[0]) : null;

      // Auto-assign mic from saved configs for mic players without explicit
      // assignment — first mic that is not taken by an explicit assignment.
      const autoMic = choice === 'microphone' && !assignedMic
        ? savedMics.find(m => !usedMicIds.has(m.id)) ?? null
        : null;
      if (autoMic) usedMicIds.add(autoMic.id);

      // Resolve stereo channel from saved mic config
      const micSource = assignedMic || autoMic;
      const stereoChannel = micSource?.config?.stereoSplitMode
        ? (micSource.config.stereoChannel === 'right' ? 1 : 0)
        : undefined;
      return {
        id,
        name: profile?.name || 'Unknown',
        avatar: profile?.avatar,
        color: profile?.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
        playerType: choice,
        micId: assignedMic?.id || autoMic?.id,
        micName: assignedMic?.customName || assignedMic?.deviceName || autoMic?.customName,
        stereoChannel,
        isConnected: choice === 'companion' ? !!connectedProfileIds?.has(id) : undefined,
      };
    });
  }, [selectedPlayers, profiles, deviceAssignments, micAssignments, config.sharedMic, selectedMicId, selectedMicName, savedMics, deviceMode, connectedProfileIds, tournamentMic1Id, tournamentMic1Name, tournamentMic2Id, tournamentMic2Name]);

  /** Derived input mode for the legacy GameSetupResult field. */
  const derivedInputMode: InputMode = useMemo(() => {
    if (deviceMode === 'none') return 'companion';
    if (deviceMode === 'shared-mic') return 'microphone';
    const micPlayers = selectedPlayers.filter(id => deviceAssignments[id] !== 'companion').length;
    if (micPlayers === 0) return 'companion';
    if (micPlayers === selectedPlayers.length) return 'microphone';
    return 'mixed';
  }, [deviceMode, deviceAssignments, selectedPlayers]);
  // Keep the legacy state in sync so external consumers reading inputMode stay correct
  // Adjust-during-render mit Sentinel-Startwert (null) — feuert beim Mount
  // und bei jeder Änderung von derivedInputMode, exakt wie der frühere
  // Effect, nur ohne synchrones setState im Effect-Body.
  const [prevDerivedInputMode, setPrevDerivedInputMode] = useState<InputMode | null>(null);
  if (derivedInputMode !== prevDerivedInputMode) {
    setPrevDerivedInputMode(derivedInputMode);
    setInputMode(derivedInputMode);
  }

  const handleSongSelection = useCallback((option: SongSelectionOption) => {
    if (selectedPlayers.length < config.minPlayers) {
      setError(t('unifiedSetup.errorMinPlayers').replace('{n}', String(config.minPlayers)));
      return;
    }

    const result: GameSetupResult = {
      mode: gameMode,
      players: createPlayers(),
      settings: {
        ...settings,
        difficulty,
        filterGenre,
        filterLanguage,
        filterCombined,
        filterReleaseYear,
        filterEra,
        filterSearch,
        ...(config.sharedMic && selectedMicId ? { sharedMicId: selectedMicId, sharedMicName: selectedMicName } : {}),
        ...(deviceMode === 'tournament-duel' ? {
          tournamentMic1Id,
          tournamentMic1Name,
          tournamentMic2Id,
          tournamentMic2Name,
          tournamentPlayerInputs: Object.fromEntries(
            selectedPlayers.map(pid => [pid, deviceAssignments[pid] === 'companion' ? 'companion' as const : 'mic' as const]),
          ),
        } : {}),
      } as GameModeSettingsMap[typeof gameMode],
      songSelection: option,
      difficulty,
      inputMode: derivedInputMode,
      selectedSong: resolvedSong ?? null,
    };

    setError(null);
    setSongSelection(option);

    // Persist the current setup form so it survives the navigation
    // to library/voting and back (remount would lose the state otherwise).
    const saveDraft = () => {
      onSaveDraft?.({
        selectedPlayers,
        settings,
        difficulty,
        inputMode: derivedInputMode,
        deviceAssignments,
        selectedMicId,
        selectedMicName,
        tournamentMic1Id,
        tournamentMic1Name,
        tournamentMic2Id,
        tournamentMic2Name,
        filterGenre,
        filterLanguage,
        filterCombined,
        filterReleaseYear,
        filterEra,
        filterSearch,
      });
    };

    switch (option) {
      case 'library':
        // Navigate to the library — the game is NOT started here.
        // The user picks a song, returns to this setup and presses "Ready to Play".
        saveDraft();
        onSelectLibrary(result);
        break;
      case 'random':
      case 'medley':
        // Random/medley need no explicit song — just mark the method as selected.
        // The game starts exclusively via the "Ready to Play" button.
        if (gameMode === 'tournament') {
          // 3.4: Song-Auswahl steuert beim Turnier den pro-Match-Modus.
          setSettings(prev => ({ ...prev, songSelectionMode: 'random' }));
        }
        setResolvedSong(null);
        onClearSelectedSong?.();
        break;
      case 'vote': {
        if (gameMode === 'tournament') {
          // 3.4 (user request): Turnier-"Abstimmung" = Song-Voting PRO MATCH
          // (tournament-song-vote-overlay), NICHT der 3-Song-Setup-Vote.
          // Kein fester Song, keine Navigation — nur den Modus setzen.
          setSettings(prev => ({ ...prev, songSelectionMode: 'vote' }));
          setResolvedSong(null);
          onClearSelectedSong?.();
          break;
        }
        // Navigate to the voting screen — the game is NOT started here.
        // Picking a song in the voting modal returns to this setup.
        saveDraft();
        const shuffled = [...filteredSongs].sort(() => Math.random() - 0.5);
        onVoteMode(result, shuffled.slice(0, 3));
        break;
      }
    }
  }, [selectedPlayers, config.minPlayers, createPlayers, settings, difficulty, resolvedSong, filteredSongs, filterGenre, filterLanguage, filterCombined, filterReleaseYear, filterEra, filterSearch, onSelectLibrary, onVoteMode, derivedInputMode, config.sharedMic, selectedMicId, selectedMicName, onClearSelectedSong, onSaveDraft, deviceAssignments, deviceMode, tournamentMic1Id, tournamentMic1Name, tournamentMic2Id, tournamentMic2Name, gameMode, t]);

  // ── "Ready to Play" — the single explicit start action for every party mode ──
  const handleReadyToPlay = useCallback(() => {
    if (!readyToPlay) {
      if (selectedPlayers.length < config.minPlayers) {
        setError(t('unifiedSetup.errorMinPlayers').replace('{n}', String(config.minPlayers)));
      } else if (!songReady) {
        setError(t('unifiedSetup.chooseSongFirst'));
      } else if (!devicesReady) {
        setError(deviceBlockReason || t('unifiedSetup.deviceNeedGeneric'));
      } else {
        setError(t('unifiedSetup.chooseSongFirst'));
      }
      return;
    }
    // Invariant: readyToPlay → songReady → songSelection is set (every
    // songReady path checks it). Explicit guard replaces the former
    // songSelection! non-null assertion below.
    if (!songSelection) return;

    const result: GameSetupResult = {
      mode: gameMode,
      players: createPlayers(),
      settings: {
        ...settings,
        difficulty,
        filterGenre,
        filterLanguage,
        filterCombined,
        filterReleaseYear,
        filterEra,
        filterSearch,
        ...(config.sharedMic && selectedMicId ? { sharedMicId: selectedMicId, sharedMicName: selectedMicName } : {}),
        ...(deviceMode === 'tournament-duel' ? {
          tournamentMic1Id,
          tournamentMic1Name,
          tournamentMic2Id,
          tournamentMic2Name,
          tournamentPlayerInputs: Object.fromEntries(
            selectedPlayers.map(pid => [pid, deviceAssignments[pid] === 'companion' ? 'companion' as const : 'mic' as const]),
          ),
        } : {}),
      } as GameModeSettingsMap[typeof gameMode],
      songSelection,
      difficulty,
      inputMode: derivedInputMode,
      selectedSong: songSelection === 'library' || songSelection === 'vote' ? resolvedSong : null,
    };

    setError(null);
    onStartGame(result);
  }, [readyToPlay, selectedPlayers, config.minPlayers, createPlayers, settings, difficulty, songSelection, resolvedSong, filterGenre, filterLanguage, filterCombined, filterReleaseYear, filterEra, filterSearch, onStartGame, derivedInputMode, config.sharedMic, selectedMicId, selectedMicName, songReady, devicesReady, deviceBlockReason, deviceAssignments, deviceMode, tournamentMic1Id, tournamentMic1Name, tournamentMic2Id, tournamentMic2Name, gameMode, t]);

  // ── Remote companion config apply ──
  const handleSongSelectionRef = useRef(handleSongSelection);
  useEffect(() => {
    handleSongSelectionRef.current = handleSongSelection;
  }, [handleSongSelection]);

  useEffect(() => {
    const handleRemoteConfig = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      // Apply players
      if (Array.isArray(detail.players)) {
        setSelectedPlayers(detail.players);
        // Ensure every applied player has a device choice
        setDeviceAssignments(prev => {
          const updated = { ...prev };
          for (const pid of detail.players as string[]) {
            if (!updated[pid]) updated[pid] = defaultDeviceFor(pid, detail.players);
          }
          persistDeviceAssignments(updated);
          return updated;
        });
      }
      // Apply difficulty
      if (detail.difficulty && ['easy', 'medium', 'hard'].includes(detail.difficulty)) {
        setDifficulty(detail.difficulty as Difficulty);
      }
      // Apply mode-specific settings
      if (detail.settings && typeof detail.settings === 'object') {
        setSettings((prev) => ({ ...prev, ...detail.settings }));
      }
      // Apply per-player device assignments (companion app "Singing Device Assignment")
      if (detail.deviceAssignments && typeof detail.deviceAssignments === 'object') {
        setDeviceAssignments(prev => {
          const updated = { ...prev, ...detail.deviceAssignments };
          persistDeviceAssignments(updated);
          return updated;
        });
      }
      // Apply mic assignments (micId → profileId) from the companion
      if (detail.micAssignments && typeof detail.micAssignments === 'object') {
        setMicAssignments(prev => {
          const updated = { ...prev, ...detail.micAssignments };
          persistMicAssignments(updated);
          return updated;
        });
      }
      // Apply song filters (companion Song Filter section)
      if (typeof detail.filterGenre === 'string') setFilterGenre(detail.filterGenre);
      if (typeof detail.filterLanguage === 'string') setFilterLanguage(detail.filterLanguage);
      if (typeof detail.filterReleaseYear === 'string') setFilterReleaseYear(detail.filterReleaseYear);
      if (typeof detail.filterEra === 'string') setFilterEra(detail.filterEra);
      if (typeof detail.filterCombined === 'boolean') setFilterCombined(detail.filterCombined);
      if (typeof detail.filterSearch === 'string') setFilterSearch(detail.filterSearch);
      // Apply shared mic (PTM: companion picks the mic dropdown)
      if (typeof detail.sharedMicId === 'string' && detail.sharedMicId) {
        setSelectedMicId(detail.sharedMicId);
        if (typeof detail.sharedMicName === 'string') setSelectedMicName(detail.sharedMicName);
      }
      // Apply input mode (legacy companions still send it — accepted but no UI)
      if (detail.inputMode && ['microphone', 'companion', 'mixed'].includes(detail.inputMode)) {
        setInputMode(detail.inputMode as InputMode);
      }
      // Apply song selection after a short delay to let state settle
      const songSel = detail.songSelection;
      if (songSel && ['library', 'random', 'vote', 'medley'].includes(songSel)) {
        const minP = config.minPlayers;
        if (Array.isArray(detail.players) && detail.players.length >= minP) {
          setTimeout(() => {
            handleSongSelectionRef.current(songSel as SongSelectionOption);
          }, 200);
        }
      }
    };
    window.addEventListener('remote-party-apply-config', handleRemoteConfig);
    return () => window.removeEventListener('remote-party-apply-config', handleRemoteConfig);
  }, [config.minPlayers, defaultDeviceFor, persistDeviceAssignments, persistMicAssignments]);

  return {
    config,
    activeProfiles,
    selectedPlayers,
    settings,
    setSettings,
    error,
    difficulty,
    setDifficulty,
    togglePlayer,
    handleSongSelection,
    // Ready to Play (explicit start)
    songSelection,
    setSongSelection,
    resolvedSong,
    setResolvedSong,
    readyToPlay,
    handleReadyToPlay,
    // Input mode (legacy/derived)
    inputMode,
    setInputMode,
    // Singing Device Assignment
    deviceMode,
    deviceAssignments,
    setPlayerDevice,
    micAssignments,
    assignMic,
    removeMicAssignment,
    savedMics,
    micCount,
    connectedProfileIds: connectedProfileIds ?? new Set<string>(),
    playerHasDevice,
    playersWithoutDevice,
    deviceBlockReason,
    // Shared mic (single mic for modes like pass-the-mic)
    selectedMicId,
    selectedMicName,
    setSelectedMicId,
    setSelectedMicName,
    // Tournament: the two shared microphones + setter
    tournamentMic1Id,
    tournamentMic1Name,
    tournamentMic2Id,
    tournamentMic2Name,
    setTournamentMic,
    // Song filter
    filterGenre,
    filterLanguage,
    filterCombined,
    filterReleaseYear,
    filterEra,
    filterSearch,
    setFilterGenre,
    setFilterLanguage,
    setFilterCombined,
    setFilterReleaseYear,
    setFilterEra,
    setFilterSearch,
    availableGenres,
    availableLanguages,
    filteredSongs,
  };
}
