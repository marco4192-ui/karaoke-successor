'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SongVoteOption, BattleRoyalePlayer } from '@/lib/game/battle-royale';
import { useTranslation } from '@/lib/i18n/translations';
import { useMicVoiceVote } from '@/hooks/use-mic-voice-vote';

interface VotingViewProps {
  voteOptions: SongVoteOption[];
  activePlayers: BattleRoyalePlayer[];
  onVoteSubmit: (_playerId: string, _songIndex: number) => void;
  onStartRound: () => void;
  votingTimeoutSeconds?: number;
}

/**
 * Song voting phase UI (#2).
 * Players vote for one of 3 randomly selected songs.
 * After all votes are cast or timeout, the winning song is selected.
 *
 * R123 (voice voting via regular mics): each song carries a BIG number
 * badge — the spoken number refers to it (unambiguous even where text is
 * not read left-to-right). Mic players cast their vote purely by voice:
 * the desktop announces the session ("3, 2, 1 — say your number!"), then
 * records the mics (parallel where attributable, per-name turns for
 * shared mics). The voting timer PAUSES while the session runs.
 */
export function VotingView({
  voteOptions,
  activePlayers,
  onVoteSubmit,
  onStartRound,
  votingTimeoutSeconds = 15,
}: VotingViewProps) {
  const { t } = useTranslation();
  const [timeLeft, setTimeLeft] = useState(votingTimeoutSeconds);
  const [phase, setPhase] = useState<'voting' | 'result'>('voting');
  const [winningIndex, setWinningIndex] = useState(0);

  // Votes live in the GAME state (voteOptions[].votedPlayerIds) — this way
  // host clicks AND companion-app votes both count, and allVoted is always
  // accurate even across re-renders (the old local Set was desktop-only).
  const votedIds = new Set(voteOptions.flatMap(o => o.votedPlayerIds));
  const totalVoters = activePlayers.length;
  const allVoted = totalVoters > 0 && votedIds.size >= totalVoters;

  // ── R123/R124: Sprachabstimmung über die regulären Mikrofone ──
  // Die Session bekommt ALLE unbestimmten Spieler: Mikrofon-Spieler
  // werden vom Desktop aufgenommen, Companion-Spieler bekommen einen
  // Namens-Aufruf, während ihr Handy die eigene Aufnahme startet (R124-2).
  const unvotedPlayers = activePlayers
    .filter(p => !votedIds.has(p.id))
    .map(p => ({
      id: p.id,
      name: p.name,
      microphoneId: p.microphoneId,
      stereoChannel: p.stereoChannel,
      isCompanion: p.playerType === 'companion',
    }));
  const votedIdsRef = useRef(votedIds);
  votedIdsRef.current = votedIds;
  const unvotedPlayersRef = useRef(unvotedPlayers);
  unvotedPlayersRef.current = unvotedPlayers;

  const micVote = useMicVoiceVote({
    maxOptions: voteOptions.length || 3,
    onCast: (playerId, number) => handleVote(playerId, number - 1),
    shouldSkip: (playerId) => votedIdsRef.current.has(playerId),
  });
  const micVoteRef = useRef(micVote);
  micVoteRef.current = micVote;
  const micSessionActive = micVote.active;

  // Auto-start once per voting phase when players are present — the mics
  // have no button, so the session simply starts itself (announce →
  // countdown → "say your number"). Strict-mode-safe: the cleanup clears
  // the pending timer, so a remount simply re-schedules.
  useEffect(() => {
    const timer = setTimeout(() => {
      const queue = unvotedPlayersRef.current;
      if (queue.length > 0 && !micVoteRef.current.active) {
        micVoteRef.current.start(queue);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, []);

  // Leaving the voting phase (resolved/timeout/skip) → cancel the session.
  useEffect(() => {
    if (phase !== 'voting' || allVoted) {
      micVoteRef.current.stop();
    }
  }, [phase, allVoted]);

  // Timer — PAUSED while the mic voice session runs (its countdown,
  // recordings and ASR need more wall time than the vote timer allows).
  useEffect(() => {
    if (phase !== 'voting' || micSessionActive) return;
    const interval = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [phase, micSessionActive]);

  // Auto-resolve when time runs out or all voted → show result phase.
  // NOTE: deliberately SEPARATE from the auto-start effect below — a single
  // effect that both flips `phase` and schedules the start timer cancels its
  // own timer on the phase re-run (~16ms later), so the round never started
  // after all players voted (user report 6.2).
  useEffect(() => {
    if ((timeLeft === 0 || allVoted) && phase === 'voting') {
      // Determine winner
      const maxVotes = Math.max(...voteOptions.map(o => o.votes));
      const topIndices = voteOptions
        .map((o, i) => ({ votes: o.votes, index: i }))
        .filter(o => o.votes === maxVotes);
      const winnerIdx = topIndices[Math.floor(Math.random() * topIndices.length)].index;
      setWinningIndex(winnerIdx);
      setPhase('result');
    }
  }, [timeLeft, allVoted, phase, voteOptions]);

  // Result phase → auto-start the round after 3s (own effect, own cleanup —
  // runs exactly once per result phase).
  useEffect(() => {
    if (phase !== 'result') return;
    const timer = setTimeout(() => {
      onStartRound();
    }, 3000);
    return () => clearTimeout(timer);
  }, [phase, onStartRound]);

  function handleVote(playerId: string, songIndex: number) {
    if (votedIds.has(playerId)) return;
    if (phase !== 'voting') return;
    onVoteSubmit(playerId, songIndex);
  }

  const micResultOk = micVote.results.filter(r => r.ok).length;
  // R124-6: Song-Titel MIT Interpret — ohne Artist sind gleichnamige Titel
  // nicht identifizierbar (User-Report 6).
  const optionLabel = (option: SongVoteOption): string =>
    option.songArtist ? `${option.songName} — ${option.songArtist}` : option.songName;

  return (
    <div className="max-w-5xl mx-auto text-center">
      <h1 className="text-3xl font-bold mb-2">
        <span className="animate-pulse">🗳️</span> {t('battleRoyale.voteTitle').replace(/^\s*🗳️\s*/, '')}
      </h1>
      <p className="text-white/60 mb-2">{t('battleRoyale.voteSubtitle')}</p>

      {/* Timer & Progress */}
      <div className="flex items-center justify-center gap-4 mb-6">
        <Badge className={`font-mono text-lg ${timeLeft <= 5 ? 'bg-red-500 text-white animate-pulse' : 'bg-purple-500/20 text-purple-400'}`}>
          {micSessionActive ? '⏸' : `${timeLeft}s`}
        </Badge>
        <div className="text-white/60">
          {votedIds.size}/{totalVoters} {t('battleRoyale.voted')}
        </div>
      </div>

      {/* Song Options — each with a BIG number badge (the spoken number
          refers to it; reading direction doesn't matter). */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {voteOptions.map((option, index) => {
          const maxVotes = Math.max(...voteOptions.map(o => o.votes));
          const isLeading = option.votes === maxVotes && option.votes > 0;
          const isWinner = phase === 'result' && index === winningIndex;

          return (
            <Card
              key={option.songId}
              role="button"
              aria-label={`${index + 1}: ${option.songName}`}
              className={`
                transition-all duration-300 cursor-pointer
                ${phase === 'result' && isWinner
                  ? 'bg-gradient-to-br from-amber-500/30 to-yellow-500/30 border-2 border-amber-500 scale-105'
                  : phase === 'result'
                    ? 'bg-white/5 border border-white/10 opacity-50'
                    : isLeading
                      ? 'bg-gradient-to-br from-purple-500/20 to-indigo-500/20 border-2 border-purple-500'
                      : 'bg-white/5 border border-white/10 hover:bg-white/10'
                }
              `}
              onClick={() => {
                // For simplicity, first unvoted player's vote is cast on click
                // (host input for local players — companions vote on their
                // own phone screens, votes land in the same game state).
                if (phase !== 'voting') return;
                const unvoted = activePlayers.find(p => !votedIds.has(p.id));
                if (unvoted) handleVote(unvoted.id, index);
              }}
            >
              <CardContent className="py-6">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-white/40 bg-black/50 text-3xl font-black text-white shadow-lg" aria-hidden="true">
                  {index + 1}
                </div>
                <div className="text-lg font-bold mb-1 truncate">{option.songName}</div>
                {/* R124-6: Interpret direkt unter dem Titel — identifiziert
                    den Song eindeutig (User-Report 6). */}
                <div className="text-sm text-white/50 mb-2 truncate" aria-label={option.songArtist ?? ''}>
                  {option.songArtist || ' '}
                </div>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-3xl">{option.votes}</span>
                  <span className="text-white/60 text-sm">{t('battleRoyale.votes')}</span>
                </div>
                {isWinner && (
                  <div className="mt-2 text-amber-400 font-bold animate-bounce">
                    {t('battleRoyale.winningSong')} 🎵
                  </div>
                )}
                {isLeading && phase === 'voting' && (
                  <Badge className="mt-2 bg-purple-500/20 text-purple-400">
                    {t('battleRoyale.leading')}
                  </Badge>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* ── R123: Sprachabstimmung über die regulären Mikrofone ──
          Kein Knopf am Mikro → die Session kündigt sich selbst an
          („startet in 3, 2, 1 — Sag deine Zahl!“). */}
      {(micSessionActive || micVote.ui.phase === 'done' || micVote.results.length > 0) && (
        <div
          className="mb-6 rounded-2xl border border-amber-400/40 bg-amber-500/10 px-4 py-5"
          data-testid="br-mic-voice-vote"
        >
          {micVote.ui.phase === 'intro' && (
            <div className="text-center" data-testid="br-mic-voice-intro">
              <p className="text-sm font-semibold tracking-wide text-amber-300">
                🎙 {t('battleRoyale.micVoteCountdown')}
              </p>
              <p className="mt-1 text-7xl font-black text-white animate-pulse" aria-live="assertive">
                {micVote.ui.count}
              </p>
            </div>
          )}

          {micVote.ui.phase === 'announce' && (
            <div className="text-center" data-testid="br-mic-voice-announce">
              <p className="text-2xl font-black text-amber-300" aria-live="assertive">
                🗣 {t('battleRoyale.micVoteAnnounceAll') || 'Players, cast your votes for the next song!'}
              </p>
              <p className="mt-1 text-xs text-white/60">
                {t('battleRoyale.micVoteAnnounceAllHint') || 'Sequentially — everyone gets called once.'}
              </p>
            </div>
          )}

          {micVote.ui.phase === 'listen' && micVote.ui.player === null && (
            <div className="text-center" data-testid="br-mic-voice-parallel">
              <p className={`text-3xl font-black tracking-wide ${micVote.ui.armed ? 'text-red-400 animate-pulse' : 'text-amber-300'}`}>
                {micVote.ui.armed ? '⏺' : '🎙'} {t('battleRoyale.micVoteSayNumber')}
              </p>
              <p className="mt-1 text-xs text-white/60">
                {t('battleRoyale.micVoteSayNumberHint')}
              </p>
            </div>
          )}

          {micVote.ui.phase === 'listen' && micVote.ui.player !== null && micVote.ui.companionTurn && (
            <div className="text-center" data-testid="br-mic-voice-companion">
              <p className="text-sm text-white/60">📱 {t('battleRoyale.micVoteCompanionTurn')}</p>
              <p className="mt-1 text-3xl font-black text-white">
                {t('battleRoyale.micVoteNow')} {micVote.ui.player.name}
              </p>
              <p className="mt-1 text-sm text-emerald-300 font-semibold animate-pulse">
                {t('battleRoyale.micVoteCompanionHint') || 'say your number in the app!'}
              </p>
            </div>
          )}

          {micVote.ui.phase === 'listen' && micVote.ui.player !== null && !micVote.ui.companionTurn && (
            <div className="text-center" data-testid="br-mic-voice-player">
              <p className="text-sm text-white/60">{t('battleRoyale.micVoteSpokenSay')}!</p>
              <p className={`mt-1 text-4xl font-black ${micVote.ui.armed ? 'text-red-400 animate-pulse' : 'text-white'}`}>
                {micVote.ui.armed ? '⏺' : '🎤'} {micVote.ui.turnIndex === 0 ? t('battleRoyale.micVoteFirst') || 'First' : t('battleRoyale.micVoteNow') || 'Now'} {micVote.ui.player.name}
              </p>
              {micVote.ui.count > 0 && !micVote.ui.armed && (
                <p className="mt-1 text-5xl font-black text-amber-300 animate-pulse" aria-live="assertive">
                  {micVote.ui.count}
                </p>
              )}
            </div>
          )}

          {micVote.ui.phase === 'evaluating' && (
            <div className="text-center" data-testid="br-mic-voice-evaluating">
              <p className="text-lg font-semibold text-amber-300 animate-pulse">
                {t('battleRoyale.micVoteEvaluating')}
              </p>
            </div>
          )}

          {(micVote.ui.phase === 'done' || (micVote.ui.phase === 'idle' && micVote.results.length > 0)) && (
            <div className="text-center" data-testid="br-mic-voice-done">
              <p className="text-sm font-semibold text-amber-200">
                ✓ {t('battleRoyale.micVoteDone')} — {micResultOk}/{micVote.results.length}
              </p>
              {unvotedPlayers.length > 0 && (
                <Button
                  onClick={() => micVote.start(unvotedPlayers)}
                  variant="outline"
                  size="sm"
                  className="mt-2 border-amber-400/40 text-amber-200 hover:bg-amber-500/20"
                  data-testid="br-mic-voice-retry"
                >
                  ↻ {t('battleRoyale.micVoteRetrySession')}
                </Button>
              )}
            </div>
          )}

          {/* Live-Ergebnisse der Session (Stimme pro Spieler) */}
          {micVote.results.length > 0 && (
            <div className="mt-3 max-h-24 overflow-y-auto text-left" data-testid="br-mic-voice-results">
              {micVote.results.map(r => (
                <div key={r.playerId} className="flex items-center gap-2 text-xs py-0.5">
                  {r.ok ? (
                    <>
                      <span className="text-emerald-400">✓</span>
                      <span className="text-white/80 font-semibold truncate">{r.name}</span>
                      <span className="text-amber-300 font-bold">→ {r.number}</span>
                      <span className="text-white/40 truncate">
                        {optionLabel(voteOptions[r.number - 1] ?? { songId: '', songName: '', votes: 0, votedPlayerIds: [] })}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-red-400">✗</span>
                      <span className="text-white/80 font-semibold truncate">{r.name}</span>
                      <span className="text-white/40">
                        {t('battleRoyale.micVoteNotHeard')}
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {micSessionActive && (
            <div className="mt-3 text-center">
              <Button
                onClick={micVote.stop}
                variant="ghost"
                size="sm"
                className="text-white/40"
                data-testid="br-mic-voice-abort"
              >
                {t('battleRoyale.micVoteAbort')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Skip voting button */}
      {phase === 'voting' && (
        <Button
          onClick={onStartRound}
          variant="ghost"
          className="text-white/40"
        >
          {t('battleRoyale.skipVoting')}
        </Button>
      )}
    </div>
  );
}
