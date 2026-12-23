'use strict';
// Schlüsselpaare (X25519) der Nutzer und des Notfall-Passworts.
//
// Jeder Nutzer hat ein eigenes Schlüsselpaar. Der private Teil liegt nur eingepackt mit seinem Passwort
// (scrypt + AES-256-GCM) im Login-Speicher. Der Datenschlüssel eines PCs wird für die öffentlichen
// Schlüssel der Nutzer "versiegelt": öffnen kann ihn nur, wer den privaten Teil auspacken kann,
// also das Passwort kennt. Das gilt auf jedem PC, auch nach einer Passwort-Änderung an einem anderen PC.
const crypto = require('crypto');
const { seal, open, scrypt, hkdf, b64, unb64 } = require('./vault');

const KDF = { N: 1 << 17, r: 8, p: 1 };
const RECOVERY_KDF = { N: 1 << 18, r: 8, p: 1 };
const RECOVERY_SALT = Buffer.from('transoil-notfall-v1', 'utf8');
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');

const privKey = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: 'der', type: 'pkcs8' });
const pubKey = (raw) => {
  if (raw.length !== 32) throw new Error('Öffentlicher Schlüssel ist ungültig.');
  return crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
};
/** Öffentlicher Schlüssel (Base64) zu einem privaten (32 Byte). */
const publicOf = (priv) => b64(crypto.createPublicKey(privKey(priv)).export({ format: 'der', type: 'spki' }).subarray(-32));

function newPrivate() {
  return Buffer.from(crypto.generateKeyPairSync('x25519').privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32));
}

/** Versiegelt Daten für einen öffentlichen Schlüssel (Base64). */
function sealTo(pub, plain, info) {
  const eph = newPrivate();
  const epk = publicOf(eph);
  const shared = crypto.diffieHellman({ privateKey: privKey(eph), publicKey: pubKey(unb64(pub)) });
  const key = hkdf(shared, Buffer.concat([unb64(epk), unb64(pub)]), info);
  return { pub, epk, box: seal(key, plain, info) };
}

/** Öffnet versiegelte Daten; wirft, wenn der private Schlüssel nicht passt. */
function openSealed(priv, sealed, info) {
  const shared = crypto.diffieHellman({ privateKey: privKey(priv), publicKey: pubKey(unb64(sealed.epk)) });
  return open(hkdf(shared, Buffer.concat([unb64(sealed.epk), unb64(sealed.pub)]), info), sealed.box, info);
}

/** Packt Daten mit einem Passwort ein. */
async function wrapSecret(secret, plain, info) {
  const salt = crypto.randomBytes(16);
  return { salt: b64(salt), kdf: { alg: 'scrypt', ...KDF }, box: seal(await scrypt(secret, salt, KDF), plain, info) };
}
/** scrypt-Werte aus einer Datei nur in vernünftigen Grenzen annehmen. */
function safeKdf(k) {
  const ok = k && Number.isInteger(k.N) && k.N >= 1 << 14 && k.N <= 1 << 18 && (k.N & (k.N - 1)) === 0 && k.r === 8 && k.p === 1;
  if (!ok) throw new Error('Unbekannte Schlüsselableitung.');
  return k;
}
async function unwrapSecret(secret, slot, info) {
  return open(await scrypt(secret, unb64(slot.salt), safeKdf(slot.kdf)), slot.box, info);
}

/** Privater Schlüssel zum Notfall-Passwort. */
const recoveryPrivate = (secret) => scrypt(String(secret || ''), RECOVERY_SALT, RECOVERY_KDF);

module.exports = { newPrivate, publicOf, sealTo, openSealed, wrapSecret, unwrapSecret, safeKdf, recoveryPrivate };
