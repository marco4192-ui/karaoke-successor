'use client';

import { Button } from '@/components/ui/button';
import React, { useEffect, useRef } from 'react';
import { useTranslation } from '@/lib/i18n/translations';
import { PLAYER_COLORS } from '@/types/game';
import { NOTE_WINDOW, VISIBLE_TOP, VISIBLE_RANGE } from '@/lib/game/note-utils';
import { GameBackground } from '@/components/game/game-background';
import { NoteHighway } from '@/components/game/note-highway';
import { SinglePlayerLyrics } from '@/components/game/single-player-lyrics';
import { GameProgressBar } from '@/components/game/game-hud';
import { TimeDisplay } from '@/components/game/game-hud';
import { GameHudChrome } from '@/components/game/hud/game-hud-chrome';
import { PtmSongResults, PtmSeriesResults } from '@/components/game/ptm-song-results';
import { PtmPlayerRanking } from '@/components/game/ptm-player-ranking';
import { PtmHudPlayerScore } from '@/components/game/ptm-hud-player-score';
import { useCptmGameLogic } from '@/components/game/cptm-game-hook';
import { usePartyStore } from '@/lib/game/party-store';
import { useNormalizedMediaVolume } from '@/hooks/use-normalized-media-volume';
import { AdIndicator } from '@/components/game/game-hud';
import { SongStartGateIndicator } from '@/components/game/game-hud';
import type { PtmPlayer } from '@/components/game/ptm-types';

// Re-export types for backward compatibility
export type { CptmPlayer, CptmSegment, CptmSettings, CptmRoundResult } from '@/components/game/cptm-types';

// ===================== HELPERS =====================

/**
 * Map CptmPlayer[] → PtmPlayer[] for reuse of PtM UI components.
 * CptmPlayer is structurally compatible minus `isActive` and `micId`.
 */
function toPtmPlayers(players: Parameters<typeof useCptmGameLogic>[0]['players']): PtmPlayer[] {
  return players.map(p => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    score: p.score,
    notesHit: p.notesHit,
    notesMissed: p.notesMissed,
    combo: p.combo,
    maxCombo: p.maxCombo,
    isActive: false,
    segmentsSung: p.segmentsSung,
  }));
}

// ===================== MAIN COMPONENT =====================

