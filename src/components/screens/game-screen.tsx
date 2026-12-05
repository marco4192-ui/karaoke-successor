'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { PLAYER_COLORS } from '@/types/game';
import { SING_LINE_POSITION, NOTE_WINDOW, VISIBLE_TOP, VISIBLE_RANGE } from '@/lib/game/note-utils';
import { perfDiag } from '@/lib/game/perf-diagnostics';
import { useTranslation } from '@/lib/i18n/translations';
import { WebcamBackground, WebcamQuickControls } from '@/components/game/webcam-background';
import { FullscreenButton } from '@/components/game/hud/fullscreen-button';
import { SongTitleBanner } from '@/components/game/hud/song-title-banner';
import { PauseButton } from '@/components/game/hud/pause-button';
import { EndSongButton } from '@/components/game/hud/end-song-button';
import { ScoreEventsDisplay } from '@/components/game/score-events-display';
import { PracticePanel } from '@/components/game/practice-panel';
import { ProminentScoreDisplay } from '@/components/game/prominent-score-display';
import { ParticleSystem, ComboFireEffect } from '@/components/game/visual-effects';
import { GameBackground } from '@/components/game/game-background';
import { DuetNoteHighway } from '@/components/game/duet-note-highway';
import { NoteHighway } from '@/components/game/note-highway';
import { NoteLane } from '@/components/game/note-lane';
import { SinglePlayerLyrics } from '@/components/game/single-player-lyrics';
import { GameCountdown } from '@/components/game/game-countdown';
import { GameScoreDisplay } from '@/components/game/game-score-display';
import {
  AudioEffectsButton,
  AudioEffectsPanel,
  AdIndicator,
  SongStartGateIndicator,
  GameProgressBar,
  TimeDisplay,
} from '@/components/game/game-hud';
import { MicIndicator } from '@/components/game/mic-indicator';
import { MidiAudioSource } from '@/components/game/midi-audio-source';
import { useGameScreenLogic } from '@/components/screens/game-screen-hook';

// ===================== GAME SCREEN =====================

