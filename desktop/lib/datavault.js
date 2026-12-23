'use strict';
// Verschlüsselte Programmdaten auf diesem PC (z. B. Heizöl-Lager-Buchungen).
//
//  - daten2.enc: alle Daten, AES-256-GCM mit einem zufälligen Datenschlüssel.
//  - schluessel2.dpapi: der Schlüsselbund. Darin liegt der Datenschlüssel NUR versiegelt: einmal für
//    jeden TransOil-Nutzer (öffnet sich mit dessen Passwort oder Windows Hello, siehe keys.js) und einmal
//    für das Notfall-Passwort. Der ganze Schlüsselbund ist zusätzlich mit Windows-DPAPI an das
//    Windows-Benutzerkonto gebunden. Ein Angreifer bräuchte also das Windows-Konto UND ein Passwort.
//
// Bis Version 2.1 lag der Datenschlüssel direkt in schluessel.dpapi (nur Windows-Konto, ohne Passwort).
// Beim ersten Anmelden wird umgestellt: neuer Datenschlüssel, neue Dateien, Kontrolle durch Zurücklesen.
// Die alten Dateien verschwinden erst, wenn sich die neuen bei einer späteren Anmeldung öffnen ließen.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { seal, open, writeAtomic } = require('./vault');
const { sealTo, openSealed, publicOf } = require('./keys');

const AAD = 'transoil:daten2';
const INFO = 'transoil:datenschluessel';

class VaultError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// Windows: Virenscanner/Indexer halten neue Dateien manchmal kurz offen. Dann ein paar Mal neu versuchen.
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function writeRetry(file, data) {
  let last;
  for (let i = 0; i < 8; i++) {
    try { writeAtomic(file, data); return; } catch (e) {
      last = e;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) break;
      sleepSync(60 * (i + 1));
    }
  }
  // letzter Versuch: direkt in die Datei schreiben
  try { fs.writeFileSync(file, data); return; } catch (e) { /* unten melden */ }
  throw last;
}

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

class DataVault {
  /**
   * @param {string} dir
   * @param {{encrypt(buf: Buffer): Buffer, decrypt(buf: Buffer): Buffer}} keyGuard
   */
  constructor(dir, keyGuard) {
    this.dir = dir;
    this.keyGuard = keyGuard;
    this.ringFile = path.join(dir, 'schluessel2.dpapi');
    this.dataFile = path.join(dir, 'daten2.enc');
    this.oldKeyFile = path.join(dir, 'schluessel.dpapi');
    this.oldDataFile = path.join(dir, 'daten.enc');
    this.ring = null;
    this.dek = null;
    this.data = null;   // Daten der Seiten (wie localStorage)
    this.intern = null; // Einstellungen des Programms, für die Seiten nicht sichtbar (z. B. Sicherung)
    this.saveTimer = null;
    this.onError = null; // wird aufgerufen, wenn Speichern scheitert
  }

  isOpen() { return !!this.dek; }

  // ---------- Schlüsselbund ----------
  /** Liest den Schlüsselbund (auch vor der Anmeldung möglich; enthält nur Versiegeltes). */
  readRing() {
    if (this.ring) return this.ring;
    if (!fs.existsSync(this.ringFile) && !fs.existsSync(this.ringFile + '.bak')) return null;
    let last;
    for (const f of [this.ringFile, this.ringFile + '.bak']) {
      try {
        const r = JSON.parse(this.keyGuard.decrypt(fs.readFileSync(f)).toString('utf8'));
        if (!isObj(r) || r.v !== 2 || !isObj(r.slots)) throw new Error('Format');
        this.ring = { cache: {}, hello: null, recovery: null, ...r };
        return this.ring;
      } catch (e) { last = e; }
    }
    throw new VaultError('Der Schlüsselbund auf diesem PC ist nicht lesbar (' + last.message + ').', 'broken');
  }

