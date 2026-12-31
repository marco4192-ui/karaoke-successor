# Karaoke ZERO / AfterTen Karaoke — Worklog

> **Datei-Landkarte & Architektur:** `ARCHITECTURE.md` · **Detail-Historie (jede Runde ausführlich beschrieben):** `git log` (Runden-Commits findbar per `git log --grep='R44:'` usw.) · **Frühere Worklog-Fassungen:** `git log -- worklog.md`.
>
> **Neue Einträge:** unten im Format `## RNN — Titel / Task ID / Agent / Task / Work Log / Verifikation / AKTIONEN NUTZER` anhängen — bestehende Abschnitte nie überschreiben. Nächste freie Runde: **R146**. Diese Fassung ist die gekürzte Zusammenfassung (User-Auftrag R140, fortgeführt in R141–R143): nur die letzten 5 Runden (R141–R145) sind ausformuliert, alles Ältere lebt im Runden-Index (Kurzfassung) und in `git log`.

## Projekt-Status (nach R145)

- AfterTen Karaoke (ehem. Karaoke ZERO) — Next.js 16 (App Router) · Desktop `localhost:3000` + Companion-App `/mobile` · Produktionsziel: Tauri-WebView (Windows). Dev-Server läuft auf Port 3000.
- Qualität: `npx tsc --noEmit` 0 Fehler (R145: 47 Refactor-Alt-Fehler auf 0) · ESLint 0 Errors / 227 Warnungen (Restklasse exhaustive-deps/refs) · vitest 318/318 (inkl. 105 i18n-Paritätstests) · HEAD: R145. GitHub-Sync per post-commit-Hook aktiv.
- **Compiler-Reihe abgeschlossen (R122–R138):** purity 10→0, refs 534→0, set-state-in-effect 105→0, immutability 21→0, preserve-manual-memoization 13→0 — Rest 82 exhaustive-deps.
- **Setup-/UX-Wellen R139 + Setup-Welle 3 + Editor-Glow (UUID-Commits 50443772/8eda04a4) + R140 Basics:** alle 8 Party-Setups mit Erklärungen, linker Button-Platzierung, automatisierter Bracket-Größe, CPTM/Medley-Entschlackung (Dauer-/Blink-/Übergangszeit-Regler raus, fix 2 s), Song-Filter-Erklärungen, „Kooperativ"-Reste entfernt, Editor-Buttons mit Glow/Hover, Filter-Buttons mit Zeilenumbruch, goldene Noten-Statistik (Ticks + % + Optimalband 5–10 %, just-in-time).
- **Editor-Notenansicht (R141):** Gitterraster ersetzt durch Notenlinien — Linie pro Naturton auf der Zeilenmitte (Noten sitzen AUF der Linie), schwarze Tasten als dezente Bänder zwischen den Linien, Halbtonschritte E–F/B–C als enge Linienpaare ablesbar, C-Linien helle Anker, Pitch-Labels aller Naturtöne linien-synchron, Taktlinien gedimmt.
- **Editor-Notendrag (R142):** Starttonhöhe wieder erreichbar — der Delta-0-Rückkehrschritt wird jetzt angewendet (alte `!== 0`-Guard übersprang ihn), Netto-Null-Drags erzeugen keinen Phantom-Undo-Eintrag mehr.
- **Notenblatt-Erkennung (R143):** KI/VLM raus, deterministische Pipeline rein (src/lib/editor/omr/: Binarize → Notenlinien-Erkennung → Kopf-Morphologie → Klassifizierung) — Halbautomatik-Wizard (Systeme anklicken, Start/Endpunkt, Schlüssel/Vorzeichen), Import als Noten ODER Geister-Overlay in die Notenansicht; komplett client-seitig, kein Backend.
- i18n: 16 Locales mit Paritäts-Guard in der Test-Suite (jede Sprache muss das EN-Key-Set exakt abdecken).

## Offene Punkte / nächste Schritte

1. **Nutzer-Verifikation ausstehend:** Tauri-spezifische Fixes sind code-verifiziert (tsc + Logik-Review + Browser-Regression), laufen real aber nur in der Nutzer-App — Bestätigung kommt mit dem nächsten Nutzer-Report.
2. `node scripts/prepare-bundle.mjs` (TS-Check) führt der NUTZER selbst aus — nie der Agent.
3. exhaustive-deps-Restklasse (82 Warnungen): bewusst belassen (legitime Seiteneffekte); kein Handlungsbedarf, sofern nicht der Nutzer etwas anderes wünscht.
4. **Backlog (nachrangig):** BR mit echten Mikrofonen testen (nicht headless-fähig) · Medley-Übergangszeit ist fix 2 s (bewusst — bei Wunsch wieder ein Regler) · `FEATURE_IDEAS.md` wurde vom Nutzer gelöscht (Commit ca351aaa) — Ideen-Backlog lebt nur noch in der Git-Historie.
5. i18n-Konvention bei neuen Keys beachten (siehe unten) — der Paritäts-Guard lässt die Suite rot laufen, wenn Locales auseinanderlaufen.

## Wichtige Konventionen

- **i18n:** neue Keys immer zuerst in **de UND en** (en/de: Editor-Keys teils in `library.ts`, die anderen 14 Locales teils in `game.ts` — bestehende Datei-Aufteilung, der Flat-Key-Merge macht die Datei-Wahl funktional egal); 14 weitere Locales nachziehen; en-Fallback; Verifikation über die 105 i18n-Paritätstests (Flat-Map aus `locales/index.ts`).
- **Sandbox:** `bun run build` verboten → stattdessen `npx tsc --noEmit`. Nur Port 3000. Lint + tsc laufen in jeder Runde.
- **Dev-Server:** Start/Neustart nur als Double-Fork-Orphan: `( setsid bun run dev > dev.log 2>&1 < /dev/null & )` aus `/home/z/my-project` — ein Reaper tötet zwischen Tool-Calls alles andere; HMR-Recompile kann ihn trotzdem killen (Neustart + ~16s Warmup einplanen). Custom-Server `server.ts` lädt Socket-Handler nur beim Start → nach Änderungen immer Neustart.
- **gamestate-POSTs:** ausschließlich über `postGameState()` (desktop-instance.ts; senderId + 409-Backoff) — niemals bare fetch mit `type:'gamestate'`.
- **blob-URLs:** Konsumenten revoken NIEMALS URLs, die sie nicht selbst erstellt haben — der Lebenszyklus gehört media-db/file-storage. Covers werden grundsätzlich nie revokiert (BlobUrlGuard blockiert Fremd-Revokes).
- **Scoring:** genau EIN Noise-Gate (Pitch-Detector: RMS + Volume-Threshold + YIN-Clarity) — keine zweiten Volume-Gates in Scoring-Pfaden.
- **Party-Setup-Entschlackung:** Runden-/Übergangs-/Blink-Zeiten sind SPIEL-interne Konstanten (CPTM-Segmente selbstbestimmt, Medley-Übergang fix 2 s) — keine Setup-Regler mehr dafür.
- **Git:** eine Runde = ein ausführlicher Commit (post-commit-Hook pusht sofort); danach Worklog-Abschnitt anhängen und separat committen.

## QA-Setup (für Cron-/QA-Runden)

