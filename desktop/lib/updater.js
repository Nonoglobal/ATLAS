'use strict';
// Programm-Updates: neue Versionen liegen im privaten Speicher-Repo (nur mit dem eingebauten Zugang
// sichtbar). Neben jeder TransOil-Setup-x.y.z.exe liegt TransOil-Setup-x.y.z.exe.sig mit Version, Größe,
// Prüfsumme und digitaler Unterschrift. Ohne gültige Unterschrift wird nichts angeboten oder installiert.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { verify } = require('./signing');

const NAME = 'TransOil-Setup';
const assetRe = (name) => new RegExp('^' + name + '-(\\d+)\\.(\\d+)\\.(\\d+)\\.exe$');
const RUN_DIR = 'laden-'; // jeder Download bekommt einen eigenen Unterordner laden-xxxxxx
// Windows meldet so, dass gerade ein anderes Programm (z. B. der Virenscanner) die Datei festhält
const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);

class UpdateError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersions(a, b) {
  const x = parseVersion(a) || [0, 0, 0];
  const y = parseVersion(b) || [0, 0, 0];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Umbenennen mit Geduld: Virenscanner halten eine frisch geladene Setup-Datei oft einige Sekunden fest */
async function moveFile(from, to, waits) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) {
      if (!LOCKED.has(e.code)) throw e;
      if (i >= waits.length) break;
    }
    await new Promise((r) => setTimeout(r, waits[i]));
  }
  // Umbenennen bleibt gesperrt, Lesen geht meist trotzdem: dann eben kopieren
  try { fs.copyFileSync(from, to); } catch (e) {
    if (!LOCKED.has(e.code)) throw e;
    throw new UpdateError('Windows oder der Virenscanner hält die Update-Datei fest. Bitte den PC neu starten und nochmal versuchen.', 'locked');
  }
}

class Updater {
  /**
   * @param {object} o
   * @param {string} o.owner, o.repo, o.token, o.apiBase
   * @param {string[]} o.channels  Release-Tags, in denen gesucht wird
   * @param {string} o.current     installierte Version
   * @param {string} o.dir         Ordner für den Download
   * @param {string} o.publicKey   öffentlicher Schlüssel für die Unterschrift
   * @param {Function} o.fetch
   * @param {string} [o.name]        Anfang des Dateinamens (Terminal Dev: TransOil-Terminal-Dev-Setup)
   * @param {number[]} [o.renameWaits]  Pausen (ms) zwischen den Versuchen beim Umbenennen
   * @param {Function} [o.locate]  (url, headers) => Ziel einer Weiterleitung oder null
   */
  constructor(o) {
    Object.assign(this, { apiBase: 'https://api.github.com', renameWaits: [250, 500, 1000, 2000, 3000, 4000, 5000] }, o);
    this.re = assetRe(o.name || NAME);
    this.channels = [...new Set((o.channels || []).filter(Boolean))];
  }

  configured() { return !!(this.token && this.owner && this.repo && this.publicKey && this.channels.length); }

  headers(extra) {
    return { Authorization: 'Bearer ' + this.token, 'X-GitHub-Api-Version': '2022-11-28', ...extra };
  }

  repoUrl(p) {
    return this.apiBase + '/repos/' + encodeURIComponent(this.owner) + '/' + encodeURIComponent(this.repo) + p;
  }

  async api(p) {
    let res;
    try {
      res = await this.fetch(this.repoUrl(p), { headers: this.headers({ Accept: 'application/vnd.github+json' }) });
    } catch (e) {
      throw new UpdateError('Keine Verbindung zum Update-Server. Bitte Internetverbindung prüfen.', 'offline');
    }
    if (res.status === 401 || res.status === 403) throw new UpdateError('Zugriff auf die Updates verweigert.', 'auth');
    if (!res.ok) throw new UpdateError('Update-Server antwortet nicht richtig (Fehler ' + res.status + ').', 'http');
    return res.json();
  }

  /** Alle Releases im Speicher */
  async liste() {
    if (!this.configured()) throw new UpdateError('Updates sind in dieser Version nicht eingerichtet.', 'config');
    const l = await this.api('/releases?per_page=50');
    return Array.isArray(l) ? l : [];
  }