  saveRing() {
    // Die .bak-Datei nur mit einem lesbaren Stand überschreiben
    if (fs.existsSync(this.ringFile)) {
      try {
        const cur = fs.readFileSync(this.ringFile);
        JSON.parse(this.keyGuard.decrypt(cur).toString('utf8'));
        writeRetry(this.ringFile + '.bak', cur);
      } catch (e) { /* beschädigt: alte .bak behalten */ }
    }
    writeRetry(this.ringFile, this.keyGuard.encrypt(Buffer.from(JSON.stringify(this.ring), 'utf8')));
  }

  /** Datenschlüssel mit dem Nutzer- oder Notfall-Schlüssel auspacken. */
  unseal(ring, creds) {
    const slot = creds.key && Object.prototype.hasOwnProperty.call(ring.slots, creds.key) ? ring.slots[creds.key] : null;
    for (const [priv, s] of [[creds.priv, slot], [creds.recPriv, ring.recovery]]) {
      if (!priv || !s || s.pub !== publicOf(priv)) continue;
      try { return openSealed(priv, s, INFO); } catch (e) { /* nächster */ }
    }
    throw new VaultError('Dieser Login ist an diesem PC noch nicht freigeschaltet.', 'no-access');
  }

  /**
   * Öffnet die Daten.
   * @param {{key?: string, priv?: Buffer, recPriv?: Buffer}} creds
   * @param {{users: {key,pub}[], userKeys: string[], recoveryPub: string}|null} access  null = ohne Internet
   */
  open(creds, access) {
    fs.mkdirSync(this.dir, { recursive: true });
    const ring = this.readRing();
    if (ring) {
      const dek = this.unseal(ring, creds);
      const doc = this.readData(dek);
      this.dek = dek;
      this.setDoc(doc);
      this.syncAccess(access);
      this.removeOld();
      return;
    }
    if (fs.existsSync(this.dataFile) && !fs.existsSync(this.oldKeyFile)) {
      throw new VaultError('Der Schlüsselbund auf diesem PC fehlt.', 'broken');
    }
    if (!access || !access.users.length) throw new VaultError('Für die erste Anmeldung an diesem PC ist Internet nötig.', 'offline');
    const old = this.readOld();
    // Erst die Daten schreiben und zurücklesen, dann der Schlüsselbund: bricht etwas ab, gelten die alten Dateien.
    const dek = crypto.randomBytes(32);
    const doc = { data: old || {}, intern: {} };
    this.writeData(dek, doc);
    if (JSON.stringify(this.readData(dek)) !== JSON.stringify(doc)) throw new VaultError('Die Daten konnten nicht umgestellt werden.', 'write');
    this.dek = dek;
    this.ring = { v: 2, slots: {}, recovery: null, hello: null, cache: {} };
    try {
      this.syncAccess(access);
      if (!this.unseal(this.ring, creds).equals(dek)) throw new Error('Kontrolle fehlgeschlagen');
    } catch (e) {
      // Ohne passenden Schlüssel nichts zurücklassen
      this.dek = null; this.ring = null;
      for (const f of [this.ringFile, this.ringFile + '.bak']) { try { fs.unlinkSync(f); } catch (x) { /* gibt es nicht */ } }
      throw e;
    }
    this.setDoc(doc);
  }

  setDoc(doc) { this.data = isObj(doc.data) ? doc.data : {}; this.intern = isObj(doc.intern) ? doc.intern : {}; }

  /** Versiegelt den Datenschlüssel für alle aktuellen Nutzer und das Notfall-Passwort. */
  syncAccess(access) {
    if (!this.dek || !access || !access.users || !access.users.length) return;
    const r = this.ring;
    let changed = false;
    const allowed = new Set(access.userKeys);
    for (const k of Object.keys(r.slots)) if (!allowed.has(k)) { delete r.slots[k]; delete r.cache[k]; changed = true; }
    if (r.hello && !allowed.has(r.hello.userKey)) { r.hello = null; changed = true; }
    for (const u of access.users) {
      if (r.slots[u.key] && r.slots[u.key].pub === u.pub) continue;
      r.slots[u.key] = sealTo(u.pub, this.dek, INFO);
      changed = true;
    }
    if (access.recoveryPub && (!r.recovery || r.recovery.pub !== access.recoveryPub)) {
      r.recovery = sealTo(access.recoveryPub, this.dek, INFO);
      changed = true;
    }
    if (changed) this.saveRing();
  }

