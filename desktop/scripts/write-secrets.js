'use strict';
// Wird beim Bauen (GitHub Actions) aufgerufen: schreibt die Secrets LOGIN_REPO_TOKEN und
// LOGIN_FILE_KEY verschleiert nach desktop/secrets.json, damit sie in die EXE kommen.
const fs = require('fs');
const path = require('path');
const { hide } = require('../lib/secrets');

const token = (process.env.LOGIN_REPO_TOKEN || '').trim();
const key = (process.env.LOGIN_FILE_KEY || '').trim();
const out = path.join(__dirname, '..', 'secrets.json');
if (!token || !key) {
  console.log('::warning::LOGIN_REPO_TOKEN oder LOGIN_FILE_KEY fehlt – die EXE kann sich nicht mit dem Login-Speicher verbinden.');
}
if (key && key.length < 16) {
  console.error('LOGIN_FILE_KEY ist zu kurz (mindestens 16 Zeichen).');
  process.exit(1);
}
const channel = (process.env.UPDATE_CHANNEL || '').trim(); // Release-Tag, in dem dieses Programm nach Updates sucht
fs.writeFileSync(out, JSON.stringify({ a: hide(token), b: hide(key), c: channel }));
console.log('secrets.json geschrieben (Token: ' + (token ? 'ja' : 'nein') + ', Datei-Schlüssel: ' + (key ? 'ja' : 'nein') + ', Update-Kanal: ' + (channel || '–') + ').');
