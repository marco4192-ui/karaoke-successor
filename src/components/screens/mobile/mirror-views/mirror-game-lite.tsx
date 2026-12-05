'use client';

import React, { useCallback, useState } from 'react';
import type { GameState, MobileView } from '../mobile-types';
import { useTranslation } from '@/lib/i18n/translations';

// ===================== Props =====================

interface MirrorGameLiteProps {
  gameState: GameState;
  clientId: string | null;
  profileName: string;
  onNavigate: (v: MobileView) => void;
  onSendDesktopCommand: (screen: string) => void;
  // Remote control takeover
  isRemoteLocked?: boolean;
  remoteLockedBy?: string | null;
  onAcquireRemote?: () => void;
}

// ===================== Hilfsfunktionen =====================

function haptic() {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(10);
  }
}

// ===================== Component =====================

export function MirrorGameLite({ gameState, profileName, onSendDesktopCommand, isRemoteLocked, remoteLockedBy, onAcquireRemote }: MirrorGameLiteProps) {
    const { t } = useTranslation();

    const isPartyGame = !!gameState?.isPartyModeActive;

    // 1:1 sync with desktop dialog state
    const desktopDialog = gameState.desktopDialog;

    // Sync leave/pause dialog from desktop
    // Initial-Werte direkt aus dem Desktop-Dialog-Zustand; spätere Änderungen
    // werden per Adjust-during-render nachgezogen (React-Compiler: kein
    // setState-in-Effect, kein Commit dazwischen). Lokales Schließen bleibt
    // möglich, bis der Desktop-Dialogzustand sich erneut ändert.
    const [showPauseOverlay, setShowPauseOverlay] = useState(desktopDialog === 'song-pause');
    const [showLeaveDialog, setShowLeaveDialog] = useState(desktopDialog === 'party-leave');

    // Whether THIS companion is the one who paused (only they can resume)
    const isPauseOriginator = !!gameState.pauseInitiator && gameState.pauseInitiator === profileName;

    const [prevDesktopDialog, setPrevDesktopDialog] = useState(desktopDialog);
    if (desktopDialog !== prevDesktopDialog) {
      setPrevDesktopDialog(desktopDialog);
      setShowLeaveDialog(desktopDialog === 'party-leave');
      setShowPauseOverlay(desktopDialog === 'song-pause');
    }

    const handleCmd = useCallback(
      (cmd: string) => {
        haptic();
        onSendDesktopCommand(cmd);
      },
      [onSendDesktopCommand],
    );

    const handlePause = useCallback(() => {
      haptic();
      // Send companion_pause command so desktop shows the pause dialog with pauser name
      onSendDesktopCommand('companion_pause');
    }, [onSendDesktopCommand]);

    const handleResume = useCallback(() => {
      haptic();
      // Send companion_resume so desktop also resumes and clears the pause dialog
      onSendDesktopCommand('companion_resume');
    }, [onSendDesktopCommand]);

    const handleAbort = useCallback(() => {
      haptic();
      // In party mode: send companion_end_early so Desktop shows the party-leave
      // confirmation dialog instead of immediately quitting. The dialog state
      // (desktopDialog) will be synced back to the companion via gamestate.
      if (isPartyGame) {
        onSendDesktopCommand('companion_end_early');
      } else {
        onSendDesktopCommand('quit');
      }
    }, [onSendDesktopCommand, isPartyGame]);

    // Wenn kein Song aktiv, nur Platzhalter
    if (!gameState.currentSong) {
      return (
        <div className="flex items-center justify-center px-4 pt-8">
          <p className="text-sm text-white/40">{t('mobile.mirrorNoSong')}</p>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-3 px-4 pb-8 pt-2">
        {/* Song-Info */}
        <div className="flex items-center gap-3 rounded-xl bg-white/5 border border-white/10 px-4 py-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-cyan-500/30 to-purple-500/30 flex items-center justify-center text-lg shrink-0">
            {'\u{1F3B5}'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white">{gameState.currentSong.title}</p>
            <p className="truncate text-xs text-white/40">{gameState.currentSong.artist}</p>
          </div>
          {gameState.isPlaying ? (
            <div className="shrink-0 w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          ) : null}
        </div>

        {/* Wiedergabesteuerung */}
        <div className="flex gap-2">
          <button
            onClick={() => handleCmd('restart')}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl p-3 bg-white/5 border border-white/10 active:scale-95 transition-transform"
          >
            <span className="text-base">{'\u23EE'}</span>
            <span className="text-xs font-medium text-white/70">{t('mobile.mirrorRestart')}</span>
          </button>
          <button
            onClick={gameState.isPlaying ? handlePause : handleResume}
            className={
              'flex-1 flex items-center justify-center gap-2 rounded-xl p-3 active:scale-95 transition-transform border ' +
              (gameState.isPlaying
                ? 'bg-yellow-500/15 border-yellow-400/30 text-yellow-400'
                : 'bg-green-500/15 border-green-400/30 text-green-400')
            }
          >
            <span className="text-base">{gameState.isPlaying ? '\u23F8' : '\u25B6'}</span>
            <span className="text-xs font-medium">{gameState.isPlaying ? t('mobile.mirrorPause') : t('mobile.mirrorPlay')}</span>
          </button>
        </div>

        {/* Live-Punkte-Rangliste */}
        {gameState.companionScores && gameState.companionScores.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-xl bg-white/5 border border-white/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/40">
              {t('mobile.mirrorLiveScores')}
            </p>
            {gameState.companionScores.map((entry) => (
              <div key={entry.profileId} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: entry.color }} />
                  <span className="text-sm text-white/80">{entry.name}</span>
                </div>
                <span className="text-sm font-semibold tabular-nums text-white">
                  {entry.score.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {/* Remote-Kontrolle uebernehmen (wenn ein anderer Companion kontrolle hat) */}
        {isRemoteLocked && onAcquireRemote ? (
          <button
            onClick={() => { haptic(); onAcquireRemote(); }}
            className="w-full flex items-center justify-center gap-2.5 rounded-xl p-3 text-sm font-semibold bg-amber-500/15 border border-amber-400/30 text-amber-400 active:scale-[0.97] transition-all"
          >
            <span className="text-base">{'\uD83D\uDD13'}</span>
            <span>{t('companion.acquireControl') || t('remoteControl.acquireControl') || 'Take Control'}</span>
            {remoteLockedBy ? (
              <span className="text-xs text-white/30">({remoteLockedBy})</span>
            ) : null}
          </button>
        ) : null}

        {/* Leave Party Mode button removed per user request — Issue 5 */}

        {/* Pause-Overlay (1:1 mit Desktop synchronisiert) */}
        {showPauseOverlay ? (
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          >
            <div
              className="bg-[#1a1a2e] border border-white/15 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-center mb-6">
                <div className="text-4xl mb-2">{'\u23F8'}</div>
                <h2 className="text-lg font-bold text-white">{t('mobile.mirrorPauseTitle')}</h2>
                {gameState.pauseInitiator ? (
                  <p className="text-sm text-cyan-300/80 mt-2">
                    {t('mobile.mirrorPausedBy') || 'Pausiert von'} {gameState.pauseInitiator}
                  </p>
                ) : null}
                <p className="text-sm text-white/50 mt-1">
                  {gameState.currentSong.title} {'\u2014'} {gameState.currentSong.artist}
                </p>
              </div>
              <div className="flex gap-3">
                {isPauseOriginator || !gameState.pauseInitiator ? (
                  <button
                    onClick={handleResume}
                    className="flex-1 py-3 rounded-xl font-medium bg-green-500/20 border border-green-500/40 text-green-300 active:bg-green-500/30 transition-all text-sm"
                  >
                    {'\u25B6'} {t('mobile.mirrorResume')}
                  </button>
                ) : (
                  <div className="flex-1 py-3 rounded-xl text-center text-sm text-white/30 bg-white/5 border border-white/10">
                    {t('mobile.mirrorPausedWait') || 'Warte auf Fortsetzung...'}
                  </div>
                )}
                <button
                  onClick={handleAbort}
                  className="flex-1 py-3 rounded-xl font-medium bg-red-500/20 border border-red-500/40 text-red-300 active:bg-red-500/30 transition-all text-sm"
                >
                  {'\u2716'} {t('mobile.mirrorAbortSong') || 'Abbrechen'}
                </button>
              </div>
              {/* R37: "Song beenden" now really ENDS the current song (per-mode
                  EndSong handler). The explicit leave-party entry moved into
                  the pause overlay (NOT the main view — that button was removed
                  per user request, Issue 5) so phones keep a way to end the
                  whole party: party_show_leave opens the desktop leave dialog,
                  which syncs back as showLeaveDialog below. Party games only —
                  a standard song has no party to leave. */}
              {isPartyGame ? (
                <button
                  onClick={() => handleCmd('party_show_leave')}
                  className="w-full mt-3 py-2.5 rounded-xl text-xs font-medium text-white/50 border border-white/10 bg-white/5 active:bg-white/10 transition-all"
                  data-testid="mirror-leave-party"
                >
                  {'\u{1F6AA}'} {t('dialogs.endParty') || 'Party beenden'}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Leave Party Confirmation Dialog (1:1 mit Desktop synchronisiert) */}
        {showLeaveDialog ? (
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm"
            onClick={() => {
              setShowLeaveDialog(false);
              onSendDesktopCommand('party_leave_cancel');
            }}
          >
            <div
              className="bg-[#1a1a2e] border border-white/15 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-center mb-6">
                <div className="text-4xl mb-2">{'\u{1F6AA}'}</div>
                <h2 className="text-lg font-bold text-white">{t('dialogs.partyLeaveTitle') || 'Party-Modus verlassen?'}</h2>
                <p className="text-sm text-white/50 mt-2">
                  {t('dialogs.partyLeaveDesc') || 'Du verlaesst den Party-Modus. Der aktuelle Fortschritt geht verloren.'}
                </p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setShowLeaveDialog(false);
                    haptic();
                    // Sync cancel with desktop so both dismiss dialog together
                    onSendDesktopCommand('party_leave_cancel');
                  }}
                  className="flex-1 py-3 rounded-xl font-medium bg-white/10 border border-white/20 text-white/70 active:bg-white/20 transition-all text-sm"
                >
                  {t('mobile.mirrorCancel') || 'Abbrechen'}
                </button>
                <button
                  onClick={() => {
                    setShowLeaveDialog(false);
                    haptic();
                    // Sync leave confirmation with desktop so both show/hide dialog together
                    onSendDesktopCommand('party_leave_confirm');
                  }}
                  className="flex-1 py-3 rounded-xl font-medium bg-red-500/20 border border-red-500/40 text-red-300 active:bg-red-500/30 transition-all text-sm"
                >
                  {t('dialogs.endParty') || 'Party beenden'}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
}MirrorGameLite.displayName = 'MirrorGameLite';
