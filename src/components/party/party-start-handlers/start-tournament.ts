import type { StartHandlerContext } from './types';
import { createTournament, type TournamentPlayer, type TournamentSettings } from '@/lib/game/tournament';
import type { GameModeSettingsMap } from '@/components/game/unified-party-setup.types';

export async function startTournament(ctx: StartHandlerContext): Promise<void> {
  const { result, party, setScreen, toast, t } = ctx;
  // R103: typed settings — BaseModeSettings carries the shared song filters
  // (filterGenre/filterLanguage) the unified setup wrote at "Ready to Play".
  const s = result.settings as GameModeSettingsMap['tournament'];

  const rawMaxPlayers = s.maxPlayers || 8;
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
  // Clamp to nearest valid tournament size: 2, 4, 8, 16, or 32
  const validSizes = [2, 4, 8, 16, 32] as const;
  const maxPlayers = validSizes.reduce((prev, curr) =>
    Math.abs(curr - rawMaxPlayers) < Math.abs(prev - rawMaxPlayers) ? curr : prev
  );
  const settings: TournamentSettings = {
    maxPlayers,
    songDuration: shortMode ? 60 : 180,
    randomSongs: true,
    difficulty: result.difficulty,
    tournamentType: (s.tournamentType as 'single' | 'double') ?? 'single',
    tiebreakMode: (s.tiebreakMode as 'coinflip' | 'accuracy' | 'combo' | 'goldenmic') ?? 'accuracy',
    dynamicDifficulty: s.dynamicDifficulty ?? false,
    songSelectionMode: (s.songSelectionMode as 'random' | 'vote') ?? 'random',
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
  const playerCount = tournamentPlayers.length;
  if (playerCount < 2) {
    toast({
      title: t('partySetup.tournamentError'),
      description: t('partySetup.minPlayersRequired').replace('{n}', String(playerCount)),
      variant: 'destructive',
    });
    return;
  }
  if (playerCount > maxPlayers) {
    toast({
      title: t('partySetup.tournamentError'),
      description: t('partySetup.tournamentMaxPlayers').replace(/\{n\}/g, String(maxPlayers)),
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
