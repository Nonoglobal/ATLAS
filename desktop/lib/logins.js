'use strict';
// Login-Daten aller Nutzer, gespeichert in einem GitHub-Repo (nicht auf dem PC).
//
// Im Repo liegt nur logins.enc – die verschlüsselte Nutzerliste (AES-256-GCM). Der Schlüssel dafür
// steht NICHT im Repo, sondern wird beim Bauen der EXE eingesetzt (GitHub-Secret LOGIN_FILE_KEY).
// Passwörter stehen auch in der entschlüsselten Liste nie im Klartext, sondern nur als
// scrypt-Hash mit eigenem Salz pro Nutzer.

const crypto = require('crypto');
const { seal, open, scrypt, b64, unb64 } = require('./vault');

const PW_KDF = { N: 1 << 17, r: 8, p: 1 };
const NAME_RE = /^[\p{L}\p{N} ._@-]{2,40}$/u;

class LoginError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function nameKey(name) { return String(name || '').trim().normalize('NFC').toLocaleLowerCase('de'); }

async function hashPassword(password, salt, kdf = PW_KDF) {
  return scrypt(password, salt, kdf);
}

class LoginStore {
  /**
   * @param {object} o
   * @param {string} o.apiBase   z. B. https://api.github.com
   * @param {string} o.owner
   * @param {string} o.repo
   * @param {string} o.branch
   * @param {string} o.path      Pfad der Login-Datei im Repo
   * @param {Buffer} o.fileKey   32-Byte-Schlüssel für logins.enc
   * @param {string} o.token     Zugriffsschlüssel für das Repo
   * @param {Function} o.fetch   fetch-Funktion
   */
  constructor(o) {
    Object.assign(this, o);
    this.apiBase = String(o.apiBase || 'https://api.github.com').replace(/\/$/, '');
  }

  configured() { return !!(this.token && this.owner && this.repo && this.fileKey && this.fileKey.length === 32); }

  headers() {
    return {
      Authorization: 'Bearer ' + this.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'TransOil-Desktop',
      'Cache-Control': 'no-cache',
    };
  }

  url(p) {
    return this.apiBase + '/repos/' + encodeURIComponent(this.owner) + '/' + encodeURIComponent(this.repo) +
      '/contents/' + p.split('/').map(encodeURIComponent).join('/');
  }

