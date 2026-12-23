'use strict';
// Einstellungen des Desktopprogramms.
module.exports = {
  appName: 'TransOil',
  // Login-Daten aller Nutzer liegen verschlüsselt in diesem Repo (nicht auf dem PC).
  // Zugriffsschlüssel und Datei-Schlüssel kommen beim Bauen aus den GitHub-Secrets
  // LOGIN_REPO_TOKEN und LOGIN_FILE_KEY (siehe scripts/write-secrets.js).
  logins: { owner: 'Nonoglobal', repo: 'ATLAS', branch: 'main', path: 'logins/logins.enc' },
  // Login-Genehmigungspasswort (zum Anlegen neuer Nutzer). Hier steht nur ein scrypt-Hash.
  approval: { salt: 'transoil-genehmigung-v1', hash: 'f1urjup+qvHR3dMl+dKF2WmCISM2mKbRnTUTOzc4rVw=' },
  // Passwort vergessen: festes Notfall-Passwort. Hier steht nur ein daraus abgeleiteter öffentlicher
  // Schlüssel. Neues Notfall-Passwort: node scripts/notfall-schluessel.js
  recovery: { type: 'fixed', publicKey: 'i0e1HY0fSTFN9PJG+W4mbWdBfbFkpIx0pRDu/+HNjW0=' },
  // Programm-Updates: privater Release-Entwurf mit diesem Tag (wird bei jedem Bauen auf main befüllt)
  // checkMinutes: so oft sucht das offene Programm nach einer neuen Version (Hinweisfenster oben)
  updates: { channel: 'desktop-update', checkMinutes: 30 },
  // DEV-Bereich (Kalkulationen wie in Excel ändern): nur dieser Nutzername darf hinein, geprüft wird mit seinem
  // normalen TransOil-Passwort. Die geänderten Werte liegen verschlüsselt neben der Login-Datei und gelten für alle PCs.
  dev: { user: 'gustl', path: 'logins/kalkulation.enc', syncSeconds: 30 },
  // Mindestlänge für Login-Passwörter
  minPasswordLength: 8,
};
