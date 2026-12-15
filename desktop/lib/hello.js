'use strict';
// Windows Hello (Fingerabdruck, Gesichtserkennung, Windows-PIN) als schnelle Anmeldung an diesem PC.
// Windows Hello erzeugt ein Schlüsselpaar, dessen privater Schlüssel im Sicherheitschip (TPM) bleibt
// und nur nach Fingerabdruck/Gesicht/PIN benutzt werden kann. Beim Anmelden unterschreibt Windows Hello
// eine zufällige Aufgabe, das Programm prüft die Unterschrift mit dem gespeicherten öffentlichen Schlüssel.

const crypto = require('crypto');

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

function verifySig(pubDer, data, sig) {
  try {
    const key = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'pkcs1' });
    return crypto.verify('sha256', data, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, sig) ||
      crypto.verify('sha256', data, { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING }, sig);
  } catch (e) { return false; }
}

/** Richtet Windows Hello ein (ein Dialog). Gibt den öffentlichen Schlüssel zurück. */
async function enroll(accountId) {
  const m = lib();
  if (!m || !available()) throw new Error('Windows Hello ist auf diesem Gerät nicht eingerichtet.');
  const p = new m.Passport(accountId);
  await p.createAccount(m.KeyCreationOption.ReplaceExisting);
  const pub = await p.getPublicKey(m.PublicKeyEncoding.Pkcs1RsaPublicKey);
  const challenge = crypto.randomBytes(32);
  const sig = await p.sign(challenge);
  if (!verifySig(pub, challenge, sig)) throw new Error('Windows Hello konnte nicht eingerichtet werden.');
  return pub;
}

/** Prüft die Person mit Windows Hello (ein Dialog). */
async function verify(accountId, pub) {
  const m = lib();
  if (!m || !available()) throw new Error('Windows Hello ist gerade nicht verfügbar. Bitte mit Passwort anmelden.');
  const p = new m.Passport(accountId);
  if (!p.accountExists) throw new Error('Windows Hello wurde zurückgesetzt. Bitte mit Passwort anmelden und neu einrichten.');
  const challenge = crypto.randomBytes(32);
  const sig = await p.sign(challenge);
  if (!verifySig(pub, challenge, sig)) throw new Error('Windows Hello hat nicht gepasst.');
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

module.exports = { available, enroll, verify, remove, friendlyError };