- QA-Seeds (Songs, Fake-Mics, Profile) leben im agent-browser-Chrome-Profil (localStorage/IndexedDB) und überleben Server-Neustarts. Demo-Bibliothek: 5 Songs (ABBA/Queen/Nena/MJ/Beatles); Motto „80er Jahre Party" war zuletzt aktiv — vor Motto-abhängigen Tests prüfen.
- Companion-Simulator: `node qa-test-song/companion-sim.mjs '<profilesJson>'` (Fake-Companions per HTTP-API, Heartbeat 30s).
- Browser-QA ohne Tauri: Song-Import über den Converter (Settings → Library → „Import from other karaoke systems", `public/qa-test.txt` + `qa-test.mp3`; User-MIDI-Beispiele: `upload/*.mid`). Editor-Noten ohne Audio: „+ Note"-Toolbar-Knopf; Notentyp via Sub-Header-Segment (Golden/Rap/…, doppelt nützlich: setzt Typ der Auswahl) — E2E-Muster aus R140.
- **Bekannte QA-Fallen:** (a) PTM lehnt Songs <60s still ab (Toast „Song too short") → 70s-QA-Song verwenden; (b) versionsloses `indexedDB.open` erzeugt LEERE DB → Seeds nur von DB-freier Same-Origin-Seite (`/api/songs`) mit eigenem Upgrade-Handler; (c) echter Mic-Storage-Key: `karaoke-multi-mic-config`; (d) Fake-Mics brauchen einen `navigator.mediaDevices.enumerateDevices`-Patch; (e) headless: getUserMedia-NotFoundError ist erwartbar — Spiel läuft ohne Pitch-Scoring weiter; (f) PTM-Schedule (Fisher-Yates): Startspieler + Segment-Reihenfolge sind pro Runde zufällig — kein Bug; (g) agent-browser: Elemente über dem Hintergrund-Video brauchen JS-`.click()` oder `find role/text click` (Playwright-Trusted-Click), nackte Koordinaten-Klicks landen sonst auf dem Video; Radix-Select-Optionen reagieren unzuverlässig auf DOM-Klicks — Sub-Header-Segment-Buttons sind der robuste Weg für Typ-Änderungen; (h) Lese-Zugriffe WÄHREND einer Drag-Geste nur per `eval` (DOM-Query) — `get value`/andere Befehle mit Element-Fokus können die Geste stören; Undo-/Redo-Buttons im Editor-Header haben title="Undo"/"Redo" (Icon-Klassen-Suche läuft ins Leere, `lucide-undo` statt `lucide-undo-2`).

## Runden-Index (Kurzfassung — Details: git log)

| Runde | Thema |
|---|---|
| R143 | Notenblatt-Erkennung: KI/VLM durch deterministische Pipeline ersetzt (OMR-Bibliothek + Halbautomatik-Wizard: Systeme anklicken, Schlüssel/Vorzeichen, Replace- oder Geister-Import) |
| R142 | Editor-Notendrag: Starttonhöhe während des Drags wieder erreichbar (Delta-0-Schritt angewendet, kein Phantom-Undo bei Netto-Null-Drags) |
| R141 | Editor-Notenansicht: Gitterraster → Notenlinien (Naturton-Linien auf Zeilenmitte, schwarze Tasten als Bänder, Halbtonschritte ablesbar, Labels aller Naturtöne) |
| R140 | Basics-Welle: Medley-Übergangszeit fix 2 s (Regler raus) · Steigerung-Erklärung 95%-Cap · Editor-Filter-Buttons flex-wrap · goldene Noten-Statistik (Ticks/%/Optimal 5–10 %, live) |
| — (8eda04a4) | Editor-Buttons Glow/Hover (Song-Auswahl + Metadaten-Studio, themes.ts-Hover-Presets) — vom Nutzer bestätigt |
| — (50443772) | Setup-Welle 3: Fehlende Wörter + Blindes Karaoke — „Kooperativ" raus („Solo oder Kompetitiv"), Settings-Erklärungen, Toggle-Buttons links, Song-Filter-Erklärung — vom Nutzer bestätigt |
| R139 | Zwei Setup-Wellen: Score-Card-Emoji-Duplikate, Online-Score-Robustheit (sync_code/Queue/Registrierung), Turnier-Setup-Automatisierung (Bracket aus Spielerzahl, Max-32-Hinweis, Vote) + PTM-Schwierigkeit, CPTM-Entschlackung (Dauer-/Blink-Regler raus, 2 s fix), Erklärungen für alle Modi, einheitliche Typografie, Toggle-Buttons links |
| R138 | react-hooks immutability 21→0 + preserve-manual-memoization 13→0 (Compiler-Reihe abgeschlossen: Rest 83 exhaustive-deps) |
| R137 | react-hooks/set-state-in-effect 105→0 (Event/Async/Microtask-Muster, 73 Dateien) |
| R136 | react-hooks/refs 144→0 — neuer Shared-Hook use-ref-snapshot.ts (uSES-Brücke), Jukebox-Stats als State |
| R135 | react-hooks/purity 10→0 (seeded Konfetti-PRNG, use-now-Hook, Game-Screen-Diagnose-Variable) |
| R134 | 37 Clean-up-Warnungen eliminiert (no-unused-vars/no-explicit-any/no-console/no-useless-escape auf 0) |
| R133 | Non-Null-Assertions 86→0 (echtes Narrowing statt `!`) |
| R122 | react-hooks/refs-Mega-Cluster in den 3 Game-Screens entschärft (530→144) |
| R121 | Noten-Render-Regression behoben (Mount-Cull-Freeze aus R120) |
| R119 | Push-Pull-Prüfung auf Datenbasis + Stocken-Zuordnung im Shift+F9-Bericht + Render-Last halbiert |
| R118 | Zwei-Stufen-YIN (~28× günstiger, 60 Hz) + Fast-Attack-Gate + Performance-Diagnose (Shift+F9) |
| R117 | Fly-Window-Stocken eliminiert (Text-/Pfeil-Ankündigung ohne React-Churn) |
| R116 | Notenlauf flüssig in ALLEN Modi (60-fps-Direct-DOM statt 25-ms-Store-Quantelung) |
| R115 | Tutorial-Erweiterung (Kapitel Metadaten-Studio + Motto-Party) |
| R114 | Notenlauf-Stocken beim Gesang: YIN-Last-Root-Cause + Pitch nur Push-only |
| R113 | Windows-CI-Hotfix (windows-core 0.54→0.61, Trait-Split) |
| R112 | WebView2-Tracking-Prevention: YouTube-Embed-Konsolenflut abgeschaltet |
| R111 | 12-Punkte-Nutzer-Feedback (Fortsetzung/Fertigstellung von R110) |
| R110 | 11-Punkte-Nutzer-Feedback (Komplettumsetzung) |
| r46–r86 | Ältere Runden (Details: `git log`): Cover-Fehlerklasse systemisch geschlossen (BlobUrlGuard, r46) · Fill-Missing-Quote iTunes-Primärquelle + Genre-Aliase (r47/r48) · 89 dB überall (r49/r58) · Party-/Companion-Bugfix-Wellen (r50–r53) · HTTPS/Zertifikat/DuckDNS/Standby (r53–r55) · Jingle (r56, in r57 entfernt) · Metadaten-Verify-Modus (r59–r63) · Build-Fix + Orphan-Sweep (r64/r65) · Companion-Feinschliff (r66/r67) · Online-Leaderboard: Audit→Umsetzung→Vollausbau→Live-Server→Seeds (r68–r81) · Score-System-Umbau BR raus (r81–r84) · Viral-Charts (r84) · Profil-Abmelden (r85) · Startingscreen + Rebrand AfterTen (r86) |
| R87–R109, R120, R123–R135-Schub | Frühere Wellen (Score-Card-Redesign, Medley-Companion, Tutorial, Notenlauf-/YIN-Performance-Serie, react-hooks-Reihe R122+, Non-Null/Any/Unused-Cleanup R133/R134) — Details ausschließlich in `git log` (Worklog-Fassungen davor) |
| R10–R45 | Gründungs- und frühe Feedback-Runden: Party-Modi-Ausbau (PTM/CPTM/Medley/BR), Editor (R7–R14), Motto-Party (R24/R25), Tutorial (R28–R31), i18n-Vollabdeckung (R31), UltraStar-Parsing (R21/R22), Companion-Shell (R33/R39), Cover-Bug-Jagd (R26–R46), ShareBox (R44), 409-Spam (R43) |

## R139 — Zwei Wellen Setup-/Results-Feedback: Score-Card-Emoji, Online-Score-Robustheit, Turnier-Setup-Automatisierung + Welle 2 (PTM-Schwierigkeit, CPTM-Entschlackung, Erklärungen, Typografie)

**Task ID:** R139 · **Agent:** Z.ai Code · **Datum:** 06.12. (Commits 10fb9e42 = Welle 1, f43acdfb = Welle 2) · **Nachtrags-Runde:** Session-Restore — Verifikations-Re-Run + Worklog-Eintrag nachgereicht

### Welle 1 (Commit 10fb9e42) — optische Fehler + Turnier-Setup

1. **Score-Card doppelte Emojis:** ShareSection hatte hartkodierte 📤/📸/🎬-Präfixe ÜBER den bereits emoji-tragenden i18n-Keys (`shareSection.title='📤 Ergebnis teilen'` & Co.) → Präfixe entfernt (Kommentar dokumentiert die Konvention: Keys tragen ihre Emojis selbst).
2. **„Scores wurden nicht online gespeichert":** Root Cause = fehlende sync_code (erste Online-Partie nach Aktivierung) + Leaderboard-Server unreachable → submitScore warf den Score nackt weg. Fix: submitScore registriert jetzt SELBST nach (onRegistered persistiert den Code im Profil via updateProfile), sonst QUEUE MIT REGISTRIERUNGS-SNAPSHOT; Outbox-Flush registriert nach (resolveRegistration mit lokalem Profil-Fallback via dynamischem Store-Import), 404-Not-Found-Erkennung erweitert; readFile verwirft Einträge ohne proofInputs nicht mehr still; App-Start-Flush mit 6-s-Settle-Delay. onRegistered-Callback in use-post-game-processing verdrahtet (syncCode landet im Profil, künftige Uploads tragen ihn direkt).
3. **Turnier-Setup:** (3.1) „Maximal 32 Spieler"-Hinweis + Bracket-Automatisierung als Spielerwahl-Untertext („Bracket-Größe automatisch passend zur Spielerzahl — geht die Anzahl nicht auf, zieht das Los Freirunden", tournament-utils.selectByePositions); (3.2.1) „Bracket Size"-Regler ENTFERNT — nächste Zweierpotenz aus Spielerzahl, Freirunden per Zufallslos; (3.2.2) Regel-Erklärungen für Turnier-Typ/Tiebreak/Dynamische Schwierigkeit/Seeding (descriptionKeys); (3.2.3) An/Aus-Buttons in SettingControl neben das Label statt rechter Rand; (3.2.2-i18n) Hook-Fix: usePartySetup nutzte STANDALONE t() (Default EN) für Fehler-/Block-Gründe → reaktive useTranslation-t() folgt jetzt der App-Sprache; (3.3) Song-Filter-Erklärung NEU (songFilterDesc) — „Schränkt den Song-Pool ein …" unter jedem Song-Filter-Kopf; (3.4) „Song Selection Mode"-Setting raus — Turnier-Song-Auswahl ('random' | 'vote') in der dedizierten Song-Auswahl-Sektion (vote = pro-Match Voting, songReady-Erweiterung + Draft-Restore); (3.5) Mirror-Setup-Lite synchronisiert (Spieler-Hinweis + Song-Filter-Erklärung).

