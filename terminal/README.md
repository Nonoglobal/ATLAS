# TransOil Terminal Dev

Eigenes Windows-Programm nur für den Entwickler-PC. Zeigt TransOil als Mindmap: jede Funktion ist eine Blase mit ihrem Code, geänderte leuchten, laufende Arbeiten (offene Pull Requests) blinken.

- **Öffnen:** mit dem Passwort, das nur das Fenster aufschließt. Alles, was etwas auslöst, braucht den GitHub-Zugang und den Schlüssel, die verschlüsselt (Windows DPAPI) auf diesem PC liegen.
- **Code ändern:** Übertragen legt einen Zweig `dev/…` und einen Pull Request an. Freigeben geht erst mit grüner Windows-Prüfung.
- **Veröffentlichen:** Neue Versionen warten, bis sie hier freigegeben werden (`desktop/lib/freigabe.js`): im Speicher endet ihre Unterschrift auf `.wartet`, freigegeben auf `.sig`. „Klein“ geht nur, wenn sich am Windows-Programm nichts geändert hat (gleicher Programmstand, `desktop/lib/seiten.js`). Ersatzweg ohne dieses Programm: Workflow „Version veröffentlichen“.
- **Pause und Update-Pflicht:** unterschriebene Befehle in `steuerung/befehle.json` im Speicher-Repo, geprüft von `desktop/lib/steuerung.js`. Der öffentliche Schlüssel steht in `desktop/steuerung.json`; leer heißt, die PCs hören auf niemanden. Eine Pause endet spätestens nach 24 Stunden von selbst.
- **Eigene neue Fassung:** Laden läuft nebenher, das Fenster schließt nie von selbst. Eingespielt wird beim Schließen oder über „Jetzt neu starten“ (`lib/fassung.js`, `lib/fassung.ps1`). Wer das Programm währenddessen öffnet, bekommt es gleich danach mit der neuen Fassung.

## Landkarte aktuell halten

`karte.json` ordnet jeder Blase Codestellen zu: `[Datei, von, bis]`. Wer im Hauptprogramm eine Funktion dazubaut oder umbenennt, trägt sie hier ein. Neue Dateien ohne Eintrag erscheinen von selbst als Blase. `npm test` meldet Stellen, die nicht mehr passen.

## Entwickeln

    cd terminal
    npm ci
    npm start      # Programm starten
    npm test       # Landkarte, Übertragen, Steuerung (mit nachgebautem GitHub)
    npm run e2e    # echtes Programm durchklicken

Das Setup baut `.github/workflows/terminal-windows.yml` und legt es dort als Artefakt ab. Teile aus `desktop/lib` werden beim Bauen nach `gemeinsam/` kopiert, damit beide Programme dieselbe Unterschrift benutzen.
