'use client';

// Tournament manual winner overlay — extracted from src/app/karaoke-app.tsx
// (Task 2-d split). Pure render leaf: renders the two duel players from the
// current tournament match; winner-picking and cancel handlers are passed in
// as props (no state lives here — the overlay visibility flag
// showTournamentWinnerOverlay stays in the component).

import type { TournamentMatch } from '@/lib/game/tournament';

interface TournamentWinnerOverlayProps {
  match: TournamentMatch;
  t: (key: string) => string;
  onPickWinner: (winnerId: string) => void;
  onCancel: () => void;
}

export function TournamentWinnerOverlay({ match, t, onPickWinner, onCancel }: TournamentWinnerOverlayProps) {
  // Const aliases narrow into the JSX conditionals (replaces the former
  // match.player1!/player2! non-null assertions)
  const p1 = match.player1;
  const p2 = match.player2;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm">
      <div className="bg-zinc-900 border border-amber-500/30 rounded-2xl p-6 max-w-md w-full mx-4 shadow-2xl">
        <div className="text-center mb-6">
          <div className="text-4xl mb-2">🏆</div>
          <h2 className="text-xl font-bold text-white">{t('matchAbort.selectWinner')}</h2>
          <p className="text-sm text-white/50 mt-1">
            {match.player1?.name} vs {match.player2?.name}
          </p>
        </div>
        <div className="space-y-3">
          {p1 && (
            <button
              onClick={() => onPickWinner(p1.id)}
              className="w-full py-4 text-sm bg-white/5 hover:bg-white/10 border border-white/20 rounded-xl flex items-center gap-3 px-4 transition-all"
            >
              {p1.avatar ? (
                <img src={p1.avatar} alt="" className="w-10 h-10 rounded-full object-cover" />
              ) : (
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold" style={{ backgroundColor: p1.color }}>
                  {p1.name.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="font-medium flex-1 text-left">{p1.name}</span>
              <span className="text-amber-400 font-bold">{t('matchAbort.asWinner')}</span>
            </button>
          )}
          {p2 && (
            <button
              onClick={() => onPickWinner(p2.id)}
              className="w-full py-4 text-sm bg-white/5 hover:bg-white/10 border border-white/20 rounded-xl flex items-center gap-3 px-4 transition-all"
            >
              {p2.avatar ? (
                <img src={p2.avatar} alt="" className="w-10 h-10 rounded-full object-cover" />
              ) : (
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold" style={{ backgroundColor: p2.color }}>
                  {p2.name.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="font-medium flex-1 text-left">{p2.name}</span>
              <span className="text-amber-400 font-bold">{t('matchAbort.asWinner')}</span>
            </button>
          )}
          <button
            onClick={onCancel}
            className="w-full py-2 text-sm text-white/40 hover:text-white/60"
          >
            {t('matchAbort.back')}
          </button>
        </div>
      </div>
    </div>
  );
}
