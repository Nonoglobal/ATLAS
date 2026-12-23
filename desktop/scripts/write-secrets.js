'use strict';
// Wird beim Bauen (GitHub Actions) aufgerufen: schreibt den Zugang zum Speicher-Repo verschleiert nach
// desktop/secrets.json, dazu den ÖFFENTLICHEN Teil der Update-Unterschrift. Der geheime Teil (UPDATE_SIGN_KEY)
// kommt nie in die EXE.
const fs = require('fs');
const path = require('path');
const { hide } = require('../lib/secrets');
const { privateKeyFrom, publicKeyOf } = require('../lib/signing');

(async () => {
  const env = (n) => (process.env[n] || '').trim();
  const token = env('TRESOR_TOKEN');
  const key = env('TRESOR_KEY');
  const signKey = env('UPDATE_SIGN_KEY');
  const missing = [['TRESOR_TOKEN', token], ['TRESOR_KEY', key], ['UPDATE_SIGN_KEY', signKey]].filter(([, v]) => !v).map(([n]) => n);
  if (missing.length) throw new Error('Diese GitHub-Secrets fehlen noch: ' + missing.join(', ') + '. Siehe desktop/README.md, Abschnitt „Einrichtung“.');
  if (key.length < 32) throw new Error('TRESOR_KEY ist zu kurz (mindestens 32 Zeichen).');
  const pub = publicKeyOf(await privateKeyFrom(signKey));
  const channel = env('UPDATE_CHANNEL'); // Release-Tag, in dem dieses Programm nach Updates sucht
  fs.writeFileSync(path.join(__dirname, '..', 'secrets.json'), JSON.stringify({ a: hide(token), b: hide(key), c: channel, d: pub }));
  console.log('secrets.json geschrieben. Update-Kanal: ' + (channel || '–') + ', öffentlicher Update-Schlüssel: ' + pub);
})().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
