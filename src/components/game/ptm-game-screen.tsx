'use client';

import { useEffect, useMemo, useRef, useCallback, memo } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/i18n/translations';
import { PLAYER_COLORS } from '@/types/game';
import { NOTE_WINDOW, VISIBLE_TOP, VISIBLE_RANGE } from '@/lib/game/note-utils';
import { GameBackground } from '@/components/game/game-background';
import { NoteHighway } from '@/components/game/note-highway';
import { SinglePlayerLyrics } from '@/components/game/single-player-lyrics';
import { GameCountdown } from '@/components/game/game-countdown';
import { GameProgressBar } from '@/components/game/game-hud';
import { TimeDisplay } from '@/components/game/game-hud';
import { AdIndicator } from '@/components/game/game-hud';
import { SongStartGateIndicator } from '@/components/game/game-hud';
import { MicIndicator } from '@/components/game/mic-indicator';
import { PtmTransitionOverlay } from '@/components/game/ptm-transition-overlay';
import { PtmSongResults, PtmSeriesResults } from '@/components/game/ptm-song-results';
import { PtmIntroScreen } from '@/components/game/ptm-intro-screen';
import { PtmPlayerRanking } from '@/components/game/ptm-player-ranking';
import { PtmHudPlayerScore } from '@/components/game/ptm-hud-player-score';
import { PtmHudControls } from '@/components/game/ptm-hud-controls';
import { usePtmGameLogic } from '@/components/game/ptm-game-hook';
import { usePartyStore } from '@/lib/game/party-store';
import { useNormalizedMediaVolume } from '@/hooks/use-normalized-media-volume';

// Re-export types for backward compatibility
export type { PassTheMicPlayer, PassTheMicSegment, PassTheMicSettings } from '@/components/game/ptm-types';

/** R111 (user 8): stable callbacks — the PTM screen re-renders ~40 fps on the
 *  currentTime state; inline arrow props (onVideoCanPlay / onYoutubeError)
 * got NEW identities every frame, defeating React.memo on the (now memoized)
 * HUD children and dragging GameBackground + its video children into every
 * per-frame render. Module-level noop + useCallback pin the identities. */
const NOOP = () => {};

/** R111 (user 8): memoized GameBackground — its props are all stable between
 * real game events (song/segment/ad/play state, songEnergy at 5 Hz), so it
 * drops out of the per-frame render load. */
const MemoGameBackground = memo(GameBackground);

// ===================== MAIN COMPONENT =====================

