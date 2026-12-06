# Karaoke ZERO / AfterTen Karaoke — Worklog

> **Datei-Landkarte & Architektur:** `ARCHITECTURE.md` · **Detail-Historie (jede Runde ausführlich beschrieben):** `git log` (Runden-Commits findbar per `git log --grep='R44:'` usw.) · **Frühere Worklog-Fassungen:** `git log -- worklog.md`.
>
> **Neue Einträge:** unten im Format `## RNN — Titel / Task ID / Agent / Task / Work Log / Verifikation / AKTIONEN NUTZER` anhängen — bestehende Abschnitte nie überschreiben. Nächste freie Runde: **R141**. Diese Fassung ist die gekürzte Zusammenfassung (User-Auftrag R140): nur die letzten 5 Runden (R136–R140) sind ausformuliert, alles Ältere lebt im Runden-Index (Kurzfassung) und in `git log`.

## Projekt-Status (nach R140)

- AfterTen Karaoke (ehem. Karaoke ZERO) — Next.js 16 (App Router) · Desktop `localhost:3000` + Companion-App `/mobile` · Produktionsziel: Tauri-WebView (Windows). Dev-Server läuft auf Port 3000.
- Qualität: `npx tsc --noEmit` 0 Fehler · ESLint 0 Errors / 82 Warnungen (nur exhaustive-deps — bewusste Restklasse) · vitest 294/294 (inkl. 105 i18n-Paritätstests) · HEAD: `abdf259c` (R140). GitHub-Sync per post-commit-Hook aktiv.
- **Compiler-Reihe abgeschlossen (R122–R138):** purity 10→0, refs 534→0, set-state-in-effect 105→0, immutability 21→0, preserve-manual-memoization 13→0 — Rest 82 exhaustive-deps.
- **Setup-/UX-Wellen R139 + Setup-Welle 3 + Editor-Glow (UUID-Commits 50443772/8eda04a4) + R140 Basics:** alle 8 Party-Setups mit Erklärungen, linker Button-Platzierung, automatisierter Bracket-Größe, CPTM/Medley-Entschlackung (Dauer-/Blink-/Übergangszeit-Regler raus, fix 2 s), Song-Filter-Erklärungen, „Kooperativ"-Reste entfernt, Editor-Buttons mit Glow/Hover, Filter-Buttons mit Zeilenumbruch, goldene Noten-Statistik (Ticks + % + Optimalband 5–10 %, just-in-time).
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
- **Bekannte QA-Fallen:** (a) PTM lehnt Songs <60s still ab (Toast „Song too short") → 70s-QA-Song verwenden; (b) versionsloses `indexedDB.open` erzeugt LEERE DB → Seeds nur von DB-freier Same-Origin-Seite (`/api/songs`) mit eigenem Upgrade-Handler; (c) echter Mic-Storage-Key: `karaoke-multi-mic-config`; (d) Fake-Mics brauchen einen `navigator.mediaDevices.enumerateDevices`-Patch; (e) headless: getUserMedia-NotFoundError ist erwartbar — Spiel läuft ohne Pitch-Scoring weiter; (f) PTM-Schedule (Fisher-Yates): Startspieler + Segment-Reihenfolge sind pro Runde zufällig — kein Bug; (g) agent-browser: Elemente über dem Hintergrund-Video brauchen JS-`.click()` oder `find role/text click` (Playwright-Trusted-Click), nackte Koordinaten-Klicks landen sonst auf dem Video; Radix-Select-Optionen reagieren unzuverlässig auf DOM-Klicks — Sub-Header-Segment-Buttons sind der robuste Weg für Typ-Änderungen.

## Runden-Index (Kurzfassung — Details: git log)

| Runde | Thema |
|---|---|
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

## R136 — react-hooks/refs auf 0: die 144 Hook-Restwarnungen eliminiert (372 → 225 Projekt-Gesamt)

**Task ID:** R136 · **Agent:** Z.ai Code · **Datum:** 05.12.

### Task

Fortsetzung von R122 (Screens-Cluster, refs 530→144): „Okay, dann mach mit den Hooks weiter" — die verbleibenden 144 refs-Warnungen saßen komplett in den Hook-Dateien selbst (Worklog-Prognose: interner `.current`-Zugriff im Render-Pfad, z. B. `visibleNotes: visibleNotesRef.current` im game-screen-hook-Return). Verteilung: use-jukebox 19, cptm-game-hook 18, ptm-game-hook 14, use-battle-royale-game 10, use-ptm-scoring 9, cptm-scoring 8, medley-game-hook 8 + 27-er-Schwanz über 23 Dateien.

### Empirische Playbook-Basis (Lint-Sonden, before/after je Muster)

Vier Sonden-Runden (21 getestete Formen; wichtige methodische Korrektur: Sonden-Funktionen müssen `use`-Präfix tragen, sonst analysiert der Compiler sie gar nicht — die „sauberen" Fehlresultate der 1. Runde waren Artefakte): (1) **`ref.current = x` im Render** (State-Mirror, Callback-Ref) → dep-loser Effect-Sync nach Commit ist sauber (R122-Muster, gilt auch in Hooks). (2) **`.current`-Read im Return/Memo/Dep-Array** → `useSyncExternalStore(noopSubscribe, () => ref.current)` ist die sanktionierte Brücke (auch für Refs als Hook-Parameter, Ref-Reassignment in Effects + Event-Mutation — der exakte use-ptm-scoring-Fall). (3) **setState synchron im Effect-Body** → warned (konditional wie unkonditional) — nur Async/Callback-Sets bleiben sauber; die Migration durfte also NIE Reset-SetStates in Effect-Bodies einführen. (4) **Lazy-`useState`-Initializer mit Ref-Read** → verboten („Passing a ref to a function"). Der Siege-Zug: Neuer Shared-Hook **`src/hooks/use-ref-snapshot.ts`** — kapselt die uSES-Brücke (noop-Subscribe ist bewusst: die Re-Renders treibt das etablierte forceRender/renderTick-Design; getSnapshot liest bei jedem Render den letzten Commit-Stand — exakt der Wert, den der bisherige Direktzugriff lieferte, da Ref-Writes nie zwischen Render und Commit laufen).

### Fixes (4 Muster über 30 Dateien)

1. **Mirror-Ref-Syncs nach Commit** (~25 Warnungen): `songsRef/playlistRef/currentIndexRef/…` (jukebox, 7-stückig), `currentTimeRef` (cptm), `currentPlayerIndexRef` (ptm, turn-management), `timingDataRef/currentSongRef/difficultyRef` (BR), `currentPlayerIndexLiveRef/pitchResultRef/currentTimeRef/scoringMetaLiveRef` (PTM/CPTM-Scoring — die R44/R116-Stable-Callback-Designs bleiben UNANGETASTET, nur der Sync-Zeitpunkt wandert), `pausedRef/onUpdateGameRef/multiPitchRef` (BR/mobile), `roundEndStatusRef/roundEndHandlerRef` (playing-view), `phaseRef/endEarlyRef` (medley-screen), `jRef/songIdRef` (jukebox-player-view), `stateRef` (tour-manager), `tRef` (mobile-data), `activeRef/meScoreRef/brRoundKeyRef` (mobile-br-scoring), `youtubeTimeRef/currentTimeRef` (ptm-time-tracking), `streamRef` (webcam), `currentTimeRef` (karaoke-editor). Reader sind ausnahmslos Event-/Effect-zeit — die ein-Commit-Verzögerung ist für sie unsichtbar (JS-Single-Thread: Events können nicht zwischen Render und Commit feuern). Jukebox-Besonderheit: die imperativen Same-Tick-Schreibzugriffe (insertSongIntoQueue & Co., jeweils mit passendem setState gepaart) blieben; der Sync-Effekt konvergiert auf den committeten Stand.
2. **`useRefSnapshot`-Brücken für Return-Werte** (~15): `players: playersRef.current` (ptm/cptm-game-hook, stable Identität für die memoized HUD-Children + renderTick bleibt das Score-Signal), `notePerformance` (use-ptm-scoring/cptm-scoring — Map wird im RAF mutiert UND im Reset-Effect reassigned, beides Event-zeit; Timing identisch, da der bisherige Read dieselbe ein-Render-Staleness hatte), `visibleNotes/p1/p2` (game-screen-hook-Return), `socketConnected` (mobile-connection), `hasLocalAudio` (BR-song-media), `blobUrl` (replay-modal — Hook VOR den isOpen-Early-Return verlegt, Rules of Hooks), `mobilePitch` (mobile-pitch-polling — bedingter Read via `pitchRef ?? noPitchRef` gelöst, Hook-Aufruf bleibt bedingungslos), `videoEl` (game-background — ersetzt den `.current`-Read im DEP-ARRAY: die Element-Swap-Erkennung läuft jetzt über die Snapshot-Identität, eslint-disable entfällt).
3. **State-Konversionen** (jukebox, 19 Warnungen inkl. der Render-Mirror-Syncs): `recentlyPlayedRef` → State mit Inline-Pruning im playNext-Updater (R135-Prune-Effect folded in — Memo-Ausgabe identisch, das Cutoff-Filtern im Memo ist unverändert); `genreCountRef/requesterCountRef` → State-Maps mit Event-zeit-setState (insertManualSong/playNext/enqueue/clears) — topGenres/topRequesters-Memos bekommen echte Deps, das songsPlayed-Invalidierungs-Signal und 2 eslint-disables entfallen. Bonus-Frische: Requester-Counts aus insertManualSong sind ab sofort SOFORT sichtbar statt erst nach dem nächsten Play-Tick (die alte Verzögerung war nie Design). Medley: `activePlayerCount/totalPlayerCount` leiten jetzt vom playersDisplay-State ab (Invalidierung identisch: jede Eliminierung ruft synchron forceRender, der Loop re-synct mit 10 Hz).
4. **Fallback-Lyrics-Taint-Kette** (cptm/ptm-game-hook, ~17 Warnungen inkl. Kaskaden über notesSource→allNotes→Sub-Hooks): `fallbackRef = useRef(fallbackLyricsRef.current)` + Memo-Read + `[fallbackRef.current]`-Dep ersetzt durch `useRefSnapshot(fallbackLyricsRef)` — die Async-Writer (Safety-Effect, startGame, Medley-Sub-Hook) reassigned den Ref Event-zeit + forceRender, jeder Render sieht den letzten Commit-Stand. Tages-Bonus: ptm `currentPlayer` (bisher direkter playersRef-Read im Render) + daily/modes-tab `tabsAnchor.ref/playArea.ref` (Hook-Return-Member-Expressions, R122-Taint) → Destrukturierung am Hook-Call. Verschiedenes: ptm `currentSnippetRef` (tot — entfernt), mirror-jukebox-lite Skip-Marker (Render-Ref-Write → nur-setzender Post-Commit-Effekt, exakt die Gate-Bedingung), mirror-queue-lite `dragItemRef`-Read in der Item-Map → Snapshot.

### Verifikation

TSC 0 · **Lint: `react-hooks/refs` 144 → 0 — die Regel ist Projekt-weit eliminiert (R-Reihe: 534→530→144→0)**; Projekt-Gesamt 372 → 225 Warnungen, 0 Errors; keine einzige NEUE Warnung einer anderen Regel (set-state-in-effect 105 unverändert, exhaustive-deps 97→90 nur durch entfernte Disables, immutability/preserve-manual-memoization unverändert). vitest 294/294 (inkl. i18n-Parität). Browser-E2E (agent-browser, Profil CleanTester per localStorage + „Lint Test Song" mit 6-s-WAV-Data-URL): **Jukebox** komplett — Start → WAV-Wiedergabe (t=1.4 s, Anzeige 0:01) → Pause-Toggle über togglePlayPause (liest den effect-gespiegelten currentSongRef) → natürliches Ende; Regressionstest gegen den Originalcode via git-stash: DERSELBE post-Ende-Zustand (ein-Song-Wrap friert in beiden Versionen identisch — Sandbox-Verhalten, kein R136-Artefakt). **GameScreen** komplett ×2 — Mount → Autostart → HUD-Uhr läuft (0:04→0:05) → Note-Highway rendert Noten-Elemente (uSES-Snapshots) → natürliches Ende → Post-Game-Processing → Results mit Score-Card/Leaderboard → Play-Again-Run bis zurück zur Library; 1. Lauf-Crash (`profile.achievements.map`) war das unvollständige E2E-Seed-Profil (R135-Präzedenzfall: Artefakt, kein Code-Fehler — mit vervollständigtem Seed sauber). **Daily** — Spielerauswahl faltet die Tabs aus, Anchor-Scroll + Highlight-Ring (destrukturierte useScrollHighlight-Werte) sichtbar. null Page-Errors, null Console-Errors im Endzustand; dev.log zeigt nur die bekannten Sandbox-Artefakte (Mikrofon-los) + den dokumentierten Seed-Crash.

**AKTIONEN NUTZER:** Keine — Migration ist verhalten-neutral (gleiche Werte, gleiche Aktualisierungs-Takte; die einzige beabsichtigte Nuance: Jukebox-Requester-Stats erscheinen einen Tick früher, s. o.). Die react-hooks-Compiler-Bilanz der R-Reihe: purity 10→0 (R135), refs 534→0 (R122+R136); verbleibende 225 Warnungen verteilen sich auf set-state-in-effect 105, exhaustive-deps 90, immutability 21, preserve-manual-memoization 14 — der nächstgrößte Hebel wäre der set-state-in-effect-Cluster (105, davon die mobile*-Familie ein geschlossenes Feld), sofern gewünscht.

---

## R137 — react-hooks/set-state-in-effect auf 0: die 105 Effect-Body-setStates eliminiert (225 → 120 Projekt-Gesamt)

**Task ID:** R137 · **Agent:** Z.ai Code · **Datum:** 05.12. (Commit 867d3358)

### Task

Fortsetzung der Compiler-Reihe nach R136 (Worklog-Prognose: „nächstgrößter Hebel wäre der set-state-in-effect-Cluster (105, davon die mobile*-Familie ein geschlossenes Feld)"). 73 Dateien, 917+/461− — inkl. der kompletten mobile-mirror-Familie, Editor (metadata-studio/new-song-dialog/timeline), Jukebox, Settings, Daily, Battle-Royale-Hooks und use-roving-focus/use-viral-charts.

### Muster (gemäß R136-Sonden: synchrones setState im Effect-Body warned, Async/Callback-Sets sauber)

1. **Reset-setStates in Event-Handler verlagert** (kanonisch mirror-daily-lite): `setLocalError(false)` aus dem Fetch-Effect-Body in den retry-Handler — der reloadTick löst danach den Refetch aus; keine Verhaltensänderung, der Retry-Kontext ist der korrekte Ort.
2. **Lade-Initialisierungen in die Async-Fortsetzung** (Promise.then / await): Effekte, die externe Systeme lesen (fetch/IndexedDB/Tauri-invoke), setzen State erst NACH der async-Schwelle — der Effect-Body bleibt frei von synchronem setState.
3. **Microtask-Muster** für reine Anzeige-Zähler (ptm-game-hook Transition-Countdown, heute auch viral-charts-tab/mobile-client): `void Promise.resolve().then(() => setState(...))` — der Compiler sanktionierte Form (R136-Sonde).
4. **Adjust-during-render mit Sentinel** für Props/State-Syncs, die vorher im Effect liefen — kein cascading Render.
5. Render-Derivable (berechnete Werte statt State-Sync-Effekte), wo der Wert ohnehin aus Props/State abgeleitet werden kann.

### Verifikation

TSC 0 · ESLint 0 Errors, 120 Warnungen (set-state-in-effect 105 → 0; exhaustive-deps 90 → 87, immutability 21, preserve-manual-memoization 13 unverändert) · vitest 294/294 · Browser-E2E-Stichproben über die berührten Screens. **Zwei tote useEffect-Imports (metadata-studio, new-song-dialog) blieben als no-unused-vars-Rest zurück — in R138 mit beseitigt.**

**AKTIONEN NUTZER:** Keine — verhalten-neutral (gleiche Zustände, verschobene Set-Zeitpunkte in Event/Async-Kontext).

---

## R138 — immutability + preserve-manual-memoization auf 0: die letzten beiden Compiler-Cluster eliminiert (120 → 83, nur noch exhaustive-deps)

**Task ID:** R138 · **Agent:** Z.ai Code · **Datum:** 06.12.

### Task

Nutzer-Abschluss der Compiler-Reihe („mach die letzten beiden auch noch"): react-hooks/immutability 21 + react-hooks/preserve-manual-memoization 13. Grundlage: 12 Sonden-Runden (Lint-Probes, use-präfixiert; **methodische Lektion: Sonden isolieren diese Regel-Familie schlecht — die "Compilation Skipped"-Diagnosen sind KOMPONENTEN-global, isolierte Reproduktionen blieben sauber, echte Trigger saßen im Kontext. Terminal-Artefakt entlarvt: Die Bash-Ausgabe frisst `[h`-Sequenzen — Zeilen wie `}, [handleStartRound]);` SCHEINEN verstümmelt; Hexdump bewies intakten Quellcode.**).

### Immutability-Muster (21 → 0)

1. **Mega-Hook-Return-Slot-Writes → Hook-AKTIONEN** (medley-game-hook, Sonde: Destrukturierung hilft NICHT — `const {r1} = inner; r1.current = null` warnt weiter!): `audio.effectiveSnippetRef.current = null` / `teamBonuses.teamBonusResultRef.current = {…}` von außen = „Modifying a value returned from a hook". Fix: **resetSnippetState() + stopMediaAndResetRate()** als neue Aktionen in useMedleyAudio, **resetRound()** in use-medley-team-bonuses — der compiler-vorgeschlagene Weg („move the modification into the hook"). Game-Hook ruft nur noch Aktionen; Media-Stop von handleEndEarly läuft in stopMediaAndResetRate (direkte ref.current-Member-Expressions).
2. **Union-Alias-Mutation im Effect** (use-medley-audio Play-Effekt 496, Sonde bestätigt Trigger = Alias-Mutation, wenn der Ref-Wert von FRÜHEREN Effects erfasst wurde): `media.currentTime = …` mit `media = audio ?? fallbackVideo` → in zwei Zweige aufgelöst, die DIREKT über `audioRef.current.currentTime` / `fallbackVideoRef.current.currentTime` schreiben (direkte Member-Expressions sind compiler-legal; synchroner Single-Thread — Refs können sich zwischen Lese-/Schreibzugriff nicht ändern).
3. **Capture-vor-Deklaration** (Sonden R4/R5 bestätigen exakt die zwei Meldungs-Varianten): Refs/Funktionen, die von Closures VOR ihrer Deklaration erfasst werden, machen spätere Mirror-Syncs/Mutationen unlegal — „used previously in an effect function" (ptm roundRecordedRef) bzw. „previously passed as an argument to a hook" (use-ptm-scoring pitchResultRef von getEffectivePatch erfasst). **Fix: Deklaration nach oben** — ptm-game-hook roundRecordedRef, use-ptm-scoring pitchResultRef, use-battle-royale-game startGameLoopRef (Noop-Init wie BR-Design), round-handlers handleStartRoundRef, use-game-loop endGameAndCleanupRef (Noop-Init; Mirror-Effekt bleibt am Ort) + audioEffectsRef, mobile-client-view profileRef, viral-charts-tab loadStatus, unified-party-setup availableYears/availableDecades (useMemos VOR dem Setup-Push-Effekt). Alles reine Positions-Moves (Hook-Reihenfolgen geprüft — keine Hooks zwischen alt/neu), null Wert-Änderung.
4. **In-Place-Mutation von Hook-Argument-Objekten** (use-medley-elimination resetRound `p.isEliminated = false`, use-ptm-scoring `p.score += …`): Slot-Replacement mit frischen Objekten (`playersRef.current[i] = { …p, isEliminated: false }`) — exakt das seit jeher etablierte eliminateLowestScorer-Muster (L50); alle Reader laufen über playersRef.current + forceRender.

### preserve-manual-memoization-Muster (13 → 0)

1. **Fehlende Inferred-Deps ergänzen** (ptm showTransitionText/completeTransition): setTransitionVisible in die Deps — State-Setter sind identitätsstabil, Memo-Verhalten unverändert.
2. **Nullable-Property-Deps** (mobile-client handleAcquireRemote „inferred `profile`, source `profile?.name`"): destrukturierte Konstante `remoteProfileName = profile?.name ?? null` in Body+Deps — primitiver String-Dep passt zur Inferred-Dependency.
3. **Union-Ref-.current-Deps** (use-jukebox stopJukebox/togglePlayPause/seekTo „inferred videoRef.current vs [videoRef, audioRef]"): videoRef/audioRef sind UNION-Refs (optional extern ODER lokal) — für Fremd-Refs leitet der Compiler ref.current ab. stop/toggle lesen jetzt die **useRefSnapshot-Brücke** (R136) mit Snapshot-Deps (Methoden-Aufrufe pause()/play() bleiben legal); **seekTo braucht Property-Writes** — die auf Snapshot-Werten verboten wären („Modifying a value returned from a hook") → als **schlichte Funktion ohne useCallback** (der Compiler memoisiert selbst; Dep-Mismatch entfällt per Definition) mit direkten ref.current-Member-Expressions.
4. **Opake localStorage-Reads als Dep-Ableitung** (daily-challenge „playSlot may be modified later"): playSlot leitet aus getPlayerDailySlotProgress (opaker Import → localStorage) ab — als Memo-Dep compiler-tainted. Fix: **Reads in die Memos/Callbacks verlagert** (sanctioniert wie dailySlots/getDailySlots) mit Deps [challengePlayerId, selectedSlot, …]; **Adjust-Sentinel-Block VOR die playSlot-Ableitung** gezogen (ersetzt selectedSlot-mutations-Punkt — Hook-Reihenfolge unverändert, Werte identisch da setState erst im Re-Render greift). handlePlaySong leitet den Slot im Event-Handler ab (Event-zeit-Lese).
5. **Unpräservation durch Objekt-Memo-Granularität** (battle-royale playing-view Lyrics-useMemo „memoized in source but not in compilation output"): manuelles useMemo([currentSong, currentTime]) unrettbar konfligierend (Sonden: Deps-Verengung kehrt den Mismatch um, Vorab-Destruktur hilft nicht) → **Memo entfernt**, Berechnung im Body mit let-Variablen — der Compiler memoisiert automatisch mit inferred Deps (lyrics + currentTime), gleiche Werte, gleiche Effizienz.

### Nachbeben + Aufräumarbeit

- mobile-client-view: Der obsolet gewordene set-state-Disable wurde entfernt — die Regel feuerte danach NEU (Kompilierung wiederhergestellt) → `setMicInsecure` in den Microtask (R137-Muster).
- R137-Reste: 2 tote useEffect-Imports entfernt (metadata-studio, new-song-dialog) — Projekt wieder bei 0 non-Compiler-Regeln.

### Verifikation

TSC 0 · **ESLint: 0 Errors, 83 Warnungen — NUR exhaustive-deps** (immutability 21→0, memoization 13→0, set-state 0; exhaustive-deps 87→83 als legitime Seiteneffekte der Kompilierungs-Wiederherstellung; 2 Probe-Dateien gelöscht). vitest 294/294 (inkl. i18n-Parität). **Browser-E2E (agent-browser, CleanTester-Profil + 6-s-WAV-„Lint Test Song" per IndexedDB, 2. Profil PtmBuddy + Phantom-Mic für Setup-Tiefe):**
- **Jukebox KOMPLETT**: Start → togglePlayPause startet WAV (CDP-Klick als Gesten-Freigabe, 1.97 s) → Song läuft natürlich bis 6.00 s aus → Seek-Klick auf 50 % des Sliders → **exakt 3.00 s** (seekTo-Rework!) → Stop Jukebox → Audio-Element entfernt, Setup-Ansicht zurück (ein-Song-Wrap = bekanntes Sandbox-Verhalten).
- **Daily KOMPLETT**: Spielerauswahl → Slots/Song-Choices (In-Memo-playSlot) → Song-Klick startet GameScreen → HUD-Uhr läuft bis 0:07/0:06 → **Post-Game-Processing + Results mit Score-Card** („Lint Test Song", ACCURACY-Statistik) — der 1. Lauf-Crash `profile.achievements.map` war der R135/R136-dokumentierte Seed-Artefakt (mit vervollständigtem Profil sauber — use-post-game-processing war von R138 unberührt).
- **Standard-Game** (use-game-loop-Ref-Moves): Song-Ende → endGameAndCleanup/Audio-Stop + Cleanup-Pfad laufen (audio weg, Results) — Media-Watchdog/Autoplay-Artefakte wie dokumentiert.
- **Mobile /mobile KOMPLETT**: Profil-Auswahl (profileRef-Umbau) → Connected-State mit PIN „J7M2" → Home-Tiles + Zertifikatskarte (micInsecure-Microtask + initCompanionHttpsInfo) — null Page-Errors.
- **Party-Setups** (unified-party-setup-Move): Modus-Raster, **Medley-Setup** (CleanTester, 1v1/2v2-Snippet-Buttons) und **PTM-Setup** (2 Spieler ✓, Random Song ✓, „Test Mic" aktiv) rendern vollständig; der PTM-Spielstart blockiert an der Mic-Hardware (R122-Präzedenz: Umgebungs-Limit) — die PTM/CPTM/Medley/BR-Code-Änderungen sind Deklarations-Moves/Actions mit tsc/vitest/lint-Verifikation.
- Console: nur bekannte Sandbox-Artefakte (Mikrofon-los, Autoplay-Gate, historischer Seed-Crash); dev.log sauber.

**AKTIONEN NUTZER:** Keine — alle Änderungen verhalten-neutral (Deklarations-Moves, Hook-Aktionen statt äußerer Ref-Writes mit identischen Werten/Reihenfolgen, In-Memo-Ableitungen mit äquivalenter Sentinel-gesteuerter Invalidierung). **Compiler-Reihe abgeschlossen: purity 10→0 (R135), refs 534→0 (R122/R136), set-state-in-effect 105→0 (R137), immutability 21→0 + memoization 13→0 (R138) — Rest: 83 exhaustive-deps (bewusste Restklasse).**

---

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
