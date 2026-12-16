'use strict';
// Verschlüsselter Tresor für das TransOil-Desktopprogramm.
//
// Aufbau:
//  - Ein zufälliger 256-Bit-Datenschlüssel (DEK) verschlüsselt alle Daten (AES-256-GCM).
//  - Der DEK wird mehrfach "eingepackt" (key wrapping), jeweils mit AES-256-GCM:
//      * mit einem Schlüssel aus dem Login-Passwort (scrypt)
//      * für den Notfall-Zugang: entweder mit einem Wiederherstellungscode (scrypt) oder – beim festen
//        Notfall-Passwort – mit einem öffentlichen X25519-Schlüssel. Das Notfall-Passwort selbst steht
//        nirgends im Programm; nur wer es eintippt, kann den Datenschlüssel auspacken.
//      * optional mit einem Schlüssel aus einer Windows-Hello-Signatur (siehe hello.js)
//  - Auf der Festplatte liegen nur konto.json (eingepackte Schlüssel, keine Passwörter)
//    und daten.enc (verschlüsselte Daten).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCRYPT = { N: 1 << 17, r: 8, p: 1 };
const SCRYPT_MAXMEM = 512 * 1024 * 1024;
// Festes Notfall-Passwort: daraus wird (mit festem Salz) ein X25519-Schlüsselpaar abgeleitet.
const FALLBACK_KDF = { N: 1 << 18, r: 8, p: 1 };
const FALLBACK_SALT = Buffer.from('transoil-notfall-v1', 'utf8');
const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ohne 0/O/1/I

const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => Buffer.from(String(s || ''), 'base64');

function scrypt(secret, salt, params = SCRYPT) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(Buffer.from(String(secret).normalize('NFC'), 'utf8'), salt, 32,
      { N: params.N, r: params.r, p: params.p, maxmem: SCRYPT_MAXMEM },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function seal(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return { iv: b64(iv), tag: b64(c.getAuthTag()), ct: b64(ct) };
}

function open(key, box, aad) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, unb64(box.iv));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(unb64(box.tag));
  return Buffer.concat([d.update(unb64(box.ct)), d.final()]);
}

function hkdf(ikm, salt, info) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info, 'utf8'), 32));
}

function x25519Priv(raw) {
  return crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, raw]), format: 'der', type: 'pkcs8' });
}
function x25519Pub(raw) {
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_X25519, raw]), format: 'der', type: 'spki' });
}
function rawPub(key) {
  const pub = key.type === 'public' ? key : crypto.createPublicKey(key);
  return pub.export({ format: 'der', type: 'spki' }).subarray(-32);
}
/** Öffentlicher Schlüssel (Base64) für ein festes Notfall-Passwort – für config.js. */
async function fallbackPublicKey(secret) {
  const raw = await scrypt(String(secret), FALLBACK_SALT, FALLBACK_KDF);
  return b64(rawPub(x25519Priv(raw)));
}

