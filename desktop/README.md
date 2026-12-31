# TransOil für Windows

Die TransOil-Webseite (Startseite, Diesel-, Heizöl- und Bitumen-Kalkulation, Heizöl-Lager, THG-Portal, Ablage)
als eigenständiges Windows-Programm mit Installer (`TransOil-Setup-x.y.z.exe`).

## Herunterladen

Jede Änderung auf `main` baut automatisch einen neuen Installer. Weil die EXE den Zugang zum Speicher-Repo
enthält, liegt sie nur im **privaten** Repo `TransOil-Speicher` (Releases → „TransOil für Windows – Updates“).
Die Setup-Datei bitte nicht weitergeben.

Windows zeigt beim ersten Start evtl. „Der Computer wurde durch Windows geschützt“, weil der Installer
kein Firmenzertifikat hat: **Weitere Informationen → Trotzdem ausführen**.

## Einrichtung (einmalig)

1. Privates Repo `TransOil-Speicher` mit mindestens einem Commit auf `main`.
2. Fine-grained Personal Access Token **nur für dieses Repo**, Berechtigung *Contents: Read and write*.
3. In ATLAS unter *Settings → Secrets and variables → Actions* drei Secrets anlegen:
   - `TRESOR_TOKEN`: der Token aus Schritt 2.
   - `TRESOR_KEY`: lange Zufallszeichenfolge (mind. 32 Zeichen). Verschlüsselt die Login-Datei.
   - `UPDATE_SIGN_KEY`: eine andere lange Zufallszeichenfolge (mind. 32 Zeichen). Damit werden Updates unterschrieben.

**`TRESOR_KEY` und `UPDATE_SIGN_KEY` nicht mehr ändern** und in einem Passwort-Manager aufheben. Mit einem anderen
`TRESOR_KEY` ist die Login-Datei nicht mehr lesbar, mit einem anderen `UPDATE_SIGN_KEY` nehmen installierte
Programme keine Updates mehr an.

## Umstieg von Version 2.1 (abgeschlossen am 23.12.2026)

Logins und Kalkulations-Werte liegen im privaten Repo, alle PCs haben mindestens Version 2.2. Programme bis 2.1
finden keine Updates mehr. Taucht noch ein PC mit einer alten Version auf: aktuelle Setup-Datei aus
`TransOil-Speicher` von Hand darüber installieren, die Daten auf dem PC werden übernommen.

## Was das Programm macht

- **Eigenes Programmfenster ohne Windows-Titelleiste**: Die Seite geht bis ganz nach oben, die
  Fensterknöpfe liegen durchsichtig darüber. Oben rechts sitzen kleine Symbole für Startseite, Ablage,
  Konto, Sicherheit und Sperren. Fenster verschieben: oben am Rand greifen. Tastenkürzel: Strg+1 … Strg+5
  für die Bereiche, Strg+Umschalt+H Startseite, Strg+Umschalt+A Ablage, Strg+L Sperren, Strg+P Drucken,
  F11 Vollbild, Strg+Plus/Minus/0 Zoom.
- **Ablage als zweites Fenster**: öffnet sich beim ersten Mal auf dem zweiten Bildschirm, wenn einer angeschlossen ist.
- **Mehrere Bildschirme** (`lib/fenster.js`): Programm, Ablage und Liefernotiz gehen dort auf, wo sie zuletzt
  waren. Die Anmeldung erscheint auf dem Bildschirm des Programms, Konto- und Update-Fenster dort, wo geklickt wurde. Die
  Koordinaten liegen in `fenster.json` neben den Daten. Fehlt der Bildschirm, geht das Fenster auf einem vorhandenen auf.
- **Reiter herausziehen**: Im Heizöl-Lager einen Reiter (z. B. Einkauf) mit der Maus aus dem Fenster ziehen und loslassen:
  dort öffnet sich das Lager ein zweites Mal mit diesem Reiter. Alle Fenster zeigen denselben Stand. Gespeichert wird nur auf
  dem neuesten Stand (`store:swap` in `main.js`, `pull()` und `write()` in `heizoel-lager.html`), damit sich zwei Fenster
  keine Buchungen überschreiben. Schließt man das Hauptfenster, beendet sich TransOil samt allen Fenstern.