  async request(method, p, body) {
    if (!this.configured()) throw new LoginError('Die Verbindung zum Login-Speicher ist in dieser Version nicht eingerichtet.', 'config');
    let res;
    try {
      const q = method === 'GET' ? '?ref=' + encodeURIComponent(this.branch) + '&t=' + Date.now() : '';
      res = await this.fetch(this.url(p) + q, {
        method,
        headers: { ...this.headers(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new LoginError('Keine Verbindung zum Login-Speicher. Bitte Internetverbindung prüfen.', 'offline');
    }
    if (method === 'GET' && res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new LoginError('Zugriff auf den Login-Speicher verweigert (Schlüssel abgelaufen oder ohne Rechte).', 'auth');
    }
    if (res.status === 409 || res.status === 422) throw new LoginError('Gleichzeitige Änderung, bitte nochmal versuchen.', 'conflict');
    if (!res.ok) throw new LoginError('Login-Speicher antwortet nicht richtig (Fehler ' + res.status + ').', 'http');
    return res.json();
  }

  async getFile(p) {
    const j = await this.request('GET', p);
    if (!j) return null;
    return { content: Buffer.from(String(j.content || '').replace(/\s/g, ''), 'base64'), sha: j.sha };
  }

  async putFile(p, content, sha, message) {
    const body = { message, content: content.toString('base64'), branch: this.branch };
    if (sha) body.sha = sha;
    return this.request('PUT', p, body);
  }

  /** Lädt die Nutzerliste. */
  async load() {
    const file = await this.getFile(this.path);
    const key = this.fileKey;
    if (!file) return { users: [], sha: null, key };
    let doc;
    try {
      const outer = JSON.parse(file.content.toString('utf8'));
      doc = JSON.parse(open(key, outer.box, 'transoil:logins').toString('utf8'));
    } catch (e) {
      throw new LoginError('Login-Datei kann nicht gelesen werden.', 'data');
    }
    if (!doc || !Array.isArray(doc.users)) throw new LoginError('Login-Datei ist beschädigt.', 'data');
    return { users: doc.users, sha: file.sha, key };
  }

  async save(state, message) {
    const doc = { v: 1, updated: new Date().toISOString(), users: state.users };
    const outer = { v: 1, box: seal(state.key, Buffer.from(JSON.stringify(doc), 'utf8'), 'transoil:logins') };
    await this.putFile(this.path, Buffer.from(JSON.stringify(outer, null, 1), 'utf8'), state.sha, message);
  }

  /** Ändert die Nutzerliste mit einer Funktion; bei gleichzeitiger Änderung wird einmal neu geladen. */
  async update(fn, message) {
    for (let attempt = 0; ; attempt++) {
      const state = await this.load();
      const result = await fn(state.users);
      try {
        await this.save(state, message);
        return result;
      } catch (e) {
        if (e.code !== 'conflict' || attempt >= 2) throw e;
      }
    }
  }

  async verify(name, password) {
    const { users } = await this.load();
    const u = users.find((x) => x.key === nameKey(name));
    // Auch bei unbekanntem Namen rechnen, damit man Namen nicht an der Antwortzeit erkennt.
    const salt = u ? unb64(u.salt) : crypto.randomBytes(16);
    const h = await hashPassword(String(password || ''), salt, u && u.kdf ? u.kdf : PW_KDF);
    if (!u || !crypto.timingSafeEqual(h, unb64(u.hash))) throw new LoginError('Nutzername oder Passwort falsch.', 'wrong');
    return { name: u.name, fullName: u.fullName || u.name };
  }

  async exists(name) {
    const { users } = await this.load();
    const u = users.find((x) => x.key === nameKey(name));
    return u ? { name: u.name, fullName: u.fullName || u.name } : null;
  }

  async addUser(name, fullName, password) {
    name = String(name || '').trim().normalize('NFC');
    fullName = String(fullName || '').trim().replace(/\s+/g, ' ').normalize('NFC');
    if (!NAME_RE.test(name)) throw new LoginError('Nutzername: 2 bis 40 Zeichen (Buchstaben, Zahlen, Punkt, Bindestrich, Leerzeichen).', 'input');
    if (fullName.length < 2 || fullName.length > 80) throw new LoginError('Bitte Vor- und Nachname eingeben (für die Rechnungen).', 'input');
    const salt = crypto.randomBytes(16);
    const hash = await hashPassword(password, salt);
    return this.update((users) => {
      if (users.some((x) => x.key === nameKey(name))) throw new LoginError('Diesen Nutzernamen gibt es schon.', 'exists');
      const now = new Date().toISOString();
      users.push({ name, fullName, key: nameKey(name), salt: b64(salt), kdf: { alg: 'scrypt', ...PW_KDF }, hash: b64(hash), created: now, changed: now });
      return { name, fullName };
    }, 'TransOil: Login angelegt');
  }

  async setPassword(name, password) {
    const salt = crypto.randomBytes(16);
    const hash = await hashPassword(password, salt);
    return this.update((users) => {
      const u = users.find((x) => x.key === nameKey(name));
      if (!u) throw new LoginError('Diesen Nutzernamen gibt es nicht.', 'missing');
      Object.assign(u, { salt: b64(salt), kdf: { alg: 'scrypt', ...PW_KDF }, hash: b64(hash), changed: new Date().toISOString() });
      return { name: u.name };
    }, 'TransOil: Passwort geändert');
  }
}

module.exports = { LoginStore, LoginError, nameKey };
