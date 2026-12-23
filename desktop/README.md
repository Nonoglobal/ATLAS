# TransOil für Windows

Die TransOil-Webseite (Startseite, Diesel- und Heizöl-Kalkulation, Heizöl-Lager, THG-Portal, Ablage)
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

## Umstieg von Version 2.1

- Der erste Build auf `main` zieht `logins/logins.enc` (und falls vorhanden `logins/kalkulation.enc`) in das
  private Repo um (`scripts/umzug.js`) und verschlüsselt neu. Was dort schon liegt, bleibt.
- Der Übergangs-Schritt im Workflow legt das Setup zusätzlich in den alten Entwurf, damit Programme bis 2.1 es finden.
- Wenn **alle PCs** aktualisiert sind: alten Token (`LOGIN_REPO_TOKEN`) auf GitHub widerrufen, die alten Entwürfe in
  ATLAS löschen, `logins/` in ATLAS löschen, Übergangs- und Umzugs-Schritt samt `contents: write` aus dem Workflow nehmen.
  Bis dahin gilt der alte Token noch, und er steckt in jeder alten Setup-Datei.

## Was das Programm macht

- **Eigenes Programmfenster ohne Windows-Titelleiste**: Die Seite geht bis ganz nach oben, die
  Fensterknöpfe liegen durchsichtig darüber. Oben rechts sitzen kleine Symbole für Startseite, Ablage,
  Konto, Sicherheit und Sperren. Fenster verschieben: oben am Rand greifen. Tastenkürzel: Strg+1 … Strg+4
  für die Bereiche, Strg+Umschalt+H Startseite, Strg+Umschalt+A Ablage, Strg+L Sperren, Strg+P Drucken,
  F11 Vollbild, Strg+Plus/Minus/0 Zoom.
- **Ablage als zweites Fenster**: öffnet sich auf dem zweiten Bildschirm, wenn einer angeschlossen ist.
- **Anmeldung mit Nutzername und Passwort**: Mehrere Nutzer. Die Login-Daten liegen verschlüsselt im privaten
  Speicher-Repo. Ohne Internet geht die Anmeldung bis 14 Tage nach der letzten Anmeldung an diesem PC.
- **Login anlegen**: Vor- und Nachname (steht auf der Liefernotiz), Nutzername, Passwort (mind. 12 Zeichen) und das
  Genehmigungspasswort. Solange keines festgelegt ist, gilt dafür das Notfall-Passwort.
- **Passwort vergessen**: Nutzername + Notfall-Passwort + neues Passwort.
- **Automatische Sperre**: nach 10 Minuten ohne Maus und Tastatur, beim Sperren von Windows und im Ruhezustand. Die
  Fenster werden versteckt und kommen nach der Anmeldung unverändert zurück. Strg+L meldet ganz ab.
- **Sicherheit** (Symbol oben rechts): tägliche Sicherung, Notfall- und Genehmigungspasswort ändern, Sicherung einspielen.
- **Liefernotiz drucken**: Im Heizöl-Lager oben rechts das Drucker-Symbol. Liefertag wählen: alle
  Vorbestellungen dieses Tages untereinander (Kunde/Referenz, Liter, Verkaufspreis pro Liter inkl. USt wie dem
  Kunden gesagt, Häkchen-Kästchen), unten die Gesamtliter. Keine Rechnung, nur eine Notiz. Drucken oder als PDF.
- **Windows Hello** (Fingerabdruck, Gesicht, Windows-PIN): wird angeboten, wenn der PC das unterstützt.
  Einschalten/Ausschalten über das Konto-Symbol oben rechts.

## Schutz der Daten

- **Daten am PC** (`%APPDATA%\TransOil\daten`): `daten2.enc` ist mit AES-256-GCM verschlüsselt. Der Datenschlüssel liegt
  in `schluessel2.dpapi` nur versiegelt, je einmal für jeden Nutzer und für das Notfall-Passwort, und die Datei ist
  zusätzlich mit Windows-DPAPI an das Windows-Konto gebunden. Zum Öffnen braucht es beides.
- **Schlüsselpaar pro Nutzer** (`lib/keys.js`): Der private Teil liegt im Speicher-Repo, eingepackt mit dem Passwort und
  versiegelt für das Notfall-Passwort. Darum gilt ein neues Passwort sofort auf allen PCs.
- **Neuer Nutzer an einem PC mit Daten**: einmal freischalten, mit dem Notfall-Passwort oder dem Login einer Person, die
  dort schon arbeitet. Meldet sich diese Person vorher selbst an, passiert es automatisch.
- **Sind alle Passwörter und das Notfall-Passwort verloren, sind die Daten nicht wiederherstellbar.**
- **Sicherung** (`lib/backup.js`): täglich eine Datei `TransOil-Sicherung-<PC>-<Datum>.transoil` im gewählten Ordner und in
  `%APPDATA%\TransOil\sicherungen`, je 30 Stück. Geht auf jedem PC mit dem Sicherungs- oder Notfall-Passwort auf.
  „Sicherung exportieren“ im Heizöl-Lager ist dagegen eine **unverschlüsselte** Datei.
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

## Entwickeln

```bash
cd desktop
npm install
npm start          # Programm starten
npm test           # Tests der Verschlüsselung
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