- **Anmeldung mit Nutzername und Passwort**: Mehrere Nutzer. Die Login-Daten liegen verschlüsselt im privaten
  Speicher-Repo. Ohne Internet geht die Anmeldung bis 14 Tage nach der letzten Anmeldung an diesem PC.
- **Login anlegen**: Vor- und Nachname (steht auf der Liefernotiz), Nutzername, Passwort (mind. 12 Zeichen) und das
  Genehmigungspasswort. Solange keines festgelegt ist, gilt dafür das Notfall-Passwort.
- **Passwort vergessen**: Nutzername + Notfall-Passwort + neues Passwort.
- **Automatische Sperre**: nach 10 Minuten ohne Maus und Tastatur, beim Sperren von Windows und im Ruhezustand. Die
  Fenster werden versteckt und kommen nach der Anmeldung unverändert zurück. Strg+L meldet ganz ab.
- **Sicherheit** (Symbol oben rechts): Notfall- und Genehmigungspasswort ändern.
- **Liefernotiz drucken**: Im Heizöl-Lager oben rechts das Drucker-Symbol. Liefertag wählen: alle
  Vorbestellungen dieses Tages untereinander (Kunde/Referenz, Liter, Verkaufspreis pro Liter inkl. USt wie dem
  Kunden gesagt, Häkchen-Kästchen), unten die Gesamtliter. Keine Rechnung, nur eine Notiz. Drucken oder als PDF.
- **Windows Hello** (Fingerabdruck, Gesicht, Windows-PIN): wird angeboten, wenn der PC das unterstützt.
  Einschalten/Ausschalten über das Konto-Symbol oben rechts.
- **Ausdrucke** (`druck.js`, `druck.css` im Hauptordner): Alle Blätter haben denselben Bogen mit „TRANS-OIL“ rechts oben, den gelben
  Balken über dem Titel und den Balken mit Linie unten. Die Seiten drucken ohne Seitenrand (`@page margin:0`), damit der Bogen bis an
  die Kante geht. Das Blatt „Heizölberechnung“ mit den Verkaufspreisen druckt der Knopf in der Übersicht und unter
  „Einstellungen & Daten“: EP Lagerware = Mischpreis brutto, auf volle Cent aufgerundet, Aufschlag = Verkaufspreis minus EP.
  Das Liefergebiet auf der Karte steht fest in `druck.js`.
- **Gespeicherte Kalkulationswerte**: Früher am Programm geänderte Fixwerte und Formeln gelten auf allen PCs weiter. Ändern lassen sie
  sich im Programm nicht mehr. Auf der Webseite gelten immer die Anfangswerte aus `kalk.js`.
- **THG-Portal, „kWh eintragen“**: wer wie viele kWh gebracht hat, online für alle angemeldeten Nutzer. Jeder darf eintragen,
  ändern und löschen. Auf der Webseite gibt es den Knopf nicht, dort stehen Beispieldaten oder eine geladene CSV-Datei.
  Jeder Eintrag gehört zu einem Jahr mit eigener Nettovergütung (`netto26`, `netto27`, … in `kalk.js`). Für ein neues Jahr dort eine
  Zeile ergänzen, die Auswahl erscheint dann von selbst. Die Karte zeigt Kärnten, andere Länder nur, wenn es dort Kunden gibt. Orte und
  Ländergrenzen liegen in `vendor/orte.js` (erzeugt mit `scripts/orte-daten.js`), Kundenorte gehen an keinen Kartendienst.
  Bei einer **Schätzung (geeichter Zähler)** ist `kwh` die Menge bis zum 31.12. Gezählt wird jeden Tag der Anteil seit `ab`, gerechnet in
  `thg.html` (`wachsen`). Der tatsächliche Wert ersetzt die Schätzung und bleibt fest. Im Backup steht immer die ganze Jahresmenge.
