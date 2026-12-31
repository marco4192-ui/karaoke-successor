'use client';

import { useState, useEffect, useCallback, useReducer } from 'react';
import { Button } from '@/components/ui/button';
import { useGameStore } from '@/lib/game/store';
import { useTranslation, Language } from '@/lib/i18n/translations';
import { Difficulty } from '@/types/game';
import {
  WebcamBackgroundConfig,
  loadWebcamConfig,
  saveWebcamConfig,
} from '@/components/game/webcam-background';
import { THEMES, applyTheme, getStoredTheme, Theme } from '@/lib/game/themes';
import { StorageKeys, setItem, setBool, getNumber, getBool, getString } from '@/lib/storage';
import { NoteDisplayMode, DEFAULT_SEALED_HIT_COLOR } from '@/lib/game/note-color-profiles';

// Tab components
import { MicrophoneSettingsPanel } from '@/components/settings/microphone-settings-panel';
import { LibraryTab } from '@/components/settings/library-tab';
import { WebcamTab } from '@/components/settings/webcam-tab';
import { GeneralTab } from '@/components/settings/general-tab';
import { GameplayTab } from '@/components/settings/gameplay-tab';
import { AppearanceTab } from '@/components/settings/appearance-tab';
import { GraphicSoundTab } from '@/components/settings/graphic-sound-tab';
import { AboutTab } from '@/components/settings/about-tab';
import { ViralChartsSettings } from '@/components/settings/viral-charts-tab';
import { SyncTab } from '@/components/settings/sync-tab';
import { TaxonomyTab } from '@/components/settings/taxonomy-tab';
import { MottoPartyTab } from '@/components/settings/motto-party-tab';
import { MobileDeviceMicrophoneSection } from '@/components/settings/mobile-device-section';
import { CompanionListSection } from '@/components/settings/companion-list-section';
import { SettingsTabBar, SettingsTab } from '@/components/settings/settings-tab-bar';
import { SettingsIntroCard } from '@/components/settings/settings-intro-card';
// Hooks
import { useFolderScanner } from '@/hooks/use-folder-scanner';



