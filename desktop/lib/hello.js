'use strict';
// Windows Hello (Fingerabdruck, Gesichtserkennung, Windows-PIN) als zusätzliche Anmeldung.
//
// Windows Hello erzeugt ein Schlüsselpaar, dessen privater Schlüssel im Sicherheitschip (TPM)
// des Geräts bleibt und nur nach Fingerabdruck/Gesicht/PIN benutzt werden kann.
// Modus "sig": Eine RSA-Signatur (PKCS#1 v1.5) über eine feste Zufalls-Challenge ist immer gleich.
//   Aus dieser Signatur wird ein Schlüssel abgeleitet, der den Datenschlüssel einpackt.
//   Ohne Windows Hello auf genau diesem Gerät lässt sich der Datenschlüssel so nicht auspacken.
// Modus "dpapi" (Rückfall, falls die Signatur nicht deterministisch ist): Windows Hello prüft die
//   Person per Challenge-Response, der Datenschlüssel liegt mit Windows-DPAPI (safeStorage)
//   an das Windows-Benutzerkonto gebunden verschlüsselt.

const crypto = require('crypto');
const { b64, unb64 } = require('./vault');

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

function accountId(vaultId) { return 'TransOil-Desktop-' + vaultId; }

function publicKey(der) {
  return crypto.createPublicKey({ key: der, format: 'der', type: 'pkcs1' });
}

function verifyPkcs1(pub, data, sig) {
  try {
    return crypto.verify('sha256', data, { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, sig);
  } catch (e) { return false; }
}

/**
 * Windows Hello einrichten. Zeigt einmal den Windows-Hello-Dialog.
 * @param vault  entsperrter Vault
 * @param safeStorage  Electron safeStorage (für den Rückfall-Modus)
 */
async function enroll(vault, safeStorage) {
  const m = lib();
  if (!m || !available()) throw new Error('Windows Hello ist auf diesem Gerät nicht eingerichtet.');
  const id = accountId(vault.account.id);
  const p = new m.Passport(id);
  await p.createAccount(m.KeyCreationOption.ReplaceExisting);
  const pubDer = await p.getPublicKey(m.PublicKeyEncoding.Pkcs1RsaPublicKey);
  const challenge = crypto.randomBytes(32);
  const sig = await p.sign(challenge); // Windows-Hello-Dialog
  const pub = publicKey(pubDer);
  const salt = crypto.randomBytes(16);
  if (verifyPkcs1(pub, challenge, sig)) {
    vault.setHelloSlot({
      mode: 'sig', accountId: id, pub: b64(pubDer), challenge: b64(challenge),
      salt: b64(salt), box: vault.wrapForHello(sig, salt),
    });
  } else {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows Hello konnte nicht eingerichtet werden.');
    }
    vault.setHelloSlot({
      mode: 'dpapi', accountId: id, pub: b64(pubDer),
      dpapi: b64(safeStorage.encryptString(vault.rawKey().toString('base64'))),
    });
  }
}

/** Mit Windows Hello entsperren. Zeigt den Windows-Hello-Dialog. */
async function unlock(vault, safeStorage) {
  const m = lib();
  const h = vault.helloInfo();
  if (!h) throw new Error('Windows Hello ist nicht eingerichtet.');
  if (!m || !available()) throw new Error('Windows Hello ist gerade nicht verfügbar. Bitte mit Passwort anmelden.');
  const p = new m.Passport(h.accountId);
  if (!p.accountExists) throw new Error('Windows Hello wurde zurückgesetzt. Bitte mit Passwort anmelden und neu einrichten.');
  if (h.mode === 'sig') {
    const sig = await p.sign(unb64(h.challenge));
    try { vault.unlockWithHelloMaterial(sig); } catch (e) {
      throw new Error('Windows Hello hat nicht gepasst. Bitte mit Passwort anmelden.');
    }
    return;
  }
  const challenge = crypto.randomBytes(32);
  const sig = await p.sign(challenge);
  if (!verifyPkcs1(publicKey(unb64(h.pub)), challenge, sig)) throw new Error('Windows Hello hat nicht gepasst.');
  const raw = Buffer.from(safeStorage.decryptString(unb64(h.dpapi)), 'base64');
  vault.unlockWithRawKey(raw);
}

async function disable(vault) {
  const h = vault.helloInfo();
  vault.setHelloSlot(null);
  const m = lib();
  if (h && m) {
    try { const p = new m.Passport(h.accountId); if (p.accountExists) await p.deleteAccount(); } catch (e) { /* egal */ }
  }
}

function friendlyError(e) {
  const msg = String((e && e.message) || e || '');
  if (/cancel/i.test(msg)) return 'Windows Hello wurde abgebrochen.';
  return msg || 'Windows Hello hat nicht funktioniert.';
}

module.exports = { available, enroll, unlock, disable, friendlyError };
