import type { StartHandlerContext } from './types';
import type { MedleySettings as MedleySettingsType, MedleyPlayer as MedleyPlayerType, SnippetMatchup } from '@/components/game/medley/medley-types';
import { generateTeamMatchups, getMedleyPlayerColor } from '@/components/game/medley/medley-types';
import { generateMedleySnippets, prepareMedleySnippet } from '@/components/game/medley/medley-snippet-generator';
import { prewarmSongLoudness } from '@/lib/audio/loudness';
import { EMPTY_PLAYER_SCORE } from '@/types/game';

export async function startMedley(ctx: StartHandlerContext): Promise<void> {
  const { result, party, setScreen, filteredSongs } = ctx;
  const s = result.settings as { snippetCount?: number; snippetDuration?: number; playMode?: string };
  const snippetCount = s.snippetCount || 5;
  const snippetDuration = s.snippetDuration || 30;
  const medleySongList = generateMedleySnippets(filteredSongs, snippetCount, snippetDuration);

  // Vorbereitung über den gemeinsamen Helper (User-Spec Punkt 3): Songs
  // starten bei #MEDLEYSTARTBEAT — ist der nicht definiert, 3 s vor der
  // ersten Note. Die alte Dichte-Scan-Repositionierung (Start ≥ 10 s in den
  // Song hinein, ignorierte sogar den Medley-Tag) ist entfernt.
  const preparedSnippets = await Promise.all(
    medleySongList.map(snippet => prepareMedleySnippet(snippet, snippetDuration)),
  );
  // 89 dB-Prewarm: Analysen sofort anstossen (siehe start-pass-the-mic).
  prewarmSongLoudness(preparedSnippets.map(s => s.song));

  // Spieler konvertieren und in Team-Modus Teams zuweisen
  const medleyPlayers = toMedleyPlayers(result.players);

  // R34: Companion-Spieler brauchen ihre SERVER-ClientID — der Multi-Pitch-
  // Detektor matcht die Pitch-Daten anhand mobileClientId (socket feed +
  // getpitch-Watchdog). Vorher wurde nur inputType:'mobile' gesetzt, aber
  // NIE eine ClientID aufgelöst → Companion-Spielern in Medley fehlte der
  // komplette Pitch-Detektor. Wir lösen die ClientID über das verbundene
  // Gerät mit passender Profil-ID auf (gleiche Quelle wie die Setup-
  // Verbindungserkennung).
  try {
    const clientsRes = await fetch('/api/mobile?action=clients');
    if (clientsRes.ok) {
      const clientsData = await clientsRes.json() as {
        clients?: Array<{ id?: string; connected?: number | boolean; profile?: { id?: string } | null }>;
      };
      const clientByProfileId = new Map<string, string>();
      for (const c of clientsData.clients ?? []) {
        if (c.id && c.connected && c.profile?.id) clientByProfileId.set(c.profile.id, c.id);
      }
      for (const p of medleyPlayers) {
        if (p.inputType === 'mobile') {
          p.mobileClientId = clientByProfileId.get(p.id) ?? undefined;
        }
      }
    }
  } catch {
    // best-effort — ohne ClientIDs bekommen Companion-Spieler keinen Pitch,
    // aber das Spiel startet trotzdem (Mikrofon-Spieler sind unbeeinflusst)
  }

  const medleySettings = result.settings as { playMode?: string };
  const playMode = medleySettings?.playMode || 'ffa';

  if (playMode === 'team') {
    // Spieler gleichmäßig auf Team A (0) und Team B (1) aufteilen
    const half = Math.ceil(medleyPlayers.length / 2);
    medleyPlayers.forEach((p, i) => {
      p.team = i < half ? 0 : 1;
    });
    const teamA = medleyPlayers.filter(p => p.team === 0);
    const teamB = medleyPlayers.filter(p => p.team === 1);
    const matchups: SnippetMatchup[] = generateTeamMatchups(teamA, teamB);
    party.setMedleyMatches(matchups);
  } else {
    party.setMedleyMatches([]);
  }

  party.setMedleyPlayers(medleyPlayers);
  party.setMedleySongs(preparedSnippets);
  // Cast unified setup settings to MedleySettings (the unified setup provides matching keys).
  // Item 6: EXPLICITLY persist snippetCount/snippetDuration so later rounds
  // ("nächste Runde") read the configured values instead of re-deriving them
  // (the old code lost them when the unified settings object lacked the keys,
  // making the next round fall back to players*2 = e.g. 8 instead of 5).
  party.setMedleySettings({
    ...(result.settings as unknown as Record<string, unknown>),
    snippetCount,
    snippetDuration,
  } as unknown as MedleySettingsType);
  party.setMedleySeriesHistory([]);
  // Reset isSongPlaying BEFORE navigating to prevent React #185
  // (MedleyGameScreen's useEffect would otherwise trigger during mount cycle)
  party.setIsSongPlaying(false);
  setScreen('medley-game');
}

function toMedleyPlayers(players: { id: string; name: string; avatar?: string; color: string; micId?: string; micName?: string; playerType?: string }[]): MedleyPlayerType[] {
  // Re-assign the distinct Medley base colors by player order (red, light
  // blue, green, orange, yellow — user item 6.1) so every player's notes and
  // wrong-note marks are unambiguous on the shared note stream.
  return players.map((_p, _i) => ({ ..._p, color: getMedleyPlayerColor(_i), team: null as unknown as number, inputType: (_p.playerType === 'companion' ? 'mobile' : 'local') as 'local' | 'mobile', ...EMPTY_PLAYER_SCORE, snippetsSung: 0, isEliminated: false }));
}