- **THG-Portal, „Handy-Formular“**: Kunden unterwegs über ein Google-Formular eintragen. Formular und Skript liegen im Google-Konto von
  Trans-Oil, die Vorlage ist `lib/google-formular.gs`, eingerichtet wird es einmal im Portal. Jeder PC mit angemeldetem Nutzer holt alle
  2 Minuten neue Antworten ab. Die Jahre im Formular gelten vom Tag des Einrichtens, für ein neues Jahr im Formular die Auswahl ergänzen.
  Fragen umbenennen ist erlaubt, die Texte der Auswahl bei „Art“ und „Tatsächlicher Wert oder Schätzung?“ bitte so lassen.
- **THG-Ziel**: ein gemeinsames kWh-Ziel für alle PCs, ändern kann es jeder Angemeldete („Ändern“ unter dem Ring). Gespeichert in
  `logins/thg-ziel.enc`, getrennt von den Einträgen, damit ältere Versionen es nicht löschen. Dort stehen auch die Annahmen je
  Ladestelle für „Es fehlen noch“, eine Privatperson zählt mit der Pauschale. Ohne gespeichertes Ziel gelten `ziel`, `jehalb` und
  `jeoeff` aus `kalk.js`. Schätzungen zählen für das, was fehlt, mit der ganzen Jahresmenge.
- **Medienplan** (`medienplan.html`, `medienplan.js`, `medienplan-excel.js` im Hauptordner): Anzeigen auf Kalenderwochen verteilen.
  „Excel laden“ liest eine vorhandene Medienplan-Excel ein, „Export“ baut die Excel im Browser (Blätter „Medienplan“ und „Kalender“, mit
  Formeln und Diagrammen). Der Plan liegt nur auf dem jeweiligen PC. Preise und Anbieter gehören nicht in den Code, das Repo ist öffentlich.
- **THG-Backup**: Ist der Nutzer aus `thg.backup.user` (gustl) angemeldet, legt das Programm die Einträge bei jeder Anmeldung und jeder
  Änderung unter `Dokumente\TransOil\THG-Backup` ab: `THG-kWh aktuell.csv` und bei jeder Änderung eine Datei mit Datum in `Verlauf`.
  Die Dateien sind **unverschlüsselt**, damit sie sich in Excel öffnen lassen. Nach jedem Speichern erscheint eine Meldung.

## Leichter Modus für schwächere PCs

Auf PCs mit höchstens 4 logischen Prozessorkernen, unter 6 GB Arbeitsspeicher oder ohne Grafikbeschleunigung läuft
TransOil von selbst ohne Bewegungen, Ladevideo und Unschärfe. Auf anderen PCs misst die Startseite, ob es ruckelt, und
schaltet nach zwei schlechten Messungen hintereinander um. Im Konto unter „Darstellung“ lässt sich das je PC fest
einstellen (Automatisch, Leicht, Voll), gemerkt in `leistung.json` im Benutzerordner des Programms.

Technisch gilt dann auf allen Seiten „Bewegungen reduzieren“ (`prefers-reduced-motion`), siehe `lib/leistung.js`. Neue
Animationen müssen diese Einstellung also beachten. Zum Ausprobieren beim Entwickeln: `TRANSOIL_PC=schwach npm start`.

## Schutz der Daten

- **Daten am PC** (`%APPDATA%\TransOil\daten`): `daten2.enc` ist mit AES-256-GCM verschlüsselt. Der Datenschlüssel liegt
  in `schluessel2.dpapi` nur versiegelt, je einmal für jeden Nutzer und für das Notfall-Passwort, und die Datei ist
  zusätzlich mit Windows-DPAPI an das Windows-Konto gebunden. Zum Öffnen braucht es beides.
- **Schlüsselpaar pro Nutzer** (`lib/keys.js`): Der private Teil liegt im Speicher-Repo, eingepackt mit dem Passwort und
  versiegelt für das Notfall-Passwort. Darum gilt ein neues Passwort sofort auf allen PCs.
- **Neuer Nutzer an einem PC mit Daten**: einmal freischalten, mit dem Notfall-Passwort oder dem Login einer Person, die
  dort schon arbeitet. Meldet sich diese Person vorher selbst an, passiert es automatisch.