export function CptmGameScreen(props: Parameters<typeof useCptmGameLogic>[0]) {
  const { t } = useTranslation();
  const g = useCptmGameLogic(props);

  // react-hooks/refs: Refs NIE als Member-Expression (g.audioRef) im Render
  // lesen — der React-Compiler taintet sonst das gesamte g-Objekt und flaggt
  // jeden Property-Load ("Cannot access refs during render"). Einmalig am
  // Komponenten-Start destrukturieren; ab dann nur die lokalen Variablen in
  // JSX/Callbacks nutzen. (View-Model g bleibt unverändert.)
  const { audioRef, videoRef } = g;

  // 89-dB-Normalisierung + Master-Volume (User-Punkt 4): CPTM lief vorher
  // VÖLLIG roh (volume 1.0) — jetzt pro (Medley-)Snippet-Song geregelt.
  useNormalizedMediaVolume(
    g.audioSong?.audioUrl ? audioRef : videoRef,
    g.audioSong,
  );
  const cptmSongSelection = usePartyStore((s) => s.cptmSongSelection);
  const cptmSettings = usePartyStore((s) => s.cptmSettings);
  const cptmDifficulty = cptmSettings?.difficulty ?? 'medium';

  // ── R51/Bug13 — CPTM Starting-Screen: Bestätigungs-Übersicht ──
  // Jeder Companion-Teilnehmer bestätigt den Start per Start-Button
  // (cptm_confirm_start:<playerId>). Der Desktop zeigt, wer bereit ist und
  // wer noch fehlt, und startet AUTOMATISCH, sobald alle bestätigt haben
  // (und die Medien geladen sind). Der Desktop-Button bleibt als manueller
  // Force-Start für den Host erhalten (z. B. wenn ein Handy leer ist).
  const cptmStartConfirmed = usePartyStore((s) => s.cptmStartConfirmed);
  const setCptmStartConfirmed = usePartyStore((s) => s.setCptmStartConfirmed);

  // Bestätigungen bei jedem (Neu-)Mount der Intro-Phase zurücksetzen — jede
  // neue Runde (Vote/Bibliothek/Weiter) mountet den Screen neu.
  useEffect(() => {
    setCptmStartConfirmed([]);
  }, [setCptmStartConfirmed]);

  const allConfirmed = g.players.length > 0 && g.players.every(p => cptmStartConfirmed.includes(p.id));

  // Auto-Start, sobald ALLE Spieler bestätigt haben + Medien bereit sind.
  // Ref-Guard verhindert Doppel-Starts bei Re-Renders.
  // (Lokale Destrukturierung statt g.*-Membern im Effect-Body: react-hooks/
  //  exhaustive-deps verlangt bei Member-Expressions sonst das ganze g-Objekt
  //  als Dependency.)
  const autoStartRef = useRef(false);
  const { phase, mediaLoaded, startGame } = g;
  useEffect(() => {
    if (phase !== 'intro' || !allConfirmed || !mediaLoaded || autoStartRef.current) return;
    autoStartRef.current = true;
    void startGame();
  }, [phase, allConfirmed, mediaLoaded, startGame]);

  // ── Companion "Song beenden" (R37) ──
  // Any connected companion phone can end the current song early — same
  // handler as the desktop HUD's EndSongButton: record the round with
  // evaluation, advance to song-results, signal the next turn. Guarded to
  // the playing phase (stray commands elsewhere are no-ops).
  // NOTE: must be declared BEFORE the early return below (Rules of Hooks).
  // react-hooks/refs: die Ref-Inhalts-Synchronisation läuft in einem
  // dep-losen useEffect (kanonisches "latest value"-Muster) statt als
  // Schreibzugriff während des Renders — der Event-Listener liest die Refs
  // erst zum Event-Zeitpunkt, der verzögerte Sync ist dafür irrelevant.
  const endSongPhaseRef = useRef(g.phase);
  const endSongHandlerRef = useRef(g.handleEndSong);
  useEffect(() => {
    endSongPhaseRef.current = g.phase;
    endSongHandlerRef.current = g.handleEndSong;
  });
  useEffect(() => {
    const onEndSong = () => {
      if (endSongPhaseRef.current === 'playing') endSongHandlerRef.current();
    };
    window.addEventListener('karaoke-end-song', onEndSong);
    return () => window.removeEventListener('karaoke-end-song', onEndSong);
  }, []);

  // ── Guard: no effective song ──
  if (!g.effectiveSong) {
    return (
      <div className="max-w-4xl mx-auto text-center py-20">
        <p className="text-white/60 mb-4">{t('gameScreen.noSongLoaded')}</p>
        <Button onClick={g.onEndGame}>{t('common.back')}</Button>
      </div>
    );
  }

  // ── Map current players for PtM UI components ──
  const ptmPlayers = toPtmPlayers(g.players);

  // ===================== INTRO PHASE =====================
  if (g.phase === 'intro') {
    // Song name shown only when explicitly chosen (library/vote) — hidden for random
    const songSelectionMethod = cptmSongSelection;
    const showSong = songSelectionMethod === 'library' || songSelectionMethod === 'vote';
    // The player who starts singing (first turn) — highlighted as start player
    const startPlayer = g.players[0];
    return (
      <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-gradient-to-b from-zinc-900 via-black to-zinc-900 px-4 overflow-y-auto">
        <div className="flex flex-col items-center max-w-md w-full animate-in fade-in zoom-in-95 duration-500 py-8">
          {/* CPtM Icon */}
          <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-cyan-500 to-emerald-500 flex items-center justify-center mb-6 shadow-2xl">
            <span className="text-5xl">📱</span>
          </div>

          {/* Title */}
          <h1 className="text-3xl sm:text-4xl font-black text-white mb-2 text-center">
            {t('companionSingalong.introTitle')}
          </h1>
          <h2 className="text-2xl sm:text-3xl font-bold text-cyan-400 mb-1 text-center">
            {t('companionSingalong.introSubtitle')}
          </h2>
          <p className="text-white/40 text-sm mb-6 text-center">
            {t('companionSingalong.introDescription')}
          </p>

          {/* Song — name hidden when randomly selected */}
          <div className={`w-full rounded-xl px-6 py-4 mb-6 text-center border ${
            showSong
              ? 'bg-gradient-to-r from-cyan-500/20 to-emerald-500/20 border-cyan-500/30'
              : 'bg-white/5 border-white/10'
          }`}>
            <div className="text-xs text-white/60 uppercase tracking-wider mb-1">{t('partyStarting.song')}</div>
            {showSong ? (
              <>
                <div className="text-lg font-bold text-white truncate">🎵 {g.effectiveSong.title}</div>
                <div className="text-sm text-white/60 truncate">{g.effectiveSong.artist}</div>
              </>
            ) : (
              <div className="text-base font-medium text-white/70">🎲 {t('unifiedSetup.randomSongDesc')}</div>
            )}
          </div>

          {/* Participants (small boxes) with start-player highlight +
              R51/Bug13: confirmation state (✓ ready / ⏳ waiting) */}
          <div className="flex flex-wrap justify-center gap-2 mb-4 max-w-md">
            {g.players.map((p, idx) => {
              const confirmed = cptmStartConfirmed.includes(p.id);
              return (
              <div
                key={p.id}
                className={`relative flex flex-col items-center w-20 rounded-xl p-2 border-2 transition-all duration-300 ${
                  confirmed
                    ? 'bg-emerald-500/20 border-emerald-400/60 shadow-[0_0_12px_rgba(16,185,129,0.3)]'
                    : idx === 0
                      ? 'bg-gradient-to-br from-cyan-500 to-emerald-500 border-white/50 shadow-lg scale-105'
                      : 'bg-white/5 border-white/10'
                }`}
                data-testid={`cptm-starting-player-${p.name}`}
              >
                {idx === 0 && !confirmed && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-white text-black text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap shadow">
                    ▶ {t('partyStarting.startPlayer')}
                  </span>
                )}
                {confirmed && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-emerald-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap shadow">
                    {t('partyStarting.confirmedBadge')}
                  </span>
                )}
                {p.avatar ? (
                  <img src={p.avatar} alt={p.name} className={`w-10 h-10 rounded-full object-cover border-2 mb-1 ${confirmed ? 'border-emerald-400/70' : 'border-white/30'}`} />
                ) : (
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white border-2 mb-1 ${confirmed ? 'border-emerald-400/70' : 'border-white/30'}`} style={{ backgroundColor: p.color }}>
                    {p.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <span className="text-xs font-semibold text-white truncate w-full text-center">{p.name}</span>
                <span className={`text-[9px] ${confirmed ? 'text-emerald-300' : 'text-white/50'}`}>
                  📱 {confirmed ? t('partyStarting.confirmedBadge') : t('partyStarting.waitingBadge')}
                </span>
              </div>
              );
            })}
          </div>
          <div className="text-white/40 text-xs mb-4 flex items-center gap-1.5">
            <span className="text-base">🎤</span>
            {g.players.length} {t('passTheMic.players')}
          </div>

          {/* R51/Bug13 — Confirmation progress + auto-start hint */}
          <div
            className={`w-full max-w-md rounded-xl px-4 py-3 mb-4 text-center border ${
              allConfirmed
                ? 'bg-emerald-500/15 border-emerald-400/40'
                : 'bg-cyan-500/10 border-cyan-400/25'
            }`}
            data-testid="cptm-confirmation-progress"
          >
            <p className={`text-sm font-semibold ${allConfirmed ? 'text-emerald-300' : 'text-cyan-300'}`}>
              {t('partyStarting.confirmationProgress')
                .replace('{n}', String(cptmStartConfirmed.length))
                .replace('{m}', String(g.players.length))}
            </p>
            <p className="text-white/40 text-xs mt-1">
              {g.mediaLoaded
                ? t('partyStarting.autoStartHint')
                : (t('gameScreen.loadingMedia') || t('gameScreen.loading'))}
            </p>
          </div>

          {/* Media loaded indicator */}
          {!g.mediaLoaded && (
            <div className="flex items-center gap-2 text-white/40 text-sm mb-4">
              <div className="w-4 h-4 border-2 border-white/30 border-t-cyan-400 rounded-full animate-spin" />
              {t('gameScreen.loadingMedia') || t('gameScreen.loading')}
            </div>
          )}

          {/* Start Button — data-testid ermöglicht das remote Anklicken durch
              den kontrollierenden Companion (handleRemotePartyStart). */}
          <Button
            onClick={g.startGame}
            disabled={!g.mediaLoaded}
            data-testid="ptm-start-button"
            className="w-full py-4 text-lg bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {g.mediaLoaded
              ? t('passTheMic.startSinging')
              : t('gameScreen.loading')}
          </Button>
          {startPlayer && (
            <p className="text-white/30 text-xs mt-3 text-center">
              {t('partyStarting.startPlayerHint').replace('{name}', startPlayer.name)}
            </p>
          )}
        </div>
      </div>
    );
  }

  // ===================== SONG RESULTS PHASE =====================
  if (g.phase === 'song-results') {
    return (
      <PtmSongResults
        songTitle={g.effectiveSong.title}
        songArtist={g.effectiveSong.artist}
        playerScores={g.players.map(p => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          color: p.color,
          score: p.score,
          notesHit: p.notesHit,
          notesMissed: p.notesMissed,
          combo: p.combo,
          maxCombo: p.maxCombo,
          segmentsSung: p.segmentsSung,
        }))}
        seriesHistory={g.cptmSeriesHistory.slice(0, -1)}
        roundNumber={g.cptmSeriesHistory.length}
        onNextSong={g.handleContinue}
        onEndSeries={g.handleEndSeries}
      />
    );
  }

  // ===================== SERIES RESULTS PHASE =====================
  if (g.phase === 'series-results') {
    return (
      <PtmSeriesResults
        seriesHistory={g.cptmSeriesHistory}
        players={g.players.map(p => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          color: p.color,
        }))}
        onContinue={g.handleContinue}
        onBackToSetup={g.handleEndSeriesComplete}
      />
    );
  }

  // ===================== FULLSCREEN GAMEPLAY (countdown + playing) =====================
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black">
      {/* ── Audio Element — PERSISTENT across medley snippets (no per-song
          key, same wiring as PTM). The medley sub-hook swaps the src and
          seeks per snippet; a remount-per-song would reload + canplay + seek
          at every player handoff (audible stutter). ── */}
      {g.audioSong?.audioUrl && (
        <audio
          ref={audioRef}
          src={g.audioSong.audioUrl}
          className="hidden"
          onEnded={g.handleMediaEnded}
          onError={g.handleMedleyMediaError}
          preload="auto"
        />
      )}

      {/* ── Hidden Video Element for embedded audio (fallback) ──
          Full-stream songs (platform player provides audio) render NO video
          element — GameBackground mounts the platform player instead. */}
      {!g.audioSong?.audioUrl && g.audioSong?.videoBackground && !g.usePlatformAudio && (
        <video
          key={`video-${g.audioSong.id}`}
          ref={videoRef}
          src={g.audioSong.videoBackground}
          className="hidden"
          muted={false}
          playsInline
          onEnded={g.handleMediaEnded}
          onError={g.handleMedleyMediaError}
          preload="auto"
        />
      )}

      {/* ── Game Area — Full Screen ── */}
      <div className="absolute inset-0 overflow-hidden">
        {/* Background — platform-aware: for full-stream songs the streaming
            player (YouTube/Dailymotion/Vimeo/Rutube/VK/Bilibili/Niconico)
            renders here and provides BOTH video and audio. */}
        <GameBackground
          effectiveSong={g.audioSong ?? g.effectiveSong}
          showBackgroundVideo={g.showBackgroundVideo}
          useAnimatedBackground={g.useAnimatedBackground}
          isYouTube={g.isYouTube}
          youtubeVideoId={g.youtubeVideoId}
          useYouTubeAudio={g.useYouTubeAudio}
          videoPlatform={g.videoPlatform}
          platformVideoUrl={g.platformVideoUrl}
          usePlatformAudio={g.usePlatformAudio}
          manualStartConfirmed={g.manualStartConfirmed}
          onManualGateRequired={g.requestManualGate}
          isPlaying={g.isPlaying}
          isAdPlaying={g.isAdPlaying}
          songEnergy={0}
          volume={0.8}
          videoRef={videoRef}
          onYoutubeTimeUpdate={g.onYoutubeTimeUpdate}
          onAdStart={g.handleAdStart}
          onAdEnd={g.handleAdEnd}
          onVideoEnded={g.handleBackgroundVideoEnded}
          onVideoCanPlay={() => {}}
          onYoutubeError={() => {}}
        />

        {/* Ad Indicator — platform streams may run ads before/during the
            song; the game is paused meanwhile. Suppressed while the manual
            song-start gate is pending. */}
        {!g.manualStartPending && (
          <AdIndicator isAdPlaying={g.isAdPlaying} adCountdown={g.adCountdown ?? 0} platformLabel={g.adPlatformLabel} />
        )}

        {/* Manual song-start gate (Bilibili / Niconico-API-dead) */}
        <SongStartGateIndicator
          pending={g.manualStartPending}
          platformLabel={g.adPlatformLabel}
          onConfirm={g.confirmManualStart}
        />

        {/* Dark Overlay for visibility */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/50 z-5" />

        {/* DO-NOT-CHANGE: CPTM has no countdown overlay — players switch seamlessly via companion signals */}

        {/* Note Highway — single lane with current player color */}
        {g.phase === 'playing' && g.allNotes.length > 0 && (
          <NoteHighway
            visibleNotes={g.visibleNotes}
            currentTime={g.currentTime}
            pitchStats={g.pitchStats}
            notePerformance={g.notePerformance}
            singLinePosition={20}
            noteWindow={NOTE_WINDOW}
            playerColor={g.currentPlayer?.color || PLAYER_COLORS[0]}
            showPlayerLabel={false}
            visibleTop={VISIBLE_TOP}
            visibleRange={VISIBLE_RANGE}
          />
        )}

        {/* Lyrics Display */}
        {g.phase === 'playing' && g.sortedLines.length > 0 && (
          <SinglePlayerLyrics
            sortedLines={g.sortedLines}
            currentTime={g.currentTime}
            playerColor={g.currentPlayer?.color || PLAYER_COLORS[0]}
            notePerformance={g.notePerformance}
            gameMode="companion-singalong"
          />
        )}
      </div>

      {/* ═══════ HUD OVERLAYS (unified layout: PTM as model) ═══════ */}

      {/* Top-left: Pause + End Song • Top-center: song banner • Top-right: Difficulty + Webcam + Fullscreen */}
      {g.phase === 'playing' && (
        <GameHudChrome
          isPlaying={g.isPlaying}
          onTogglePause={g.showPauseDialog}
          onEndSong={g.handleEndSong}
          difficulty={cptmDifficulty}
          songTitle={g.effectiveSong.title}
          songArtist={g.effectiveSong.artist}
        />
      )}

      {/* Now Singing — prominent top-center card incl. live score (pattern C) */}
      {g.phase === 'playing' && g.currentPlayer && (
        <PtmHudPlayerScore
          players={ptmPlayers}
          currentPlayer={ptmPlayers.find(p => p.id === g.currentPlayer?.id)}
        />
      )}

      {/* Player Ranking — vertical left side with live ranking; active singer highlighted */}
      {g.phase === 'playing' && (
        <PtmPlayerRanking
          players={ptmPlayers}
          currentPlayerIndex={g.currentPlayerIndex}
        />
      )}

      {/* Progress Bar (bottom) — snippet-relative in medley mode (resets
          per snippet instead of running past the first snippet's end) */}
      <GameProgressBar currentTime={g.hudCurrentTime} duration={g.hudDuration} />
      <TimeDisplay currentTime={g.hudCurrentTime} duration={g.hudDuration} />
    </div>
  );
}
