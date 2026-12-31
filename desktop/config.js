'use strict';
// Einstellungen des Desktopprogramms.
module.exports = {
  appName: 'TransOil',
  // Privates Speicher-Repo: verschlüsselte Login-Daten aller Nutzer und die unterschriebenen Updates.
  // Zugriffsschlüssel und Datei-Schlüssel kommen beim Bauen aus den GitHub-Secrets
  // TRESOR_TOKEN und TRESOR_KEY (siehe scripts/write-secrets.js).
  logins: { owner: 'Nonoglobal', repo: 'TransOil-Speicher', branch: 'main', path: 'logins/logins.enc' },
  // Bisheriges Notfall-Passwort (nur ein daraus abgeleiteter öffentlicher Schlüssel). Gilt, bis im Programm unter
  // „Sicherheit“ ein neues festgelegt wird; das steht dann im Speicher-Repo und ersetzt diesen Wert.
  recovery: { type: 'fixed', publicKey: 'i0e1HY0fSTFN9PJG+W4mbWdBfbFkpIx0pRDu/+HNjW0=' },
  // Programm-Updates: Release mit diesem Tag im Speicher-Repo (wird bei jedem Bauen auf main befüllt)
  // checkMinutes: so oft sucht das offene Programm nach einer neuen Version (Hinweisfenster oben)
  updates: { channel: 'desktop-update', checkMinutes: 30 },
  // Gespeicherte Kalkulationswerte: liegen verschlüsselt neben der Login-Datei und gelten für alle PCs
  kalk: { path: 'logins/kalkulation.enc', syncSeconds: 30 },
  // THG-Portal: eingetragene kWh aller Nutzer, verschlüsselt neben der Login-Datei.
  // ziel: gemeinsames kWh-Ziel, in eigener Datei (lib/thg.js).
  // backup: Ist dieser Nutzer angemeldet, liegt die Liste zusätzlich als CSV-Datei unter Dokumente\TransOil\THG-Backup.
  // formular: Verbindung zum Google-Formular fürs Handy, ebenfalls verschlüsselt. So oft fragt ein angemeldeter PC nach neuen Antworten.
  thg: { path: 'logins/thg.enc', ziel: 'logins/thg-ziel.enc', backup: { user: 'gustl', minutes: 2 }, formular: { path: 'logins/thg-formular.enc', minutes: 2 } },
  // Pause und Update-Pflicht aus dem Terminal Dev: so oft fragt jeder PC nach (öffentliche Schlüssel: steuerung.json)
  steuerung: { syncSeconds: 45 },
  // Mindestlänge für neue Passwörter
  minPasswordLength: 12,
  // Automatische Sperre nach so vielen Minuten ohne Maus und Tastatur
  lockMinutes: 10,
  // So viele Tage nach der letzten Anmeldung mit Internet geht es auch ohne Internet
  offlineDays: 14,
};