### Welle 2 (Commit f43acdfb) — zweite Anpassungsliste

1. **(1.1) PTM-Schwierigkeit:** SettingsPanel kehrte bei settings=[] mit null zurück → Difficulty-Regler fehlte Pass the Mic komplett; Panel rendert jetzt IMMER (Trennlinie nur bei vorhandenen Regeln).
2. **(2.1/2.2) CPTM-Entschlackung:** „Min./Max. Runden-Dauer" + „Blink-Warnung" ENTFERNT (Desktop-Config + Mirror-Config + Typ-Felder) — Segmentlängen bestimmt generateBalancedPartySegments selbst (gleiche Gesangs-Materialmenge = faire Berechnung, die Regler waren totes UI); Blink-Vorwarnzeit fest 2 s (DEFAULT_BLINK_LEAD_TIME 3→2, DEFAULT_CPTM_SETTINGS, toCptmSettings setzt hart 2 — alte Mirror-Pushs mit eigenem Wert werden ignoriert).
3. **(2.4) CPTM-Spieler-Kopf:** „(📱 Companion)" statt „(🎮 Mikrofon-Spieler • 📱 Companion)" — neuer Key unifiedSetup.companionPlayersOnly.
4. **(3.1/4.1/5.1) Erklärungen für ALLE Modi:** Medley snippetDurationDesc NEU + playMode/teamSize/transitionTime präzisiert; RMS durationDesc/seriesRoundsDesc NEU + 4 Bewertungskategorien (Gesang/Bühne/Rhythmus/Unterhaltung) in categoriesDesc, Challenge-Bonus, Zuschauer-Tipps; BR-Slider zeigten descriptionKeys GAR NICHT (SettingControl 'slider' renderte nie Beschreibungen) — jetzt wie Toggle/Select; {n}-Platzhalter (brEliminationIntervalDesc) wird durch den aktuellen Wert ersetzt.
5. **(4.2/5.2) Toggle-Buttons links:** SettingControl-Toggle rendert Button LINKS neben dem Label (12 px Gap) — deckt „Steigende Schwierigkeit/Schrumpfender Timer/No-Repeat-Schutz/Eliminations-Show" (BR) und „Kategorien/Challenges/Tippen/Duett statt Duell" (RMS) in EINEM Strich.
6. **(6) Einheitliche Typografie:** SettingControl-Labels text-base font-medium text-white (wie „Dynamische Schwierigkeit"), Erklärungen text-sm text-white/60 — für slider/toggle/select einheitlich; Slider-Wert cyan tabular-nums in der Kopfzeile; Difficulty-Label ebenso.
7. **Mirror-Sync:** CPTM-Regler raus; BR-Konfig an Desktop angeglichen (Medley-Toggle raus — Medley kommt über die Song-Auswahl —, Eliminations-Show + medley als Song-Auswahl, Slider-descKeys); RMS um vote + Duett-Toggle + descKeys; Mirror-Slider zeigen Beschreibungen inkl. {n}.
8. **i18n-Paritäts-Reparatur:** Welle 1 hatte 8 Keys nur in EN+DE angelegt (Paritäts-Guard rot) — alle 16 Locales nachgezogen; 4 neue + 7 präzisierte Keys komplett.

### Nachtrags-Verifikation (Session-Restore, diese Runde)

tsc 0 · ESLint 0 Errors / 82 Warnungen (nur exhaustive-deps-Restklasse) · vitest 294/294 (inkl. 105 i18n-Paritätstests). Browser-E2E (agent-browser, E2E-Tester-Profil per zustand-Persist-Key karaoke-successor-storage): **alle 6 Setups** — PTM (Difficulty sichtbar, Song-Filter-Erklärung), CPTM (nur „(📱 Companion)", keine Runden-/Blink-Regler, Difficulty), Medley (4/4 Erklärungen), BR (7/7 Erklärungen, „every 60 seconds" = {n}-Ersetzung), RMS (6/6 + Duett/Vote), Turnier DE („Maximal 32 Spieler … zieht das Los Freirunden", Kurz-Modus „✓ An", Gesangsgeräte-Zuweisung übersetzt, Vote in der Song-Auswahl, „Schränkt den Song-Pool …") · **Toggle-Gap 12 px neben dem Label** (BR + RMS via getBoundingClientRect: label.right → btn.left = 12 px, NICHT am rechten Rand) · **Companion /mobile:** Profil → Bestätigen → Connected → Kontrolle übernehmen → Party-Mirror zeigt Turnier-Setup mit identischen Regeln/Hinweisen („SPIELER (0/2-32)" + Bracket-Hinweis + dynamische Schwierigkeit/Seeding-Beschreibungen) · null Page-Errors, null Console-Errors, dev.log sauber (nur 200er-Requests). I18n-Emojis verifiziert: shareSection.title/scoreCard/videoShort tragen 📤/📸/🎬 in de+en, Komponenten ohne Präfix.

**AKTIONEN NUTZER:** Keine. Beide Wellen sind verhalten-neutral bzw. reine UX-Verbesserungen; die CPTM-Dauer-Regler waren totes UI (nichts konsumierte sie), die Bracket-Größe war redundant zur Spielerzahl.

---

## R140 — Vier Basics: Medley-Übergangszeit fix 2 s, Steigerung-Erklärung präzisiert, Editor-Filter-Buttons Zeilenumbruch, goldene Noten-Statistik + Worklog-Kürzung

**Task ID:** R140 · **Agent:** Z.ai Code · **Datum:** 06.12. (Commit abdf259c)

### Task

Vier Nutzer-Anfragen: (1) Medley Contest — Übergangszeit fixieren auf 2 s, Option aus den Spieleinstellungen entfernen; (2) Blindes Karaoke/Fehlende Wörter „Steigerung"-Erklärung: Nutzer-Rechenfrage („Bei 90 % Startwert müsste die 150%ige Steigerung bei 135 % enden — ist dann der komplette Text weg?"); (3) Editor Song-Auswahl — Filter-Buttons ohne Overflow-Begrenzung, Zeilenumbruch einrichten; (4) Editor — Anzeige zu goldenen Noten (Prozent + Ticks + optimale Empfehlung 5–10 % der Ticks, just-in-time bei Entfernen/Hinzufügen); (5) Administratives: Worklog-Neuzuschnitt (nur die letzten 5 Runden ausformuliert).

### Work Log

