'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SongVoteOption, BattleRoyalePlayer } from '@/lib/game/battle-royale';
import { useTranslation } from '@/lib/i18n/translations';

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
 * R125: die Sprachabstimmung (ASR über Mikrofone/Companion, R122–R124) ist
 * WIEDER ENTFERNT — die Erkennungsqualität überzeugte in der Praxis nicht
 * (Nutzer-Entscheid). Abgestimmt wird wieder ausschließlich per Tipp:
 * Desktop-Karten für lokale Spieler, Song-Karten in der Companion-App.
 * Geblieben sind die Nummern-Badges (orientierungsfreie Song-Referenz) und
 * die Interpreten-Zeile (R124-6).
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

  // Timer
  useEffect(() => {
    if (phase !== 'voting') return;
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
  }, [phase]);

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
      // React-Compiler (set-state-in-effect): Ergebnis-Übergang im Microtask —
      // der Auto-Start-Timer für die Result-Phase armiert wie gehabt erst nach
      // dem nächsten Commit (der beschriebene Self-Cancel-Bug betraf eine
      // ANDERE Struktur: Phase-Flip + Timer im SELBEN Effect).
      void Promise.resolve().then(() => {
        setWinningIndex(winnerIdx);
        setPhase('result');
      });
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

  return (
    <div className="max-w-5xl mx-auto text-center">
      <h1 className="text-3xl font-bold mb-2">
        <span className="animate-pulse">🗳️</span> {t('battleRoyale.voteTitle').replace(/^\s*🗳️\s*/, '')}
      </h1>
      <p className="text-white/60 mb-2">{t('battleRoyale.voteSubtitle')}</p>

      {/* Timer & Progress */}
      <div className="flex items-center justify-center gap-4 mb-6">
        <Badge className={`font-mono text-lg ${timeLeft <= 5 ? 'bg-red-500 text-white animate-pulse' : 'bg-purple-500/20 text-purple-400'}`}>
          {timeLeft}s
        </Badge>
        <div className="text-white/60">
          {votedIds.size}/{totalVoters} {t('battleRoyale.voted')}
        </div>
      </div>

      {/* Song Options — each with a number badge (orientation-free song
          reference) and the artist line (R124-6). */}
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
                    den Song eindeutig. */}
                <div className="text-sm text-white/50 mb-2 truncate" aria-label={option.songArtist ?? ''}>
                  {option.songArtist || ' '}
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
