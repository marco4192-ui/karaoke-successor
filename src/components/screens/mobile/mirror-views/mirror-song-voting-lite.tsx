'use client';

import React, { useCallback } from 'react';
import type { GameState, MobileView } from '../mobile-types';
import { useTranslation } from '@/lib/i18n/translations';
import { useVoiceVote } from '@/hooks/use-voice-vote';

// ===================== Props =====================

interface MirrorSongVotingLiteProps {
  gameState: GameState;
  onNavigate: (v: MobileView) => void;
  onSendDesktopCommand: (command: string) => void;
}

// ===================== Hilfsfunktionen =====================

function haptic() {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(10);
  }
}

// ===================== Component =====================

export function MirrorSongVotingLite({ gameState, onSendDesktopCommand }: MirrorSongVotingLiteProps) {
    const { t } = useTranslation();
    const votingSongs = gameState.votingSongs || [];

    const handleVote = useCallback((songId: string) => {
      if (!songId) return;
      haptic();
      onSendDesktopCommand(`party_vote:${songId}`);
    }, [onSendDesktopCommand]);

    // ── Sprach-Abstimmung (R122, Nutzer-Report „Sprachabstimmung war nicht
    // aktiv“): DAS ist der Song-Karten-Kontext der ursprünglichen Idee —
    // „Zahl ansagen statt tippen“ funktioniert jetzt auch HIER (nicht nur
    // in der BR-In-Game-Abstimmung). ASR-Confirm-Schritt wie im BR: erkannte
    // Zahl + Song zeigen → abgeben oder nochmal sagen.
    const castVoiceVote = useCallback((number: number) => {
      const song = votingSongs[number - 1];
      if (!song) return;
      handleVote(song.id);
    }, [votingSongs, handleVote]);

    const voiceVote = useVoiceVote({
      // Die Route erkennt Zahlen 1–10 (Wortliste + Ziffern) — mehr Optionen
      // als Songs vorhanden sind, wären nicht ansagbar.
      maxOptions: () => Math.min(votingSongs.length, 10),
      onCast: castVoiceVote,
    });

    const handleBack = useCallback(() => {
      haptic();
      onSendDesktopCommand('party-setup');
    }, [onSendDesktopCommand]);

    return (
      <div className="flex flex-col gap-4 px-4 pb-8">
        {/* Header */}
        <div className="flex items-center justify-between py-2">
          <div className="flex items-center gap-2">
            <span className="text-xl">{'\u2728'}</span>
            <h2 className="text-lg font-semibold text-white">{t('mobile.mirrorSongVoting') || 'Song-Abstimmung'}</h2>
          </div>
          <span className="text-xs text-white/40">{votingSongs.length} {t('mobile.mirrorSongCount') || 'Songs'}</span>
        </div>

        {/* Hinweis */}
        <div className="flex items-center gap-2 rounded-xl bg-cyan-500/10 border border-cyan-400/20 px-3 py-2.5">
          <span className="text-sm">{'\u2139\uFE0F'}</span>
          <span className="text-xs text-cyan-300/80">{t('mobile.mirrorSongVotingHint2') || 'Waehle einen Song fuer das naechste Spiel aus!'}</span>
        </div>

        {/* Keine Songs */}
        {votingSongs.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl bg-white/5 border border-white/10 p-8">
            <span className="text-3xl">{'\u26A0'}</span>
            <p className="text-sm text-white/50 text-center">{t('mobile.mirrorNoVotingSongs') || 'Keine Songs zum Abstimmen verfuegbar'}</p>
          </div>
        ) : null}

        {/* Song-Liste mit nummerierten Buttons */}
        {votingSongs.length > 0 ? (
          <div className="flex flex-col gap-2.5">
            {votingSongs.map((song, idx) => (
              <button
                key={song.id}
                onClick={() => handleVote(song.id)}
                className={
                  'flex items-center gap-3 rounded-xl px-4 py-3 text-left transition-all active:scale-[0.98] ' +
                  'bg-white/5 border border-white/10 active:bg-amber-500/15 active:border-amber-400/30'
                }
              >
                <div className="shrink-0 w-10 h-10 rounded-lg bg-gradient-to-br from-amber-500/20 to-orange-500/20 border border-amber-400/30 flex items-center justify-center text-lg font-bold text-amber-400">
                  {idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">{song.title}</p>
                  <p className="truncate text-xs text-white/40">{song.artist}</p>
                </div>
                <span className="shrink-0 text-lg text-white/20">
                  {'\u25B6'}
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {/* Sprach-Vote (ASR): Zahl ansagen statt tippen — gleicher Baustein
            wie in der BR-Abstimmung (Confirm-Schritt, da die Wahl sofort
            gewertet wird). */}
        {votingSongs.length > 0 ? (
          voiceVote.ui.phase === 'confirm' ? (
            <div
              className="flex flex-col gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-3"
              data-testid="song-voting-voice-confirm"
            >
              <p className="text-[10px] text-white/60 truncate">
                🎙 {(t('mobile.voiceVoteRecognized') || 'Heard: "{text}"').replace('{text}', voiceVote.ui.text)}
              </p>
              <p className="text-sm font-semibold text-emerald-200 truncate">
                {voiceVote.ui.number}. {votingSongs[voiceVote.ui.number - 1]?.title}
                <span className="ml-1 text-xs font-normal text-white/40">{votingSongs[voiceVote.ui.number - 1]?.artist}</span>
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => voiceVote.confirm()}
                  className="flex-1 rounded-lg py-2 text-xs font-bold bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 active:scale-[0.98] transition-all"
                  data-testid="song-voting-voice-confirm-btn"
                >
                  ✓ {t('mobile.voiceVoteConfirm') || 'Stimme abgeben'}
                </button>
                <button
                  onClick={() => voiceVote.reset()}
                  className="flex-1 rounded-lg py-2 text-xs font-semibold bg-white/5 border border-white/15 text-white/60 active:scale-[0.98] transition-all"
                >
                  ↻ {t('mobile.voiceVoteRetry') || 'Nochmal sagen'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <button
                onClick={() => voiceVote.start()}
                disabled={voiceVote.busy}
                className={`flex items-center justify-center gap-2 w-full rounded-xl px-4 py-3 border transition-all active:scale-[0.98] ${
                  voiceVote.ui.phase === 'recording'
                    ? 'bg-red-500/20 border-red-400/50 text-red-200 animate-pulse'
                    : 'bg-white/5 border border-white/10 text-white/70 active:bg-white/10'
                } ${voiceVote.busy ? 'opacity-70' : ''}`}
                data-testid="song-voting-voice-vote"
                aria-label={t('mobile.voiceVoteButton') || 'Sprach-Vote'}
              >
                <span className="text-base">{voiceVote.ui.phase === 'recording' ? '⏺' : '🎙'}</span>
                <span className="text-xs font-semibold">
                  {voiceVote.ui.phase === 'recording'
                    ? (t('mobile.voiceVoteListening') || 'Zu hören… Sag 1, 2 oder 3')
                    : voiceVote.ui.phase === 'evaluating'
                      ? '…'
                      : (t('mobile.voiceVoteButton') || 'Sprach-Vote')}
                </span>
              </button>
              {voiceVote.ui.phase === 'error' && (
                <p className="text-[10px] text-red-300/80" data-testid="song-voting-voice-error">
                  {voiceVote.ui.message}
                </p>
              )}
              <p className="text-[10px] text-white/30 text-center">
                {t('mobile.voiceVoteHint') || 'Zahl ansagen statt tippen'}
              </p>
            </div>
          )
        ) : null}

        {/* Zurueck */}
        <button
          onClick={handleBack}
          className="w-full rounded-xl p-3 text-center text-sm font-medium bg-white/10 border border-white/20 text-white/70 active:scale-[0.98] transition-transform"
        >
          {'\u2190'} {t('mobile.mirrorBackToSetup') || 'Zurueck zum Setup'}
        </button>
      </div>
    );
}MirrorSongVotingLite.displayName = 'MirrorSongVotingLite';
