// ===================== BR STREAM COLORS (R124-4) =====================
//
// User-Report 4: „Bitte lege für die 4 Notenstreams feste Farben an und
// markiere die Spieler jeweils mit einem passenden Punkt oder Hintergrund
// im Spieler-Badge — ich hatte in meinem Test zwei Spieler mit derselben
// Farbe, das war verwirrend.“
//
// Bis R123 färbten sich die Notenstreifen (Desktop-Strips) nach der
// PROFIL-Farbe des Spielers — zwei Spieler mit gleichem Profil-Farbton
// hatten dadurch identische Streams. Ab R124 gilt ein FESTER 4er-Farbcode:
//
//   Index 0 → Cyan   #22D3EE
//   Index 1 → Violett #A78BFA
//   Index 2 → Pink   #F472B6
//   Index 3 → Limette #A3E635
//
// Die Zuordnung läuft über den Katalog-Index im SPIELER-ROSTER
// (game.players, Reihenfolge fix ab Spielstart) — Eliminierungen
// verschieben die Farben NICHT. Derselbe Farbcode gilt überall:
//
//   • Desktop: Notenstreifen pro Mikro-Spieler (PlayingView playerStrips)
//   • Desktop: Spieler-Badge-Punkt/-Rand in derselben Farbe
//   • Companion: eigener Mini-Notenstream auf dem Handy
//     (brGameData.players[].streamColor aus demselben Katalog)
//
// Die vier Töne sind bewusst so gewählt, dass sie sich untereinander und
// von den semantischen Farben abheben (Gold #FFD34A für Golden-Notes,
// Magenta #FF4D9E für Freestyle, Rot für Eliminierungen, Grün für
// Treffer-Chrome).

/** Fester 4er-Farbcode für die BR-Notenstreams (Katalog-Reihenfolge). */
export const BR_STREAM_COLORS: readonly string[] = [
  '#22D3EE', // Cyan
  '#A78BFA', // Violett
  '#F472B6', // Pink
  '#A3E635', // Limette
];

/**
 * Feste Stream-Farbe zum Roster-Index (modular bei >4 Spielern — BR
 * deckt regulär 4 Spieler ab, der Katalog schadet nicht).
 */
export function getBrStreamColor(rosterIndex: number): string {
  const n = BR_STREAM_COLORS.length;
  const i = Number.isFinite(rosterIndex) && rosterIndex >= 0 ? Math.floor(rosterIndex) % n : 0;
  return BR_STREAM_COLORS[i];
}
