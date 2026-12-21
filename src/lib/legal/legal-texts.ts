// ─────────────────────────────────────────────────────────────────────────────
// Rechtstexte für AfterTen Karaoke (About-Tab: „Impressum“ + „Datenschutz“)
//
// Diese Datei ist die SINGLE SOURCE OF TRUTH für beide Rechtstexte. Die Texte
// sind bewusst nur auf Deutsch gehalten — für ein auf den deutschen Markt
// ausgerichtetes Angebot ist die deutsche Fassung die rechtlich verbindliche
// Referenz; die UI-Beschriftung der Karten bleibt mehrsprachig (i18n).
//
// ┌─────────────────────────────────────────────────────────────────────────┐
// │ WICHTIG — Bitte ausfüllen:                                              │
// │ IMPRINT_OPERATOR unten enthält Platzhalter in eckigen Klammern. Solange │
// │ dort echte Angaben fehlen, zeigt die App im Impressum einen Hinweis,   │
// │ dass es unvollständig ist (§ 5 DDG verlangt vollständige Angaben).     │
// └─────────────────────────────────────────────────────────────────────────┘
//
// Die Datenschutzerklärung ist auf die TATSÄCHLICHEN Datenflüsse dieser App
// zugeschnitten (Stand der Code-Basis):
//   • lokal: Spielerprofile/Profilbild/Highscores (localStorage bzw.
//     AppData-Ordner der Desktop-App), Replays (IndexedDB), Mikrofon- und
//     Webcam-Nutzung ausschließlich lokal
//   • online (opt-in): Leaderboard-Server (externes Hosting) — Anzeigename,
//     Profilbild, Statistiken, Highscores inkl. Anti-Cheat-Daten, Sync-Code,
//     optionales Konto (E-Mail + Passwort)
//   • eingebettete Videos: YouTube (Google), Dailymotion, Vimeo
//   • Metadaten-Abfragen: Apple Music RSS / Deezer API (nur IP-Übertragung)
//   • Party-Modus: Companion-Geräte im lokalen Netzwerk
//   • KI-generierte Medien: „infinity-clock“ (Intro-Video) und
//     „Under the Glare“ (Titelmusik)
//   • kein Tracking, keine Analyse-Dienste, keine personalisierte Werbung
// ─────────────────────────────────────────────────────────────────────────────

/** Datum dieser Fassung — bei inhaltlichen Änderungen hier aktualisieren. */
export const LEGAL_TEXT_UPDATED = '21. Dezember 2026';

/** Ein Abschnitt eines Rechtstextes: Überschrift + Absätze/Zeilen. */
export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

// ─── BETREIBER-ANGABEN (bitte ausfüllen!) ────────────────────────────────────
// Platzhalter stehen in eckigen Klammern; `imprintComplete` wird false,
// solange noch ein Wert mit „[“ beginnt. Die App zeigt dann den
// Unvollständigkeits-Hinweis im Impressum.
export const IMPRINT_OPERATOR = {
  name: '[Vor- und Nachname]',
  street: '[Straße und Hausnummer]',
  city: '[PLZ und Ort]',
  country: 'Deutschland',
  email: '[E-Mail-Adresse]',
} as const;

export const imprintComplete: boolean = !Object.values(IMPRINT_OPERATOR).some(
  (v) => v.startsWith('['),
);

/** Adressblock aus den Anbieterangaben (mehrzeilig, für § 5 und § 18 MStV). */
const OPERATOR_ADDRESS_LINES: string[] = [
  IMPRINT_OPERATOR.name,
  IMPRINT_OPERATOR.street,
  `${IMPRINT_OPERATOR.city}`,
  IMPRINT_OPERATOR.country,
];

