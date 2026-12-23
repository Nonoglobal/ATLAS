'use strict';
// Login-Daten aller Nutzer, gespeichert in einem GitHub-Repo (nicht auf dem PC).
//
// Im Repo liegt nur logins.enc – die verschlüsselte Nutzerliste (AES-256-GCM). Der Schlüssel dafür
// steht NICHT im Repo, sondern wird beim Bauen der EXE eingesetzt (GitHub-Secret TRESOR_KEY).
// Passwörter stehen auch in der entschlüsselten Liste nie im Klartext, sondern nur als
// scrypt-Hash mit eigenem Salz pro Nutzer. Dazu kommt pro Nutzer ein Schlüsselpaar (siehe keys.js):
// der private Teil ist mit dem Passwort eingepackt und zusätzlich für das Notfall-Passwort versiegelt.

const crypto = require('crypto');
const { seal, open, scrypt, b64, unb64 } = require('./vault');
const keys = require('./keys');

const PW_KDF = { N: 1 << 17, r: 8, p: 1 };
const NAME_RE = /^[\p{L}\p{N} ._@-]{2,40}$/u;

class LoginError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function nameKey(name) { return String(name || '').trim().normalize('NFC').toLocaleLowerCase('de'); }

const INFO_PRIV = 'transoil:nutzer-schluessel';
const INFO_REC = 'transoil:nutzer-notfall';

