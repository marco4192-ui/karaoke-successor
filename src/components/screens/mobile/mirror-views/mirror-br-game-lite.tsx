'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { GameState, MobileView, PitchData } from '../mobile-types';
import { useTranslation } from '@/lib/i18n/translations';
import type { BrNoteTuple, BrNoteVisuals } from '@/hooks/use-mobile-br-scoring';
import { useVoiceVote } from '@/hooks/use-voice-vote';
import { BrNoteStream } from './br-note-stream';

// ===================== Props =====================

interface MirrorBrGameLiteProps {
  gameState: GameState;
  clientId: string | null;
  /** The companion's own profile id — used to find "me" in the BR roster. */
  profileId: string | null;
  profileName: string;
  /** Live pitch detected on THIS phone (from useMobilePitchDetection). */
  currentPitch?: PitchData | null;
  /** Whether this phone's microphone is currently capturing. */
  isMicListening?: boolean;
  /** 6.2: local BR scoring state computed ON THIS PHONE by
   *  use-mobile-br-scoring (own points + hit indicator — the all-players
   *  "Live singing" desktop monitor is gone). */
  brScoring?: { score: number; hitRate: number; onPitch: boolean; active: boolean } | null;
  /** 6.4: the loaded round notes for THIS phone's mini note stream. */
  brNotes?: BrNoteTuple[];
  /** 6.4: stable callback → desktop-timeline song position (ms) or null. */
  brGetSongPos?: () => number | null;
  /** R122: stable callback → live visual state (per-note hit fill + pitch
   *  trail) for the mini note stream. */
  brGetNoteVisuals?: () => BrNoteVisuals;
  onNavigate: (v: MobileView) => void;
  onSendDesktopCommand: (screen: string) => void;
  // Remote control takeover
  isRemoteLocked?: boolean;
  remoteLockedBy?: string | null;
  onAcquireRemote?: () => void;
}

// ===================== Helpers =====================

function haptic(pattern?: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern ?? 10);
  }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI note number → readable note name (e.g. 69 → "A4"). */
