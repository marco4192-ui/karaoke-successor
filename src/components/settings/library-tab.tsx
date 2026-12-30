'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { FolderIcon, TrashIcon } from '@/components/settings/settings-icons';
import { useTranslation } from '@/lib/i18n/translations';
import { ViralChartsSettings } from '@/components/settings/viral-charts-tab';
import { isTauri } from '@/lib/tauri-file-storage';
import { nativePickFolder } from '@/lib/native-fs';
import { safePrompt } from '@/lib/safe-dialog';
import { SettingsIntroCard } from '@/components/settings/settings-intro-card';
import type { AddFolderStatus } from '@/hooks/use-folder-scanner';

// ── Inline confirm/prompt dialog (bypasses Tauri's broken window.confirm) ──

type DialogState =
  | { kind: 'closed' }
  | { kind: 'confirm'; message: string; onConfirm: () => void }
  | { kind: 'prompt'; message: string; placeholder: string; onSubmit: (value: string) => void };

interface LibraryTabProps {
  songsFolder: string;
  setSongsFolder: (_value: string) => void;
  isScanning: boolean;
  scanProgress: {
    stage: 'scanning' | 'importing' | 'complete' | 'error';
    message: string;
    count: number;
  } | null;
  songCount: number;
  handleSaveFolder: () => Promise<void>;
  handleBrowseFolder: () => Promise<void>;
  handleResetLibrary: () => Promise<void>;
  handleClearAllData: () => Promise<void>;
  executeResetLibrary: () => Promise<void>;
  executeClearAllData: () => Promise<void>;
  isResetting: boolean;
  resetComplete: boolean;
  folderSaveComplete: boolean;
  tx: (_key: string) => string;
  // ── Additional library sources ──
  additionalFolders: string[];
  additionalSongCounts: Record<string, number>;
  addAdditionalFolder: (_path: string) => Promise<AddFolderStatus>;
  removeAdditionalFolder: (_folder: string) => Promise<void>;
  handleScanAdditionalSources: () => Promise<void>;
}