- **Sind alle Passwörter und das Notfall-Passwort verloren, sind die Daten nicht wiederherstellbar.**
- **Keine automatische Sicherung**: Die Daten liegen nur auf dem jeweiligen PC. Geht er kaputt, sind sie weg, außer jemand
  hat im Heizöl-Lager unter „Einstellungen & Daten“ eine Sicherung heruntergeladen. Diese Datei ist **unverschlüsselt**.
- **Updates** (`lib/signing.js`): Ed25519-Unterschrift über Version, Größe und Prüfsumme.

Grenzen: Der Zugang zum Speicher-Repo lässt sich aus der EXE auslesen. Damit kann jemand die Login-Datei lesen
(Namen, Passwort-Hashes) oder verändern, aber weder Daten eines PCs öffnen noch ein Update unterschieben. Während der
Pausen-Sperre bleibt der Datenschlüssel im Arbeitsspeicher. Gegen Schadsoftware, die im selben Windows-Konto läuft,
während jemand angemeldet ist, schützt keine Verschlüsselung. Für Karte und Route gehen Lieferadressen (ohne
Kundennamen) an die Kartendienste.

## Technik

- Electron, gebaut mit electron-builder (NSIS-Installer) auf einem Windows-Runner von GitHub Actions.
- Die Webseiten werden beim Bauen aus dem Hauptordner des Repos übernommen (`npm run prepare-web`)
  und über ein internes `app://transoil/`-Protokoll ausgeliefert; die Webseite selbst bleibt unverändert.
- `localStorage` der Seiten wird im Programm durch einen verschlüsselten Speicher ersetzt
  (`ui/shim.js` → `preload.js` → `main.js` → `lib/datavault.js`). Der Browser-Speicher von Electron
  liegt nur im Arbeitsspeicher.
- Logins: `lib/logins.js` (GitHub-Contents-API, AES-256-GCM, scrypt pro Nutzer).
- Windows Hello über `passport-desktop` (Schlüssel im TPM), pro PC für einen Nutzer. Die Unterschrift von Windows Hello
  packt den privaten Nutzer-Schlüssel aus.
- Die EXE ist mit Electron-Fuses gehärtet (nicht als Node startbar, lädt nur das geprüfte `app.asar`).
- Kalkulationen: Alle Anfangswerte und Formeln stehen in `kalk.js` im Hauptordner (eine Tabelle je Rechnung), die Seiten
  rechnen nur noch damit. Formeln zerlegt und rechnet `kalk.js` selbst, es wird kein `eval` benutzt.
- Gespeicherte Kalkulationswerte: `lib/kalk-abgleich.js` holt sie nur ab. In der Datei stehen nur die Abweichungen von den
  Anfangswerten, in `logins/kalkulation.enc`: `{"v":1,"box":…}`, `box` aus `seal()` in `lib/vault.js` mit dem Schlüssel der
  Login-Datei und dem Zusatz `transoil:kalkulation`. Jeder PC holt sich den Stand beim Anmelden, alle 30 Sekunden (`kalk.syncSeconds`)
  und sobald ein Programmfenster nach vorne kommt. Offene Kalkulationen übernehmen ihn sofort.
- Eingetragene kWh: `lib/thg.js`, gespeichert in `logins/thg.enc` (gleiches Format, Zusatz `transoil:thg`). Tragen zwei PCs gleichzeitig
  ein, wird neu geladen und beides bleibt erhalten. Frühere Stände stehen im Verlauf des Speicher-Repos, ebenfalls verschlüsselt.
- Handy-Formular: `lib/thg-formular.js`, Adresse und Schlüssel des Google-Skripts liegen in `logins/thg-formular.enc` (Zusatz
  `transoil:thg-formular`), nie im Code. Die Nummer des Eintrags kommt aus der Antwort, darum entsteht auch bei mehreren PCs nur einer.
- Neue Rechnung aufnehmen: in `kalk.js` eine weitere `sheet({…})` in `SHEETS` eintragen und in der Seite mit
  `TransoilKalk.calc(…)` rechnen.