  /** Eintrag für die Anmeldung ohne Internet merken. */
  remember(record) {
    if (!this.ring) return;
    this.ring.cache[record.key] = { at: Date.now(), record };
    this.saveRing();
  }
  remembered(key) {
    const r = this.readRing();
    return r && Object.prototype.hasOwnProperty.call(r.cache, key) ? r.cache[key] : null;
  }

  setHello(hello) { this.ring.hello = hello; this.saveRing(); }
  hello() { try { const r = this.readRing(); return r ? r.hello : null; } catch (e) { return null; } }

  // ---------- Dateien ----------
  readData(dek) {
    const read = (f) => JSON.parse(open(dek, JSON.parse(fs.readFileSync(f, 'utf8')).box, AAD).toString('utf8'));
    try { return read(this.dataFile); } catch (e) {
      try { return read(this.dataFile + '.bak'); } catch (e2) { throw new VaultError('Die Datendatei auf diesem PC ist beschädigt.', 'broken'); }
    }
  }

  writeData(dek, doc) {
    writeRetry(this.dataFile, JSON.stringify({ v: 2, box: seal(dek, Buffer.from(JSON.stringify(doc), 'utf8'), AAD) }));
  }

  /** Daten aus Version 2.0/2.1 (Schlüssel nur an das Windows-Konto gebunden) oder null. */
  readOld() {
    if (!fs.existsSync(this.oldDataFile) && !fs.existsSync(this.oldDataFile + '.bak')) return null;
    let dek;
    try { dek = this.keyGuard.decrypt(fs.readFileSync(this.oldKeyFile)); } catch (e) {
      throw new VaultError('Der Datenschlüssel auf diesem PC ist nicht lesbar.', 'broken');
    }
    for (const f of [this.oldDataFile, this.oldDataFile + '.bak']) {
      try {
        const d = JSON.parse(open(dek, JSON.parse(fs.readFileSync(f, 'utf8')).box, 'transoil:daten').toString('utf8'));
        if (isObj(d)) return d;
      } catch (e) { /* .bak versuchen */ }
    }
    throw new VaultError('Die Datendatei auf diesem PC ist beschädigt.', 'broken');
  }

  removeOld() {
    for (const f of [this.oldKeyFile, this.oldDataFile, this.oldDataFile + '.bak']) {
      try { fs.unlinkSync(f); } catch (e) { /* gibt es nicht mehr */ }
    }
  }

  /** Nicht lesbaren Bestand zur Seite legen (nicht löschen), damit eine Sicherung eingespielt werden kann. */
  setAside() {
    this.lock();
    const target = this.dir + '-defekt-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    fs.renameSync(this.dir, target);
    this.ring = null;
    return target;
  }

  lock() {
    this.flush();
    if (this.dek) this.dek.fill(0);
    this.dek = null;
    this.data = null;
    this.intern = null;
    this.ring = null;
  }

  // ---------- Daten ----------
  getAll() { return this.data ? { ...this.data } : {}; }

  /** Übernimmt Daten (z. B. aus der Vorversion). Vorhandene Schlüssel bleiben. */
  importAll(obj) {
    if (!this.data) return;
    for (const [k, v] of Object.entries(obj || {})) if (!(k in this.data)) this.data[k] = String(v);
    this.flush();
  }

  /** Ersetzt alle Daten durch eine Sicherung. */
  replaceAll(obj) {
    if (!this.data) throw new Error('Gesperrt.');
    this.data = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, String(v)]));
    this.flush();
  }

  setIntern(key, value) {
    if (!this.intern) throw new Error('Gesperrt.');
    this.intern[key] = value;
    this.flush();
  }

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
    this.saveTimer = setTimeout(() => {
      try { this.flush(); } catch (e) { if (this.onError) this.onError(e); }
    }, 250);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.dek || !this.data) return;
    if (fs.existsSync(this.dataFile)) {
      try { fs.copyFileSync(this.dataFile, this.dataFile + '.bak'); } catch (e) { /* egal */ }
    }
    this.writeData(this.dek, { data: this.data, intern: this.intern });
  }
}

module.exports = { DataVault, VaultError, writeRetry };