/** Prüft ein Passwort gegen einen Nutzer-Eintrag (u darf fehlen: dann wird trotzdem gerechnet). */
async function checkRecord(u, password) {
  const salt = u ? unb64(u.salt) : crypto.randomBytes(16);
  const h = await scrypt(String(password || ''), salt, u && u.kdf ? keys.safeKdf(u.kdf) : PW_KDF);
  const want = u ? unb64(u.hash) : Buffer.alloc(0);
  return !!u && want.length === h.length && crypto.timingSafeEqual(h, want);
}
async function passwordFields(password) {
  const salt = crypto.randomBytes(16);
  return { salt: b64(salt), kdf: { alg: 'scrypt', ...PW_KDF }, hash: b64(await scrypt(String(password), salt, PW_KDF)) };
}
/** Schlüssel-Felder eines Nutzers: eingepackt mit Passwort, versiegelt für das Notfall-Passwort. */
async function keyFields(priv, password, recoveryPub) {
  return { pub: keys.publicOf(priv), priv: await keys.wrapSecret(password, priv, INFO_PRIV), rec: keys.sealTo(recoveryPub, priv, INFO_REC) };
}
const publicUser = (u) => ({ key: u.key, name: u.name, fullName: u.fullName || u.name });
/** Das Nötigste, damit sich ein Nutzer an diesem PC auch ohne Internet anmelden kann. */
const offlineRecord = (u) => ({ ...publicUser(u), salt: u.salt, kdf: u.kdf, hash: u.hash, pub: u.pub, priv: u.priv });
const unwrapPrivate = (u, password) => keys.unwrapSecret(password, u.priv, INFO_PRIV);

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
   * @param {string} o.recoveryPub  Notfall-Schlüssel, solange im Speicher noch keiner festgelegt ist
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

  /** Lädt Nutzerliste und Einstellungen. */
  async load() {
    const file = await this.getFile(this.path);
    if (!file) return { users: [], settings: {}, sha: null };
    let doc;
    try {
      const outer = JSON.parse(file.content.toString('utf8'));
      doc = JSON.parse(open(this.fileKey, outer.box, 'transoil:logins').toString('utf8'));
    } catch (e) {
      throw new LoginError('Login-Datei kann nicht gelesen werden.', 'data');
    }
    if (!doc || !Array.isArray(doc.users)) throw new LoginError('Login-Datei ist beschädigt.', 'data');
    return { users: doc.users, settings: doc.settings && typeof doc.settings === 'object' ? doc.settings : {}, sha: file.sha };
  }

  async save(state, message) {
    const doc = { v: 2, updated: new Date().toISOString(), users: state.users, settings: state.settings };
    const outer = { v: 1, box: seal(this.fileKey, Buffer.from(JSON.stringify(doc), 'utf8'), 'transoil:logins') };
    await this.putFile(this.path, Buffer.from(JSON.stringify(outer, null, 1), 'utf8'), state.sha, message);
  }

  /** Ändert den Speicher mit fn(state); bei gleichzeitiger Änderung wird neu geladen. */
  async update(fn, message) {
    for (let attempt = 0; ; attempt++) {
      const state = await this.load();
      const result = await fn(state);
      try {
        await this.save(state, message);
        return result;
      } catch (e) {
        if (e.code !== 'conflict' || attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 100 + Math.random() * 400));
      }
    }
  }

  recoveryPubOf(state) { return (state.settings.recovery && state.settings.recovery.publicKey) || this.recoveryPub; }

  /** Sitzung: angemeldeter Nutzer samt privatem Schlüssel und allem, was der PC zum Versiegeln braucht. */
  session(state, u, priv) {
    return {
      user: publicUser(u), priv, record: offlineRecord(u), recoveryPub: this.recoveryPubOf(state), offline: false,
      users: state.users.filter((x) => x.pub).map((x) => ({ key: x.key, pub: x.pub })), userKeys: state.users.map((x) => x.key),
    };
  }

  /** Anmelden. Nutzer aus der Vorversion bekommen dabei ihr Schlüsselpaar. */
  async login(name, password) {
    const state = await this.load();
    const u = state.users.find((x) => x.key === nameKey(name));
    if (!(await checkRecord(u, password))) throw new LoginError('Nutzername oder Passwort falsch.', 'wrong');
    if (u.priv) return this.session(state, u, await unwrapPrivate(u, password));
    const priv = keys.newPrivate();
    return this.update(async (st) => {
      const x = st.users.find((y) => y.key === u.key);
      if (!x) throw new LoginError('Diesen Nutzer gibt es nicht mehr.', 'missing');
      // Inzwischen an einem anderen PC eingerichtet: dessen Schlüssel nehmen
      if (x.priv) return this.session(st, x, await unwrapPrivate(x, password));
      Object.assign(x, await keyFields(priv, password, this.recoveryPubOf(st)));
      return this.session(st, x, priv);
    }, 'TransOil: Schlüssel eingerichtet');
  }

  /** Nur Name und Passwort prüfen (ohne Schlüssel), z. B. für einen zusätzlich geschützten Bereich. */
  async verify(name, password) {
    const { users } = await this.load();
    const u = users.find((x) => x.key === nameKey(name));
    if (!(await checkRecord(u, password))) throw new LoginError('Nutzername oder Passwort falsch.', 'wrong');
    return { name: u.name, fullName: u.fullName || u.name };
  }

  /** Anmelden mit einem schon ausgepackten Schlüssel (Windows Hello). */
  async loginWithKey(name, priv) {
    const state = await this.load();
    const u = state.users.find((x) => x.key === nameKey(name));
    if (!u) throw new LoginError('Diesen Nutzer gibt es nicht mehr.', 'missing');
    if (u.pub !== keys.publicOf(priv)) throw new LoginError('Windows Hello passt nicht mehr zu diesem Login. Bitte mit Passwort anmelden und neu einrichten.', 'wrong');
    return this.session(state, u, priv);
  }

  async addUser(name, fullName, password) {
    name = String(name || '').trim().normalize('NFC');
    fullName = String(fullName || '').trim().replace(/\s+/g, ' ').normalize('NFC');
    if (!NAME_RE.test(name)) throw new LoginError('Nutzername: 2 bis 40 Zeichen (Buchstaben, Zahlen, Punkt, Bindestrich, Leerzeichen).', 'input');
    if (fullName.length < 2 || fullName.length > 80) throw new LoginError('Bitte Vor- und Nachname eingeben (für die Rechnungen).', 'input');
    const pw = await passwordFields(password);
    const priv = keys.newPrivate();
    return this.update(async (st) => {
      if (st.users.some((x) => x.key === nameKey(name))) throw new LoginError('Diesen Nutzernamen gibt es schon.', 'exists');
      const now = new Date().toISOString();
      st.users.push({ name, fullName, key: nameKey(name), ...pw, ...(await keyFields(priv, password, this.recoveryPubOf(st))), created: now, changed: now });
      return { name, fullName };
    }, 'TransOil: Login angelegt');
  }

  /** Eigenes Passwort ändern. Der Schlüssel bleibt gleich und wird nur neu eingepackt. */
  async changePassword(name, oldPassword, newPassword) {
    const pw = await passwordFields(newPassword);
    return this.update(async (st) => {
      const u = st.users.find((x) => x.key === nameKey(name));
      if (!(await checkRecord(u, oldPassword))) throw new LoginError('Bisheriges Passwort falsch.', 'wrong');
      const priv = u.priv ? await unwrapPrivate(u, oldPassword) : keys.newPrivate();
      Object.assign(u, pw, await keyFields(priv, newPassword, this.recoveryPubOf(st)), { changed: new Date().toISOString() });
      return this.session(st, u, priv);
    }, 'TransOil: Passwort geändert');
  }

  /** Prüft das Notfall-Passwort und gibt den privaten Notfall-Schlüssel zurück. */
  async recoveryKey(state, secret) {
    const priv = await keys.recoveryPrivate(secret);
    if (keys.publicOf(priv) !== this.recoveryPubOf(state)) throw new LoginError('Notfall-Passwort falsch.', 'wrong');
    return priv;
  }

  /** Passwort vergessen: neues Passwort mit dem Notfall-Passwort. */
  async recover(name, secret, newPassword) {
    const recPriv = await this.recoveryKey(await this.load(), secret);
    const pw = await passwordFields(newPassword);
    return this.update(async (st) => {
      const u = st.users.find((x) => x.key === nameKey(name));
      if (!u) throw new LoginError('Diesen Nutzernamen gibt es nicht.', 'missing');
      if (this.recoveryPubOf(st) !== keys.publicOf(recPriv)) throw new LoginError('Notfall-Passwort falsch.', 'wrong');
      const priv = u.rec ? keys.openSealed(recPriv, u.rec, INFO_REC) : keys.newPrivate();
      Object.assign(u, pw, await keyFields(priv, newPassword, this.recoveryPubOf(st)), { changed: new Date().toISOString() });
      return { ...this.session(st, u, priv), recPriv };
    }, 'TransOil: Passwort geändert');
  }

  /** Darf diese Person einen Login anlegen? Ohne eigenes Genehmigungspasswort gilt das Notfall-Passwort. */
  async approve(input) {
    const state = await this.load();
    const a = state.settings.approval;
    if (!a) {
      try { await this.recoveryKey(state, input); return; } catch (e) {
        throw new LoginError('Es ist noch kein Genehmigungspasswort festgelegt. Bitte hier das Notfall-Passwort eingeben.', 'wrong');
      }
    }
    if (!(await checkRecord(a, input))) throw new LoginError('Login-Genehmigungspasswort falsch.', 'wrong');
  }

  async setApproval(recoverySecret, newPassword) {
    await this.recoveryKey(await this.load(), recoverySecret);
    const a = await passwordFields(newPassword);
    await this.update((st) => { st.settings.approval = a; }, 'TransOil: Genehmigungspasswort geändert');
  }

  /** Neues Notfall-Passwort: alle Nutzer-Schlüssel werden dafür neu versiegelt. */
  async setRecovery(oldSecret, newSecret) {
    const oldPriv = await this.recoveryKey(await this.load(), oldSecret);
    const pub = keys.publicOf(await keys.recoveryPrivate(newSecret));
    await this.update((st) => {
      if (this.recoveryPubOf(st) !== keys.publicOf(oldPriv)) throw new LoginError('Das Notfall-Passwort wurde gerade an einem anderen PC geändert.', 'wrong');
      for (const u of st.users) if (u.rec) u.rec = keys.sealTo(pub, keys.openSealed(oldPriv, u.rec, INFO_REC), INFO_REC);
      st.settings.recovery = { publicKey: pub, changed: new Date().toISOString() };
    }, 'TransOil: Notfall-Passwort geändert');
    return pub;
  }

  async status() {
    const st = await this.load();
    return { approvalSet: !!st.settings.approval, recoverySet: !!st.settings.recovery };
  }
}

/** Anmelden ohne Internet mit dem auf diesem PC gemerkten Eintrag. */
async function offlineLogin(record, password) {
  if (!(await checkRecord(record, password))) throw new LoginError('Nutzername oder Passwort falsch.', 'wrong');
  return { user: publicUser(record), priv: await unwrapPrivate(record, password), record, offline: true };
}

module.exports = { LoginStore, LoginError, nameKey, offlineLogin, publicUser };