  /** Sucht die neueste Version. Ergebnis: { current, latest|null } */
  async check(schon) {
    const list = schon || await this.liste();
    const found = [];
    for (const rel of list) {
      if (!rel || !this.channels.includes(rel.tag_name)) continue;
      const assets = (rel.assets || []).filter((a) => a && a.state !== 'starter' && a.size > 0);
      for (const a of assets) {
        const m = this.re.exec(a.name);
        const sig = assets.find((x) => x.name === a.name + '.sig');
        if (!m || !sig || sig.size > 4096) continue;
        const version = m[1] + '.' + m[2] + '.' + m[3];
        if (compareVersions(version, this.current) > 0) {
          found.push({ version, id: a.id, sigId: sig.id, name: a.name, size: a.size, date: a.updated_at || a.created_at || null });
        }
      }
    }
    found.sort((x, y) => compareVersions(y.version, x.version));
    // Die neueste Version mit gültiger Unterschrift; gefälschte oder kaputte Einträge überspringen
    for (const f of found.slice(0, 5)) {
      let s = null;
      try { s = JSON.parse(await (await this.asset(f.sigId)).text()); } catch (e) { if (e.code === 'offline') throw e; }
      if (s && s.version === f.version && s.size === f.size && verify(this.publicKey, s)) return { current: this.current, latest: { ...f, sha256: s.sha256 } };
    }
    return { current: this.current, latest: null };
  }

  /** Holt eine Datei aus einem Release. GitHub leitet zum Download-Server weiter; der bekommt den Zugang nicht mit. */
  async asset(id) {
    const url = this.repoUrl('/releases/assets/' + id);
    const hdrs = this.headers({ Accept: 'application/octet-stream' });
    let res;
    try {
      const loc = this.locate ? await this.locate(url, hdrs) : null;
      res = loc ? await this.fetch(loc, { redirect: 'follow' }) : await this.fetch(url, { headers: hdrs, redirect: 'follow' });
    } catch (e) {
      throw new UpdateError('Download fehlgeschlagen. Bitte Internetverbindung prüfen.', 'offline');
    }
    if (!res.ok) throw new UpdateError('Download fehlgeschlagen (Fehler ' + res.status + ').', 'http');
    return res;
  }

  /** Lädt die Setup-Datei, prüft Größe und Prüfsumme. onProgress(bytes, total) */
  async download(info, onProgress) {
    if (!info || !this.re.test(info.name) || !Number.isFinite(info.id) || !/^[0-9a-f]{64}$/.test(info.sha256)) throw new UpdateError('Ungültiges Update.', 'input');
    fs.mkdirSync(this.dir, { recursive: true });
    // Eigener Ordner je Versuch: eine noch gesperrte Datei von vorher kann so nicht im Weg sein
    const run = fs.mkdtempSync(path.join(this.dir, RUN_DIR));
    try {
      return await this.fetchTo(path.join(run, info.name), info, onProgress);
    } catch (e) {
      try { fs.rmSync(run, { recursive: true, force: true }); } catch (x) { /* gesperrt: räumt der nächste Start weg */ }
      throw e;
    }
  }

  async fetchTo(target, info, onProgress) {
    const part = target + '.teil';
    const res = await this.asset(info.id);
    if (!res.body) throw new UpdateError('Download fehlgeschlagen.', 'http');

    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(part, 'w');
    let got = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        fs.writeSync(fd, buf);
        hash.update(buf);
        got += buf.length;
        if (onProgress) onProgress(got, info.size);
      }
    } catch (e) {
      throw new UpdateError('Download abgebrochen. Bitte nochmal versuchen.', 'offline');
    } finally {
      fs.closeSync(fd);
    }
    const sum = hash.digest('hex');
    if (got !== info.size || sum !== info.sha256) throw new UpdateError('Die heruntergeladene Datei ist beschädigt. Bitte nochmal versuchen.', 'data');
    await moveFile(part, target, this.renameWaits);
    return target;
  }

  /** Alte Downloads wegräumen */
  cleanup() {
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (!this.re.test(f) && !f.endsWith('.teil') && !f.startsWith(RUN_DIR)) continue;
        try { fs.rmSync(path.join(this.dir, f), { recursive: true, force: true }); } catch (e) { /* noch gesperrt: beim nächsten Start */ }
      }
    } catch (e) { /* Ordner gibt es nicht */ }
  }
}

module.exports = { Updater, UpdateError, compareVersions, parseVersion };
