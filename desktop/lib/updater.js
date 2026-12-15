'use strict';
// Programm-Updates: neue Versionen liegen als private Release-Entwürfe im Repo (nur mit dem
// eingebauten Zugang sichtbar). Das Programm sucht dort die neueste TransOil-Setup-x.y.z.exe,
// lädt sie herunter, prüft die Prüfsumme und installiert sie still über die bestehende Version.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ASSET_RE = /^TransOil-Setup-(\d+)\.(\d+)\.(\d+)\.exe$/;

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

class Updater {
  /**
   * @param {object} o
   * @param {string} o.owner, o.repo, o.token, o.apiBase
   * @param {string[]} o.channels  Release-Tags, in denen gesucht wird
   * @param {string} o.current     installierte Version
   * @param {string} o.dir         Ordner für den Download
   * @param {Function} o.fetch
   * @param {Function} [o.locate]  (url, headers) => Ziel einer Weiterleitung oder null
   */
  constructor(o) {
    Object.assign(this, { apiBase: 'https://api.github.com' }, o);
    this.channels = [...new Set((o.channels || []).filter(Boolean))];
  }

  configured() { return !!(this.token && this.owner && this.repo && this.channels.length); }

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

  /** Sucht die neueste Version. Ergebnis: { current, latest|null } */
  async check() {
    if (!this.configured()) throw new UpdateError('Updates sind in dieser Version nicht eingerichtet.', 'config');
    const list = await this.api('/releases?per_page=50');
    let best = null;
    for (const rel of Array.isArray(list) ? list : []) {
      if (!rel || !this.channels.includes(rel.tag_name)) continue;
      for (const a of rel.assets || []) {
        const m = ASSET_RE.exec(a && a.name);
        if (!m || a.state === 'starter' || !(a.size > 0)) continue;
        const version = m[1] + '.' + m[2] + '.' + m[3];
        if (!best || compareVersions(version, best.version) > 0) {
          best = {
            version, id: a.id, name: a.name, size: a.size, date: a.updated_at || a.created_at || null,
            digest: typeof a.digest === 'string' ? a.digest : null,
          };
        }
      }
    }
    const latest = best && compareVersions(best.version, this.current) > 0 ? best : null;
    return { current: this.current, latest };
  }

  /** Lädt die Setup-Datei, prüft Größe und Prüfsumme. onProgress(bytes, total) */
  async download(info, onProgress) {
    if (!info || !ASSET_RE.test(info.name) || !Number.isFinite(info.id)) throw new UpdateError('Ungültiges Update.', 'input');
    fs.mkdirSync(this.dir, { recursive: true });
    const target = path.join(this.dir, info.name);
    const part = target + '.teil';
    const url = this.repoUrl('/releases/assets/' + info.id);
    let res;
    const hdrs = this.headers({ Accept: 'application/octet-stream' });
    try {
      // GitHub leitet zum eigentlichen Download-Server weiter. Der bekommt den Zugang nicht mit.
      const loc = this.locate ? await this.locate(url, hdrs) : null;
      res = loc ? await this.fetch(loc, { redirect: 'follow' }) : await this.fetch(url, { headers: hdrs, redirect: 'follow' });
    } catch (e) {
      throw new UpdateError('Download fehlgeschlagen. Bitte Internetverbindung prüfen.', 'offline');
    }
    if (!res.ok || !res.body) throw new UpdateError('Download fehlgeschlagen (Fehler ' + res.status + ').', 'http');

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
      fs.closeSync(fd);
      try { fs.unlinkSync(part); } catch (x) { /* egal */ }
      throw new UpdateError('Download abgebrochen. Bitte nochmal versuchen.', 'offline');
    }
    fs.closeSync(fd);
    const sum = 'sha256:' + hash.digest('hex');
    if (got !== info.size || (info.digest && info.digest.toLowerCase() !== sum)) {
      try { fs.unlinkSync(part); } catch (x) { /* egal */ }
      throw new UpdateError('Die heruntergeladene Datei ist beschädigt. Bitte nochmal versuchen.', 'data');
    }
    fs.renameSync(part, target);
    return target;
  }

  /** Alte Downloads wegräumen */
  cleanup() {
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (ASSET_RE.test(f) || f.endsWith('.teil')) { try { fs.unlinkSync(path.join(this.dir, f)); } catch (e) { /* egal */ } }
      }
    } catch (e) { /* Ordner gibt es nicht */ }
  }
}

module.exports = { Updater, UpdateError, compareVersions, parseVersion };