export function PtmGameScreen(props: Parameters<typeof usePtmGameLogic>[0]) {
  const { t } = useTranslation();
  const g = usePtmGameLogic(props);

  // react-hooks/refs: Refs NIE als Member-Expression (g.audioRef) im Render
  // lesen — der React-Compiler taintet sonst das gesamte g-Objekt und flaggt
  // jeden Property-Load ("Cannot access refs during render"). Einmalig am
  // Komponenten-Start destrukturieren; ab dann nur die lokalen Variablen in
  // JSX/Callbacks nutzen. (View-Model g bleibt unverändert.)
  const { audioRef, videoRef, videoLoadedRef } = g;

  const ptmSongSelection = usePartyStore((s) => s.ptmSongSelection);

  // 89-dB-Normalisierung + Master-Volume (User-Punkt 4): Der PTM-Screen lief
  // vorher VÖLLIG roh (volume 1.0, keine Regelung) — im Medley pro Snippet-
  // Song, sonst pro Song; Embedded-Audio-Songs laufen über das Video-Element.
  useNormalizedMediaVolume(
    g.audioSong?.audioUrl ? audioRef : videoRef,
    g.audioSong,
  );

  // R111 (user 8): stable callback identities for the memoized GameBackground
  // (the ref objects they close over are stable across renders).
  const handleVideoCanPlay = useCallback(() => {
    videoLoadedRef.current = true;
  }, [videoLoadedRef]);

  // ── Companion "Song beenden" (R37) ──
  // Any connected companion phone can end the current song early — same
  // handler as the desktop HUD's EndSongButton: record the round with
  // evaluation and advance to song-results. Guarded to the playing phase
  // (a stray command during intro/results/transition is a no-op).
  // NOTE: must be declared BEFORE the early returns below (Rules of Hooks).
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

  // R111 (user 8): stable currentPlayer object for the memoized MicIndicator —
  // identity changes only when the player (or its mic naming inputs) change.
  const currentPlayer = g.currentPlayer;
  const sharedMicName = g.safeSettings.sharedMicName
    || (g.safeSettings.micName && g.safeSettings.micName !== 'Standard' ? g.safeSettings.micName : undefined);
  const micIndicatorPlayer = useMemo(() => (
    currentPlayer ? { id: currentPlayer.id, name: currentPlayer.name, micName: sharedMicName } : null
  ), [currentPlayer, sharedMicName]);

  // Guard: no song
  if (!g.effectiveSong) {
    return (
      <div className="max-w-4xl mx-auto text-center py-20">
        <p className="text-white/60 mb-4">{t('gameScreen.noSongLoaded')}</p>
        <Button onClick={g.onEndGame}>{t('common.back')}</Button>
      </div>
    );
  }

  // ===================== INTRO PHASE =====================
  if (g.phase === 'intro') {
    return (
      <PtmIntroScreen
        currentPlayer={g.currentPlayer}
        isMedleyMode={g.isMedleyMode}
        medleySnippetCount={g.medleySnippetCount}
        safeSettings={g.safeSettings}
        seriesHistory={g.passTheMicSeriesHistory}
        mediaLoaded={g.mediaLoaded}
        startGame={g.startGame}
        audioSong={g.audioSong ?? undefined}
        isYouTube={g.isYouTube}
        audioRef={audioRef}
        videoRef={videoRef}
        playersCount={g.players.length}
        songSelectionMethod={ptmSongSelection}
      />
    );
  }

  // ===================== SONG RESULTS PHASE =====================
  if (g.phase === 'song-results') {
    return (
      <PtmSongResults
        songTitle={g.isMedleyMode ? 'Medley' : String(g.effectiveSong?.title ?? '')}
        songArtist={g.isMedleyMode ? '' : String(g.effectiveSong?.artist ?? '')}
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
        seriesHistory={g.passTheMicSeriesHistory.slice(0, -1)}
        roundNumber={g.passTheMicSeriesHistory.length}
        onNextSong={g.handleContinue}
        onEndSeries={g.handleEndSeries}
      />
    );
  }

  // ===================== SERIES RESULTS PHASE =====================
  if (g.phase === 'series-results') {
    return (
      <PtmSeriesResults
        seriesHistory={g.passTheMicSeriesHistory}
        players={g.players.map(p => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          color: p.color,
        }))}
        onContinue={g.handleContinueWithPlayers}
        onBackToSetup={g.handleEndSeriesComplete}
      />
    );
  }

  // ===================== FULLSCREEN GAMEPLAY =====================

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black">
      {/* Audio Element — PERSISTENT across medley snippets (no per-song key!).
          Keying by song id remounted the element at every PTM player handoff:
          each new snippet had to load + canplay + seek from scratch before
          play() could start — the audible handoff stutter. The same element
          now survives snippet switches; React swaps the src attribute (which
          restarts the media load per spec) and use-ptm-medley.ts waits for
          canplay and seeks to the snippet start on the persistent element. */}
      {g.audioSong?.audioUrl && (
        <audio
          ref={audioRef}
          src={g.audioSong.audioUrl}
          className="hidden"
          onEnded={g.handleMediaEnded}
          onError={g.handleMediaError}
          preload="auto"
        />
      )}

      {/* Hidden Video Element for embedded audio (fallback when no separate audio) */}
      {!g.audioSong?.audioUrl && g.audioSong?.videoBackground && !g.isYouTube && (
        <video
          key={`video-${g.audioSong.id}`}
          ref={videoRef}
          src={g.audioSong.videoBackground}
          className="hidden"
          muted={false}
          playsInline
          onEnded={g.handleMediaEnded}
          onError={g.handleMediaError}
          preload="auto"
        />
      )}

      {/* Game Area - Full Screen */}
      <div className="absolute inset-0 overflow-hidden">
        {/* Background — memoized (R111/user 8): stable props, drops out of the
            ~40 fps per-frame render load of the PTM screen */}
        <MemoGameBackground
          effectiveSong={g.audioSong}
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
          songEnergy={g.songEnergy}
          volume={0.8}
          videoRef={videoRef}
          onYoutubeTimeUpdate={g.onYoutubeTimeUpdate}
          onAdStart={g.handleAdStart}
          onAdEnd={g.handleAdEnd}
          onVideoEnded={g.handleBackgroundVideoEnded}
          onVideoCanPlay={handleVideoCanPlay}
          onYoutubeError={NOOP}
        />

        {/* Ad Indicator — platform-aware overlay (Einblendung über …).
            Suppressed while the MANUAL song-start gate is pending. */}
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

        {/* Countdown */}
        {g.phase === 'countdown' && (
          <GameCountdown countdown={g.countdown} />
        )}

        {/* Note Highway — single lane with current player color */}
        {(g.phase === 'playing' || g.phase === 'transitioning') && g.allNotes.length > 0 && (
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
        {(g.phase === 'playing' || g.phase === 'transitioning') && g.sortedLines.length > 0 && (
          <SinglePlayerLyrics
            sortedLines={g.sortedLines}
            currentTime={g.currentTime}
            playerColor={g.currentPlayer?.color || PLAYER_COLORS[0]}
            notePerformance={g.notePerformance}
            gameMode="pass-the-mic"
          />
        )}
      </div>

      {/* ═══════ PTM HUD OVERLAYS ═══════ */}

      {/* Player score (top-left) */}
      {(g.phase === 'playing' || g.phase === 'transitioning') && (
        <PtmHudPlayerScore
          players={g.players}
          currentPlayer={g.currentPlayer}
        />
      )}

      {/* Controls (top-center: song banner; top-left: Pause + End Song; top-right: Difficulty + Webcam + Fullscreen) */}
      {g.phase === 'playing' && (
        <PtmHudControls
          safeSettings={g.safeSettings}
          isPlaying={g.isPlaying}
          onTogglePause={g.togglePause}
          onEndSong={g.handleEndSong}
          songTitle={g.isMedleyMode ? 'Medley' : (g.effectiveSong?.title ?? null)}
          songArtist={g.isMedleyMode ? null : (g.effectiveSong?.artist ?? null)}
        />
      )}

      {/* Player Ranking — vertical left side, sorted by score (active player on top).
          Memoized (R111/user 8): scoreTick is the hook's forceRender counter —
          the players array identity is stable (playersRef), so the memo needs
          the explicit score-change signal. */}
      {(g.phase === 'playing' || g.phase === 'transitioning') && (
        <PtmPlayerRanking
          players={g.players}
          currentPlayerIndex={g.currentPlayerIndex}
          scoreTick={g.renderTick}
        />
      )}

      {/* Progress Bar (bottom) — snippet-relative in medley mode (resets
          per snippet instead of running past the first snippet's end) */}
      <GameProgressBar currentTime={g.hudCurrentTime} duration={g.hudDuration} />
      <TimeDisplay currentTime={g.hudCurrentTime} duration={g.hudDuration} />

      {/* Mic indicator (bottom-left) — shows which player sings on which mic.
          currentPlayer feeds the LIVE singer: the store roster is static
          after setup, so without it the indicator would keep naming the
          first mic player for the whole song (stale after every handoff).
          Memoized (R111/user 8): the currentPlayer object is built with
          useMemo so its identity changes only when the player changes. */}
      {(g.phase === 'playing' || g.phase === 'transitioning') && (
        <MicIndicator
          isPlaying={g.isPlaying}
          gameMode="pass-the-mic"
          currentPlayer={micIndicatorPlayer}
        />
      )}

      {/* ═══════ TRANSITION OVERLAY ═══════ */}
      <PtmTransitionOverlay
        visible={g.transitionVisible}
        nextPlayer={g.transitionNextPlayer}
        onSkip={g.completeTransition}
      />
    </div>
  );
}
