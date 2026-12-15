'use strict';
// Verschlüsselte Programmdaten auf diesem PC (z. B. Heizöl-Lager-Buchungen).
// Ein zufälliger Datenschlüssel verschlüsselt alles mit AES-256-GCM. Der Datenschlüssel selbst ist mit
// Windows-DPAPI (Electron safeStorage) an das Windows-Benutzerkonto gebunden, damit jeder
// TransOil-Nutzer, der sich an diesem PC anmeldet, dieselben Daten sieht.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { seal, open, writeAtomic } = require('./vault');

class DataVault {
  /**
   * @param {string} dir
   * @param {{encrypt(buf: Buffer): Buffer, decrypt(buf: Buffer): Buffer}} keyGuard
   */
  constructor(dir, keyGuard) {
    this.dir = dir;
    this.keyGuard = keyGuard;
    this.keyFile = path.join(dir, 'schluessel.dpapi');
    this.dataFile = path.join(dir, 'daten.enc');
    this.dek = null;
    this.data = null;
    this.saveTimer = null;
  }

  isOpen() { return !!this.dek; }

  hasData() { return fs.existsSync(this.dataFile); }

  open() {
    fs.mkdirSync(this.dir, { recursive: true });
    let dek;
    if (fs.existsSync(this.keyFile)) {
      dek = this.keyGuard.decrypt(fs.readFileSync(this.keyFile));
      if (dek.length !== 32) throw new Error('Datenschlüssel ist beschädigt.');
    } else {
      if (fs.existsSync(this.dataFile)) throw new Error('Datenschlüssel fehlt, die Daten können nicht geöffnet werden.');
      dek = crypto.randomBytes(32);
      writeAtomic(this.keyFile, this.keyGuard.encrypt(dek));
    }
    let data = {};
    const read = (file) => JSON.parse(open(dek, JSON.parse(fs.readFileSync(file, 'utf8')).box, 'transoil:daten').toString('utf8'));
    if (fs.existsSync(this.dataFile)) {
      try { data = read(this.dataFile); } catch (e) {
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
  isEmpty() { return !this.data || Object.keys(this.data).length === 0; }

  /** Übernimmt Daten (z. B. aus der Vorversion). Vorhandene Schlüssel bleiben, wenn overwrite=false. */
  importAll(obj, overwrite = false) {
    if (!this.data) return;
    for (const [k, v] of Object.entries(obj || {})) {
      if (overwrite || !(k in this.data)) this.data[k] = String(v);
    }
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
    this.saveTimer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.dek || !this.data) return;
    const out = JSON.stringify({ v: 1, box: seal(this.dek, Buffer.from(JSON.stringify(this.data), 'utf8'), 'transoil:daten') });
    if (fs.existsSync(this.dataFile)) {
      try { fs.copyFileSync(this.dataFile, this.dataFile + '.bak'); } catch (e) { /* egal */ }
    }
    writeAtomic(this.dataFile, out);
  }
}

module.exports = { DataVault };