function newRecoveryCode() {
  const bytes = crypto.randomBytes(20);
  let s = '';
  for (let i = 0; i < 20; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return s.match(/.{5}/g).join('-');
}

function normalizeCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

class Vault {
  /**
   * @param {string} dir  Ordner für konto.json und daten.enc
   * @param {{recovery: {type: 'code'|'fixed', secret?: string}}} opts
   */
  constructor(dir, opts) {
    this.dir = dir;
    this.accountFile = path.join(dir, 'konto.json');
    this.dataFile = path.join(dir, 'daten.enc');
    this.recovery = opts.recovery;
    this.account = null;
    this.dek = null;
    this.data = null; // Objekt: Schlüssel -> Text (wie localStorage)
    this.saveTimer = null;
    this.load();
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.accountFile)) {
      const a = JSON.parse(fs.readFileSync(this.accountFile, 'utf8'));
      if (!a || a.v !== 1 || !a.password) throw new Error('Kontodatei ist beschädigt.');
      this.account = a;
    }
  }

  exists() { return !!this.account; }
  isUnlocked() { return !!this.dek; }
  userName() { return this.account ? this.account.user : ''; }

  saveAccount() {
    writeAtomic(this.accountFile, JSON.stringify(this.account, null, 2));
  }

  async wrapWithSecret(secret, aad) {
    const salt = crypto.randomBytes(16);
    const key = await scrypt(secret, salt);
    return { salt: b64(salt), kdf: { alg: 'scrypt', ...SCRYPT }, box: seal(key, this.dek, aad) };
  }

  async unwrapWithSecret(slot, secret, aad) {
    const p = slot.kdf || SCRYPT;
    const key = await scrypt(secret, unb64(slot.salt), p);
    return open(key, slot.box, aad); // wirft bei falschem Geheimnis
  }

  /** Baut den Notfall-Zugang. Gibt {slot, show} zurück; show = einmal anzuzeigender Code (nur Code-Modus). */
  async makeRecoverySlot() {
    if (this.recovery.type === 'fixed') {
      // Festes Notfall-Passwort: Im Programm steht nur ein öffentlicher Schlüssel, nicht das Passwort selbst.
      const pubRaw = unb64(this.recovery.publicKey);
      if (pubRaw.length !== 32) throw new Error('Notfall-Schlüssel fehlt in config.js.');
      const eph = crypto.generateKeyPairSync('x25519');
      const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: x25519Pub(pubRaw) });
      const epk = rawPub(eph.publicKey);
      return {
        slot: { type: 'fixed', pub: b64(pubRaw), epk: b64(epk), kdf: { alg: 'scrypt', ...FALLBACK_KDF },
          box: seal(hkdf(shared, epk, 'transoil:rec'), this.dek, 'transoil:rec') },
        show: null,
      };
    }
    const code = newRecoveryCode();
    return { slot: { type: 'code', ...(await this.wrapWithSecret(normalizeCode(code), 'transoil:rec')) }, show: code };
  }

  /** Erstes Einrichten. Gibt ggf. den einmal anzuzeigenden Wiederherstellungscode zurück. */
  async create(user, password) {
    if (this.account) throw new Error('Auf diesem PC ist bereits ein Konto eingerichtet.');
    this.dek = crypto.randomBytes(32);
    this.data = {};
    const rec = await this.makeRecoverySlot();
    this.account = {
      v: 1,
      id: crypto.randomBytes(8).toString('hex'),
      user: String(user || '').trim(),
      created: new Date().toISOString(),
      password: await this.wrapWithSecret(password, 'transoil:pw'),
      recovery: rec.slot,
      hello: null,
    };
    this.saveAccount();
    this.flush();
    return { recoveryCode: rec.show };
  }

  async unlockWithPassword(password) {
    const dek = await this.unwrapWithSecret(this.account.password, password, 'transoil:pw');
    this.setUnlocked(dek);
  }

  async unlockWithRecovery(input) {
    const slot = this.account.recovery;
    let dek;
    if (slot.type === 'fixed') {
      const priv = x25519Priv(await scrypt(String(input || ''), FALLBACK_SALT, slot.kdf || FALLBACK_KDF));
      const epk = unb64(slot.epk);
      const shared = crypto.diffieHellman({ privateKey: priv, publicKey: x25519Pub(epk) });
      dek = open(hkdf(shared, epk, 'transoil:rec'), slot.box, 'transoil:rec');
    } else {
      dek = await this.unwrapWithSecret(slot, normalizeCode(input), 'transoil:rec');
    }
    this.setUnlocked(dek);
  }

  async verifyPassword(password) {
    try {
      const dek = await this.unwrapWithSecret(this.account.password, password, 'transoil:pw');
      return crypto.timingSafeEqual(dek, this.dek);
    } catch (e) { return false; }
  }

  async setPassword(password) {
    if (!this.dek) throw new Error('Gesperrt.');
    this.account.password = await this.wrapWithSecret(password, 'transoil:pw');
    this.saveAccount();
  }

  /** Neuer Wiederherstellungscode (macht den alten ungültig). Nur im Code-Modus. */
  async renewRecovery() {
    if (!this.dek) throw new Error('Gesperrt.');
    const rec = await this.makeRecoverySlot();
    this.account.recovery = rec.slot;
    this.saveAccount();
    return rec.show;
  }

  /** Stellt sicher, dass der Notfall-Zugang zur eingebauten Einstellung passt (z. B. nach Update). */
  async syncRecoveryType() {
    if (!this.dek || !this.account) return null;
    const r = this.account.recovery;
    if (r && r.type === this.recovery.type && (r.type !== 'fixed' || r.pub === this.recovery.publicKey)) return null;
    return this.renewRecovery();
  }

  // ----- Windows Hello -----
  helloInfo() { return this.account && this.account.hello ? this.account.hello : null; }

  setHelloSlot(slot) {
    this.account.hello = slot;
    this.saveAccount();
  }

  wrapForHello(material, salt) {
    return seal(hkdf(material, salt, 'transoil:hello'), this.dek, 'transoil:hello');
  }

  unlockWithHelloMaterial(material) {
    const h = this.account.hello;
    const dek = open(hkdf(material, unb64(h.salt), 'transoil:hello'), h.box, 'transoil:hello');
    this.setUnlocked(dek);
  }

  unlockWithRawKey(dek) { this.setUnlocked(Buffer.from(dek)); }
  rawKey() { return this.dek; }

  // ----- Daten -----
  setUnlocked(dek) {
    let data = {};
    const read = (file) => {
      const f = JSON.parse(fs.readFileSync(file, 'utf8'));
      return JSON.parse(open(dek, f.box, 'transoil:data:' + this.account.id).toString('utf8'));
    };
    if (fs.existsSync(this.dataFile)) {
      try { data = read(this.dataFile); } catch (e) {
        // Schlüssel stimmt (wurde schon geprüft) – Datei beschädigt: letzte Sicherung versuchen
        if (!fs.existsSync(this.dataFile + '.bak')) throw new Error('Datendatei ist beschädigt.');
        data = read(this.dataFile + '.bak');
      }
    }
    this.dek = dek;
    this.data = data && typeof data === 'object' ? data : {};
  }

  lock() {
    this.flush();
    if (this.dek) this.dek.fill(0);
    this.dek = null;
    this.data = null;
  }

  getAll() { return this.data ? { ...this.data } : {}; }

  set(key, value) {
    if (!this.data) return;
    this.data[String(key)] = String(value);
    this.scheduleSave();
  }

  remove(key) {
    if (!this.data) return;
    delete this.data[String(key)];
    this.scheduleSave();
  }

  clear() {
    if (!this.data) return;
    this.data = {};
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.dek || !this.data || !this.account) return;
    const plain = Buffer.from(JSON.stringify(this.data), 'utf8');
    const out = JSON.stringify({ v: 1, box: seal(this.dek, plain, 'transoil:data:' + this.account.id) });
    if (fs.existsSync(this.dataFile)) {
      try { fs.copyFileSync(this.dataFile, this.dataFile + '.bak'); } catch (e) { /* egal */ }
    }
    writeAtomic(this.dataFile, out);
  }
}

module.exports = { Vault, normalizeCode, newRecoveryCode, fallbackPublicKey, hkdf, b64, unb64, seal, open, scrypt, writeAtomic };
