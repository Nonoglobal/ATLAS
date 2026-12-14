# TransOil für Windows

Die TransOil-Webseite (Startseite, Diesel- und Heizöl-Kalkulation, Heizöl-Lager, THG-Portal, Ablage)
als eigenständiges Windows-Programm mit Installer (`TransOil-Setup-x.y.z.exe`).

## Herunterladen

Jede Änderung auf `main` baut automatisch einen neuen Installer:

- **Releases** des Repos → `TransOil für Windows x.y.z` → `TransOil-Setup-x.y.z.exe`
- oder unter **Actions → Windows-Programm bauen →** letzter Lauf → *TransOil-Windows-Installer*

Windows zeigt beim ersten Start evtl. „Der Computer wurde durch Windows geschützt“, weil der Installer
nicht signiert ist: **Weitere Informationen → Trotzdem ausführen**.

## Was das Programm macht

- **Eigenes Programmfenster ohne Windows-Titelleiste**: Die Seite geht bis ganz nach oben, die
  Fensterknöpfe liegen durchsichtig darüber. Oben rechts sitzen kleine Symbole für Startseite, Ablage,
  Konto, Sicherung und Sperren. Fenster verschieben: oben am Rand greifen. Tastenkürzel: Strg+1 … Strg+4
  für die Bereiche, Strg+Umschalt+H Startseite, Strg+Umschalt+A Ablage, Strg+L Sperren, Strg+P Drucken,
  F11 Vollbild, Strg+Plus/Minus/0 Zoom.
- **Ablage als zweites Fenster**: öffnet sich auf dem zweiten Bildschirm, wenn einer angeschlossen ist.
- **Anmeldung**: Beim ersten Start wird genau ein Konto (Name + Passwort) für diesen PC angelegt.
  Danach geht das Programm nur mit dem Passwort auf.
- **Passwort vergessen**: Mit dem festen Notfall-Passwort kommt man hinein und legt sofort ein neues Passwort fest.
- **Windows Hello** (Fingerabdruck, Gesicht, Windows-PIN): wird angeboten, wenn der PC das unterstützt.
  Einschalten/Ausschalten unter das Konto-Symbol oben rechts.
- **Verschlüsselte Daten**: Alles, was die Seiten speichern (z. B. Heizöl-Lager-Buchungen), liegt
  verschlüsselt (AES-256-GCM) in `%APPDATA%\TransOil\tresor\` (`konto.json`, `daten.enc`).
  Das Sicherungs-Symbol oben rechts kopiert beides in einen Ordner nach Wahl.

## Technik

- Electron, gebaut mit electron-builder (NSIS-Installer) auf einem Windows-Runner von GitHub Actions.
- Die Webseiten werden beim Bauen aus dem Hauptordner des Repos übernommen (`npm run prepare-web`)
  und über ein internes `app://transoil/`-Protokoll ausgeliefert; die Webseite selbst bleibt unverändert.
- `localStorage` der Seiten wird im Programm durch einen verschlüsselten Speicher ersetzt
  (`ui/shim.js` → `preload.js` → `main.js` → `lib/vault.js`). Der Browser-Speicher von Electron
  liegt nur im Arbeitsspeicher.
- Schlüssel: zufälliger Datenschlüssel, eingepackt mit scrypt(Passwort); Notfall-Zugang über einen
  X25519-Schlüssel, der aus dem Notfall-Passwort abgeleitet ist – im Programm steht nur der öffentliche
  Schlüssel, nicht das Passwort. Windows Hello über `passport-desktop` (Schlüssel im TPM).
- Neues Notfall-Passwort festlegen: `node scripts/notfall-schluessel.js`, Ergebnis in `config.js` eintragen.
  Bestehende Konten übernehmen es bei der nächsten Anmeldung.

## Entwickeln

```bash
cd desktop
npm install
npm start          # Programm starten
npm test           # Tests der Verschlüsselung
npm run dist:win   # Installer bauen (unter Windows)
```

Neue Version: `version` in `package.json` erhöhen – der nächste Lauf auf `main` legt ein neues Release an.