- Pausiert: Die Benzin Kalkulation ist fertig, aber vorerst ausgeblendet. Die Seite liegt in `desktop/_pausiert/benzin.html`
  (kommt weder auf die Webseite noch ins Programm), die Tabelle in `kalk.js` hat `pause: true`.
  Wieder einschalten: Seite zurück in den Hauptordner, `pause` entfernen, Kachel in `index.html` und eine freie Taste (Strg+5 ist Bitumen) in `main.js`
  wieder eintragen (steht alles im Commit „Benzin Kalkulation vorerst ausblenden“).

## Entwickeln

```bash
cd desktop
npm install
npm start          # Programm starten
npm test           # Tests der Verschlüsselung, Logins, Updates und Rechnungen
npm run e2e        # das echte Programm durchklicken
npm run dist:win   # Installer bauen (unter Windows)
```

Neue Version: die letzte Stelle zählt von selbst hoch. Für größere Schritte `version` in `package.json` erhöhen.

## Updates

Oben rechts im Programm gibt es das Update-Symbol (Kreis mit Pfeil). Liegt eine neuere Version bereit, bekommt
es einen gelben Punkt. Klick darauf: „Jetzt aktualisieren“ lädt die neue Setup-Datei, prüft die Unterschrift und
installiert sie still über die bestehende Version (Daten, Logins und Windows Hello bleiben). Danach startet
TransOil von selbst neu.

Woher die Updates kommen: Jeder Build auf `main` legt `TransOil-Setup-<Version>.exe` samt Unterschrift (`.sig`) in das
Release `desktop-update` im Speicher-Repo (`scripts/publish.js`; Test-Builds aus einem Pull Request in
`desktop-test-pr<Nummer>`). Die Versionsnummer zählt bei jedem Build automatisch hoch (`2.2.<Build-Nummer>`), es muss
also nichts von Hand erhöht werden.

Wichtig: Die Seiten (Startseite, Kalkulatoren, Lager …) stecken im Programm. Eine Änderung an der Website kommt
nach dem Zusammenführen in `main` automatisch als Update.

### „Was ist neu“

Nach jedem Update zeigt das Programm beim ersten Start ein Fenster mit den Änderungen. Die Texte stehen in
`desktop/aenderungen.json`: für jede neue Version einen Eintrag mit der nächsten `nr` anhängen. Jeder PC merkt
sich (in `daten/neuigkeiten.json`), welche Einträge er schon gezeigt hat.

## Terminal Dev

Das Entwickler-Programm liegt in `terminal/` (eigenes README). Neue oder umbenannte Funktionen bitte in `terminal/karte.json` eintragen, damit sie in der Mindmap richtig erscheinen. Pause und Update-Pflicht nimmt das Hauptprogramm nur mit gültiger Unterschrift an (`lib/steuerung.js`, öffentlicher Schlüssel in `steuerung.json`).

### Veröffentlichen

Solange `steuerung.json` leer ist, bekommt jeder PC eine neue Version sofort angeboten. Sobald dort der Schlüssel des Terminal Dev steht, legt der Bau neue Versionen nur in die Warteliste. Im Terminal Dev wird entschieden:

- **Klein:** nur neue Seiten (`*.html`, `*.js`, `*.css`, Bilder), ohne Neustart. Unberührte Seiten wechseln sofort, sonst beim nächsten Öffnen. Geht nur, wenn sich unter `desktop/` nichts geändert hat (außer `aenderungen.json`).
- **Normal:** Setup mit Hinweisfenster wie bisher.
- **Zurücknehmen:** PCs mit kleinem Update kehren zur Fassung davor zurück.

Geht das Terminal Dev einmal nicht: Actions › „Version veröffentlichen“ auf GitHub.

### Stille Updates

Im Terminal Dev unter „PCs“ einschaltbar (Voreinstellung: aus). Jeder PC trägt dann die Aufgabe „TransOil Update“ in die Aufgabenplanung des angemeldeten Nutzers ein. Sie startet einmal pro Stunde `TransOil.exe --hintergrund` (`lib/hintergrund.js`): ohne Fenster nachsehen, veröffentlichtes und unterschriebenes Setup laden, still installieren. Ist TransOil offen, passiert nichts. Wer TransOil genau während der Installation öffnet, muss einige Sekunden warten und es noch einmal öffnen.
