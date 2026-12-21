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
// Reiner Tauri-Desktop-Build — eine öffentliche Web-Fassung der App existiert
// nicht. Online-Anteile bleiben bewusst schlank: Leaderboard-Server (nur in
// der App einsehbar), unterstützte Video-Plattformen (erst wenn der Nutzer
// selbst Quellen einbindet) und Metadaten-Abfragen (daher greifen DDG § 5 und
// DSGVO auch ohne Website).
//
// Die Datenschutzerklärung ist auf die TATSÄCHLICHEN Datenflüsse dieser App
// zugeschnitten (Stand der Code-Basis):
//   • lokal: Spielerprofile/Profilbild/Highscores/Einstellungen (lokaler
//     Anwendungsspeicher der Desktop-App), Replays (interne IndexedDB der
//     App), Mikrofon- und Webcam-Nutzung ausschließlich lokal
//   • online (opt-in): Leaderboard-Server (externes Hosting) — Anzeigename,
//     Profilbild, Statistiken, Highscores inkl. Anti-Cheat-Daten, Sync-Code,
//     optionales Konto (E-Mail + Passwort); Song-Zuordnung NUR über
//     anonymisierte Fingerprint-Hashes (v1/v2), niemals Songnamen; Einträge
//     NUR in der App sichtbar und nur für Songs, die man selbst besitzt
//   • Videofunktion: keine Song-Videos mitgeliefert oder eingebettet — die App
//     unterstützt lediglich vom Nutzer selbst eingebundene Quellen (YouTube,
//     Dailymotion, Vimeo, Bilibili, Niconico, Rutube, VK)
//   • Metadaten-Abfragen: Apple Music RSS / Deezer API (nur IP-Übertragung)
//   • Party-Modus: vollständig offline lauffähig; nur die optionalen
//     Companion-Apps benötigen WLAN (lokales Netzwerk, kein Internet nötig)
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
      'Die Online-Bestenlisten sind nicht öffentlich im Web abrufbar: Sie sind ausschließlich über die App einsehbar — und dort nur für Songs, die Sie selbst in Ihrer Bibliothek besitzen.',
      'Grundsätzlich gilt: Alle Spielerdaten, Highscores, Einstellungen, Replays, Mikrofon- und Webcam-Aufnahmen bleiben auf Ihrem Gerät, solange Sie die Online-Funktionen nicht selbst aktivieren. Eine Übertragung an Dritte erfolgt nur in den unten beschriebenen Fällen.',
      'Die App richtet sich nicht gezielt an Kinder. Für Minderjährige liegt die Entscheidung über die Nutzung (insbesondere die Online-Funktionen) bei den Erziehungsberechtigten; das gesetzliche Mindestalter für eigene Einwilligungen in Informationsgesellschaftsdienste liegt je nach Mitgliedstaat zwischen 13 und 16 Jahren.',
    ],
  },
  {
    heading: '3. Lokale Daten auf Ihrem Gerät',
    paragraphs: [
      'AfterTen Karaoke ist eine reine Desktop-Anwendung — eine Web-Version existiert nicht. Spielerprofile (Anzeigename, Profilbild, Land, Farbe, Statistiken), Highscores und Einstellungen werden ausschließlich lokal im Anwendungsspeicher der App auf Ihrem Gerät (im Benutzerprofil Ihres Betriebssystems, z. B. AppData unter Windows) gespeichert. Dort überstehen sie Updates und Neuinstallationen.',
      'Replays (Audio-/Videoaufzeichnungen Ihrer Auftritte) werden ausschließlich lokal im internen Datenspeicher der Anwendung (IndexedDB-Datenbank der App) abgelegt und nicht übertragen.',
      'Das Mikrofonsignal wird für die Tonhöhen-Erkennung in Echtzeit ausschließlich lokal im Gerät analysiert. Das Audiosignal wird dabei nicht dauerhaft gespeichert und nicht übertragen.',
      'Die optionale Webcam-Nutzung (Bühnenhintergrund, Replay-Aufzeichnung) erfolgt ebenfalls ausschließlich lokal; eine Übertragung findet nicht statt.',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an einer funktionsfähigen, offline nutzbaren Anwendung. Sie können die betroffenen Daten jederzeit über die App löschen (Profil löschen, Replay löschen, Einstellungen zurücksetzen).',
    ],
  },
  {
    heading: '4. Online-Funktionen: Leaderboard und Profil-Sync (opt-in)',
    paragraphs: [
      'Wenn Sie die Online-Funktionen aktivieren (Profil-Upload, Online-Bestenlisten), werden an den Leaderboard-Server übertragen: Anzeigename, Profilbild, Land, Farbe, Statistiken, Highscores einschließlich Detaildaten (u. a. Notentreffer und Anti-Cheat-Nachweise). Zusätzlich wird serverseitig ein Sync-Code als Zugriffsschlüssel für Ihr Profil generiert.',
      'Song-Zuordnung ohne Songnamen: Für die Zuordnung Ihrer Highscores zu einem Song überträgt die App keinen Songtitel, sondern nur einen aus Song-Eigenschaften berechneten, anonymisierten Fingerabdruck (Hash-Code). Derselbe Hash entsteht bei allen Nutzern mit demselben Song — so können Bestenlisten pro Song gebildet werden, ohne dass Songname, Interpret oder andere Song-Informationen auf dem Server gespeichert werden. Die Zuordnung zu Ihren lokalen Songs erfolgt ausschließlich auf Ihrem Gerät.',
      'Einsehbarkeit: Eine öffentliche Web-Ansicht der Bestenlisten existiert nicht — Einträge sind ausschließlich über die App abrufbar. Zudem zeigt die App Ihnen nur Einträge zu Songs an, die Sie selbst in Ihrer Bibliothek besitzen; Highscores anderer Nutzer zu Songs, die Sie nicht besitzen, bleiben für Sie unsichtbar.',
      'Optional können Sie ein Benutzerkonto mit E-Mail-Adresse und Passwort anlegen. Diese Daten dienen der Wiederherstellung des Zugangs zu Ihrem Profil; ein Wiederherstellungscode wird dabei ausgegeben.',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. a DSGVO — Einwilligung durch das aktive Aktivieren des Online-Sync bzw. Anlegen des Kontos. Die Einwilligung können Sie jederzeit widerrufen, indem Sie den Online-Sync deaktivieren und das Profil bzw. Konto über die Anwendung löschen; eine Löschung ist jederzeit über die App möglich.',
      'Empfänger: Der Leaderboard-Server wird bei einem externen Hosting-Anbieter (netcup) betrieben; die Übertragung erfolgt verschlüsselt (HTTPS). Die Daten werden gespeichert, bis Sie sie löschen.',
      'Anzeigename und Profilbild sind die einzigen Angaben, die andere Nutzer von Ihnen sehen. Wir behalten uns vor, missbräuchliche oder anstößige Namen und Bilder aus den Bestenlisten zu entfernen.',
    ],
  },
  {
    heading: '5. Videofunktion (vom Nutzer eingebundene Videoquellen)',
    paragraphs: [
      'Für Songs bringt die Anwendung keinerlei Videos mit und bettet von sich aus keine Inhalte Dritter ein. Sie stellt lediglich die technische Funktion bereit, Songs eigene Video-Quellen zuzuordnen — etwa eigene Videodateien oder Verknüpfungen zu Plattformen wie YouTube, Dailymotion, Vimeo, Bilibili, Niconico, Rutube oder VK.',
      'Ob und welche Video-Quellen genutzt werden, entscheidet ausschließlich der Nutzer beim Anlegen seiner Songs. Wird ein Song mit Plattform-Verknüpfung abgespielt, werden beim Laden des Videos Daten (u. a. IP-Adresse, Cookie-Kennungen und Geräteinformationen) an den jeweiligen Anbieter übertragen; dies gilt insbesondere für YouTube (Google Ireland Ltd.). Für Art und Umfang der Verarbeitung durch die Anbieter gelten deren eigene Datenschutzerklärungen (z. B. policies.google.com/privacy).',
      'Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an der Unterstützung der vom Nutzer gewählten Video-Quellen. Die Übertragung erfolgt ausschließlich auf Ihre Veranlassung beim Abspielen; Sie können stattdessen eigene Videodateien verwenden oder auf die Videodarstellung verzichten.',
    ],
  },
  {
    heading: '6. Song-Metadaten (Apple Music, Deezer)',
    paragraphs: [
      'Zum Ermitteln von Chart- und Song-Metadaten werden Anfragen an die Server von Apple Music bzw. Deezer gestellt. Dabei wird Ihre IP-Adresse an die Anbieter übertragen; weitere personenbezogene Daten werden nicht gesendet. Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO — berechtigtes Interesse an korrekten Song- und Cover-Informationen.',
    ],
  },
  {
    heading: '7. Party-Modus (offline) und Companion-Apps (WLAN, optional)',
    paragraphs: [
      'Der Party-Modus läuft vollständig auf Ihrem Gerät und funktioniert ohne Internet und ohne Netzwerkverbindung — alle Punkte, Spielstände und Bewertungen bleiben dabei lokal.',
      'Optional können sich Companion-Apps auf Ihren Smartphones über Ihr WLAN (lokales Netzwerk) mit der Anwendung verbinden. Die dafür verwendeten IP-Adressen dienen ausschließlich dem Aufbau der Verbindung, verbleiben im lokalen Netzwerk und werden nicht dauerhaft gespeichert; ein Internetzugang ist dafür nicht erforderlich.',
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
      'Zudem steht Ihnen ein Beschwerderecht bei der Datenschutz-Aufsichtsbehörde Ihres Aufenthaltsmitgliedstaats zu (Art. 77 DSGVO) — in Deutschland z. B. die für Sie zuständige Landesdatenschutzbehörde. Nutzer im Vereinigten Königreich und in der Schweiz können sich an das Information Commissioner’s Office (ICO) bzw. den Eidgenössischen Datenschutz- und Öffentlichkeitsbeauftragten (EDÖB) wenden.',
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

// ─── LÄNDERHINWEISE (Nutzer außerhalb Deutschlands) ───────────────────────────
// Ergänzende Orientierung je Region. Rechtlich verbindlich bleibt die deutsche
// Gesamtfassung; da der Anbieter in Deutschland sitzt, gilt die DSGVO für die
// Verarbeitung aller Nutzer weltweit (Art. 3 Abs. 1 DSGVO) — inhaltlich sind
// KEINE länderspezifischen Varianten des Volltextes erforderlich.

export interface CountryNote {
  region: string;
  lines: string[];
}

export const LEGAL_COUNTRY_DISCLAIMER =
  'Diese Hinweise ergänzen die Datenschutzerklärung für Nutzer außerhalb Deutschlands. Sie bieten eine Orientierung und sind keine Rechtsberatung; rechtlich verbindlich bleibt die deutsche Gesamtfassung.';

export const COUNTRY_NOTES: CountryNote[] = [
  {
    region: 'Europäische Union / EWR',
    lines: [
      'Die DSGVO gilt als EU-Verordnung einheitlich in allen Mitgliedstaaten — es gibt keine länderspezifisch abweichenden Pflichten für diese App. Beschwerden können Sie bei der Datenschutz-Aufsichtsbehörde Ihres Aufenthaltslandes einlegen (Art. 77 DSGVO). Das Mindestalter für eigene Einwilligungen liegt je nach Mitgliedstaat zwischen 13 und 16 Jahren.',
    ],
  },
  {
    region: 'Vereinigtes Königreich (UK)',
    lines: [
      'Für Nutzer im Vereinigten Königreich gilt im Wesentlichen die UK-Ausgabe der DSGVO (UK GDPR) mit denselben Rechten; Beschwerden können an das Information Commissioner’s Office (ICO) gerichtet werden.',
    ],
  },
  {
    region: 'Schweiz',
    lines: [
      'Für Nutzer in der Schweiz gilt das revidierte Bundesgesetz über den Datenschutz (VDSG, in Kraft seit 2023) mit vergleichbaren Rechten; zuständige Aufsichtsbehörde ist der EDÖB.',
    ],
  },
  {
    region: 'USA',
    lines: [
      'Ein allgemeines US-Datenschutzgesetz ist für diese App nicht anwendbar (die Schwellenwerte der Landesgesetze wie der CCPA werden nicht erreicht). Die App ist nicht an Kinder unter 13 Jahren gerichtet (COPPA); Auskunfts- und Löschanfragen werden über die Kontaktadresse im Impressum bearbeitet.',
    ],
  },
  {
    region: 'Japan (APPI), Südkorea (PIPA), China (PIPL), Russland (152-FZ)',
    lines: [
      'Für Nutzer in diesen Ländern werden die Daten beim Anbieter in Deutschland nach DSGVO-Standard verarbeitet. Auskunfts-, Berichtigungs- und Löschanfragen werden über dieselbe Kontaktadresse (Impressum) bearbeitet.',
    ],
  },
];

// ─── KURZFASSUNGEN (Transparenz, Art. 12 DSGVO) ─────────────────────────────────
// Layered-Modell: Nutzer nicht-deutscher UI-Sprache erhalten die Kernaussagen
// in ihrer Sprache; die rechtlich verbindliche Gesamtfassung bleibt deutsch.
// Fehlt eine Sprache, greift die englische Fassung.

export const LEGAL_SUMMARIES: Partial<Record<string, string[]>> = {
  en: [
    'All game data — profiles, avatar, highscores, settings, replays, microphone and webcam — is processed only on your device.',
    'Online features are strictly opt-in: if enabled, your display name, avatar, statistics and scores are sent to the leaderboard server (hosted in Germany); optionally an account with e-mail and password. Results are visible only inside this app — and only for songs in your own library.',
    'No tracking, no analytics, no advertising.',
    'You can delete your data at any time in the app. You have rights of access, rectification, erasure and objection (GDPR); contact via the imprint in this app.',
    'The controller is based in Germany; the German full text is the legally binding version (Settings → About → Privacy Policy).',
  ],
  es: [
    'Todos los datos de juego — perfiles, avatar, récords, ajustes, repeticiones, micrófono y cámara — se procesan únicamente en tu dispositivo.',
    'Las funciones online son opcionales: si las activas, tu nombre visible, avatar, estadísticas y puntuaciones se envían al servidor de clasificación (alojado en Alemania); opcionalmente una cuenta con correo y contraseña. Los resultados solo se ven dentro de esta app y únicamente para las canciones de tu propia biblioteca.',
    'Sin rastreo, sin analíticas, sin publicidad.',
    'Puedes borrar tus datos en cualquier momento desde la app. Tienes derechos de acceso, rectificación, supresión y oposición (RGPD); contacto: el aviso legal de esta app.',
    'El responsable está en Alemania; la versión íntegra en alemán es la jurídicamente vinculante (Ajustes → Acerca de → Política de privacidad).',
  ],
  fr: [
    'Toutes les données de jeu — profils, avatar, records, réglages, replays, micro et caméra — sont traitées uniquement sur votre appareil.',
    'Les fonctions en ligne sont optionnelles : si vous les activez, votre nom d’affichage, votre avatar, vos statistiques et vos scores sont envoyés au serveur de classement (hébergé en Allemagne) ; éventuellement un compte avec e-mail et mot de passe. Les résultats ne sont visibles que dans cette app, et uniquement pour les chansons de votre propre bibliothèque.',
    'Aucun traçage, aucune analyse, aucune publicité.',
    'Vous pouvez supprimer vos données à tout moment depuis l’app. Vous disposez de droits d’accès, de rectification, d’effacement et d’opposition (RGPD) ; contact : les mentions légales de cette app.',
    'Le responsable est établi en Allemagne ; la version intégrale en allemand fait juridiquement foi (Paramètres → À propos → Politique de confidentialité).',
  ],
  it: [
    'Tutti i dati di gioco — profili, avatar, record, impostazioni, replay, microfono e webcam — sono trattati solo sul tuo dispositivo.',
    'Le funzioni online sono opzionali: se le attivi, nome visibile, avatar, statistiche e punteggi vengono inviati al server della classifica (hosted in Germania); facoltativamente un account con e-mail e password. I risultati sono visibili solo all’interno di questa app e soltanto per i brani della tua libreria.',
    'Nessun tracciamento, nessuna analisi, nessuna pubblicità.',
    'Puoi eliminare i tuoi dati in ogni momento dall’app. Hai diritti di accesso, rettifica, cancellazione e opposizione (GDPR); contatto: le note legali di questa app.',
    'Il titolare è stabilito in Germania; la versione integrale in tedesco è giuridicamente vincolante (Impostazioni → Informazioni → Informativa sulla privacy).',
  ],
  pt: [
    'Todos os dados de jogo — perfis, avatar, recordes, definições, replays, microfone e câmara — são tratados apenas no seu dispositivo.',
    'As funções online são opcionais: se as ativar, o seu nome de exibição, avatar, estatísticas e pontuações são enviados para o servidor de classificação (alojado na Alemanha); opcionalmente uma conta com e-mail e palavra-passe. Os resultados só são visíveis dentro desta app e apenas para as canções da sua própria biblioteca.',
    'Sem rastreio, sem análises, sem publicidade.',
    'Pode eliminar os seus dados em qualquer momento na app. Tem direitos de acesso, retificação, apagamento e oposição (RGPD); contacto: o aviso legal desta app.',
    'O responsável está sediado na Alemanha; a versão integral em alemão é a juridicamente vinculativa (Definições → Acerca de → Política de privacidade).',
  ],
  nl: [
    'Alle spelgegevens — profielen, avatar, records, instellingen, replays, microfoon en webcam — worden alleen op uw apparaat verwerkt.',
    'Onlinefuncties zijn optioneel: als u ze inschakelt, worden uw weergavenaam, avatar, statistieken en scores naar de ranglijstserver gestuurd (gehost in Duitsland); eventueel een account met e-mail en wachtwoord. Resultaten zijn alleen binnen deze app zichtbaar, en alleen voor nummers uit uw eigen bibliotheek.',
    'Geen tracking, geen analyses, geen advertenties.',
    'U kunt uw gegevens op elk moment in de app verwijderen. U heeft rechten op inzage, correctie, verwijdering en bezwaar (AVG); contact: het colofon van deze app.',
    'De verwerkingsverantwoordelijke zit in Duitsland; de volledige Duitse versie is juridisch bindend (Instellingen → Over → Privacyverklaring).',
  ],
  pl: [
    'Wszystkie dane gry — profile, awatary, rekordy, ustawienia, powtórki, mikrofon i kamerka — są przetwarzane wyłącznie na Twoim urządzeniu.',
    'Funkcje online są opcjonalne: po włączeniu Twoja nazwa, awatar, statystyki i wyniki trafiają na serwer rankingu (hosting w Niemczech); opcjonalnie konto z e-mailem i hasłem. Wyniki są widoczne tylko w tej aplikacji i wyłącznie dla utworów z Twojej własnej biblioteki.',
    'Bez śledzenia, bez analityki, bez reklam.',
    'Możesz w każdej chwili usunąć dane w aplikacji. Przysługują Ci prawa dostępu, sprostowania, usunięcia i sprzeciwu (RODO); kontakt: informacja prawna w tej aplikacji.',
    'Administrator działa w Niemczech; wiążąca prawnie jest pełna wersja niemiecka (Ustawienia → O programie → Polityka prywatności).',
  ],
  ru: [
    'Все игровые данные — профили, аватар, рекорды, настройки, повторы, микрофон и камера — обрабатываются только на вашем устройстве.',
    'Онлайн-функции необязательны: при включении ваше отображаемое имя, аватар, статистика и результаты передаются на сервер рейтингов (хостинг в Германии); при желании — аккаунт с e-mail и паролем. Результаты видны только внутри этого приложения и только для песен из вашей собственной библиотеки.',
    'Никакого отслеживания, аналитики и рекламы.',
    'Вы можете удалить данные в приложении в любой момент. У вас есть права доступа, исправления, удаления и возражения (GDPR); контакт — в информации об операторе.',
    'Оператор находится в Германии; юридически обязательной является полная немецкая версия (Настройки → О приложении → Политика конфиденциальности).',
  ],
  sv: [
    'All speldata — profiler, avatar, rekord, inställningar, repriser, mikrofon och kamera — behandlas endast på din enhet.',
    'Onlinefunktionerna är valfria: om du aktiverar dem skickas ditt visningsnamn, avatar, statistik och poäng till rankningsservern (hostad i Tyskland); eventuellt ett konto med e-post och lösenord. Resultaten visas endast i appen — och bara för låtar i ditt eget bibliotek.',
    'Ingen spårning, ingen analys, ingen reklam.',
    'Du kan radera dina data när som helst i appen. Du har rätt till insyn, rättning, radering och invändning (GDPR); kontakt via impressum i appen.',
    'Den personuppgiftsansvarige finns i Tyskland; den fullständiga tyska versionen är juridiskt bindande (Inställningar → Om → Integritetspolicy).',
  ],
  no: [
    'All spilldata — profiler, avatar, rekorder, innstillinger, repetisjoner, mikrofon og kamera — behandles kun på enheten din.',
    'Nettfunksjonene er valgfrie: hvis du aktiverer dem, sendes visningsnavnet, avataren, statistikken og poengene dine til ledertavletjeneren (hostet i Tyskland); eventuelt en konto med e-post og passord. Resultatene vises kun i appen — og bare for sanger i ditt eget bibliotek.',
    'Ingen sporing, ingen analyse, ingen reklame.',
    'Du kan slette dataene dine når som helst i appen. Du har rett til innsyn, retting, sletting og innsigelse (GDPR); kontakt via impressum i appen.',
    'Den behandlingsansvarlige befinner seg i Tyskland; den fullstendige tyske versjonen er juridisk bindende (Innstillinger → Om → Personvernerklæring).',
  ],
  da: [
    'Al spilledata — profiler, avatar, rekorder, indstillinger, genafspilninger, mikrofon og kamera — behandles kun på din enhed.',
    'Onlinefunktionerne er valgfrie: aktiverer du dem, sendes dit visningsnavn, din avatar, din statistik og dine point til ranglisteserveren (hostet i Tyskland); evt. en konto med e-mail og adgangskode. Resultaterne er kun synlige i appen — og kun for sange i dit eget bibliotek.',
    'Ingen sporing, ingen analyse, ingen reklame.',
    'Du kan slette dine data når som helst i appen. Du har rett til indsigt, rettelse, sletning og indsigelse (GDPR); kontakt via impressum i appen.',
    'Den dataansvarlige er placeret i Tyskland; den fulde tyske version er juridisk bindende (Indstillinger → Om → Privatlivspolitik).',
  ],
  fi: [
    'Kaikki pelidata — profiilit, avatar, ennätykset, asetukset, toistot, mikrofoni ja kamera — käsitellään vain laitteellasi.',
    'Verkkotoiminnot ovat valinnaisia: jos otat ne käyttöön, näyttönimesi, avatarisi, tilastosi ja pisteesi lähetetään ranking-palvelimelle (isännöity Saksassa); haluttaessa tili sähköpostilla ja salasanalla. Tulokset näkyvät vain sovelluksessa — ja vain omassa kirjastossasi olevista kappaleista.',
    'Ei seurantaa, ei analytiikkaa, ei mainontaa.',
    'Voit poistaa tietosi milloin tahansa sovelluksesta. Sinulla on oikeudet tietojen saantiin, oikaisuun, poistoon ja vastustukseen (GDPR); yhteystiedot löytyvät sovelluksen ylläpitäjätiedoista (impressum).',
    'Rekisterinpitäjä on Saksassa; oikeudellisesti sitova on täydellinen saksankielinen versio (Asetukset → Tietoja → Tietosuojaseloste).',
  ],
  ja: [
    'すべてのゲームデータ（プロフィール、アバター、ハイスコア、設定、リプレイ、マイク、カメラ）は端末内でのみ処理されます。',
    'オンライン機能は任意です。有効にすると、表示名・アバター・統計・スコアがランキングサーバー（ドイツでホスト）に送信されます。任意でメールとパスワードによるアカウントも作成できます。結果はこのアプリ内でのみ表示され、自分のライブラリにある楽曲のスコアのみが見えます。',
    'トラッキングなし、分析なし、広告なし。',
    'データはいつでもアプリ内から削除できます。開示・訂正・削除・異議申立ての権利（GDPR）があります。連絡先はアプリ内の運営者情報（Impressum）をご覧ください。',
    '運営者はドイツに所在します。法的拘束力を持つのはドイツ語の完全版です（設定 → このアプリについて → プライバシーポリシー）。',
  ],
  ko: [
    '모든 게임 데이터(프로필, 아바타, 최고 기록, 설정, 리플레이, 마이크, 카메라)는 기기에서만 처리됩니다.',
    '온라인 기능은 선택 사항입니다. 활성화하면 표시 이름·아바타·통계·점수가 랭킹 서버(독일 호스팅)로 전송되며, 선택적으로 이메일과 비밀번호로 계정을 만들 수 있습니다. 결과는 이 앱 안에서만 표시되며, 직접 보유한 곡의 기록만 볼 수 있습니다.',
    '추적 없음, 분석 없음, 광고 없음.',
    '데이터는 언제든지 앱에서 삭제할 수 있습니다. 접근·정정·삭제·반대권(GDPR)이 있으며, 연락처는 앱 내 운영자 정보를 참고하세요.',
    '운영자는 독일에 있으며, 법적 구속력은 독일어 전체 버전에 있습니다(설정 → 정보 → 개인정보 처리방침).',
  ],
  zh: [
    '所有游戏数据（配置文件、头像、最高分、设置、回放、麦克风和摄像头）均仅在您的设备上处理。',
    '在线功能为可选：启用后，您的显示名称、头像、统计数据和分数会发送到排行榜服务器（托管于德国）；也可选择创建使用邮箱和密码的账户。结果仅在本应用内可见，且只显示您自己曲库中拥有的歌曲。',
    '无跟踪、无分析、无广告。',
    '您可以随时在应用内删除数据。您拥有访问、更正、删除和反对的权利（GDPR）；联系方式见应用内的运营者信息。',
    '运营者位于德国；具有法律约束力的是完整的德语版本（设置 → 关于 → 隐私政策）。',
  ],
};