export function LibraryTab({
  songsFolder,
  setSongsFolder,
  isScanning,
  scanProgress,
  songCount,
  handleSaveFolder,
  handleBrowseFolder,
  executeResetLibrary,
  executeClearAllData,
  isResetting,
  resetComplete,
  tx,
  additionalFolders,
  additionalSongCounts,
  addAdditionalFolder,
  removeAdditionalFolder,
  handleScanAdditionalSources,
}: LibraryTabProps) {
  const { t } = useTranslation();

  // ── Inline dialog state ──
  const [dialog, setDialog] = useState<DialogState>({ kind: 'closed' });
  const [promptValue, setPromptValue] = useState('');
  const promptInputRef = useRef<HTMLInputElement>(null);

  // Focus the prompt input when the prompt dialog opens
  // Wert-Reset via adjust-during-render (React-Compiler); der Focus-Timer
  // bleibt im Effect (DOM-Interaktion).
  const [prevDialog, setPrevDialog] = useState(dialog);
  if (dialog !== prevDialog) {
    setPrevDialog(dialog);
    if (dialog.kind === 'prompt') setPromptValue('');
  }
  useEffect(() => {
    if (dialog.kind === 'prompt') {
      // Delay focus slightly so the DOM is ready
      const timer = setTimeout(() => promptInputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [dialog]);

  // Close dialog on Escape
  useEffect(() => {
    if (dialog.kind === 'closed') return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDialog({ kind: 'closed' });
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [dialog]);

  // ── Additional library sources ──
  // State, storage and scanning live in use-folder-scanner (single source of
  // truth); this component only orchestrates the UI flow:
  // add (validated) → scan immediately (mirrors the base-folder behavior),
  // remove (with confirm) → songs of that source leave the library.

  /** Shared result handling for add attempts via prompt or folder picker. */
  const handleAddResult = useCallback(async (status: AddFolderStatus) => {
    if (status === 'added') {
      // Load the new source right away — same immediacy as the base folder
      await handleScanAdditionalSources();
    } else if (status === 'duplicate') {
      setDialog({ kind: 'confirm', message: t('settingsLibrary.folderAlreadyExists'), onConfirm: () => setDialog({ kind: 'closed' }) });
    } else {
      setDialog({ kind: 'confirm', message: t('settingsLibrary.folderOverlapsBase'), onConfirm: () => setDialog({ kind: 'closed' }) });
    }
  }, [t, handleScanAdditionalSources]);

  const handleAddFolderPath = useCallback(async () => {
    const path = await safePrompt(t('settingsLibrary.enterFolderPath'));
    if (path && path.trim()) {
      await handleAddResult(await addAdditionalFolder(path));
    }
  }, [addAdditionalFolder, handleAddResult, t]);

  const handleBrowseAdditionalFolder = useCallback(async () => {
    if (!isTauri()) {
      setDialog({ kind: 'confirm', message: t('settingsLibrary.folderPickerDesktopOnly'), onConfirm: () => setDialog({ kind: 'closed' }) });
      return;
    }
    try {
      const selected = await nativePickFolder(t('settingsLibrary.selectAdditionalFolder'));
      if (selected) {
        await handleAddResult(await addAdditionalFolder(selected));
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[Settings] Error browsing additional folder:', e);
    }
  }, [addAdditionalFolder, handleAddResult, t]);

  const handleRemoveAdditionalFolder = useCallback((folder: string) => {
    const count = additionalSongCounts[folder] ?? 0;
    setDialog({
      kind: 'confirm',
      message: t('settingsLibrary.removeFolderConfirm')
        .replace('{folder}', folder)
        .replace('{n}', String(count)),
      onConfirm: () => {
        setDialog({ kind: 'closed' });
        void removeAdditionalFolder(folder);
      },
    });
  }, [additionalSongCounts, removeAdditionalFolder, t]);

  // ── Custom dialog handlers for danger zone buttons ──
  const onResetLibraryClick = useCallback(() => {
    setDialog({
      kind: 'confirm',
      message: t('library.scanProgress.confirmResetLibrary'),
      onConfirm: () => {
        setDialog({ kind: 'closed' });
        executeResetLibrary();
      },
    });
  }, [t, executeResetLibrary]);

  const onClearAllDataClick = useCallback(() => {
    setDialog({
      kind: 'confirm',
      message: t('library.scanProgress.confirmClearAllData'),
      onConfirm: () => {
        setDialog({
          kind: 'prompt',
          message: t('library.scanProgress.typeDeleteConfirm'),
          placeholder: 'DELETE',
          onSubmit: (value) => {
            if (value === 'DELETE') {
              setDialog({ kind: 'closed' });
              executeClearAllData();
            } else {
              setDialog({ kind: 'closed' });
            }
          },
        });
      },
    });
  }, [t, executeClearAllData]);

  const onPromptSubmit = useCallback(() => {
    if (dialog.kind === 'prompt') {
      dialog.onSubmit(promptValue);
    }
  }, [dialog, promptValue]);

  return (
    <div className="space-y-6">
      {/* R28: Einleitungstext */}
      <SettingsIntroCard
        icon="📂"
        title={tx('settings.tabLibrary')}
        description={t('settingsIntros.library')}
        testId="settings-intro-library"
      />
      {/* Songs Base Folder */}
      <Card className="bg-white/5 border-white/10">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 theme-adaptive-text">
            <FolderIcon className="w-5 h-5 text-cyan-400" />
            {t('settingsLibrary.title')}
          </CardTitle>
          <CardDescription>
            {t('settingsLibrary.desc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <Input
              value={songsFolder}
              onChange={(e) => setSongsFolder(e.target.value)}
              placeholder={t('settingsLibrary.placeholder')}
              className="bg-white/5 border-white/10 text-white flex-1"
            />
            <Button
              onClick={handleSaveFolder}
              disabled={isScanning || !songsFolder.trim()}
              className="bg-green-500 hover:bg-green-400 text-white shrink-0"
            >
              {isScanning ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                t('settingsLibrary.scan')
              )}
            </Button>
            <Button
              onClick={handleBrowseFolder}
              disabled={isScanning}
              variant="outline"
              className="border-cyan-500/50 text-cyan-400 hover:bg-cyan-500/10 shrink-0"
            >
              {t('settingsLibrary.browse')}
            </Button>
          </div>
          <p className="text-xs text-white/50">
            {t('settingsLibrary.help')}
          </p>
          {songsFolder && (
            <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3 flex items-center gap-3">
              <svg className="w-5 h-5 text-green-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 6L9 17l-5-5" />
              </svg>
              <div>
                <p className="text-green-400 font-medium">{t('settingsLibrary.basePath')} {songsFolder}</p>
                <p className="text-sm text-white/60">{t('settingsLibrary.basePathDesc')}</p>
              </div>
            </div>
          )}
          {!songsFolder && (
            <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3 flex items-center gap-3">
              <svg className="w-5 h-5 text-yellow-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <p className="text-yellow-400">{t('settingsLibrary.noBaseFolder')}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Additional Library Sources */}
      <Card className="bg-white/5 border-white/10">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 theme-adaptive-text">
            <FolderIcon className="w-5 h-5 text-purple-400" />
            {t('settingsLibrary.additionalSources')}
          </CardTitle>
          <CardDescription>
            {t('settingsLibrary.additionalSourcesDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {additionalFolders.length === 0 && (
            <p className="text-sm text-white/40">{t('settingsLibrary.noAdditionalSources')}</p>
          )}
          {additionalFolders.map((folder) => {
            const songCountInFolder = additionalSongCounts[folder] ?? 0;
            return (
              <div
                key={folder}
                className="flex items-center gap-2 bg-white/5 rounded-lg px-3 py-2 group"
              >
                <FolderIcon className="w-4 h-4 text-purple-400 shrink-0" />
                <div className="flex flex-col min-w-0 flex-1" title={folder}>
                  <span className="text-sm text-white/80 truncate">{folder}</span>
                  <span className={`text-xs ${songCountInFolder > 0 ? 'text-purple-300/80' : 'text-white/35'}`}>
                    {songCountInFolder > 0
                      ? t('settingsLibrary.songsInFolder').replace('{n}', String(songCountInFolder))
                      : t('settingsLibrary.folderNotLoaded')}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRemoveAdditionalFolder(folder)}
                  disabled={isScanning}
                  className="text-red-400/60 hover:text-red-400 hover:bg-red-500/10 shrink-0 opacity-50 group-hover:opacity-100 transition-opacity"
                  title={t('settingsLibrary.removeFolder')}
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </Button>
              </div>
            );
          })}
          <div className="flex items-center gap-2 pt-1 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={handleAddFolderPath}
              disabled={isScanning}
              className="border-purple-500/50 text-purple-400 hover:bg-purple-500/10"
            >
              + {t('settingsLibrary.addFolderPath')}
            </Button>
            {isTauri() && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleBrowseAdditionalFolder}
                disabled={isScanning}
                className="border-cyan-500/50 text-cyan-400 hover:bg-cyan-500/10"
              >
                {t('settingsLibrary.browse')}
              </Button>
            )}
            <Button
              onClick={handleScanAdditionalSources}
              disabled={isScanning || additionalFolders.length === 0}
              className="bg-green-500 hover:bg-green-400 text-white"
            >
              {isScanning ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                t('settingsLibrary.scan')
              )}
            </Button>
          </div>
          <p className="text-xs text-white/50">
            {t('settingsLibrary.additionalSourcesHelp')}
          </p>
        </CardContent>
      </Card>

      {/* Library Stats */}
      <Card className="bg-white/5 border-white/10">
        <CardHeader>
          <CardTitle className="theme-adaptive-text">{tx('settings.libraryStats')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className={`grid ${additionalFolders.length > 0 ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2'} gap-4`}>
            <div className="bg-white/5 rounded-lg p-4">
              <div className="text-2xl font-bold text-cyan-400">{songCount}</div>
              <div className="text-sm theme-adaptive-text-secondary">{tx('settings.songsInLibrary')}</div>
            </div>
            {additionalFolders.length > 0 && (
              <div className="bg-white/5 rounded-lg p-4">
                <div className="text-2xl font-bold text-purple-400">
                  {Object.values(additionalSongCounts).reduce((sum, n) => sum + n, 0)}
                </div>
                <div className="text-sm theme-adaptive-text-secondary">{tx('settings.songsFromAdditionalSources')}</div>
              </div>
            )}
            <div className="bg-white/5 rounded-lg p-4">
              <div className="text-2xl font-bold text-purple-400">
                {Object.keys(localStorage).filter(k => k.startsWith('karaoke-highscores')).length}
              </div>
              <div className="text-sm theme-adaptive-text-secondary">{tx('settings.highscoreEntries')}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Scan Progress */}
      {(isScanning || scanProgress) && (
        <Card className="bg-white/5 border-white/10 border-cyan-500/30">
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              {isScanning && (
                <div className="w-6 h-6 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
              )}
              <div className="flex-1">
                <p className={`font-medium ${
                  scanProgress?.stage === 'complete' ? 'text-green-400' :
                  scanProgress?.stage === 'error' ? 'text-red-400' :
                  'text-cyan-400'
                }`}>
                  {scanProgress?.message || t('settingsLibrary.scanning')}
                </p>
                {scanProgress && scanProgress.count > 0 && (
                  <p className="text-sm text-white/60">{scanProgress.count} {t('settingsLibrary.songsProcessed')}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Viral Charts */}
      <ViralChartsSettings />

      {/* Reset Library — Danger Zone */}
      <Card className="bg-white/5 border-white/10 border-red-500/30">
        <CardHeader>
          <CardTitle className="text-red-400 flex items-center gap-2">
            <TrashIcon className="w-5 h-5" />
            {tx('settings.dangerZone')}
          </CardTitle>
          <CardDescription>
            {t('settingsLibrary.cannotUndo')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Reset Success Message */}
          {resetComplete && (
            <div className="bg-green-500/20 border border-green-500/30 rounded-lg p-4 flex items-center gap-3">
              <svg className="w-5 h-5 text-green-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 6L9 17l-5-5" />
              </svg>
              <span className="text-green-400">{t('settingsLibrary.resetSuccess')}</span>
            </div>
          )}

          <div className="flex items-center justify-between p-4 bg-white/5 rounded-lg">
            <div>
              <h4 className="font-medium">{tx('settings.resetLibrary')}</h4>
              <p className="text-sm text-white/60">{tx('settings.resetLibraryDesc')}</p>
            </div>
            <Button
              variant="outline"
              onClick={onResetLibraryClick}
              disabled={isResetting}
              className="border-orange-500/50 text-orange-400 hover:bg-orange-500/10"
            >
              {isResetting ? (
                <div className="w-4 h-4 border-2 border-orange-400 border-t-transparent rounded-full animate-spin mr-2" />
              ) : (
                <TrashIcon className="w-4 h-4 mr-2" />
              )}
              {tx('settings.resetLibrary')}
            </Button>
          </div>

          <div className="flex items-center justify-between p-4 bg-red-500/10 rounded-lg border border-red-500/20">
            <div>
              <h4 className="font-medium text-red-400">{tx('settings.clearAll')}</h4>
              <p className="text-sm text-white/60">{tx('settings.clearAllDesc')}</p>
            </div>
            <Button
              variant="outline"
              onClick={onClearAllDataClick}
              disabled={isResetting}
              className="border-red-500/50 text-red-400 hover:bg-red-500/10"
            >
              <TrashIcon className="w-4 h-4 mr-2" />
              {tx('settings.clearAll')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ── Inline Confirm / Prompt Dialog ── */}
      {dialog.kind !== 'closed' && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setDialog({ kind: 'closed' })}
        >
          <div
            className="bg-gray-900 border border-white/20 rounded-xl p-6 max-w-md w-full mx-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {dialog.kind === 'confirm' && (
              <>
                <p className="text-white text-sm mb-6 leading-relaxed">{dialog.message}</p>
                <div className="flex justify-end gap-3">
                  <Button
                    variant="outline"
                    onClick={() => setDialog({ kind: 'closed' })}
                    className="border-white/20 text-white/70 hover:bg-white/10"
                  >
                    {t('settingsLibrary.dialogCancel')}
                  </Button>
                  <Button
                    onClick={dialog.onConfirm}
                    className="bg-red-500 hover:bg-red-400 text-white"
                  >
                    {t('settingsLibrary.dialogConfirm')}
                  </Button>
                </div>
              </>
            )}
            {dialog.kind === 'prompt' && (
              <>
                <p className="text-white text-sm mb-4 leading-relaxed">{dialog.message}</p>
                <Input
                  ref={promptInputRef}
                  value={promptValue}
                  onChange={(e) => setPromptValue(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') onPromptSubmit(); }}
                  placeholder={dialog.placeholder}
                  className="bg-white/10 border-white/20 text-white mb-4"
                  autoComplete="off"
                />
                <div className="flex justify-end gap-3">
                  <Button
                    variant="outline"
                    onClick={() => setDialog({ kind: 'closed' })}
                    className="border-white/20 text-white/70 hover:bg-white/10"
                  >
                    {t('settingsLibrary.dialogCancel')}
                  </Button>
                  <Button
                    onClick={onPromptSubmit}
                    disabled={promptValue !== 'DELETE'}
                    className="bg-red-500 hover:bg-red-400 text-white"
                  >
                    {t('settingsLibrary.dialogConfirm')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