// ─── IMPRESSUM (§ 5 DDG) ─────────────────────────────────────────────────────
export const IMPRINT_SECTIONS: LegalSection[] = [
  {
    heading: 'Angaben gemäß § 5 DDG',
    paragraphs: [
      ...OPERATOR_ADDRESS_LINES,
      `E-Mail: ${IMPRINT_OPERATOR.email}`,
    ],
  },
  {
    heading: 'Verantwortlich für den Inhalt (§ 18 Abs. 2 MStV)',
    paragraphs: [
      'Für den Inhalt verantwortlich ist der unter § 5 DDG genannte Anbieter.',
    ],
  },
  {
    heading: 'EU-Streitschlichtung',
    paragraphs: [
      'Die Europäische Kommission stellt eine Plattform zur Online-Streitbeilegung (OS) bereit: https://ec.europa.eu/consumers/odr.',
      'Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucher­schlichtungsstelle teilzunehmen.',
    ],
  },
  {
    heading: 'Haftung für Inhalte',
    paragraphs: [
      'Als Anbieter dieser Anwendung sind wir für eigene Inhalte nach den allgemeinen Gesetzen verantwortlich. Wir sind jedoch nicht verpflichtet, übermittelte oder gespeicherte fremde Informationen zu überwachen oder nach Umständen zu forschen, die auf eine rechtswidrige Tätigkeit hinweisen.',
      'Verpflichtungen zur Entfernung oder Sperrung der Nutzung von Informationen nach den allgemeinen Gesetzen bleiben hiervon unberührt. Eine diesbezügliche Haftung ist jedoch erst ab dem Zeitpunkt der Kenntnis einer konkreten Rechtsverletzung möglich.',
    ],
  },
  {
    heading: 'Haftung für Links',
    paragraphs: [
      'Diese Anwendung kann Inhalte oder Links zu Websites Dritter enthalten (z. B. Projekt-Homepages der Open-Source-Danksagung). Für die Inhalte der verlinkten Seiten ist stets der jeweilige Anbieter verantwortlich. Zum Zeitpunkt der Verlinkung waren keine rechtswidrigen Inhalte erkennbar.',
    ],
  },
  {
    heading: 'Urheberrecht',
    paragraphs: [
      'Die Inhalte dieser Anwendung unterliegen dem deutschen Urheberrecht. Vervielfältigung, Bearbeitung, Verbreitung und jede Art der Verwertung außerhalb der Grenzen des Urheberrechts bedürfen der schriftlichen Zustimmung des Anbieters.',
      'Die Anwendung baut auf Open-Source-Komponenten auf; die vollständige Lizenzübersicht mit allen Urheber- und Lizenzhinweisen findet sich unter Einstellungen → „Über“ → „Open-Source-Danksagung“.',
      'Das Intro-Video („infinity-clock“) und die Titelmusik („Under the Glare“) wurden vollständig mit KI-Werkzeugen erzeugt und werden als KI-generiert gekennzeichnet.',
    ],
  },
];

