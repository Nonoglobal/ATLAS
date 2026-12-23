# TransOil für Windows

Die TransOil-Webseite (Startseite, Diesel-, Benzin- und Heizöl-Kalkulation, Heizöl-Lager, THG-Portal, Ablage)
als eigenständiges Windows-Programm mit Installer (`TransOil-Setup-x.y.z.exe`).

## Herunterladen

Jede Änderung baut automatisch einen neuen Installer. Weil die EXE den Zugang zum Login-Speicher enthält,
wird sie **nicht öffentlich** veröffentlicht, sondern nur als privater Release-Entwurf
(Repo → Releases → Entwurf „TransOil für Windows x.y.z“, nur für Repo-Mitglieder sichtbar).

Windows zeigt beim ersten Start evtl. „Der Computer wurde durch Windows geschützt“, weil der Installer
nicht signiert ist: **Weitere Informationen → Trotzdem ausführen**.

## Einrichtung (einmalig)

Unter *Settings → Secrets and variables → Actions* des Repos zwei Secrets anlegen:

- `LOGIN_REPO_TOKEN`: Fine-grained Personal Access Token, nur für dieses Repo, Berechtigung *Contents: Read and write*.
- `LOGIN_FILE_KEY`: beliebige lange Zufallszeichenfolge (mind. 16 Zeichen). Verschlüsselt die Login-Datei.
  **Nicht mehr ändern**, sonst kann die vorhandene Login-Datei nicht mehr gelesen werden.

## Was das Programm macht

- **Eigenes Programmfenster ohne Windows-Titelleiste**: Die Seite geht bis ganz nach oben, die
  Fensterknöpfe liegen durchsichtig darüber. Oben rechts sitzen kleine Symbole für Startseite, Ablage,
  Konto, Sicherung und Sperren. Fenster verschieben: oben am Rand greifen. Tastenkürzel: Strg+1 … Strg+5
  für die Bereiche, Strg+Umschalt+H Startseite, Strg+Umschalt+A Ablage, Strg+L Sperren, Strg+P Drucken,
  F11 Vollbild, Strg+Plus/Minus/0 Zoom.
- **Ablage als zweites Fenster**: öffnet sich auf dem zweiten Bildschirm, wenn einer angeschlossen ist.
- **Anmeldung mit Nutzername und Passwort**: Mehrere Nutzer. Die Login-Daten liegen verschlüsselt in
  `logins/logins.enc` in diesem Repo (nicht auf dem PC); die EXE ruft sie beim Anmelden ab.
  Passwörter stehen nur als scrypt-Hash darin. Ohne Internet ist keine Anmeldung möglich.
- **Login anlegen**: Vor- und Nachname (steht auf der Liefernotiz), Nutzername, Passwort und das
  Login-Genehmigungspasswort (im Programm nur als Hash hinterlegt).
- **Passwort vergessen**: Nutzername + festes Notfall-Passwort + neues Passwort.
- **Liefernotiz drucken**: Im Heizöl-Lager oben rechts das Drucker-Symbol. Liefertag wählen: alle
  Vorbestellungen dieses Tages untereinander (Kunde/Referenz, Liter, Verkaufspreis pro Liter inkl. USt wie dem
  Kunden gesagt, Häkchen-Kästchen), unten die Gesamtliter. Keine Rechnung, nur eine Notiz. Drucken oder als PDF.
- **Windows Hello** (Fingerabdruck, Gesicht, Windows-PIN): wird angeboten, wenn der PC das unterstützt.
  Einschalten/Ausschalten über das Konto-Symbol oben rechts.
