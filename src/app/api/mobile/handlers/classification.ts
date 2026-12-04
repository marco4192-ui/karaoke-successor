// ===================== R33 COMMAND CLASSIFICATION =====================
// CONTROL commands drive the desktop (navigation, settings, playback, jukebox,
// profiles, …) — they require the sender to hold the remote-control lock.
// PARTICIPATION commands let any connected companion take part in the game
// (party song picks, votes, pause requests, ending the current song early,
// leaving a party) without holding the lock. Everything unknown defaults to
// CONTROL (safe side).
// R37: companion_end_early was missing here — the phone mirrors' "Song
// beenden" button was rejected with 403 for every NON-controlling companion
// (i.e. the regular players), so it silently did nothing in Medley/CPTM/BR/PTM.
const PARTICIPATION_COMMANDS = new Set([
  'party_select_song', 'party_vote', 'br_vote',
  'companion_pause', 'companion_resume',
  'companion_end_early',
  'party_show_leave', 'party_leave_confirm', 'party_leave_cancel',
  // R51/Bug13 — CPTM Starting-Screen: JEDER Teilnehmer bestätigt den Start
  // mit seinem eigenen Start-Button (ohne Fernsteuerungs-Lock — die Buttons
  // liegen bei allen Companion-Spielern vor, nicht nur beim Controller).
  'cptm_confirm_start',
  // R60 — Starting-Screens für ALLE Companion-Spieler klickbar: 'n' und
  // 'party_start' klicken den auf dem Desktop SICHTBAREN Start-Button (der
  // Desktop bleibt Herr des Flows) — vorher 403 für nicht-steuernde
  // Companion, deren Start-Buttons damit still tot waren. 'party_start_match:'
  // startet ein Turnier-Duell aus der (ohnehin companion-getriebenen)
  // Bracket-Liste.
  'n', 'party_start',
  // Item 11 (E2E-Fix) — 'party_new_tournament' aus der Champion-Ansicht des
  // Companion-Mirrors: die Exit-Actions spiegeln die Desktop-Results-Buttons
  // und liegen bei ALLEN Companion-Spielern vor (nicht nur beim Controller).
  // Ohne diesen Eintrag 403-blockiert → der Button war still tot. Das
  // Desktop-Gating (nur während die Results sichtbar sind) bleibt bestehen.
  'party_new_tournament',
]);

const PARTICIPATION_PREFIXES = [
  'party_select_song:', 'party_vote:', 'br_vote:',
  'cptm_confirm_start:',
  'party_start_match:',
];

export function isControlCommand(commandType: string): boolean {
  if (PARTICIPATION_COMMANDS.has(commandType)) return false;
  for (const prefix of PARTICIPATION_PREFIXES) {
    if (commandType.startsWith(prefix)) return false;
  }
  return true;
}
