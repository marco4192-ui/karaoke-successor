import type { StartHandlerContext } from './types';
import { createTournament, type TournamentPlayer, type TournamentSettings } from '@/lib/game/tournament';
import type { GameModeSettingsMap } from '@/components/game/unified-party-setup.types';

export async function startTournament(ctx: StartHandlerContext): Promise<void> {
  const { result, party, setScreen, toast, t } = ctx;
  // R103: typed settings — BaseModeSettings carries the shared song filters
  // (filterGenre/filterLanguage) the unified setup wrote at "Ready to Play".
  const s = result.settings as GameModeSettingsMap['tournament'];

  const shortMode = s.shortMode !== false;
  const tournamentPlayers: TournamentPlayer[] = result.players.map((p, i) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    eliminated: false,
    lossCount: 0,
    seed: i + 1,
  }));

  // ── 3.2.1 (user request): AUTOMATIC bracket size ──
  // The former "Bracket Size" setting was removed — the size is derived from
  // the actual player count: the next power of two that fits (2/4/8/16/32).
  // A non-exact fit (e.g. 6 players → bracket of 8) means 2 players get a
  // bye round ("Freirunde") — drawn randomly by the engine per Los
  // (createTournament → selectByePositions).
  const validSizes = [2, 4, 8, 16, 32] as const;
  const playerCount = tournamentPlayers.length;

  const settings: TournamentSettings = {
    maxPlayers: validSizes.find(size => size >= playerCount) ?? 32,
    songDuration: shortMode ? 60 : 180,
    randomSongs: true,
    difficulty: result.difficulty,
    tournamentType: (s.tournamentType as 'single' | 'double') ?? 'single',
    tiebreakMode: (s.tiebreakMode as 'coinflip' | 'accuracy' | 'combo' | 'goldenmic') ?? 'accuracy',
    dynamicDifficulty: s.dynamicDifficulty ?? false,
    // 3.4: Song-Auswahl 'Abstimmung' im Setup setzt den pro-Match-Vote-Modus
    // (legacy drafts may still carry the setting itself).
    songSelectionMode: (s.songSelectionMode as 'random' | 'vote') ?? (result.songSelection === 'vote' ? 'vote' : 'random'),
    seedingMode: (s.seedingMode as 'random' | 'strength') ?? 'random',
    filterGenre: s.filterGenre || 'all',
    filterLanguage: s.filterLanguage || 'all',
    // Singing devices (user spec): two shared mics + per-player input choice
    // — flow from the unified setup through the bracket into the duel start.
    tournamentMic1Id: s.tournamentMic1Id ?? null,
    tournamentMic1Name: s.tournamentMic1Name ?? null,
    tournamentMic2Id: s.tournamentMic2Id ?? null,
    tournamentMic2Name: s.tournamentMic2Name ?? null,
    tournamentPlayerInputs: s.tournamentPlayerInputs ?? {},
  };
  // Validate player count before creating tournament
  if (playerCount < 2) {
    toast({
      title: t('partySetup.tournamentError'),
      description: t('partySetup.minPlayersRequired').replace('{n}', String(playerCount)),
      variant: 'destructive',
    });
    return;
  }
  if (playerCount > 32) {
    toast({
      title: t('partySetup.tournamentError'),
      description: t('partySetup.tournamentMaxPlayers').replace(/\{n\}/g, '32'),
      variant: 'destructive',
    });
    return;
  }
  // Double elimination needs an exact power of two without byes — explain
  // BEFORE createTournament throws (translated message instead of the
  // engine's English error).
  const isExactPowerOfTwo = playerCount >= 2 && (playerCount & (playerCount - 1)) === 0;
  if (settings.tournamentType === 'double' && (playerCount < 4 || !isExactPowerOfTwo)) {
    toast({
      title: t('partySetup.tournamentError'),
      description: t('partySetup.tournamentDoubleElimSize'),
      variant: 'destructive',
    });
    return;
  }
  try {
    const bracket = createTournament(tournamentPlayers, settings);
    party.setTournamentBracket(bracket);
    party.setTournamentSongDuration(settings.songDuration);
    setScreen('tournament-game');
  } catch (err) {
    toast({
      title: t('partySetup.tournamentError'),
      description: err instanceof Error ? err.message : t('partySetup.tournamentCreateError'),
      variant: 'destructive',
    });
  }
}