// R121/R135: Render-Start-Zeitmarke für die screenCommit-Messung (siehe
// useLayoutEffect in GameScreen). Das Lesen der Uhr ist per Definition
// nebenläufig/impure — im Component-Body löst es react-hooks/purity aus,
// und der Schreibzugriff auf renderStartRef während des Renders zusätzlich
// react-hooks/refs. Bewusst als modul-globale Diagnose-Variable gelöst:
// markGameScreenRenderStart() wird ausschließlich vom Body DIESER
// Komponente gerufen, der Layout-Effect liest danach den Start des jüngsten
// Render-Passes. StrictMode-Double-Render überschreibt harmlos — gemessen
// wird ohnehin der letzte Pass vor dem Commit. (perfDiag selbst ist vor dem
// ersten Overlay-Aufruf ein No-Op, die Messung kostet nur einen Timestamp.)
let gameScreenRenderStart = 0;
function markGameScreenRenderStart(): void {
  gameScreenRenderStart =
    typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function GameScreen(props: Parameters<typeof useGameScreenLogic>[0]) {
  // R121 (Stocken-Diagnose): render-pass start of the CURRENT GameScreen
  // render, recorded at the top of the body on every pass and read by the
  // useLayoutEffect below (which React calls synchronously after the DOM
  // mutation, before paint). The span [render start → layout-effect end]
  // therefore covers React reconciliation + DOM mutation of the whole game
  // tree — the one hitch source the Shift+F9 report could not attribute yet
  // (React.Profiler is a NO-OP in production builds, so this measures from
  // the OUTSIDE).
  markGameScreenRenderStart();
  const { t } = useTranslation();
  const g = useGameScreenLogic(props);

  // react-hooks/refs: Refs dürfen NIE als Member-Expression (g.audioRef) im
  // Render gelesen werden — der React-Compiler taintet sonst das gesamte
  // g-Objekt und flaggt jeden Property-Load ("Cannot access refs during
  // render"). Einmalig am Komponenten-Start destrukturieren; ab dann nur noch
  // die lokalen Ref-Variablen in JSX/Callbacks nutzen. (Das View-Model g
  // selbst bleibt unverändert — alle übrigen g.*-Zugriffe bleiben sauber.)
  const { audioRef, videoRef, audioLoadedRef, videoLoadedRef, audioElRefCallback } = g;

  // R121: fires after EVERY commit (no dep array) — records the React
  // render+commit span for the hitch attribution (see
  // markGameScreenRenderStart above).
  useLayoutEffect(() => {
    perfDiag.span('screenCommit', performance.now() - gameScreenRenderStart);
  });

  // ── Companion "Song beenden" (R37) ──
  // Any connected companion phone can end the current song early — same
  // handler as the desktop HUD's EndSongButton (endGameAndCleanup → results).
  // Covers standard songs, tournament duels, missing-words/blind series and
  // rate-my-song on the game screen. Guarded to an actually playing song.
  // NOTE: must be declared BEFORE the early return below (Rules of Hooks).
  // react-hooks/refs: die Ref-Inhalts-Synchronisation läuft in einem
  // dep-losen useEffect (kanonisches "latest value"-Muster) statt als
  // Schreibzugriff während des Renders — der Event-Listener liest die Refs
  // erst zum Event-Zeitpunkt, der verzögerte Sync ist dafür irrelevant.
  const endSongPlayingRef = useRef(g.isPlaying);
  const endSongHandlerRef = useRef(g.endGameAndCleanup);
  useEffect(() => {
    endSongPlayingRef.current = g.isPlaying;
    endSongHandlerRef.current = g.endGameAndCleanup;
  });
  useEffect(() => {
    const onEndSong = () => {
      if (endSongPlayingRef.current) endSongHandlerRef.current();
    };
    window.addEventListener('karaoke-end-song', onEndSong);
    return () => window.removeEventListener('karaoke-end-song', onEndSong);
  }, []);

  if (!g.song) {
    return (
      <div className="max-w-4xl mx-auto text-center py-20">
        <p className="text-white/60 mb-4">{t('gameScreen.noSongSelected')}</p>
        <Button onClick={props.onBack} className="bg-gradient-to-r from-cyan-500 to-purple-500 hover:from-cyan-400 hover:to-purple-400 text-white">{t('gameScreen.backToLibrary')}</Button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black">
      {/* Header Overlay (unified layout: icon Pause + End Song top-left) */}
      <div className="absolute top-0 left-0 right-0 z-20 flex items-center justify-between px-4 py-2 bg-gradient-to-b from-black/70 to-transparent">
        {/* Top-left cluster: Pause (icon) + End Song panel, song title banner
            20px to its right (gap-5 = 20px, user request item 7 — NOT centered) */}
        <div className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-1.5 rounded-2xl bg-black/35 backdrop-blur-md border border-white/10 p-1.5 shadow-lg shadow-black/40">
            <PauseButton
            isPlaying={g.isPlaying}
            onTogglePause={() => {
              if (props.onPause) {
                props.onPause();
              } else {
                g.abortGameLoop();
                g.stop();
                if (g.audioEffects) g.audioEffects.disconnect();
                // Imperative DOM-Bereinigung: Media-Elemente pausieren und
                // zurückspulen (lokale Ref-Variablen — Ref-Mutation im
                // Event-Handler ist laut React-Compiler-Regeln erlaubt).
                if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
                if (videoRef.current) { videoRef.current.pause(); videoRef.current.currentTime = 0; }
                g.nativeAudio.stop().catch(() => {});
                g.setIsPlaying(false);
                g.resetScoring();
                props.onBack();
              }
            }}
          />
          <EndSongButton onEndSong={g.endGameAndCleanup} disabled={!g.isPlaying} />

          {/* Pattern B — Rate my Song: single player name next to the pause button (no score in this mode) */}
          {g.gameState.gameMode === 'rate-my-song' && g.gameState.players[0] && (
            <div className="flex items-center gap-2 ml-1 bg-black/40 backdrop-blur-md rounded-full pl-1 pr-3 py-1 border border-white/10">
              {g.gameState.players[0].avatar ? (
                <img src={g.gameState.players[0].avatar} alt={g.gameState.players[0].name} className="w-7 h-7 rounded-full object-cover border border-white/30" />
              ) : (
                <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white" style={{ backgroundColor: g.gameState.players[0].color || '#FF6B6B' }}>
                  {g.gameState.players[0].name?.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="text-sm font-semibold text-white/90">{g.gameState.players[0].name}</span>
            </div>
          )}
        </div>

        {/* Song banner (Artist — Title) 20px right of the Pause/Skip panel (user item 7) */}
        <SongTitleBanner
          title={g.gameState.currentSong?.title ?? null}
          artist={g.gameState.currentSong?.artist ?? null}
        />
        </div>

        {/* Low-perf indicator (right next to the banner when active) */}
        {g.isLowPerf && (
          <span className="text-xs text-orange-400/80 font-medium px-2 py-1 bg-orange-500/10 rounded">{t('gameScreen.lowPerf')}</span>
        )}

        {/* MIDI music indicator — the song's music is synthesized live */}
        {g.midiMusicActive && (
          <span className="text-xs text-emerald-400/80 font-medium px-2 py-1 bg-emerald-500/10 rounded">{t('gameScreen.midiSynth')}</span>
        )}

        {/* Right: Fullscreen > Difficulty > Webcam (right to left) — matching glass panel */}
        <div className="flex items-center gap-1.5 rounded-2xl bg-black/35 backdrop-blur-md border border-white/10 p-1.5 shadow-lg shadow-black/40">
          <GameScoreDisplay
            difficulty={g.gameState.difficulty}
            activeChallenge={g.activeChallenge}
            timeRemaining={g.timeRemaining}
          />
          {!g.isLowPerf && (
            <WebcamQuickControls
              config={g.webcamConfig}
              onConfigChange={g.updateWebcamConfig}
            />
          )}
          <FullscreenButton />
        </div>
      </div>

      {/* R111 (user 10): the Blind / Missing Words INFO OVERLAY (countdown
          banner + active pill) was REMOVED on user request — the hidden/
          blind sections now start without the visual announcement. The
          audible attention cues (useModeWarningCues) stay intact so singers
          still get a subtle heads-up. */}

      {/* Audio Element - Primary audio source for songs with separate audio file */}
      {/* key=song.id forces React to create a fresh DOM element per song,
          preventing "already connected to different MediaElementSourceNode" errors
          when useSongEnergy calls createMediaElementSource */}
      {/* MIDI/KAR music: no <audio> element — the bridge assigns an
          HTMLAudioElement-compatible Web Audio synth adapter to audioRef. */}
      {g.effectiveSong?.audioUrl && !g.midiMusicActive && (
        <audio
          key={g.effectiveSong.id}
          ref={audioElRefCallback}
          src={g.effectiveSong.audioUrl}
          className="hidden"
          onEnded={g.endGameAndCleanup}
          onError={(e) => {
            const audio = e.currentTarget;
            // eslint-disable-next-line no-console
            console.error('[GameScreen] Audio element error:', {
              error: audio.error,
              networkState: audio.networkState,
              readyState: audio.readyState,
              src: audio.src?.substring(0, 50)
            });
          }}
          onCanPlay={() => { audioLoadedRef.current = true; }}
          preload="auto"
        />
      )}
      {g.midiMusicActive && g.effectiveSong?.audioUrl && (
        <MidiAudioSource
          audioRef={audioRef}
          audioUrl={g.effectiveSong.audioUrl}
          songId={g.effectiveSong.id}
          masterVolume={g.masterVolume}
          onEnded={g.endGameAndCleanup}
          onReady={() => { audioLoadedRef.current = true; }}
        />
      )}

      {/* Hidden Video Element for embedded audio (when video has audio but we don't show it) */}
      {g.effectiveSong?.hasEmbeddedAudio && g.effectiveSong?.videoBackground && !g.showBackgroundVideo && !g.isYouTube && !g.effectiveSong?.audioUrl && (
        <video
          key={`video-${g.effectiveSong.id}`}
          ref={videoRef}
          src={g.effectiveSong.videoBackground}
          className="hidden"
          muted={false}
          playsInline
          onEnded={g.endGameAndCleanup}
          preload="auto"
        />
      )}

      {/* Game Area - Full Screen */}
      <div className="absolute inset-0 overflow-hidden">
        {/* Background layer — in low-perf mode: no video, no animated bg, no song energy */}
        <GameBackground
          effectiveSong={g.effectiveSong}
          showBackgroundVideo={!g.isLowPerf && g.showBackgroundVideo}
          useAnimatedBackground={!g.isLowPerf && g.useAnimatedBackground}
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
          songEnergy={g.isLowPerf ? 0 : (g.songEnergy ?? 0)}
          volume={g.volume}
          videoRef={videoRef}
          onYoutubeTimeUpdate={g.setYoutubeTime}
          onAdStart={g.handleAdStart}
          onAdEnd={g.handleAdEnd}
          onVideoEnded={g.endGameAndCleanup}
          onVideoCanPlay={() => { videoLoadedRef.current = true; }}
          onYoutubeError={(errorCode) => {
            const messages: Record<number, string> = {
              100: t('gameScreen.youtubeErrorDeleted'),
              101: t('gameScreen.youtubeErrorEmbed'),
              150: t('gameScreen.youtubeErrorVevo'),
              2: t('gameScreen.youtubeErrorInvalid'),
              5: t('gameScreen.youtubeErrorHtml5'),
              1000: t('gameScreen.videoErrorGeo'),
            };
            // Platform-aware fallback: generic message for non-YouTube players
            const fallback = g.videoPlatform && g.videoPlatform !== 'youtube'
              ? t('gameScreen.videoErrorPlatform').replace('{platform}', g.adPlatformLabel).replace('{n}', String(errorCode))
              : t('gameScreen.youtubeErrorCode').replace('{n}', String(errorCode));
            g.setYoutubeError(messages[errorCode] || fallback);
            // eslint-disable-next-line no-console
            console.error('[GameScreen] Video platform error:', g.videoPlatform, errorCode);
          }}
        />

        {/* Webcam Background — disabled in low-performance mode */}
        {!g.isLowPerf && (
          <WebcamBackground
            config={g.webcamConfig}
            onConfigChange={g.updateWebcamConfig}
          />
        )}

        {/* Countdown */}
        <GameCountdown countdown={g.countdown} />

        {/* Ad Indicator — platform-aware overlay (Einblendung über …).
            Suppressed while the MANUAL song-start gate is pending — the
            SongStartGateIndicator takes over the messaging then. */}
        {!g.manualStartPending && (
          <AdIndicator isAdPlaying={g.isAdPlaying} adCountdown={g.adCountdown ?? 0} platformLabel={g.adPlatformLabel} />
        )}

        {/* Manual song-start gate (Bilibili / Niconico-API-dead) —
            "start the video in the player, then confirm" */}
        <SongStartGateIndicator
          pending={g.manualStartPending}
          platformLabel={g.adPlatformLabel}
          onConfirm={g.confirmManualStart}
        />

        {/* YouTube Error Indicator */}
        {g.youtubeError && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 bg-red-500/90 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-lg max-w-md text-center">
            ⚠️ {g.youtubeError}
          </div>
        )}

        {/* Dark Overlay for better note visibility */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/50 z-5" />

        {/* Note Highway — use lightweight NoteLane in low-performance mode */}
        {g.isLowPerf ? (
          <NoteLane
            lyrics={g.timingData?.sortedLines || []}
            currentTime={g.gameState.currentTime}
            difficulty={g.gameState.difficulty}
            detectedPitch={g.pitchResult?.frequency ?? null}
            isBlindSection={g.gameState.isBlindSection}
            gameMode={g.gameState.gameMode}
            isBlindHardcore={g.gameState.blindHardcore}
            missingWordsIndices={g.gameState.missingWordsIndices}
            hardcoreMissingWords={g.gameState.hardcoreMissingWords}
          />
        ) : g.isDuetMode ? (
          <DuetNoteHighway
            p1VisibleNotes={g.p1VisibleNotes}
            p2VisibleNotes={g.p2VisibleNotes}
            p1PitchStats={g.p1PitchStats}
            p2PitchStats={g.p2PitchStats}
            currentTime={g.gameState.currentTime}
            p1State={g.gameState.players[0]}
            p2State={g.p2State}
            p2Player={g.gameState.players[1]}
            p1Lines={g.timingData?.p1Lines}
            p2Lines={g.timingData?.p2Lines}
            singLinePosition={SING_LINE_POSITION}
            noteWindow={NOTE_WINDOW}
            notePerformance={g.notePerformance}
            p2NotePerformance={g.p2NotePerformance}
            gameMode={g.gameState.gameMode}
            missingWordsIndices={g.gameState.missingWordsIndices}
            isBlindSection={g.gameState.isBlindSection}
            isBlindHardcore={g.gameState.blindHardcore}
            hardcoreMissingWords={g.gameState.hardcoreMissingWords}
            p1PlayerName={g.gameState.players[0]?.name || g.song?.duetPlayerNames?.[0] || t('prominentScore.player1')}
            p2PlayerName={g.gameState.players[1]?.name || g.song?.duetPlayerNames?.[1] || t('prominentScore.player2')}
          />
        ) : (
          <NoteHighway
            visibleNotes={g.visibleNotes}
            currentTime={g.gameState.currentTime}
            pitchStats={g.pitchStats}
            notePerformance={g.notePerformance}
            singLinePosition={SING_LINE_POSITION}
            noteWindow={NOTE_WINDOW}
            playerColor={PLAYER_COLORS[0]}
            showPlayerLabel={false}
            visibleTop={VISIBLE_TOP}
            visibleRange={VISIBLE_RANGE}
            isBlindSection={g.gameState.isBlindSection}
          />
        )}

        {/* Lyrics Display — NoteLane has built-in lyrics in low-perf mode */}
        {!g.isDuetMode && !g.isLowPerf && g.timingData && (
          <SinglePlayerLyrics
            sortedLines={g.timingData.sortedLines}
            currentTime={g.gameState.currentTime}
            playerColor={PLAYER_COLORS[0]}
            notePerformance={g.notePerformance}
            gameMode={g.gameState.gameMode}
            missingWordsIndices={g.gameState.missingWordsIndices}
            isBlindSection={g.gameState.isBlindSection}
            isBlindHardcore={g.gameState.blindHardcore}
            hardcoreMissingWords={g.gameState.hardcoreMissingWords}
            lyricsSize={g.lyricsSize}
          />
        )}

        {/* Mic Indicator — shows assigned mic + player during gameplay.
            R121: the currentTime prop is GONE — it was never read inside
            MicIndicator (visibility is timer- and player-change-driven),
            but it defeated the React.memo on every one of the ~40 store
            renders/s, re-reconciling a backdrop-blur card for nothing. */}
        <MicIndicator
          isPlaying={g.isPlaying}
          isDuetMode={g.isDuetMode}
          gameMode={g.gameState.gameMode}
        />

        {/* Audio Effects Button */}
        <AudioEffectsButton onClick={g.toggleAudioEffects} />

        {/* Audio Effects Panel */}
        <AudioEffectsPanel
          show={g.showAudioEffects}
          audioEffects={g.audioEffects}
          reverbAmount={g.reverbAmount}
          echoAmount={g.echoAmount}
          onReverbChange={g.setReverbAmount}
          onEchoChange={g.setEchoAmount}
          onApplyPreset={g.applyEffectPreset}
          vocalFilterAmount={g.vocalFilterAmount}
          onVocalFilterChange={g.setVocalFilterAmount}
          vocalFilterUnsupportedReason={g.vocalFilterUnsupportedReason}
          voiceFx={g.voiceFx}
          onVoiceFxChange={g.setVoiceFx}
          voiceFxAvailable={g.voiceFxAvailable}
        />

        {/* Progress Bar — uses actual media duration when available.
            R121: 250 ms-bucketed time — the bar's output changes by ≤ 0.1 %
            per bucket, but the memo + bucket takes it fully out of the
            ~40 store renders/s (no per-render width style mutation). */}
        <GameProgressBar
          currentTime={Math.floor(g.gameState.currentTime / 250) * 250}
          duration={g.displayDuration}
        />

        {/* Time Display — uses actual media duration when available.
            R121: 1 s-bucketed time — the text renders whole seconds, so
            the output is byte-identical while the memo skips ~39 of the
            ~40 store renders/s. */}
        <TimeDisplay
          currentTime={Math.floor(g.gameState.currentTime / 1000) * 1000}
          duration={g.displayDuration}
        />
      </div>

      <PracticePanel
        practiceMode={g.practiceMode}
        showControls={g.showPracticeControls}
        onToggleControls={() => g.setShowPracticeControls(!g.showPracticeControls)}
        onPracticeModeChange={(config) => g.setPracticeMode(p => ({ ...p, ...config }))}
      />

      {/* Score Events & Particles — disabled in low-performance mode */}
      {/* Score Events — hidden in Rate my Song (no score in this mode) */}
      {!g.isLowPerf && g.showParticles !== false && g.gameState.gameMode !== 'rate-my-song' && <ScoreEventsDisplay events={g.scoreEvents} maxVisible={3} isDuetMode={g.isDuetMode} />}
      {!g.isLowPerf && g.showParticles !== false && <ParticleSystem particles={g.particles} />}

      {/* Combo Fire Effect — disabled in low-performance mode */}
      {!g.isLowPerf && g.showCombo !== false && g.gameState.players[0]?.combo && g.gameState.players[0].combo >= 5 && (
        <div className="fixed bottom-32 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
          <ComboFireEffect combo={g.gameState.players[0].combo} isLarge={g.gameState.players[0].combo >= 20} />
        </div>
      )}

      {/* Prominent Score Display - Only for Single Player Mode (hidden in Rate my Song — pattern B: no score) */}
      {!g.isDuetMode && g.showScore !== false && g.gameState.gameMode !== 'rate-my-song' && <ProminentScoreDisplay player={g.gameState.players[0]} showCombo={g.showCombo !== false} />}
    </div>
  );
}

export { GameScreen };