// ===================== SETTINGS SCREEN =====================
function SettingsScreen() {
  const { t, language, setLanguage, translations } = useTranslation();
  const { setDifficulty, gameState, onlineEnabled, setOnlineEnabled } = useGameStore();

  // Folder scanning hook — encapsulates all library management logic
  const folderScanner = useFolderScanner();

  const [isTauriDetected, setIsTauriDetected] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [, forceUpdate] = useReducer((c: number) => c + 1, 0);

  // Audio/Game settings state
  const [previewVolume, setPreviewVolume] = useState(30);
  const [micSensitivity, setMicSensitivity] = useState(50);
  const [defaultDifficulty, setDefaultDifficulty] = useState<Difficulty>('medium');
  const [currentThemeId, setCurrentThemeId] = useState<string>('afterten');
  const [lyricsStyle, setLyricsStyle] = useState<string>('classic');
  const [lyricsSize, setLyricsSize] = useState<string>('medium');
  const [bgVideo, setBgVideo] = useState<boolean>(true);
  const [useAnimatedBg, setUseAnimatedBg] = useState<boolean>(false);
  const [noteDisplayMode, setNoteDisplayMode] = useState<NoteDisplayMode>(() =>
    getString(StorageKeys.NOTE_DISPLAY_MODE, 'sealed') === 'exact' ? 'exact' : 'sealed',
  );
  const [sealedHitColor, setSealedHitColor] = useState<string>(() => {
    const raw = getString(StorageKeys.NOTE_SEALED_HIT_COLOR, DEFAULT_SEALED_HIT_COLOR);
    return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : DEFAULT_SEALED_HIT_COLOR;
  });
  const [performanceMode, setPerformanceMode] = useState<'full' | 'low'>(() => {
    const stored = getString(StorageKeys.PERFORMANCE_MODE);
    return stored === 'low' ? 'low' : 'full';
  });
  const [masterVolume, setMasterVolume] = useState(100);
  const [youtubeQuality, setYoutubeQuality] = useState('default');
  // R58: the loudnessNormalization state is GONE — the 89 dB normalization is
  // permanently active on every playback path (user directive: "alle Songs
  // immer und zu jeder Zeit 89 Dezibel — keine Limitierung, keine Ausnahmen").

  // Webcam settings state
  const [webcamConfig, setWebcamConfig] = useState<WebcamBackgroundConfig>(() => loadWebcamConfig());

  const updateWebcamConfig = useCallback((updates: Partial<WebcamBackgroundConfig>) => {
    setWebcamConfig(prev => {
      const newConfig = { ...prev, ...updates };
      saveWebcamConfig(newConfig);
      return newConfig;
    });
  }, []);

  // Active tab
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');

  // Listen for remote companion settings tab navigation
  useEffect(() => {
    const handleRemoteTab = (e: Event) => {
      const { tab } = (e as CustomEvent).detail;
      if (tab && ['general','gameplay','appearance','graphicsound','microphone','mobile','webcam','library','taxonomy','motto','viral','sync','about'].includes(tab)) {
        setActiveTab(tab as SettingsTab);
      }
    };
    window.addEventListener('remote-settings-tab', handleRemoteTab);
    return () => window.removeEventListener('remote-settings-tab', handleRemoteTab);
  }, []);

  // Keep the note display state in sync when the companion app changes the
  // note settings remotely (settings_set → settingsChange event).
  // R39/P10: WEBCAM_CONFIG is now also synced — the companion's "Webcam
  // aktivieren" button writes the config via settings_set; without this
  // listener the webcam tab kept its stale in-memory state (looked like the
  // button "had no effect") and the next local save would have overwritten
  // the companion's config with the stale values.
  useEffect(() => {
    const handleCompanionSetting = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (!detail.companionSetting || !detail.key) return;
      if (detail.key === StorageKeys.NOTE_DISPLAY_MODE) {
        setNoteDisplayMode(detail.value === 'exact' ? 'exact' : 'sealed');
      } else if (detail.key === StorageKeys.NOTE_SEALED_HIT_COLOR) {
        const raw = String(detail.value);
        setSealedHitColor(/^#[0-9a-fA-F]{6}$/.test(raw) ? raw : DEFAULT_SEALED_HIT_COLOR);
      } else if (detail.key === StorageKeys.WEBCAM_CONFIG) {
        // Reload the FULL config from localStorage (the companion sends the
        // complete JSON blob) so the webcam tab reflects the change live.
        setWebcamConfig(loadWebcamConfig());
      } else if (detail.key === StorageKeys.DEFAULT_DIFFICULTY) {
        // R94-3: keep the difficulty selector in sync when the companion
        // changes it remotely (the store is updated separately by
        // use-global-remote-control — this covers the visible form state).
        const raw = String(detail.value);
        if (raw === 'easy' || raw === 'medium' || raw === 'hard') {
          setDefaultDifficulty(raw);
        }
      }
    };
    window.addEventListener('settingsChange', handleCompanionSetting);
    return () => window.removeEventListener('settingsChange', handleCompanionSetting);
  }, []);

  // Helper to access nested translations with fallback
  const tx = useCallback((key: string): string => {
    const keys = key.split('.');
    let result: unknown = translations;
    for (const k of keys) {
      if (result && typeof result === 'object' && k in result) {
        result = (result as Record<string, unknown>)[k];
      } else {
        return key;
      }
    }
    return typeof result === 'string' ? result : key;
  }, [translations]);

  // Initialize folder from localStorage on mount (persists across restarts).
  // CRITICAL: depend on the STABLE callback, NOT the hook's return object —
  // that object is recreated every render and would re-run this effect (and
  // re-setState) after every single render.
  const initializeFolderScanner = folderScanner.initializeFromStorage;
  useEffect(() => {
    initializeFolderScanner();
  }, [initializeFolderScanner]);

  // Load settings once on mount
  // React-Compiler (set-state-in-effect): alle localStorage-Loads laufen im
  // Microtask nach dem Commit (SSR-safe — der erste Render nutzt die
  // Defaults, kein synchrones setState im Effect-Body).
  useEffect(() => {
    void Promise.resolve().then(() => {
      const isTauri = typeof window !== 'undefined' && (window.__TAURI__ || window.__TAURI_INTERNALS__);
      if (isTauri) {
        setIsTauriDetected(true);
      }

      setPreviewVolume(getNumber(StorageKeys.PREVIEW_VOLUME, 30));
      setMicSensitivity(getNumber(StorageKeys.MIC_SENSITIVITY, 50));
      setLyricsStyle(getString(StorageKeys.LYRICS_STYLE, 'classic'));
      setLyricsSize(getString(StorageKeys.LYRICS_SIZE, 'medium'));
      setBgVideo(getBool(StorageKeys.BG_VIDEO, true));
      setUseAnimatedBg(getBool(StorageKeys.ANIMATED_BG, false));
      setNoteDisplayMode(getString(StorageKeys.NOTE_DISPLAY_MODE, 'sealed') === 'exact' ? 'exact' : 'sealed');
      const rawSealedColor = getString(StorageKeys.NOTE_SEALED_HIT_COLOR, DEFAULT_SEALED_HIT_COLOR);
      setSealedHitColor(/^#[0-9a-fA-F]{6}$/.test(rawSealedColor) ? rawSealedColor : DEFAULT_SEALED_HIT_COLOR);
      setPerformanceMode(getString(StorageKeys.PERFORMANCE_MODE, 'full') === 'low' ? 'low' : 'full');
      setMasterVolume(getNumber(StorageKeys.MASTER_VOLUME, 100));
      setYoutubeQuality(getString(StorageKeys.YOUTUBE_QUALITY, 'default'));

      try {
        const storedTheme = getStoredTheme();
        if (storedTheme) setCurrentThemeId(storedTheme.id);
      } catch {
        // Ignore theme errors
      }
    });
  }, []);

  // Sync difficulty from the global store — on mount AND on every later
  // change (R94-3: e.g. a companion settings_set that went through
  // setDifficulty, or a queue item). The once-flag previously froze the
  // form at the mount value and stale saves overwrote newer changes.
  useEffect(() => {
    if (gameState.difficulty) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional store→form sync
      setDefaultDifficulty(gameState.difficulty);
    }
  }, [gameState.difficulty]);

  const handleLanguageChange = (newLang: Language) => {
    setLanguage(newLang);
    forceUpdate();
  };

  const handleThemeChange = (theme: Theme) => {
    applyTheme(theme);
    setCurrentThemeId(theme.id);
    setHasChanges(true);
  };

  const handleDifficultyChange = (diff: Difficulty) => {
    setDefaultDifficulty(diff);
    setDifficulty(diff);
    setItem(StorageKeys.DEFAULT_DIFFICULTY, diff);
    window.dispatchEvent(new CustomEvent('settingsChange', { detail: { difficulty: diff } }));
    setHasChanges(true);
  };

  // Save all settings to localStorage and dispatch events
  const handleSaveSettings = () => {
    try {
      setItem(StorageKeys.PREVIEW_VOLUME, previewVolume.toString());
      setItem(StorageKeys.MIC_SENSITIVITY, micSensitivity.toString());
      setItem(StorageKeys.DEFAULT_DIFFICULTY, defaultDifficulty);
      setItem(StorageKeys.LYRICS_STYLE, lyricsStyle);
      setItem(StorageKeys.LYRICS_SIZE, lyricsSize);
      setBool(StorageKeys.BG_VIDEO, bgVideo);
      setItem(StorageKeys.MASTER_VOLUME, masterVolume.toString());

      const theme = THEMES.find(th => th.id === currentThemeId);
      if (theme) {
        setItem(StorageKeys.THEME, currentThemeId);
        window.dispatchEvent(new CustomEvent('themeChange', { detail: theme.id }));
      }

      setDifficulty(defaultDifficulty);
      window.dispatchEvent(new CustomEvent('settingsChange', {
        detail: { difficulty: defaultDifficulty, lyricsStyle, lyricsSize, bgVideo, masterVolume }
      }));

      setHasChanges(false);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to save settings:', error);
    }
  };

  return (
    <div className="theme-container w-full px-4 md:px-6 lg:px-8 max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8 text-left">
        <h1 className="text-3xl font-bold mb-2 theme-adaptive-text">{tx('settings.title')}</h1>
        <p className="theme-adaptive-text-muted">{tx('settings.subtitle')}</p>
      </div>

      {/* Tab Bar */}
      <div className="flex justify-start mb-6">
        <div className="inline-flex">
          <SettingsTabBar activeTab={activeTab} onTabChange={setActiveTab} tx={tx} />
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'general' && (
        <GeneralTab
          language={language}
          handleLanguageChange={handleLanguageChange}
          defaultDifficulty={defaultDifficulty}
          handleDifficultyChange={handleDifficultyChange}
          onlineEnabled={onlineEnabled}
          handleOnlineToggle={setOnlineEnabled}
          tx={tx}
        />
      )}

      {activeTab === 'gameplay' && (
        <GameplayTab tx={tx} setHasChanges={setHasChanges} />
      )}

      {activeTab === 'appearance' && (
        <AppearanceTab
          bgVideo={bgVideo}
          setBgVideo={setBgVideo}
          useAnimatedBg={useAnimatedBg}
          setUseAnimatedBg={setUseAnimatedBg}
          currentThemeId={currentThemeId}
          handleThemeChange={handleThemeChange}
          lyricsStyle={lyricsStyle}
          setLyricsStyle={setLyricsStyle}
          lyricsSize={lyricsSize}
          setLyricsSize={setLyricsSize}
          performanceMode={performanceMode}
          setPerformanceMode={setPerformanceMode}
          noteDisplayMode={noteDisplayMode}
          setNoteDisplayMode={setNoteDisplayMode}
          sealedHitColor={sealedHitColor}
          setSealedHitColor={setSealedHitColor}
          tx={tx}
          setHasChanges={setHasChanges}
        />
      )}

      {activeTab === 'graphicsound' && (
        <GraphicSoundTab
          previewVolume={previewVolume}
          setPreviewVolume={setPreviewVolume}
          micSensitivity={micSensitivity}
          setMicSensitivity={setMicSensitivity}
          masterVolume={masterVolume}
          setMasterVolume={setMasterVolume}
          youtubeQuality={youtubeQuality}
          setYoutubeQuality={setYoutubeQuality}
          tx={tx}
          setHasChanges={setHasChanges}
        />
      )}

      {activeTab === 'microphone' && (
        <div className="space-y-6">
          {/* R28: Einleitungstext */}
          <SettingsIntroCard
            icon="🎤"
            title={t('settingsTabs.microphone')}
            description={t('settingsIntros.microphone')}
            testId="settings-intro-microphone"
          />
          <MicrophoneSettingsPanel />
        </div>
      )}

      {activeTab === 'mobile' && (
        <div className="space-y-6">
          {/* R28: Einleitungstext */}
          <SettingsIntroCard
            icon="📱"
            title={t('settingsTabs.mobileCompanion')}
            description={t('settingsIntros.mobile')}
            testId="settings-intro-mobile"
          />
          <CompanionListSection isVisible={activeTab === 'mobile'} />
          <MobileDeviceMicrophoneSection />
        </div>
      )}

      {activeTab === 'webcam' && (
        <WebcamTab webcamConfig={webcamConfig} updateWebcamConfig={updateWebcamConfig} />
      )}

      {activeTab === 'library' && (
        <LibraryTab
          songsFolder={folderScanner.songsFolder}
          setSongsFolder={folderScanner.setSongsFolder}
          isScanning={folderScanner.isScanning}
          scanProgress={folderScanner.scanProgress}
          songCount={folderScanner.songCount}
          handleSaveFolder={folderScanner.handleSaveFolder}
          handleBrowseFolder={folderScanner.handleBrowseFolder}
          handleResetLibrary={folderScanner.handleResetLibrary}
          handleClearAllData={folderScanner.handleClearAllData}
          executeResetLibrary={folderScanner.executeResetLibrary}
          executeClearAllData={folderScanner.executeClearAllData}
          isResetting={folderScanner.isResetting}
          resetComplete={folderScanner.resetComplete}
          folderSaveComplete={folderScanner.folderSaveComplete}
          tx={tx}
          additionalSources={folderScanner.additionalSources}
          additionalSongCounts={folderScanner.additionalSongCounts}
          addAdditionalSource={folderScanner.addAdditionalSource}
          removeAdditionalSource={folderScanner.removeAdditionalSource}
          handleScanAdditionalSources={folderScanner.handleScanAdditionalSources}
        />
      )}

      {activeTab === 'taxonomy' && <TaxonomyTab />}

      {activeTab === 'motto' && <MottoPartyTab />}

      {activeTab === 'viral' && <ViralChartsSettings />}

      {activeTab === 'sync' && <SyncTab />}

      {activeTab === 'about' && (
        <AboutTab tx={tx} isTauriDetected={isTauriDetected} />
      )}

      {/* Save Button */}
      {hasChanges && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50">
          <Button
            onClick={handleSaveSettings}
            className="bg-gradient-to-r from-cyan-500 to-purple-500 hover:from-cyan-400 hover:to-purple-400 text-white px-8 py-3 rounded-full shadow-lg shadow-cyan-500/30"
            data-testid="settings-save-button"
          >
            💾 {tx('settings.savedSuccessfully').replace('✓ ', '')}
          </Button>
        </div>
      )}

      {/* Success notification */}
      {folderScanner.folderSaveComplete && (
        <div className="fixed top-4 right-4 z-50 bg-green-500/90 text-white px-4 py-2 rounded-lg shadow-lg">
          {tx('settings.savedSuccessfully')}
        </div>
      )}
    </div>
  );
}

export { SettingsScreen };
