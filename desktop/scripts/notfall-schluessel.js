'use strict';
// Erzeugt den öffentlichen Schlüssel für ein festes Notfall-Passwort (für config.js -> recovery.publicKey).
// Aufruf: node scripts/notfall-schluessel.js
// Das Passwort wird verdeckt abgefragt und nirgends gespeichert.
const readline = require('readline');
const { fallbackPublicKey } = require('../lib/vault');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = (s) => { if (!rl.muted) rl.output.write(s); };
rl.question('Notfall-Passwort: ', async (pw) => {
  rl.close();
  process.stdout.write('\n');
  if (!pw) { console.error('Kein Passwort eingegeben.'); process.exit(1); }
  console.log('publicKey: \'' + (await fallbackPublicKey(pw)) + '\'');
});
rl.muted = true;