- **Verschlüsselte Daten**: Alles, was die Seiten speichern (z. B. Heizöl-Lager-Buchungen), liegt
  verschlüsselt (AES-256-GCM) in `%APPDATA%\TransOil\daten\daten.enc`. Der Schlüssel dazu
  (`schluessel.dpapi`) ist mit Windows-DPAPI an das Windows-Benutzerkonto gebunden; alle TransOil-Nutzer
  an diesem PC sehen dieselben Daten. Daten aus Version 1.x (`tresor\`) werden beim ersten Anmelden übernommen.
  Das Sicherungs-Symbol oben rechts kopiert beides in einen Ordner nach Wahl.
- **DEV-Bereich**: Knopf „DEV“ auf der Startseite. Nur der Nutzer aus `config.js` (`dev.user`) kommt mit seinem
  TransOil-Passwort hinein. Dort stehen alle Fixwerte und Formeln der Kalkulationen in Tabellen wie in Excel.
  Gespeicherte Änderungen gelten auf allen PCs, jede Rechnung lässt sich auf die Anfangswerte zurücksetzen.
  Auf der Webseite gibt es den DEV-Bereich nicht, dort gelten immer die Anfangswerte.

## Technik

- Electron, gebaut mit electron-builder (NSIS-Installer) auf einem Windows-Runner von GitHub Actions.
- Die Webseiten werden beim Bauen aus dem Hauptordner des Repos übernommen (`npm run prepare-web`)
  und über ein internes `app://transoil/`-Protokoll ausgeliefert; die Webseite selbst bleibt unverändert.
- `localStorage` der Seiten wird im Programm durch einen verschlüsselten Speicher ersetzt
  (`ui/shim.js` → `preload.js` → `main.js` → `lib/vault.js`). Der Browser-Speicher von Electron
  liegt nur im Arbeitsspeicher.
- Logins: `lib/logins.js` (GitHub-Contents-API, AES-256-GCM, scrypt pro Nutzer). Notfall-Passwort und
  Genehmigungspasswort stehen nicht im Code: geprüft wird gegen einen X25519-Public-Key bzw. einen scrypt-Hash.
- Windows Hello über `passport-desktop` (Schlüssel im TPM), pro PC für einen Nutzer.
- Neues Notfall-Passwort festlegen: `node scripts/notfall-schluessel.js`, Ergebnis in `config.js` eintragen.
  Bestehende Konten übernehmen es bei der nächsten Anmeldung.
- Kalkulationen: Alle Anfangswerte und Formeln stehen in `kalk.js` im Hauptordner (eine Tabelle je Rechnung), die Seiten
  rechnen nur noch damit. Formeln zerlegt und rechnet `kalk.js` selbst, es wird kein `eval` benutzt.
- DEV-Bereich: `lib/dev.js` (Zugang, Ablage) und `ui/dev.*` (Tabelle). Gespeichert werden nur die Abweichungen von den
  Anfangswerten, in `logins/kalkulation.enc`: `{"v":1,"box":…}`, `box` aus `seal()` in `lib/vault.js` mit dem Schlüssel der
  Login-Datei und dem Zusatz `transoil:kalkulation`. Jeder PC holt sich den Stand beim Anmelden, alle 30 Sekunden (`dev.syncSeconds`)
  und sobald ein Programmfenster nach vorne kommt. Offene Kalkulationen übernehmen ihn sofort.
- Neue Rechnung aufnehmen: in `kalk.js` eine weitere `sheet({…})` in `SHEETS` eintragen und in der Seite mit
  `TransoilKalk.calc(…)` rechnen. Die Tabelle im DEV-Bereich entsteht daraus von selbst.

## Entwickeln

```bash
cd desktop
npm install
npm start          # Programm starten
npm test           # Tests der Verschlüsselung, Logins, Updates und Rechnungen
npm run e2e        # das echte Programm durchklicken
npm run dist:win   # Installer bauen (unter Windows)
```

Neue Version: `version` in `package.json` erhöhen – der nächste Lauf auf `main` legt ein neues Release an.

## Updates

Oben rechts im Programm gibt es das Update-Symbol (Kreis mit Pfeil). Liegt eine neuere Version bereit, bekommt
es einen gelben Punkt. Klick darauf: „Jetzt aktualisieren“ lädt die neue Setup-Datei, prüft die Prüfsumme und
installiert sie still über die bestehende Version (Daten, Logins und Windows Hello bleiben). Danach startet
TransOil von selbst neu.

Woher die Updates kommen: Jeder Build auf `main` legt die neue `TransOil-Setup-<Version>.exe` in den **privaten**
Release-Entwurf `desktop-update` (Test-Builds aus einem Pull Request in `desktop-test-pr<Nummer>`). Das Programm
liest diese Entwürfe mit seinem eingebauten Zugang. Die Versionsnummer zählt bei jedem Build automatisch hoch
(`2.1.<Build-Nummer>`), es muss also nichts von Hand erhöht werden.

Wichtig: Die Seiten (Startseite, Kalkulatoren, Lager …) stecken im Programm. Eine Änderung an der Website kommt
nach dem Zusammenführen in `main` automatisch als Update.

### „Was ist neu“

Nach jedem Update zeigt das Programm beim ersten Start ein Fenster mit den Änderungen. Die Texte stehen in
`desktop/aenderungen.json`: für jede neue Version einen Eintrag mit der nächsten `nr` anhängen. Jeder PC merkt
sich (in `daten/neuigkeiten.json`), welche Einträge er schon gezeigt hat.
