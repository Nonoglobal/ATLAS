'use strict';
// Digitale Unterschrift für Updates (Ed25519).
// Der geheime Teil entsteht aus dem GitHub-Secret UPDATE_SIGN_KEY und existiert nur während des Bauens.
// Im Programm steckt nur der öffentliche Teil. Wer den Speicher mit den Updates verändert, kann damit
// trotzdem kein Update unterschieben, weil die Unterschrift fehlt.
const crypto = require('crypto');
const { scrypt, b64, unb64 } = require('./vault');

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');

const SETUP = 'transoil-update-v1', SEITEN = 'transoil-seiten-v1';
const message = (m, art) => Buffer.from([art, m.version, m.size, m.sha256].join('|'), 'utf8');

async function privateKeyFrom(secret) {
  if (String(secret || '').length < 32) throw new Error('UPDATE_SIGN_KEY ist zu kurz (mindestens 32 Zeichen).');
  const seed = await scrypt(secret, Buffer.from('transoil-update-unterschrift-v1', 'utf8'));
  return crypto.createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' });
}
const publicKeyOf = (priv) => b64(crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32));

function sign(priv, m, art = SETUP) { return { version: m.version, size: m.size, sha256: m.sha256, sig: b64(crypto.sign(null, message(m, art), priv)) }; }

function verify(publicKey, m, art = SETUP) {
  try {
    if (!m || typeof m.version !== 'string' || !Number.isInteger(m.size) || !/^[0-9a-f]{64}$/.test(m.sha256)) return false;
    const raw = unb64(publicKey);
    if (raw.length !== 32) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
    return crypto.verify(null, message(m, art), key, unb64(m.sig));
  } catch (e) { return false; }
}

module.exports = { privateKeyFrom, publicKeyOf, sign, verify, SEITEN };