// ─── DATENSCHUTZERKLÄRUNG (DSGVO) ────────────────────────────────────────────
export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: '1. Verantwortlicher',
    paragraphs: [
      'Verantwortlich für die Datenverarbeitung in dieser Anwendung ist:',
      ...OPERATOR_ADDRESS_LINES,
      `Kontakt bei Datenschutz-Fragen: ${IMPRINT_OPERATOR.email}`,
    ],
  },
  {
    heading: '2. Datenschutz auf einen Blick',
    paragraphs: [
      'AfterTen Karaoke verarbeitet personenbezogene Daten ausschließlich für den Betrieb der App und der zugehörigen Online-Bestenlisten. Es werden keine Analyse- oder Tracking-Dienste eingesetzt und keine personalisierte Werbung eingeblendet.',
      'Grundsätzlich gilt: Alle Spielerdaten, Highscores, Einstellungen, Replays, Mikrofon- und Webcam-Aufnahmen bleiben auf Ihrem Gerät, solange Sie die Online-Funktionen nicht selbst aktivieren. Eine Übertragung an Dritte erfolgt nur in den unten beschriebenen Fällen.',
    ],
  },
  {
    heading: '3. Lokale Daten auf Ihrem Gerät',
    paragraphs: [
      'Spielerprofile (Anzeigename, Profilbild, Land, Farbe, Statistiken), Highscores und Einstellungen werden lokal gespeichert — im Browser über den lokalen Speicher (localStorage) bzw. in der Desktop-Anwendung im AppData-Ordner des Benutzerkontos. Dort überstehen sie Updates und Neuinstallationen.',
      'Replays (Audio-/Videoaufzeichnungen Ihrer Auftritte) werden ausschließlich lokal im Speicher der Anwendung (IndexedDB) abgelegt und nicht übertragen.',
      'Das Mikrofonsignal wird für die Tonhöhen-Erkennung in Echtzeit ausschließlich lokal im Gerät analysiert. Das Audiosignal wird dabei nicht dauerhaft gespeichert und nicht übertragen.',
      'Die optionale Webcam-Nutzung (Bühnenhintergrund, Replay-Aufzeichnung) erfolgt ebenfalls ausschließlich lokal; eine Übertragung findet nicht statt.',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an einer funktionsfähigen, offline nutzbaren Anwendung. Sie können die betroffenen Daten jederzeit über die App löschen (Profil löschen, Replay löschen, Einstellungen zurücksetzen).',
    ],
  },
  {
    heading: '4. Online-Funktionen: Leaderboard und Profil-Sync (opt-in)',
    paragraphs: [
      'Wenn Sie die Online-Funktionen aktivieren (Profil-Upload, Online-Bestenlisten), werden an den Leaderboard-Server übertragen: Anzeigename, Profilbild, Land, Farbe, Statistiken, Highscores einschließlich Detaildaten (u. a. Notentreffer und Anti-Cheat-Nachweise) sowie die Song-Bezeichnung. Zusätzlich wird serverseitig ein Sync-Code als Zugriffsschlüssel für Ihr Profil generiert.',
      'Optional können Sie ein Benutzerkonto mit E-Mail-Adresse und Passwort anlegen. Diese Daten dienen der Wiederherstellung des Zugangs zu Ihrem Profil; ein Wiederherstellungscode wird dabei ausgegeben.',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. a DSGVO — Einwilligung durch das aktive Aktivieren des Online-Sync bzw. Anlegen des Kontos. Die Einwilligung können Sie jederzeit widerrufen, indem Sie den Online-Sync deaktivieren und das Profil bzw. Konto über die Anwendung löschen; eine Löschung ist jederzeit über die App möglich.',
      'Empfänger: Der Leaderboard-Server wird bei einem externen Hosting-Anbieter (netcup) betrieben; die Übertragung erfolgt verschlüsselt (HTTPS). Die Daten werden gespeichert, bis Sie sie löschen.',
    ],
  },
  {
    heading: '5. Eingebettete Videos (YouTube, Dailymotion, Vimeo)',
    paragraphs: [
      'Für Songs mit Video-Hintergrund werden Videos der genannten Anbieter eingebettet. Beim Abspielen eines eingebetteten Videos werden Daten (u. a. IP-Adresse, Cookie-Kennungen und Geräteinformationen) an den jeweiligen Anbieter übertragen; dies gilt insbesondere für YouTube (Google Ireland Ltd.).',
      'Für Art und Umfang der Verarbeitung durch die Anbieter gelten deren eigene Datenschutzerklärungen (z. B. policies.google.com/privacy).',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an der Darstellung der Songs im Video-Modus. Sie können die Videofunktion jederzeit deaktivieren bzw. andere Songs wählen.',
    ],
  },
  {
    heading: '6. Song-Metadaten und Hosting der Web-Version',
    paragraphs: [
      'Zum Ermitteln von Chart- und Song-Metadaten (Apple Music, Deezer) werden Anfragen an die jeweiligen Server gestellt. Dabei wird Ihre IP-Adresse an die Anbieter übertragen; weitere personenbezogene Daten werden nicht gesendet.',
      'Wird die Web-Version dieser Anwendung über einen öffentlichen Webserver betrieben, entstehen beim Aufruf Server-Logfiles (IP-Adresse, Zeitpunkt, abgerufene Ressource). Für diese Verarbeitung gilt die Datenschutzerklärung des jeweiligen Hosting-Anbieters.',
    ],
  },
  {
    heading: '7. Party-Modus und lokale Netzwerkverbindungen',
    paragraphs: [
      'Im Party-Modus verbinden sich Companion-Geräte (z. B. Smartphones) über das lokale Netzwerk mit der Anwendung. Die dafür verwendeten IP-Adressen dienen ausschließlich dem Aufbau der Verbindung und werden nicht dauerhaft gespeichert.',
    ],
  },
  {
    heading: '8. KI-generierte Inhalte',
    paragraphs: [
      'Das Intro-Video „infinity-clock“ und die Titelmusik „Under the Glare“ wurden vollständig mit KI-Werkzeugen erzeugt. Sie enthalten keine personenbezogenen Daten und kein Material Dritter; beide werden in der Anwendung als KI-generiert gekennzeichnet.',
    ],
  },
  {
    heading: '9. Kein Tracking, keine Werbung',
    paragraphs: [
      'Die Anwendung enthält keine Analyse- oder Tracking-Dienste, setzt keine Werbe-Cookies und blendet keine personalisierte Werbung ein.',
    ],
  },
  {
    heading: '10. Ihre Rechte als betroffene Person',
    paragraphs: [
      'Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) sowie Widerspruch gegen die Verarbeitung (Art. 21). Erteilte Einwilligungen können Sie jederzeit widerrufen (Art. 7 Abs. 3 DSGVO).',
      'Zudem steht Ihnen ein Beschwerderecht bei einer Datenschutz-Aufsichtsbehörde zu (Art. 77 DSGVO), z. B. bei der für Ihren Wohnort zuständigen Landesdatenschutzbehörde.',
    ],
  },
  {
    heading: '11. Datensicherheit und Änderungen',
    paragraphs: [
      'Übertragungen an den Leaderboard-Server erfolgen verschlüsselt (HTTPS/TLS). Speicher auf dem Gerät ist nur über die Anwendung bzw. Ihr Benutzerkonto zugänglich; bewahren Sie Ihren Sync-Code sicher auf — er ist der Zugriffsschlüssel zu Ihrem Online-Profil.',
      'Wir behalten uns vor, diese Datenschutzerklärung anzupassen, damit sie stets den aktuellen rechtlichen Anforderungen entspricht. Für Ihre Rechte gilt die jeweils aktuell abrufbare Fassung.',
      `Stand: ${LEGAL_TEXT_UPDATED}`,
    ],
  },
];
