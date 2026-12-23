'use strict';
// Windows Hello (Fingerabdruck, Gesichtserkennung, Windows-PIN) als schnelle Anmeldung an diesem PC.
// Windows Hello erzeugt ein Schlüsselpaar, dessen privater Schlüssel im Sicherheitschip (TPM) bleibt
// und nur nach Fingerabdruck/Gesicht/PIN benutzt werden kann. Windows Hello unterschreibt immer dieselbe
// gespeicherte Aufgabe (RSA PKCS#1 v1.5: gleiche Aufgabe = gleiche Unterschrift). Aus der Unterschrift entsteht
// der Schlüssel, der den privaten Nutzer-Schlüssel auspackt. Ohne Windows Hello auf genau diesem Gerät geht
// also nichts auf; es ist nicht nur eine Ja/Nein-Prüfung.

const crypto = require('crypto');
const { seal, open, hkdf, b64, unb64 } = require('./vault');

const INFO = 'transoil:hello2';

let mod = null;
let loadError = null;
function lib() {
  if (mod || loadError) return mod;
  if (process.platform !== 'win32') { loadError = new Error('Nur unter Windows verfügbar.'); return null; }
  try { mod = require('passport-desktop'); } catch (e) { loadError = e; }
  return mod;
}

function available() {
  const m = lib();
  if (!m) return false;
  try { return !!m.Passport.available(); } catch (e) { return false; }
}

function isPkcs1(pubDer, data, sig) {
  try {
    const key = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'pkcs1' });
    return crypto.verify('sha256', data, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, sig);
  } catch (e) { return false; }
}

/** Richtet Windows Hello ein (ein Dialog) und packt damit den privaten Schlüssel ein. */
async function enroll(accountId, priv) {
  const m = lib();
  if (!m || !available()) throw new Error('Windows Hello ist auf diesem Gerät nicht eingerichtet.');
  const p = new m.Passport(accountId);
  await p.createAccount(m.KeyCreationOption.ReplaceExisting);
  const pub = await p.getPublicKey(m.PublicKeyEncoding.Pkcs1RsaPublicKey);
  const challenge = crypto.randomBytes(32);
  const sig = await p.sign(challenge);
  // Nur PKCS#1 v1.5 ist immer gleich; mit einer anderen Unterschrift ließe sich später nichts auspacken.
  if (!isPkcs1(pub, challenge, sig)) throw new Error('Windows Hello auf diesem Gerät eignet sich nicht. Bitte weiter mit Passwort anmelden.');
  const salt = crypto.randomBytes(16);
  return { accountId, challenge: b64(challenge), salt: b64(salt), box: seal(hkdf(sig, salt, INFO), priv, INFO) };
}

/** Fragt Windows Hello ab (ein Dialog) und gibt den privaten Schlüssel zurück. */
async function unlock(slot) {
  const m = lib();
  if (!m || !available()) throw new Error('Windows Hello ist gerade nicht verfügbar. Bitte mit Passwort anmelden.');
  const p = new m.Passport(slot.accountId);
  if (!p.accountExists) throw new Error('Windows Hello wurde zurückgesetzt. Bitte mit Passwort anmelden und neu einrichten.');
  const sig = await p.sign(unb64(slot.challenge));
  try { return open(hkdf(sig, unb64(slot.salt), INFO), slot.box, INFO); } catch (e) {
    throw new Error('Windows Hello hat nicht gepasst. Bitte mit Passwort anmelden.');
  }
}

async function remove(accountId) {
  const m = lib();
  if (!m) return;
  try { const p = new m.Passport(accountId); if (p.accountExists) await p.deleteAccount(); } catch (e) { /* egal */ }
}

function friendlyError(e) {
  const msg = String((e && e.message) || e || '');
  if (/cancel/i.test(msg)) return 'Windows Hello wurde abgebrochen.';
  return msg || 'Windows Hello hat nicht funktioniert.';
}

module.exports = { available, enroll, unlock, remove, friendlyError };