function midiToNoteLabel(note: number | null | undefined): string {
  if (note == null || !Number.isFinite(note)) return '—';
  const rounded = Math.round(note);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

// ===================== Component =====================

/**
 * Battle Royale in-game mirror (Item 8.1).
 *
 * The core BR companion experience: unlike CPTM there are no turns — ALL
 * players sing at the same time. Participating companion players get a live
 * "sing along" screen with their own pitch visualization and LOCAL scoring
 * feedback (6.2: the phone evaluates its own singing via use-mobile-br-scoring
 * and pushes the absolute score to the desktop), plus the live roster with
 * scores.
 */
export function MirrorBrGameLite({
  gameState, profileId, profileName, currentPitch, isMicListening, brScoring,
  brNotes, brGetSongPos, brGetNoteVisuals,
  onSendDesktopCommand, isRemoteLocked, remoteLockedBy, onAcquireRemote,
}: MirrorBrGameLiteProps) {
  const { t } = useTranslation();

  const br = gameState.brGameData;
  const players = br?.players ?? [];
  const me = profileId ? players.find(p => p.id === profileId) : undefined;
  const isResultsPhase = gameState.ptmPhase === 'series-results' || br?.status === 'completed';
  const isPlaying = gameState.isPlaying && br?.status === 'playing';
  const isVoting = br?.status === 'voting';
  const isCountdown = br?.status === 'countdown';
  // Voting (6.2): my own vote = the option whose votedPlayerIds contains my
  // profile id. -1 while I haven't voted yet (or no options yet).
  const brVoteOptions = isVoting ? (br?.voteOptions ?? []) : [];
  const myVoteIndex = profileId
    ? brVoteOptions.findIndex(o => (o.votedPlayerIds ?? []).includes(profileId))
    : -1;

  // ── Pause / leave dialog sync (same as the other game mirrors) ──
  const [showPauseOverlay, setShowPauseOverlay] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const isPauseOriginator = !!gameState.pauseInitiator && gameState.pauseInitiator === profileName;
  const desktopDialog = gameState.desktopDialog;
  useEffect(() => {
    if (desktopDialog === 'party-leave') {
      setShowLeaveDialog(true);
      setShowPauseOverlay(false);
    } else if (desktopDialog === 'song-pause') {
      setShowPauseOverlay(true);
      setShowLeaveDialog(false);
    } else {
      setShowPauseOverlay(false);
      setShowLeaveDialog(false);
    }
  }, [desktopDialog]);

  const handleCmd = useCallback(
    (cmd: string) => {
      haptic();
      onSendDesktopCommand(cmd);
    },
    [onSendDesktopCommand],
  );

  const handlePause = useCallback(() => {
    haptic();
    onSendDesktopCommand('companion_pause');
  }, [onSendDesktopCommand]);

  const handleResume = useCallback(() => {
    haptic();
    onSendDesktopCommand('companion_resume');
  }, [onSendDesktopCommand]);

  const handleAbort = useCallback(() => {
    haptic();
    onSendDesktopCommand('companion_end_early');
  }, [onSendDesktopCommand]);

  // ── Sprach-Abstimmung (Voice Vote, ASR): Zahl ansagen statt tippen ──
  // Wiederverwendbarer Hook (use-voice-vote): Aufnahme fix 2,5 s →
  // /api/voice-vote (z-ai-web-dev-sdk ASR, Server-seitig) → Bestätigungs-
  // schritt (BR-Stimmen sind UNWIDERRUFLICH — submitVote: erste Stimme
  // gewinnt), dann br_vote:<index>:<profileId> über den Command-Weg.
  const castVoiceVote = useCallback((number: number) => {
    if (!profileId) return;
    onSendDesktopCommand(`br_vote:${number - 1}:${profileId}`);
  }, [profileId, onSendDesktopCommand]);

  const voiceVote = useVoiceVote({
    maxOptions: () => brVoteOptions.length || 3,
    onCast: castVoiceVote,
  });
  const voiceVoteBusy = voiceVote.busy;

  // ── R124-2 (User-Report 2: „Companion wurde gar nicht gefragt“) ──
  // Auto-Prompt: sobald die Abstimmungs-Phase mit eigenen Optionen an-
  // steht und dieser Spieler noch nicht gewählt hat, zeigt das Handy
  // VON SICH AUS einen Countdown (3 → 2 → 1) und startet danach die
  // Sprach-Eingabe (Aufnahme + ASR + Bestätigung) — genau wie die
  // Desktop-Mikrofone ihre Session selbst starten. Ein Signatur-Key
  // (Runde + Optionen) verhindert Mehrfach-Starts; die Bestätigungs-
  // Stufe bleibt als Sicherheitsnetz (Stimmen sind unwiderruflich).
  // Wer die Auto-Aufnahme verpasst, tippt die Song-Karte oder den
  // 🎙-Knopf.
  const autoVoteSig = isVoting && brVoteOptions.length > 0 && profileId && myVoteIndex < 0 && me && !me.eliminated
    ? `${br?.roundNumber ?? 0}#${brVoteOptions.map(o => o.songName).join('|')}`
    : null;
  const autoVoteSigRef = useRef<string | null>(null);
  const voiceVoteAutoRef = useRef(voiceVote);
  voiceVoteAutoRef.current = voiceVote;
  // Countdown-Wert (3 → 2 → 1); null = keine Auto-Abstimmung aktiv.
  const [autoVoteCountdown, setAutoVoteCountdown] = useState<number | null>(null);

  // Neue Voting-Phase + noch nicht gewählt → Countdown anstoßen.
  useEffect(() => {
    if (!autoVoteSig || autoVoteSigRef.current === autoVoteSig) return;
    autoVoteSigRef.current = autoVoteSig; // schon gefragt merken
    haptic([80, 60, 80]);
    setAutoVoteCountdown(3);
  }, [autoVoteSig]);

  // Countdown-Ticker → bei 0 die Aufnahme starten.
  useEffect(() => {
    if (autoVoteCountdown == null) return;
    if (autoVoteCountdown <= 0) {
      setAutoVoteCountdown(null);
      const vv = voiceVoteAutoRef.current;
      if (!vv.busy && vv.ui.phase === 'idle') vv.start();
      return;
    }
    const t = setTimeout(() => {
      setAutoVoteCountdown(c => (c == null ? null : c - 1));
    }, 800);
    return () => clearTimeout(t);
  }, [autoVoteCountdown]);

  // Voting-Phase endet (abgestimmt/Phase gewechselt) → Countdown abbrechen.
  useEffect(() => {
    if (!isVoting) setAutoVoteCountdown(null);
  }, [isVoting]);

  // ── Haptic when the round starts (status flips to 'playing') ──
  const prevPlayingRef = useRef(false);
  useEffect(() => {
    if (isPlaying && !prevPlayingRef.current && me && !me.eliminated) {
      haptic([100, 80, 100]);
    }
    prevPlayingRef.current = isPlaying;
  }, [isPlaying, me]);

  // Song info: brGameData carries the current (snippet) song; fall back to
  // the shared gameState song if the desktop payload hasn't caught up yet.
  const songTitle = br?.songTitle ?? gameState.currentSong?.title ?? null;
  const songArtist = br?.songArtist ?? gameState.currentSong?.artist ?? null;

  const ranked = [...players].sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    return b.score - a.score;
  });
  const winner = ranked.find(p => !p.eliminated) ?? ranked[0];

  const isSingingNow = !!currentPitch && currentPitch.note != null;
  const volume = currentPitch?.volume ?? 0;
  // 6.2: own local scoring feedback (computed on THIS phone).
  const scoringActive = !!brScoring?.active;
  const onPitch = !!brScoring?.onPitch;
  const ownScore = Math.round(brScoring?.score ?? 0);
  const ownHitPct = Math.round((brScoring?.hitRate ?? 0) * 100);

  // ── Results phase: BR game over — winner + final standings ──
  if (isResultsPhase) {
    return (
      <div className="flex flex-col gap-3 px-4 pb-8 pt-2">
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
          <div className="text-4xl">{'\u{1F3C6}'}</div>
          <h2 className="text-xl font-bold text-white">
            {t('battleRoyale.title') || 'Battle Royale'}
          </h2>
          {winner && (
            <p className="text-sm text-white/60">
              {t('mobile.cptmWinnerIs') || 'Winner'}:{' '}
              <span className="font-semibold" style={{ color: winner.color }}>{winner.name}</span>
            </p>
          )}
        </div>
        {ranked.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-xl bg-white/5 border border-white/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/40">
              {t('mobile.cptmFinalScores') || 'Final scores'}
            </p>
            {ranked.map((p, i) => (
              <div key={p.id} className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-white/30 w-4 shrink-0">{i + 1}.</span>
                  <span className="inline-block h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                  <span className={'text-sm truncate ' + (p.id === profileId ? 'text-white font-semibold' : 'text-white/70')}>
                    {p.name}{p.id === profileId ? ` (${t('mobile.cptmYou') || 'you'})` : ''}
                  </span>
                </div>
                <span className="text-sm font-semibold tabular-nums text-white shrink-0 ml-2">
                  {p.score.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-center text-white/30">
          {t('mobile.cptmResultsHint') || 'Continue on the desktop to start the next round or end the series.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 px-4 pb-8 pt-2" data-testid="br-game-mirror">

      {/* ── Song info + round ── */}
      <div className="flex items-center gap-3 rounded-xl bg-white/5 border border-white/10 px-4 py-3">
        <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-red-500/30 to-pink-500/30 flex items-center justify-center text-lg shrink-0">
          {'\u{1F3B5}'}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {br?.roundNumber ? (
              <span className="text-[10px] uppercase tracking-wider text-red-400/80 font-semibold shrink-0">
                {t('battleRoyale.round').replace('{n}', String(br.roundNumber))}
              </span>
            ) : null}
            {br && (br.snippetCount ?? 0) > 1 && (
              <span className="text-[10px] text-purple-400/80 shrink-0">
                {t('mobile.brGameSnippet').replace('{n}', String((br.snippetIndex ?? 0) + 1)).replace('{m}', String(br.snippetCount))}
              </span>
            )}
          </div>
          <p className="truncate text-sm font-medium text-white">{songTitle || t('tournament.songRandom') || '🎲 Random'}</p>
          <p className="truncate text-xs text-white/40">{songArtist || ''}</p>
        </div>
        {isPlaying ? (
          <div className="shrink-0 w-2 h-2 rounded-full bg-green-400 animate-pulse" />
        ) : null}
      </div>

      {/* ── Core signal: everyone sings — SING ALONG! + own live pitch ── */}
      {isVoting ? (
        <div className="rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4 text-center" data-testid="br-mirror-voting">
          <p className="text-lg font-bold text-amber-300">{'\u{1F5F3}'}</p>
          <p className="text-sm text-amber-200/80 mb-3">{t('mobile.brGameVoting') || 'Vote for the next song!'}</p>
          {brVoteOptions.length === 0 ? (
            <p className="text-xs text-white/40">
              {t('mobile.brVoteWaiting') || 'Waiting for the options…'}
            </p>
          ) : me && me.eliminated ? (
            <p className="text-xs text-white/40">
              {t('mobile.brVoteEliminated') || 'Eliminated — no vote this round.'}
            </p>
          ) : myVoteIndex >= 0 ? (
            <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2.5" data-testid="br-mirror-voted">
              <p className="text-xs font-semibold text-amber-200/90">
                ✓ {t('mobile.brVoteDone') || 'Your vote is in!'}
              </p>
              <p className="text-xs text-white/50 truncate mt-0.5">
                {brVoteOptions[myVoteIndex]?.songName}{brVoteOptions[myVoteIndex]?.songArtist ? ` — ${brVoteOptions[myVoteIndex].songArtist}` : ''}
              </p>
            </div>
          ) : profileId ? (
            <div className="flex flex-col gap-2">
              {/* R124-2: Auto-Prompt-Countdown — das Handy fragt VON SICH
                  AUS nach der Stimme (wie die Desktop-Mikrofone). */}
              {autoVoteCountdown != null && autoVoteCountdown > 0 && (
                <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-3 text-center" data-testid="br-mirror-voice-countdown">
                  <p className="text-xs font-semibold text-amber-200">
                    🎙 {t('mobile.voiceVoteAutoPrompt') || 'Voice voting starts for you now!'}
                  </p>
                  <p className="mt-1 text-4xl font-black text-amber-300 animate-pulse" aria-live="assertive">
                    {autoVoteCountdown}
                  </p>
                  <p className="mt-1 text-[10px] text-white/50">
                    {t('mobile.voiceVoteAutoPromptHint') || 'Then say the number of your song loud and clear.'}
                  </p>
                </div>
              )}
              {brVoteOptions.map((opt, i) => (
                <button
                  key={i}
                  onClick={() => handleCmd(`br_vote:${i}:${profileId}`)}
                  className="flex items-center justify-between gap-2 w-full rounded-xl px-3 py-2.5 bg-amber-500/15 border border-amber-400/40 text-amber-100 active:scale-[0.98] active:bg-amber-500/25 transition-all"
                  data-testid={`br-mirror-vote-${i}`}
                >
                  <span className="flex items-center gap-2 min-w-0 text-left">
                    {/* R123: deutliche Nummern-Kennzeichnung — die gesprochene
                        Zahl zeigt auf dieses Badge (leserichtungunabhängig). */}
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-300/50 bg-amber-400/25 text-sm font-black text-amber-100"
                      aria-hidden="true"
                    >
                      {i + 1}
                    </span>
                    {/* R124-6: Interpret unter dem Titel — identifiziert den
                        Song eindeutig (User-Report 6). */}
                    <span className="min-w-0 flex flex-col">
                      <span className="text-sm font-medium truncate">{opt.songName}</span>
                      {opt.songArtist && (
                        <span className="text-[10px] text-amber-200/60 truncate">{opt.songArtist}</span>
                      )}
                    </span>
                  </span>
                  <span className="text-[10px] text-amber-200/70 shrink-0">
                    {opt.votes} {t('mobile.brVotes') || 'votes'}
                  </span>
                </button>
              ))}

              {/* Sprach-Vote (ASR): Zahl ansagen statt tippen — nutzt das
                  freie Mikro (während des Votings singt niemand). */}
              {voiceVote.ui.phase === 'confirm' ? (
                <div
                  className="flex flex-col gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3 py-2.5"
                  data-testid="br-mirror-voice-confirm"
                >
                  <p className="text-[10px] text-white/60 truncate">
                    🎙 {(t('mobile.voiceVoteRecognized') || 'Heard: "{text}"').replace('{text}', voiceVote.ui.text)}
                  </p>
                  <p className="text-sm font-semibold text-emerald-200 truncate">
                    {voiceVote.ui.number}. {brVoteOptions[voiceVote.ui.number - 1]?.songName}{brVoteOptions[voiceVote.ui.number - 1]?.songArtist ? ` — ${brVoteOptions[voiceVote.ui.number - 1].songArtist}` : ''}
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => voiceVote.confirm()}
                      className="flex-1 rounded-lg py-2 text-xs font-bold bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 active:scale-[0.98] transition-all"
                      data-testid="br-mirror-voice-confirm-btn"
                    >
                      ✓ {t('mobile.voiceVoteConfirm') || 'Cast vote'}
                    </button>
                    <button
                      onClick={() => voiceVote.reset()}
                      className="flex-1 rounded-lg py-2 text-xs font-semibold bg-white/5 border border-white/15 text-white/60 active:scale-[0.98] transition-all"
                    >
                      ↻ {t('mobile.voiceVoteRetry') || 'Try again'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => voiceVote.start()}
                  disabled={voiceVoteBusy}
                  className={`flex items-center justify-center gap-2 w-full rounded-xl px-3 py-2.5 border transition-all active:scale-[0.98] ${
                    voiceVote.ui.phase === 'recording'
                      ? 'bg-red-500/20 border-red-400/50 text-red-200 animate-pulse'
                      : 'bg-white/5 border-white/15 text-white/70 active:bg-white/10'
                  } ${voiceVoteBusy ? 'opacity-70' : ''}`}
                  data-testid="br-mirror-voice-vote"
                  aria-label={t('mobile.voiceVoteButton') || 'Voice vote'}
                >
                  <span className="text-base">{voiceVote.ui.phase === 'recording' ? '⏺' : '🎙'}</span>
                  <span className="text-xs font-semibold">
                    {voiceVote.ui.phase === 'recording'
                      ? (t('mobile.voiceVoteListening') || 'Listening… Say 1, 2 or 3')
                      : voiceVote.ui.phase === 'evaluating'
                        ? '…'
                        : (t('mobile.voiceVoteButton') || 'Voice vote')}
                  </span>
                </button>
              )}
              {voiceVote.ui.phase === 'ok' && (
                <p className="text-[10px] text-emerald-300/80 truncate" data-testid="br-mirror-voice-result">
                  ✓ {brVoteOptions[voiceVote.ui.number - 1]?.songName}{brVoteOptions[voiceVote.ui.number - 1]?.songArtist ? ` — ${brVoteOptions[voiceVote.ui.number - 1].songArtist}` : ''}
                </p>
              )}
              {voiceVote.ui.phase === 'error' && (
                <p className="text-[10px] text-red-300/80" data-testid="br-mirror-voice-error">
                  {voiceVote.ui.message}
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : me && me.eliminated ? (
        <div className="rounded-2xl border border-red-400/40 bg-red-500/10 p-5 text-center">
          <p className="text-2xl mb-1">{'\u2716'}</p>
          <p className="text-sm text-red-300/80 font-semibold">
            {me.name} — {t('mobile.brGameEliminated') || 'out'}
          </p>
        </div>
      ) : isPlaying ? (
        <div
          role="status"
          aria-live="assertive"
          className="rounded-2xl border-2 border-emerald-400/60 bg-gradient-to-b from-emerald-500/25 to-emerald-500/5 p-5 text-center shadow-[0_0_25px_rgba(16,185,129,0.25)]"
        >
          <div className="text-4xl mb-1">{'\u{1F3A4}'}</div>
          <p className="text-xl font-extrabold text-emerald-300 tracking-wide">
            {t('mobile.brGameSingNow') || 'SING ALONG!'}
          </p>

          {/* Own live pitch visualization + LOCAL scoring feedback (6.2:
              points and hit indicator come from use-mobile-br-scoring on this
              phone — no desktop round-trip). */}
          <div
            className={`mt-3 rounded-xl border px-4 py-3 transition-colors ${
              onPitch
                ? 'border-emerald-400/70 bg-emerald-500/10'
                : 'border-white/10 bg-black/25'
            }`}
            style={onPitch ? { boxShadow: '0 0 14px rgba(52,211,153,0.35)' } : undefined}
            data-testid="br-mirror-pitch"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-widest text-white/40">
                {t('mobile.brGameYourVoice') || 'Your voice'}
              </span>
              <span className="flex items-center gap-1.5 text-[10px]">
                {isMicListening ? (
                  <>
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-emerald-300/80">{t('mobile.brGameMicActive') || 'Microphone active'}</span>
                  </>
                ) : (
                  <span className="text-white/30">{'\u{1F3A4}'}…</span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-center gap-3 mt-1">
              <span className={`text-3xl font-black tabular-nums ${onPitch ? 'text-emerald-300' : isSingingNow ? 'text-emerald-200/80' : 'text-white/25'}`}>
                {midiToNoteLabel(currentPitch?.note)}
              </span>
              {currentPitch?.frequency != null && (
                <span className="text-xs text-white/40 tabular-nums">
                  {Math.round(currentPitch.frequency)} Hz
                </span>
              )}
              {/* Hit indicator: on-pitch = highlighted chip */}
              {onPitch && (
                <span
                  className="self-center text-[10px] font-bold text-emerald-300 bg-emerald-400/15 border border-emerald-400/40 rounded-full px-2 py-0.5"
                  data-testid="br-mirror-onpitch"
                >
                  {t('mobile.brSingingOnPitch') || 'on pitch'}
                </span>
              )}
            </div>
            {/* Volume meter */}
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-2">
              <div
                className={`h-full rounded-full transition-all duration-100 ${
                  isSingingNow ? 'bg-emerald-400' : 'bg-white/30'
                }`}
                style={{ width: `${Math.min(100, Math.max(2, volume * 100))}%` }}
              />
            </div>
            {/* R122: own mini note stream — Desktop-Sprache: Getroffene Noten
                füllen cyan (Goldnoten golden), während die Sing-Linie sie
                passiert; verfehlte Noten werden Geister; die GESANGSLINIE
                läuft als dünne Linie mit (ohne Punkt/Delta-Indikator).
                Fill + Linie kommen aus dem Scoring-Frame-Pfad (rAF-Präzision). */}
            {scoringActive && brNotes && brNotes.length > 0 && brGetSongPos && (
              <div className="mt-3">
                <BrNoteStream
                  notes={brNotes}
                  getSongPos={brGetSongPos}
                  currentPitch={currentPitch ?? null}
                  active={scoringActive}
                  getNoteVisuals={brGetNoteVisuals}
                  playerColor={me?.streamColor}
                />
              </div>
            )}
            {/* Own round points + hit rate (local scoring) */}
            {scoringActive && (
              <div className="mt-2 flex items-center justify-between gap-2" data-testid="br-mirror-points">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-[10px] uppercase tracking-widest text-white/40 shrink-0">
                    {t('mobile.mirrorPoints') || 'Points'}
                  </span>
                  <span className={`text-lg font-black tabular-nums truncate ${onPitch ? 'text-emerald-300' : 'text-white/85'}`}>
                    {ownScore.toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="w-16 h-1.5 rounded-full bg-red-400/25 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-400/80 transition-all duration-300"
                      style={{ width: `${ownHitPct}%` }}
                    />
                  </div>
                  <span className="text-[10px] tabular-nums text-white/50">{ownHitPct}% {t('mobile.brSingingHits') || 'Hits'}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : isCountdown ? (
        <div className="rounded-2xl border-2 border-cyan-400/50 bg-cyan-500/10 p-5 text-center">
          <div className="text-3xl mb-1 animate-pulse">{'\u23F1'}</div>
          <p className="text-sm font-semibold text-cyan-300">
            {t('mobile.brGameCountdown') || 'Starting…'}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-5 text-center">
          <p className="text-sm text-white/40">
            {gameState.isPlaying
              ? (t('mobile.brGameWaiting') || 'Waiting for the round…')
              : (t('mobile.cptmPaused') || 'Paused')}
          </p>
        </div>
      )}

      {/* ── 6.2 (removed): the all-players "Live singing" monitor ──
          The desktop-pushed per-player monitor is gone — each companion now
          sees ONLY its own singing feedback (points + hit indicator) in the
          SING ALONG card above, computed locally with zero round-trip
          latency. The roster below keeps everyone's live scores. */}

      {/* ── Live roster with scores ── */}
      {ranked.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl bg-white/5 border border-white/10 p-4" data-testid="br-mirror-players">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/40">
            {t('mobile.cptmPlayers') || 'Players'}
          </p>
          {ranked.map((p, i) => {
            const isMe = p.id === profileId;
            return (
              <div
                key={p.id}
                className={
                  'flex items-center justify-between rounded-lg px-2.5 py-1.5 transition-colors ' +
                  (p.eliminated
                    ? 'opacity-40'
                    : isMe
                      ? 'bg-emerald-500/10 border border-emerald-400/30'
                      : '')
                }
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-white/30 w-4 shrink-0">{i + 1}.</span>
                  <span className="inline-block h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                  <span className={'text-sm truncate ' + (isMe ? 'text-white font-semibold' : 'text-white/70')}>
                    {p.name}{isMe ? ` (${t('mobile.cptmYou') || 'you'})` : ''}
                  </span>
                  {p.eliminated && (
                    <span className="text-[10px] text-red-400/70 shrink-0">
                      {t('mobile.brGameEliminated') || 'out'}
                    </span>
                  )}
                  {!p.eliminated && p.playerType === 'companion' && (
                    <span className="text-[10px] shrink-0" aria-label="companion">{'\u{1F4F1}'}</span>
                  )}
                </div>
                <span className={'text-sm tabular-nums shrink-0 ml-2 ' + (isMe ? 'text-emerald-300 font-semibold' : 'text-white/70')}>
                  {p.score.toLocaleString()}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* ── Playback controls (pause/resume like the other mirrors) ── */}
      <div className="flex gap-2">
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
        <button
          onClick={handleAbort}
          className="flex-1 flex items-center justify-center gap-2 rounded-xl p-3 bg-red-500/15 border border-red-400/30 text-red-400 active:scale-95 transition-transform"
        >
          <span className="text-base">{'\u2716'}</span>
          <span className="text-xs font-medium">{t('mobile.mirrorAbortSong') || 'Abort'}</span>
        </button>
      </div>

      {/* Remote-Kontrolle uebernehmen (wenn ein anderer Companion Kontrolle hat) */}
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
                  {t('mobile.mirrorPausedBy') || 'Paused by'} {gameState.pauseInitiator}
                </p>
              ) : null}
              {songTitle ? (
                <p className="text-sm text-white/50 mt-1">{songTitle}</p>
              ) : null}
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
                  {t('mobile.mirrorPausedWait') || 'Waiting for resume…'}
                </div>
              )}
              <button
                onClick={handleAbort}
                className="flex-1 py-3 rounded-xl font-medium bg-red-500/20 border border-red-500/40 text-red-300 active:bg-red-500/30 transition-all text-sm"
              >
                {'\u2716'} {t('mobile.mirrorAbortSong') || 'Abort'}
              </button>
            </div>
            {/* R37: "Song beenden" now really ENDS the current round (per-mode
                EndSong handler). The explicit leave-party entry moved here so
                phones keep a way to end the whole party: party_show_leave opens
                the desktop leave dialog, which syncs back as showLeaveDialog. */}
            <button
              onClick={() => handleCmd('party_show_leave')}
              className="w-full mt-3 py-2.5 rounded-xl text-xs font-medium text-white/50 border border-white/10 bg-white/5 active:bg-white/10 transition-all"
              data-testid="mirror-leave-party"
            >
              {'\u{1F6AA}'} {t('dialogs.endParty') || 'End Party'}
            </button>
          </div>
        </div>
      ) : null}

      {/* Leave Party Confirmation Dialog (1:1 mit Desktop synchronisiert) */}
      {showLeaveDialog ? (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => {
            setShowLeaveDialog(false);
            handleCmd('party_leave_cancel');
          }}
        >
          <div
            className="bg-[#1a1a2e] border border-white/15 rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-center mb-6">
              <div className="text-4xl mb-2">{'\u{1F6AA}'}</div>
              <h2 className="text-lg font-bold text-white">{t('dialogs.partyLeaveTitle') || 'Leave Party Mode?'}</h2>
              <p className="text-sm text-white/50 mt-2">
                {t('dialogs.partyLeaveDesc') || 'You are leaving party mode. Current progress will be lost.'}
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowLeaveDialog(false);
                  handleCmd('party_leave_cancel');
                }}
                className="flex-1 py-3 rounded-xl font-medium bg-white/10 border border-white/20 text-white/70 active:bg-white/20 transition-all text-sm"
              >
                {t('mobile.mirrorCancel') || 'Cancel'}
              </button>
              <button
                onClick={() => {
                  setShowLeaveDialog(false);
                  handleCmd('party_leave_confirm');
                }}
                className="flex-1 py-3 rounded-xl font-medium bg-red-500/20 border border-red-500/40 text-red-300 active:bg-red-500/30 transition-all text-sm"
              >
                {t('dialogs.endParty') || 'End Party'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
MirrorBrGameLite.displayName = 'MirrorBrGameLite';