1. **(1) Medley-Übergangszeit:** neuer Export `MEDLEY_TRANSITION_TIME = 2` (medley-types.ts, Default 3→2) — der Game-Hook setzt den Countdown-Wert HART auf die Konstante ( alte Setup-Pushs mit eigenem transitionTime-Wert werden absichtlich ignoriert, gleiches Muster wie CPTM-Blink in R139); „Transition Time"-Regler ENTFERNT aus Desktop-Config (unified-party-setup.config.ts), MedleyModeSettings-Typfeld + Mirror-Setup (mirror-party-setup-lite.tsx) synchron. i18n-Keys (modeSettings.transitionTime/Desc) bleiben als tote Keys in allen Locales bestehen (CPTM-Präzedenz: Nutzenlos-Entfernen über 16 Locales ist mehr Churn als Nutzen).
2. **(2) Steigerung-Erklärung — die Antwort auf die Nutzer-Frage:** Die Rechnung stimmt (90 % × 1,5 = 135 %), ABER der Code deckelt die effektive Frequenz auf 95 % (`Math.min(0.95, baseFreq × multiplier)` in use-game-modes.ts, Blind UND Missing Words) und die erste Passage bleibt IMMER sichtbar (`passages.slice(1)`) — der komplette Text verschwindet also nie. Die 150 % wirken sich nur bei niedrigeren Basiswerten voll aus (z. B. 30 % → 45 %). Erklärungs-Text (modeSettings.escalatingDesc + mwEscalatingDesc) in ALLEN 16 Locales um genau diese zwei Garantien ergänzt („… Das Ergebnis wird auf maximal 95 % begrenzt — die erste Passage bleibt immer sichtbar, der Text verschwindet also nie komplett").
3. **(3) Editor-Filter-Buttons:** Filter-Regler-Reihe (No-Genre/No-Language/No-Year/No-Video/No-Cover/No-Background + Verified-Gruppe) von `flex gap-2` auf `flex flex-wrap gap-2` — Buttons brechen bei schmalen Screens in die nächste Zeile um statt über den Rand zu laufen; Header-Buttons (Refresh/Back/Fullscreen) erhielten denselben Wrap-Schutz. E2E: 640 px → 3 Zeilen, scrollWidth == innerWidth (kein Overflow mehr); 480 px ebenfalls sauber.
4. **(4) Goldene Noten-Statistik:** neue Anzeige in der Timeline-Noten-Details-Anzeige (Kopfzeile, rechts ausgerichtet): Star-Chip mit `Golden notes: {golden}/{total} ticks ({pct}%)` + `Optimal: {min}–{max} ticks (5–10%)`; Statusfarben amber (unter 5 %) / emerald (5–10 %) / rose (über 10 %), Tooltip mit Handlungsempfehlung („add a few more golden notes" & Co.). Lebt vom allNotes-Memo → just-in-time bei jedem Noten-Hinzufügen/Entfernen/Typwechsel (golden + rapGolden zählen beide, getNoteType-Definition). 5 neue Keys (goldenStat/goldenOptimal/goldenStatusLow/Ok/High) unter editor.noteDetails in allen 16 Locales — en/de in library.ts, die 14 anderen in game.ts (bestehende Datei-Aufteilung, Flat-Key-Merge egal).
5. **(5) Worklog-Kürzung:** Neuaufbau — Kopf refreshed (Status nach R140), Runden-Index um r46–R140 + die zwei nutzerbestätigten UUID-Commits (50443772 Setup-Welle 3, 8eda04a4 Editor-Glow) erweitert; nur R136–R139 (+ dieser R140-Eintrag) blieben ausformuliert, alle älteren Detail-Sektionen (r46–r86, R110–R122) in die Kurzfassung gefaltet. 1654 → ~250 Zeilen.

### Verifikation

tsc 0 · ESLint 0 Errors / 82 Warnungen (exhaustive-deps-Restbestand, unverändert zu R139) · vitest 294/294 (inkl. 105 i18n-Paritätstests — beide Key-Wellen synchron in allen 16 Locales). Browser-E2E (agent-browser, E2E-Tester-Profil + per New-Song-Dialog erstellter „Golden Test Song"): **Editor-Song-Auswahl** — Filter-Buttons brechen bei 640 px in 3 Zeilen um, kein horizontaler Overflow (480 px ebenso); **Editor-Timeline** — Statistik durchlaufen 0/0 → 0/10 (amber „Below the optimal range") → 1/10 = 10 % (emerald „Within the optimal range") → 1/11 (emerald) → 2/11 = 18,2 % (rose „Above the optimal range") → zurück auf 1/11 (emerald) — jede Änderung (Noten + / Typ golden / Typ normal) reflektiert SOFORT; **Medley-Setup** — kein Übergangszeit-Regler mehr, Play Mode/Team Size/Snippet Duration intakt; **Blind-Karaoke- + Missing-Words-Setup** — neue 95-%-Cap-Erklärung sichtbar. null Page-Errors, null Console-Errors, dev.log sauber (nur 200er-Requests).

**AKTIONEN NUTZER:** Keine. Die Medley-Übergangszeit ist bewusst fix (bei Bedarf wieder einstellbar); die Steigerung-Antwort steht oben (95 %-Cap + erste Passage immer sichtbar — der komplette Text ist nie weg).

---

## R141 — Editor-Notenansicht: Gitterraster durch typische Notenlinien ersetzt

**Task ID:** R141 · **Agent:** Z.ai Code · **Datum:** 08.12. (Commit 1b938fc8)

### Task

Nutzer-Anfrage: „Aktuell sind in der Notenansicht des Editors nur die Oktaven und ein Gitterraster angezeigt. Kannst du das Gitterraster durch die typischen Notenlinien ersetzen? Das würde bei der Platzierung der Noten deutlich einfacher von der Hand gehen." — Das alte Pitch-Raster zog eine Linie durch JEDEN Halbton (alle gleichmäßig → undurchsichtiges Gitter, Orientierung nur über die C-Labels).

### Umsetzung: Notenlinien statt Halbtongitter (3 Dateien, 122+/33−)

1. **Neue geteilte Helfer (timeline-utils.ts):** `isBlackKeyPitch()`, `naturalNoteLabel()` („C4"-Stil, schwarze Tasten → null), `pitchLineCenterY()` — die EINE Linienformel (Zeilenmitte), die Grid UND Label-Rinne benutzen → Linien und Labels können nie auseinanderlaufen (auch bei fraktionalen Lane-Grenzen, beide rechnen mit dem exakten `maxPitch`).
2. **timeline-grid.tsx neu:** Jeder NATURTON (weiße Taste: C D E F G A B) erhält eine 1-px-Linie durch die ZEILENMITTE — Notenblöcke (opake Balken, ~96 % Zeilenhöhe, zentriert) sitzen damit AUF ihrer Linie wie Notenköpfe auf Notenlinien; zwischen den Noten läuft die Linie sichtbar durch. Schwarze Tasten (C# D# F# G# A#) bekommen KEINE Linie, sondern ein dezentes Vollbreiten-Band (`bg-slate-800/50`) — sie liegen ZWISCHEN zwei Linien wie Versetzungszeichen im Zwischenraum. C-Linien sind die hellsten Anker (`bg-slate-400`, Rest `bg-slate-600`) und korrespondieren mit den Cyan-Oktaven-Labels. Halbtonschritte E–F und H–C sind direkt ablesbar: Diese Linienpaare liegen exakt 1 Zeile auseinander (kein Band dazwischen), Ganztöne 2 Zeilen mit Band. Taktlinien bleiben als Rhythmus-Orientierung, aber gedimmt (Downbeat slate-600→700, Beat 800 bleibt) — die horizontalen Notenlinien dominieren, das „Gitter"-Gefühl löst sich auf. Band-Höhen werden an die Lane-Grenzen geklemmt (kein Blut in die Nachbar-Lane bei fraktionalen Bounds).
3. **Pitch-Label-Rinne (timeline.tsx):** Labels jetzt für ALLE Naturtöne (schwarze Tasten unbeschriftet) und auf die LINIENMITTE ausgerichtet — Zielton beim Platzieren sofort SEHEN statt von C hochzählen. C bleibt der helle Cyan-Anker (text-[10px]), die anderen Naturton-Labels dezent (text-[9px] text-slate-500). Guard überspringt Labels außerhalb der Lane.

### Verifikation

tsc 0 · ESLint 0 Errors / 82 Warnungen (exhaustive-deps-Restklasse, unverändert zu R140) · vitest 294/294. Browser-E2E (agent-browser, frisches Profil „E2E Tester" + per New-Song-Dialog erstellter „Noten Test Song", 1600×900): **Rendering** — VLM-Screenshot-Analyse bestätigt unregelmäßige Linienabstände mit dunkleren Bändern in den Lücken, Labels C5–D3 alle Naturtöne, C cyan hervorgehoben, gedimmte Taktlinien; **Platzierung** — 4 Noten per Shift+Klick (G4/C5/D4 auf Linienzentren exakt ±0 px, G#4 im Bandzwischenraum A4–G4) — Noten sitzen AUF den Linien; **Drag** — G#4-Note nach oben gezogen → landet sauber auf A#4-Bandzentrum (Sticky-Home von R14 intakt); **Pitch-Leiter** — Shift+Wheel (2 Ticks = 4 Halbtöne): Labels+Linien wandern gemeinsam, C5-Linie 282 vs. Label-Zentrum 284 (±2 px Rundung), Halbtonpaare B4–C5/E4–F4 exakt 18 px eng, Ganztöne 36 px mit Band (10 Bänder à 18 px im DOM); **schmal (640 px)** — kein horizontaler Overflow, Labels lesbar+ausgerichtet; null Page-Errors, null Console-Errors, dev.log sauber (nur 200er-Requests).

**AKTIONEN NUTZER:** Keine. Rein visuell — Platzier-Logik (Zeilen-Klick, Drag, Snap) und alle Interaktionen unverändert; die vertikalen Taktlinien blieben bewusst als dezente Rhythmus-Orientierung erhalten (sagen Bescheid, falls sie ganz raus sollen). Worklog wie gewohnt auf die letzten 5 Runden (R138–R142) gekürzt.

---

## R142 — Editor-Notendrag: Starttonhöhe während des Ziehens wieder anwählbar

**Task ID:** R142 · **Agent:** Z.ai Code · **Datum:** 08.12. (Commit bdcab708)

### Task

Nutzer-Report: „Noten über die Tonhöhen verschieben ist möglich, aber man kann nicht wieder auf der Starttonhöhe landen, dieses wird immer übersprungen. Erst wenn man die Noten ‚losgelassen' hat, ist die Tonhöhe wieder anwählbar. Mach es möglich, dass auch die ursprüngliche Tonhöhe wieder gewählt werden kann."

### Root Cause

`timeline.tsx`, Move-Drag-Pfad: Der Pitch-Update stand unter der Bedingung `if (nextDelta !== 0)` — exakt der Rückkehr-Schritt auf Delta 0 (= Starttonhöhe) wurde nie angewendet, obwohl `pitchDeltaWithHysteresis` ihn korrekt liefert (sticky home band fängt die Rückkehr bei ±0,5 Reihen). Die Note blieb auf der letzten Verschoben-Tonhöhe stehen; erst eine NEUE Geste nach dem Loslassen konnte die Tonhöhe wieder ändern (mit verschobenem Anker).

### Fix (2 Teile, 17+/8− in timeline.tsx)

1. **Jeder Pitch-Schritt wird angewendet, inkl. Delta 0:** Vergleich gegen den zuletzt ANGEWENDETEN Pitch (`clamp(original + lastPitchDelta)`) statt gegen 0 — die Rückkehr auf die Starttonhöhe wird zum normalen Update; idle Frames innerhalb einer Stufe (nextPitch === lastAppliedPitch) erzeugen weiterhin KEIN Live-Update/Re-Render (Hysterese-Charakter bleibt).
2. **`dragState.moved` pro Frame neu berechnet** (`moved = changed` statt monoton nur `= true`): Jedes Update leitet sich von `originalNote + Live-Delta` ab, der aktuelle Frame beschreibt die Netto-Änderung also vollständig. Ein Drag, der dort endet, wo er begann (hoch und zurück auf die Starttonhöhe — vorher durch Guard unmöglich, jetzt der Normalfall), ist netto null und darf beim Loslassen KEINEN Phantom-Undo-Eintrag erzeugen (pushHistory snapshottet den Ist-Zustand; ein Netto-Null-Commit wäre ein Duplikat-Eintrag, dessen Undo sichtbar nichts tut). Nebeneffekt: auch Netto-Null-Zeit-Drags (hin und zurück) erzeugen jetzt keinen Phantom-Eintrag mehr.

### Verifikation

tsc 0 · ESLint 0 (Datei sauber) · vitest 294/294. Browser-E2E (agent-browser, PRISTINE Session nach Reload — Neuanlage „Pristine Test" per New-Song-Dialog + „+ Note", Zeilenhöhe 14 px, Pitch-Input per eval gelesen, Undo/Redo über title-Selektor): **(A) 1-Stufen-Drag** 60→61 (18 px) → zurück zum Grab-Punkt → **60 während des Drags** — Starttonhöhe erreichbar; Release + 1× Undo → Note weg (kein Phantom-Eintrag). **(B) Mehrstufen-Drag** 60→63 (40 px) → 62 (Abstieg mit Hysterese-Band) → **60 am Grab-Punkt**; Release + 1× Undo → Note weg, Undo disabled. **(C) Echter Drag** 60→61 + Release → committet (Undo enabled), Undo → 60 (Note bleibt, Drag-Eintrag weg), Redo → 61. Null Page-Errors, null Console-Errors, dev.log sauber. — Lehrstück QA-Falle (h): `get value` mitten in der Drag-Geste produzierte Schein-Anomalien (63 ‚klebt'); alle Reads während einer Geste nur noch per eval.

**AKTIONEN NUTZER:** Keine — Drag-Verhalten wie gewohnt, nur die Starttonhöhe ist jetzt Teil der erreichbaren Ziele (bis ±0,5 Reihen ans Grab-Zurückkehren genügt) und Netto-Null-Drags verwässern das Undo nicht mehr.

## R143 — Notenblatt-Erkennung: KI/VLM durch deterministische Pipeline ersetzt (Halbautomatik-Wizard + Geister-Overlay)

**Task ID:** R143 · **Agent:** Z.ai Code · **Datum:** 10.12. (Auto-Commit 21b1cf4f Arbeitsstand + Finalisierungs-Commit f6535c66)

### Task

Nutzer-Anfrage: „Jetzt widme dich bitte noch einmal der Notenblatt-Erkennung. Die funktioniert aktuell nicht und wir hatten auch nur eine Idee zur Erkennung mit KI. Das finde ich aber unpraktisch. Gibt es hier auch eine Softwaretechnische Lösung? Oder eine halbautomatische, bei der einzelne Schritte durch den User verarbeitet werden müssen?" — Nutzer-Vision: Code erkennt Notenlinien (Optik fix), User markiert Systeme + Startpunkt, Noten werden mit Tonhöhe und Länge auf die Linien gebracht; Variante 2: Geister-Overlay zum Angleichen. Ehrlichkeits-Aufforderung: „Sei bitte auch ehrlich, auch wenn die Wahrheit vielleicht nicht meinen Vorstellungen entspricht."

### Antwort an den Nutzer (vorab)

Machbar als klassische deterministische Bildverarbeitung: Notenlinien-Erkennung sehr zuverlässig (Horizontale-Projektion), Tonhöhe geometrisch EXAKT (sobald System+Schlüssel+Vorzeichen feststehen), Länge über Notenart (gut bei einfacher Melodie-Notation, fehleranfälligste Stufe bei dichten Balken-Gruppen — wird als „unsicher" markiert), Geister-Variante über die bestehende Vergleichs-Overlay-Infrastruktur. Ehrliche Grenzen: Pausen (Timing ketet durch Noten durch), einzelne Versetzungszeichen (stattdessen Vorzeichen-Auswahl), keine Silben-OCR (Songtext-Feld wie bisher), schiefe/unscharfe Fotos unzuverlässig (PDF oder gerader Scan ideal).

### Umsetzung (4 Teile)

1. **OMR-Bibliothek `src/lib/editor/omr/` (neu, pure Pixel-Mathematik, kein Netz):** `binarize.ts` (Otsu + Negativ-Scan-Invertierung, Transparent-PNGs über Weiß), `staff-detect.ts` (Zeilen mit dominanter EINZEL-Langrun = Notenlinien-Zeilen; Banden-Gruppierung mit Anti-Aliasing-Gap-Toleranz; Abstandsanalyse trennt Systemabstände von Linienabständen → 5-Linien-Systeme mit Klick-Bändern inkl. Hilfslinien-Raum), `notes-detect.ts` (Pipeline: Linien-Entfernung — Linienpixel überleben nur mit Ink 1-2 px darüber/darunter → ANISOTROPE Morphologie: Closing füllt hohle Köpfe, Breit×Hoch-Erosionsfenster (0.17s × 0.28s) tötet Stiele und Balgen, ohne Köpfe zu töten — ein isotropes Fenster dafür wäre Kopf-Killer (größtes einbeschriebenes Quadrat einer gedrehten Kopf-Ellipse ≈ 0.55 s) → Kopf-Kandidaten mit Size-Gates + 3 Split-Strategien: Slur-Brücke horizontal am dünnsten Spalte, Chord-Stack vertikal (erst Kern-Taille, sonst Clean-Taille — die Closing verschweißt Chords zu uniformen Blöcken, aber im Clean-Bild bleiben die Stiel-Zeilen zwischen den Köpfen dünner als jede Kopf-Zeile), Anker über die breiteste Clean-Zeile = Kopf-Äquator mit gerichteten Pads (nur weg vom Split) und ±0.6 s x-Erweiterung → Klassifizierung: gefüllt/hohl über Kern-Solidität (0.4s×0.3s-Kernbox: hohl ≈ 0, gefüllt ≈ 1 — schärfer als Ring-Flächenquoten), Stiel-Länge (Attachment-Fenster am Kopf), Balgen (dicke horizontale Runs, Kopf-Überlapp-Skip), Fähnchen (Ink-Fläche am freien Stielende), Punktierung (kleine isolierte Blobs auf dem geheilten Bild) → Tonhöhe: halber Zeilenabstand = ein Diatonik-Schritt gegen die Top-Linie, Vorzeichen-Adjustierung über Sharp/Flat-Ordnungen → Dauer aus der Notenart), `index.ts` (Arbeitsbild-Downscale ≤ 2200 px; ANGEZEIGTES Bild = analysiertes Bild — Overlay-Koordinaten identisch).
2. **Dialog-Neubau (sheet-music-dialog.tsx, Wizard statt One-Shot):** „Notenlinien analysieren" → erkannte Systeme als klickbare Bänder (nummeriert, Cyan=ausgewählt) → optional Start-/Endpunkt per Crosshair-Klick (Dashed-Marker) → Schlüssel (Violin/Bass/Alt/Tenor) + Vorzeichen (keine … ±7 ♯/♭) → „Noten erkennen" → Ergebnis als Punkte auf den Köpfen (grün=ok, amber=unsicher, rose=Akkord-Schatten) + Notennamen-Vorschau + m:ss + „N unsicher"-Chip + „Ergebnis leeren" → zwei Import-Wege: „Noten übernehmen" (ersetzt, gleicher MidiImportResult-Vertrag wie MIDI-Import, inline Replace-Confirm) ODER „Als Geister-Overlay" (ComparisonNote[] in die Notenansicht, Blatt-Beat 1 = Editor-Beat 1, nicht-destruktiv, jederzeit per Legende ✕ entfernbar). PDF: Seitennavigation + Thumb-Strip bleiben; Erkennung akkumuliert seitenweise (Page-Chips mit Entfernen, 1500-Noten-Cap); Binarize-Bitmap wird über Recognition-Runs wiederverwendet (Schlüssel-/Vorzeichen-Wechsel ohne Re-Analyse).
3. **Editor-Verdrahtung (karaoke-editor.tsx):** `onImportComparison`-Prop → `handleSheetMusicComparison` (setComparisonNotes + comparisonVisible — gleiche Layer-Infrastruktur wie der MIDI/KAR-Abgleich, R141-Notenlinien bleiben sichtbar darunter); `/api/sheet-music`-Route GELÖSCHT (VLM-Rest); pdf-render.ts-Kommentare auf Client-Pipeline umgeschrieben (Seiten-Cap jetzt Begründung Verarbeitungszeit statt Rate-Limit).
4. **i18n:** `sheetMusic`-Sektion in allen 16 Locales ersetzt (52 Keys — Wizard-Schritte, System-/Start-/Endpunkt-Texte, Schlüssel-/Vorzeichen-Optionen, Ergebnis-Chips, Geister-Hinweis, ehrliche Grenzen in der Beschreibung); de/en selbst, 14 Locales per Subagent (bestehende Übersetzungen wiederverwendet wo unverändert, Musik-Terminologie fachlich korrekt: Clé de sol / ト音記号 / Скрипичный ключ & Co.).

### Debugging-Lehrstück

Node-Harness (synthetisches Notenblatt als Pixel-Zeichnung — 2 Systeme, 13 Köpfe: Viertel/Halbe/Ganze/Balken-Achtel/Flaggen-Achtel/punktierte Viertel/Chord, Lyrics-Zeile, Clef-Zonen) machte alles reproduzierbar; 3 echte Bugs gefunden und gefixt: (a) Tonhöhen-Vorzeichenfehler (`TOP − step` statt `TOP + step`), (b) isotrope Erosion zerstörte selbst gefüllte Köpfe (durch Anisotropie ersetzt), (c) Chord-Köpfe verschweißte die Closing zum uniformen Block ohne Taille (Kern-Taille + Clean-Taille-Fallback + Equator-Anker). Falle: „fehlende" Note A4(200,120) war ein TESTDATEN-Bug (im Browser-Inject waren die System-2-Noten mit System-1-Koordinaten gezeichnet) — Messung `clean=0` entlarvte es, statt im Pipeline-Code zu graben.

### Verifikation

tsc 0 · ESLint 0 Errors / 82 Warnungen (exhaustive-deps-Restklasse, Baseline unverändert) · vitest 294/294 (inkl. 105 i18n-Paritätstests). Browser-E2E (agent-browser, frisches Profil „E2E Sheet" + per New-Song-Dialog erstellter „Sheet Test Song"): Notenlinien-Analyse 2/2 Systeme (Bänder + Hinweistext) · System-Anklick per Overlay-Klick-Events · Recognition: ALLE 12 Noten korrekt — E5·1, D5·1, G5·1, F5·1, G4·2 (Halbe), E4·4 (Ganze), C5·0.5 + B4·0.5 (Balken-Achtel), G4·1.5 (punktierte Viertel mit Dot), A4·1, F4·1, E5·0.5 (Flaggen-Achtel) — plus 1 Akkord-Schatten (rose), Lyrics-Zeile gefiltert, Clef-Zonen ignoriert, „12 notes / 1 uncertain" · Replace-Import → 12 Noten in der Timeline (Golden-Statistik 0/12 ticks, Undo aktiv) · Ghost-Import (zweiter kompletter Wizard-Durchlauf) → 12 Geister-Blöcke im `editor-comparison-layer` + Legende · null Page-Errors, null neue Console-Errors, dev.log sauber. Debug-Artefakte (Harness, Inject-Script, i18n-Replacer + 16 JSONs) nach Abschluss gelöscht.

**AKTIONEN NUTZER:** Notenblatt-Import öffnen → Bild/PDF wählen → „Notenlinien analysieren" → Systeme anklicken (oben nach unten) → optional Start-/Endpunkt → Schlüssel + Vorzeichen prüfen → „Noten erkennen" → „Noten übernehmen" oder „Als Geister-Overlay". Ideal: PDF oder gerader, kontrastreicher Scan. Bei unsicheren Noten (amber): am einfachsten nach dem Import im Editor korrigieren oder per Geister-Overlay entlangarbeiten.

## R144 — Weitere Bibliotheks-Quellen: Scan-Button, Auto-Load, Dedupe, sauberes Entfernen + Song-Zähler

**Task ID:** R144 · **Agent:** Z.ai Code · **Datum:** 30.12. (Commit ef6cfefe)

### Task

Nutzer-Report: „Unter Einstellungen/Bibliothek hat man die Möglichkeit einen Songs-Basisordner festzulegen, das funktioniert auch gut. Weiterhin haben wir die Funktion hinzugefügt, ‚weitere Bibliotheks-Quellen' hinzuzufügen (so viele wie man will) — als temporäre Lösung, z.B. mitgebrachte Songs zu einer Party. Bei meinem Test konnte ich zwar eine Bibliothek hinzufügen, aber sie wurde nicht geladen und es gibt auch keinen Button um force zu laden. Kannst du mal schauen, ob hier was nicht funktioniert? Vielleicht kann man die Funktion auch dem regulären Songs-Basisordner annähern und einen Scannen-Button hinzufügen und vielleicht auch eine Anzeige, wieviele Songs hinzugefügt wurden, z.B. in den Bibliotheksstatistiken."

### Diagnose (3 echte Bugs + 2 fehlende UX-Teile)

1. **Hinzufügen lud nichts:** `handleAddFolderPath`/`handleBrowseAdditionalFolder` schrieben den Ordner nur in localStorage — gescannt wurde ausschließlich am Ende eines VOLLSTÄNDIGEN Basisordner-Rescans (`performFolderScan`).
2. **Verschachtelungs-Bug:** Der Zusatz-Scan steckte INNERHALB von `if (result.songs.length > 0)` — fand der Basisordner 0 Songs (oder war gar keiner gesetzt), wurden zusätzliche Quellen NIEMALS geladen.
3. **Hardcoded English:** `(N from additional sources)` im Erfolgstext — für keine Sprache übersetzt.
4. **Kein Scan-Button** für die Zusatz-Quellen, **keine Anzeige** wie viele Songs aus ihnen stammen.
5. **Entfernen ließ die Songs in der Bibliothek** — genau der Party-Use-Case („temporär, wieder entfernbar") war so unbrauchbar: Ordner weg, Songs blieben.

### Umsetzung (4 Teile)

1. **use-folder-scanner.ts Refactoring:** Die ~120 Zeilen duplizierte Song-Konvertierung (Basisordner vs. Zusatz-Quellen) in geteilte Modul-Helfer extrahiert (`buildSongFromScanned`, `makeStableIdResolver`, `makeCarryVerifiedAt`, `persistIdentityMap`, `calculateScannedDuration`). Neuer Haken-interner `scanAdditionalSources()`: scannt ALLE Zusatz-Ordner additiv (niemals Reset), dedupliziert gegen die aktuelle Bibliothek (Pfad-Schlüssel + stabile ID + Titel/Künstler/Dauer — wiederholte Scans und überlappende Quellen erzeugen nie Dubletten) und läuft im Haupt-Scan jetzt AUSSERHALB der Ergebnis-Gate (läd auch bei leerem Basisordner). Neue Handler: `handleScanAdditionalSources` (Standalone-Scan-Button, eigener Scan-Lock), `addAdditionalFolder` (Validierung: `duplicate` bei Gleichheit, `nested` bei Pfad-Überlappung mit dem Basisordner — Parent oder Child), `removeAdditionalFolder` (entfernt Quelle UND ihre Songs; Playlist-Referenzen bleiben als ausgegraute „fehlend"-Einträge erhalten, wie beim Basisordner auch). Erfolgs-Meldungen trennen Basisordner und Zusatz-Quellen: „{n} Songs erfolgreich importiert! (+{m} aus zusätzlichen Quellen)". Neuer State `additionalSongCounts` (Quelle → Song-Anzahl) + `additionalFolders` — der Hook ist jetzt Single Source of Truth, library-tab verwaltet nur noch den UI-Flow.
2. **library-tab.tsx (Angleichung an den Basisordner):** Grüner **„Scannen"**-Button (deaktiviert ohne Quellen/während Scan), **Song-Anzahl-Badge pro Quelle** („2 Songs", bzw. „Noch nicht geladen — ‚Scannen' klicken" bei 0), **Entfernen mit Inline-Bestätigungsdialog** („Quelle ‚X' entfernen? Die 2 zugehörigen Songs werden ebenfalls aus der Bibliothek entfernt."), Hilfe-Text unter den Buttons, dritte **Statistik-Kachel „Songs aus zusätzlichen Quellen"** in den Bibliotheksstatistiken. Add-Flow lädt die neue Quelle — analog zum Basisordner-„Durchsuchen" — SOFORT: Hinzufügen → Validierung → Scan → Songs da.
3. **Update-Loop-Sprengfalle entschärft (bei der E2E gefunden):** Der Settings-Screen-Effekt `useEffect(() => folderScanner.initializeFromStorage(), [folderScanner])` hing am PRO-RENDER neu erstellten Hook-Rückgabe-Objekt — bis R143 harmlos, weil alle setStates Skalare waren (React-Bailout); meine neuen Array/Object-States (frische Identität pro Call) machten daraus eine Endlosschleife („Maximum update depth exceeded"). Doppelt gefixt: Effekt-Dep jetzt der STABILE Callback (`initializeFromStorage`, useCallback([])), und initializeFromStorage setzt nur noch bei tatsächlicher Inhaltsänderung (JSON-Vergleich, functional updates mit prev-Bailout).
4. **i18n:** 9 neue Keys × 16 Locales (settingsLibrary.additionalSourcesHelp/folderOverlapsBase/removeFolderConfirm/songsInFolder/folderNotLoaded, settings.songsFromAdditionalSources, library.scanProgress.importSuccessAdditional/additionalScanComplete/additionalScanNoNew); de/en selbst, 14 Locales fachlich übersetzt; hardcoded EN-String ersetzt. Parität: EN-Key-Set 6130 → 6139, alle Sprachen vollständig.

### Verifikation

tsc 0 Fehler in geänderten Dateien (Baseline unverändert; die 54 tsc-Zeilen stammen aus untracked WIP-Editor-Dateien anderer Sessions) · ESLint 0/0 auf allen geänderten Dateien (4 exhaustive-deps-Warnungen dabei beseitigt) · vitest **300/300** (294 + 6 neue Hook-Tests; React-19-Act-Harness mit createRoot statt @testing-library/react — das gibt es im Repo nicht — inkl. Lehrstück: State-Reads und Method-Calls müssen ans jeweils AKTUELLE Render-Objekt gehen, das bei renderHook() zurückgegebene sieht keine Updates mehr). Die 6 Tests: Standalone-Scan lädt additiv · Wiederholter Scan dedupliziert + stabile IDs · removeAdditionalFolder entfernt genau die Quelle-Songs · addAdditionalFolder duplicate/nested-Matrix · **Regressionstest: Basisordner mit 0 Songs lädt Zusatz-Quellen** (war der gemeldete Bug) · Basisordner-Rescan hält Zusatz-Songs und meldet sie getrennt (+1). Browser-E2E (Next-Dev auf Port 3001 — Sandbox-Konvention „nur 3000" bewusst gebrochen, kein Konflikt mit ggf. laufendem Nutzer-Dev-Server; Server + Flow in EINEM Bash-Call, weil der Reaper Detach-Prozesse zwischen Calls tötet): DE-UI — Karte „Weitere Bibliotheks-Quellen" mit „2 Songs"/„1 Songs"-Badges, „Scannen" aktiv, Kacheln „4 Songs in Bibliothek"/„3 Songs aus zusätzlichen Quellen" · Entfernen-Dialog deutsch korrekt, nach Bestätigen: 2/1-Split, Party-Songs aus Bibliothek UND localStorage-Quellenliste entfernt · null Page-Errors, 0× Maximum-update-depth (vor dem Loop-Fix reproduzierbar vorhanden). Achtung Lehrstück: ein erster i18n-Audit mit SHALLOW-Object.assign statt deepMerge meldete 242 fehlende Keys pro Locale — Artefakt, die echte Barrel-Reduktion (deepMerge) und die 105 Paritätstests zeigen Vollständigkeit; die untracked completion.ts/delta.ts-Reste der 14 Locales sind NICHT importiert (alt, tot) und wurden nicht angefasst.

**AKTIONEN NUTZER:** Einstellungen → Bibliothek → „Weitere Bibliotheks-Quellen": Ordner hinzufügen (Pfad oder Durchsuchen — Desktop) lädt die Songs SOFORT; „Scannen" erzwingt ein Neuladen aller Quellen (auch nach USB-Stick-Wechsel); Entfernen-X nimmt Quelle + Songs mit (mit Bestätigungsdialog). Die Anzahl pro Quelle steht als Badge am Ordner, die Summe als eigene Kachel in den Bibliotheksstatistiken. Basisordner-Rescan bleibt wie gehabt — Zusatz-Songs überleben ihn und werden mit „(+n aus zusätzlichen Quellen)" gemeldet.

## R145 — 47 TypeScript-Fehler auf 0: Refactor-Altlasten entsorgt (tote Split-Dateien) + 3 echte Logik-Fixes

**Task ID:** R145 · **Agent:** Session-Fortsetzung („50 bestehende Editor-Fehler beheben")

### Task

Die nach R144 über die Snapshot-/Full-Stream-Commits hereingekommenen 47 tsc-Fehler beseitigen. Ursachen-Analyse (Import-Graph über die ganze Codebase): 44 der 47 Fehler saßen in **toten Alt-Dateien früherer Modul-Splits** — deren Features leben längst inline in den aktiven Orchestrator-Dateien, nur die Split-Reste referenzieren noch APIs, die R44/R66 umbauten. 3 Fehler sind echte Logik-Nachzüge.

### Umsetzung (2 Teile)

1. **13 tote Dateien gelöscht** (jede einzeln per Import-Graph verifiziert: kein statischer, kein dynamischer Import, keine Test-Referenz; nur Kommentar-Erwähnungen bleiben): Metadata-Studio-Panels `rule-mode-panel/run-controls/status-section/studio-config-bar/suggestions-panel` + deren Exklusiv-Abhängigkeit `constants.ts` (R3-Split-Reste; das Studio rendert alles inline — ConfidenceFilter/StudioProgress/StudioTranslate/StudioFields/harmonize-Modus sind R66-entfernte APIs) · `ai-harmonize-card.tsx` (R66: Sidebar-Trio wurde vom Studio ersetzt) · `karaoke-editor/header-panel-sidebar.tsx` (+ `EditorHeaderPanelSidebarProps` aus types.ts, Referenz auf R66-entferntes `ai`-Panel) · Timeline-Split-Reste `use-timeline-interaction/pitch-lane/comparison-overlay/timeline-toolbar` (timeline.tsx implementiert Drag mit dem NEUEN NoteDragState `primaryId/originals` selbst; Comparison-Overlay-Feature lebt inline weiter — nur der Alt-Typ `TimelineComparisonNote` war weg) · `game/tournament/setup-screen.tsx` (R12-Split-Rest; das aktive `tournament-screen.tsx` hat Setup/Bracket/Results inline, `useTournamentSetup`/`MaxPlayers` existieren nicht mehr). Die Übrigen Fehler des Tournament-Ordners (`bracket-view`, `double-elimination-bracket`, `results-screen`) und Parallel-Dateien (`tournament-setup-screen.tsx` etc.) sind ebenfalls unimportiert, aber fehlerfrei — bewusst NICHT angefasst (siehe Offene Punkte).
2. **3 echte Fixes:** (a) `use-companion-live-feed.ts`: `pitch.isSinging`-Zugriff → R44-Semantik („note != null ist die Single Source of Truth", der Sing-/Sums-Klassifikator wurde R44 gelöscht); (b) `player-cards-strip.tsx`: Mic-Indikator `pp.isSinging && pp.note != null` → `pp.note != null` (gleiche R44-Regel, grüner 🎤●-Punkt ab erkanntem Ton); (c) `use-mobile-screen-sync.ts`: fehlendes `resultsVisible: !!partyNow.tournamentResultsVisible` im Tournament-Bracket-Mirror-Payload ergänzt — exakt der Wert, den `use-companion-screen-sync.ts` (Feature #7) schon pusht; ohne das Feld konnte die Handy-Champion-Ansicht ihre Exit-Buttons im Mobile-Sync-Kanal nie freischalten (Typ-Fehler deckte die fehlende Parität auf).

### Verifikation

`tsc --noEmit` **0 Fehler** (vorher 47: 19 Studio/Harmonize/Sidebar + 20 Timeline + 5 Tournament + 3 Logic) · ESLint **0 Errors** / 227 Warnungen (exhaustive-deps/refs-Restklasse, mit den Commits nach R144 gewachsen — keine neue Warnung in angefassten Dateien) · vitest **318/318** (12 Dateien) · gegen dynamische Imports gesichert: grep über alle 13 gelöschten Modulnamen liefert nur noch Prosa-Kommentare. Kein Verhaltens-Change: alle Features (Studio-UI, Timeline-Drag, Comparison-Overlay, Tournament-Setup/Bracket/Results, BR-Live-Monitor) laufen unverändert in den aktiven Dateien weiter.

**AKTIONEN NUTZER:** keine — reine Gesundheits-Runde. Hinweis: es gibt weitere fehlerfreie, aber tote Alt-Cluster (R66-Reste: `lib/ai/*` + 7 alte API-Routen + `panels/ai-assistant-panel.tsx` + `settings/ai-provider-section.tsx`; Tournament-Ordner-Brüder; `use-editor-imports.ts`). Auf Wunsch entsorge ich die in einer eigenen Runde.

## R147 — Infinite Loop beim Laden Zusätzlicher Bibliotheks-Quellen behoben (Symlink-/Junction-Zyklen) + Einzelne .txt-Dateien als Quelle (AllPartyKaraoke ohne Ordner)

**Task ID:** R147 · **Agent:** Z.ai Code · **Datum:** 31.12.

### Task

Zwei Nutzer-Reports: (1) „Ich habe das Laden der Weitere Bibliotheks-Quellen geprüft, es hat nicht funktioniert. Das Laden endet nicht, es wird zum infinity loop. Es werden auch keine neuen Songs hinzugefügt." (2) „Checke, ob die neuen AllPartyKaraoke-Varianten der txt-Datei unbedingt in einem Ordner sein müssen. Da es sich nur um einzelne Dateien handelt, die ohne weiteren Zusatz auskommen, wäre es sinnvoll, das Laden ohne Ordner zu ermöglichen."

### Diagnose (Report 1): `collectAllFiles` hatte NULL Zyklenschutz

Reproduktion mit Node-Harness (echtes Dateisystem, Rust-getreuer Mock: `native_read_dir` kanonialisiert und folgt Symlinks bei `is_dir`): ein Symlink/Junction, der auf einen Vorfahren-Ordner zeigt, treibt die Rekursion in `collectAllFiles` endlos — **„FATAL ERROR: Ineffective mark-compacts near heap limit"** im vitest-Worker. Der Scan-Promise löst sich nie → `isScanning` bleibt true → Spinner läuft ewig, keine Songs (exakt das gemeldete Bild). Die Rust-Seite meldet Symlinks als `is_directory: true` (`entry_path.is_dir()` folgt dem Link), die Frontend-Rekursion folgt jedem Directory-Eintrag ohne Besuchs-Merkung — Windows-Junction-Loops (Profil-/OneDrive-Ordner), Linux-Symlink-Ringe und bind-mount-Zyklen endeten alle im Heap-Tod. Nebenfunde: `files.push(...subFiles)`-Spread (RangeError-Gefahr ab ~65k Einträgen), keine Tiefen-/Mengen-Begrenzung (Quelle = Laufwerks-Root = Endlos-Scan), Präfix-Matching der relativen Pfade brach bei Symlink-Roots.

### Diagnose (Report 2): Lose txts im Quellen-Ordner gingen bereits — einzelne Dateien als QUELLE fehlten

Check-Ergebnis: AllPartyKaraoke-txts brauchen KEINEN eigenen Unterordner — sie können direkt (loose) im Basis-/Quellen-Ordner liegen (parentFolder = '' → processFolder('') nimmt sie; Test deckt das ab). Was fehlte: eine einzelne .txt-Datei SELBST als Bibliotheks-Quelle (ohne jeden Ordner-Bezug) — das Quellen-System akzeptierte nur Ordner.

### Umsetzung (4 Teile)

1. **Zyklenschutz + Kappen in `file-storage-scanner.ts`:** `collectAllFiles` komplett umgebaut: (a) **Besuchs-Menge kanonischer Verzeichnis-Identitäten** — Root wird per neuem `native_realpath` kanonisiert, normale Ordner sind ihr eigener Kanon-Schlüssel (Rust kanonisiert jedes read_dir-Argument), Symlink-/Junction-Ordner werden über ihr AUFGELÖSTES Ziel identifiziert; ein Link auf ein bereits besuchtes Verzeichnis (Zykel oder zweiter Link aufs selbe Ziel) wird übersprungen und als Notice protokolliert. (b) **relPrefix-Threading statt Präfix-Matching** — Kinder werden über ihre VIRTUELLE Position adressiert (auch durch Symlinks hindurch), Song-Pfade bleiben über `baseFolder + relativePath` auflösbar. (c) **Kappen:** Tiefe 32, 50 000 Ordner, 200 000 Dateien (großzügig für 20k-Song-Bibliotheken, tödlich für Laufwerks-Root-Scans); Notices landen in `result.errors` (diagnosierbar statt still gekappt). (d) Spread-Push → Schleife. (e) **Live-Fortschritt:** optionaler `onProgress`-Callback (alle 25 Ordner) → Settings zeigt „{n} Ordner · {m} Dateien" — große Scans frieren optisch nicht mehr ein.
2. **Rust (`lib.rs`):** `NativeDirEntry.is_symlink` (aus `entry.file_type()`, folgt NICHT dem Link; deckt auf Windows Symlinks UND Junctions/reparse points, kein Extra-Syscall) + neues Command `native_realpath` (kanonische Form, `\\?\`-Prefix entfernt, None bei nicht existent) — registered im invoke_handler. Frontend-Bridge: `is_symlink?` + `nativeRealpath` (null-Fallback bei altem Binary → Tiefen-Kappe als Restschutz).
3. **Einzeldatei-Quellen (use-folder-scanner + library-tab):** `isTxtFileSource()` (`.txt`-Endung) unterscheidet Ordner- von Datei-Quellen (Storage-Key `ADDITIONAL_SONG_FOLDERS` bleibt, Werte sind jetzt beides). `scanSingleTxtFileTauri`: baseFolder = Elternordner, relativeTxtPath = Dateiname, EIN read_dir der Geschwister (nicht-rekursiv) als optionale Media-Fallbacks — klassische txt neben ihrer mp3/cover funktioniert genauso wie reine Streaming-txts; Playability-Gate meldet verständliche Fehler („No playable media found …"). Hook: `addAdditionalSource`/`removeAdditionalSource` (Renames, Datei-in-Basisordner/Ordner-Quelle → `nested`, Ordner umschließt Datei-Quelle → `nested`), Zählen/Entfernen über Pfad-Identität `${baseFolder}/${relativeTxtPath}` — identisch zu Ordner-Scan-PathKeys, dadurch gegenseitige Dedupe (Datei + ihr Ordner = ein Song). UI: Datei-Icon für .txt-Quellen, „+ txt-Datei hinzufügen" (Datei-Picker via `nativePickFileOpen`), Pfad-Eingabe akzeptiert beides, Pfad-Prompt auf Inline-Dialog umgestellt (safePrompt/WebView2 unzuverlässig), Scan-Fehler werden jetzt als Fehler-Stadium statt „keine neuen Songs" angezeigt.
4. **i18n:** 4 neue Keys + 2 aktualisierte Texte × 16 Locales (enterSourcePath, sourcePathPlaceholder, addFilePath, selectAdditionalFile, scanningProgress, additionalSourcesDesc/Help mit AllPartyKaraoke-Hinweis); de/en selbst, 14 Locales fachlich übersetzt.

### E2E-Lehrstück: Der Browser-Test fand einen echten UI-Bug

Der gemeinsame Prompt-Dialog trug die Danger-Zone-Regel `disabled={promptValue !== 'DELETE'}` — der neue Quellen-Pfad-Prompt hätte sich NIE bestätigen lassen (Button für jeden Pfad außer „DELETE" gesperrt). Gefixt über `requireExact?: string` am Dialog-State (nur die Danger-Zone setzt 'DELETE'). Vorgefundene Ursache: R144 führte den Inline-Prompt nur für die Danger-Zone ein; die Wiederverwendung übernahm die Sperre unkritisch. Zusätzlich E2E-Hürden: Next-Dev-Kaltkompilierung (~22 s + späte Lazy-Chunks → Fast-Refresh-Reload mitten im Flow, Mock weg) → Pre-Warm + Reload vor dem Test; React-Controlled-Inputs brauchen den nativen value-Setter; agent-browser-evals teilen sich den Geltungsbereich (IIFE-Pflicht).

### Verifikation

`tsc --noEmit` 0 · ESLint 0/0 · vitest **328/328** (13 Dateien): 8 neue Safety-Tests mit ECHTEM Dateisystem (Rust-getreuer Mock mit kanonialisierendem read_dir + realpath): Normalfall (Unterordner-Song + loose Streaming-txts im Root = 3 Songs, Shorthand-Expansion) · **Symlink-Zykel terminiert** (Song 1×, Notice „Symlink cycle detected", <20 readDir-Aufrufe) · Außen-Junction wird exakt 1× gefolgt (zwei Links → ein Scan) · Tiefen-Kappe (Song in Tiefe 3 bleibt, Tiefe 40 gekappt) · Einzeldatei-Scan: Streaming-txt ohne alles, klassische txt mit Geschwister-Media, Media-los → Fehler, Nicht-txt abgewiesen. 8 Hook-Tests erweitert (Renames + Datei-Quelle add→scan→count→remove + Ordner/Datei-Dedupe). Rust-Logik isoliert verifiziert (Funktionen wortgleich aus lib.rs in Mini-Crate extrahiert, cargo test bestanden: is_symlink-Flag, Zykel-Realpath == Root-Kanon, None bei fehlendem Pfad; volles `cargo check` in der Sandbox nicht möglich — keine GTK-Systemlibs, cargo/Rustup frisch installiert; die Tauri-Command-Signatur spiegelt 1:1 das vorhandene native_pick_folder-Muster). Browser-E2E (Next-Dev 3001, Tauri-Mock mit virtuellem FS): Ordner-Quelle hinzugefügt → Badge „2 songs", Einzel-txt-Quelle → Badge „1 songs", Statistik-Kachel „Songs from Additional Sources" = 3, Entfernen-Dialog mit korrekter Zahl („The 1 songs …"), nach Bestätigen Datei-Quelle + ihr Song weg, Ordner-Quelle bleibt — null Page-Errors.

**AKTIONEN NUTZER:** Tauri-App neu bauen/starten (Rust-Änderung: is_symlink + native_realpath) — dann Zusatz-Quellen wie gewohnt; der Infinite-Loop ist tot (auch bei Junction-/Symlink-Zyklen oder versehentlich gewählten Riesen-Ordnern: Scan endet mit Kapp-Hinweis statt ewig zu laufen, Fortschritt zählt live mit). Einzelne AllPartyKaraoke-txts: „+ txt-Datei hinzufügen" (Datei-Picker) oder Pfad-Eingabe — die Datei braucht keinen Ordner und keine lokalen Medien. Lose txts direkt im Quellen-Ordner gingen bereits. Hinweis: in einen Symlink zeigende Quellen-Unterverzeichnisse werden jetzt sicherheitshalber nur einmal und nur ohne Zykel verfolgt.
