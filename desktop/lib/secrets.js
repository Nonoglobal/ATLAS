'use strict';
// Liest die beim Bauen eingesetzten Geheimnisse (secrets.json, nicht im Repo).
// Sie sind nur leicht verschleiert: Wer die EXE hat, kann sie mit Aufwand auslesen. Darum gilt der Zugang nur
// für den privaten Speicher (Logins und Updates), nicht für den Programmcode, und Updates brauchen zusätzlich
// eine Unterschrift (signing.js), deren geheimer Teil nie in der EXE steckt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PAD = Buffer.from('TransOil-Desktop-Verschleierung-2026', 'utf8');
function reveal(s) {
  const b = Buffer.from(String(s || ''), 'base64');
  for (let i = 0; i < b.length; i++) b[i] ^= PAD[i % PAD.length];
  return b.toString('utf8');
}
function hide(s) {
  const b = Buffer.from(String(s || ''), 'utf8');
  for (let i = 0; i < b.length; i++) b[i] ^= PAD[i % PAD.length];
  return b.toString('base64');
}
function fileKeyFrom(secret) {
  return secret ? crypto.createHash('sha256').update('transoil-logins|' + secret, 'utf8').digest() : null;
}

function load(dev) {
  let token = '';
  let fileSecret = '';
  let channel = '';
  let updateKey = '';
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'secrets.json'), 'utf8'));
    token = reveal(j.a);
    fileSecret = reveal(j.b);
    channel = typeof j.c === 'string' ? j.c : '';
    updateKey = typeof j.d === 'string' ? j.d : '';
  } catch (e) { /* nicht eingerichtet */ }
  let apiBase = 'https://api.github.com';
  if (dev) {
    if (process.env.TRANSOIL_LOGIN_TOKEN) token = process.env.TRANSOIL_LOGIN_TOKEN;
    if (process.env.TRANSOIL_LOGIN_KEY) fileSecret = process.env.TRANSOIL_LOGIN_KEY;
    if (process.env.TRANSOIL_LOGIN_API) apiBase = process.env.TRANSOIL_LOGIN_API;
    if (process.env.TRANSOIL_UPDATE_CHANNEL) channel = process.env.TRANSOIL_UPDATE_CHANNEL;
    if (process.env.TRANSOIL_UPDATE_PUB) updateKey = process.env.TRANSOIL_UPDATE_PUB;
  }
  return { token, fileKey: fileKeyFrom(fileSecret), apiBase, channel, updateKey };
}

module.exports = { load, hide, reveal, fileKeyFrom };
