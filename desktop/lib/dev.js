'use strict';
// DEV-Bereich: nur ein bestimmter Nutzer (config.dev.user) ändert hier Fixwerte und Formeln der Kalkulationen.
//  - Zugang: Nutzername und TransOil-Passwort, geprüft im Hauptprozess gegen den Login-Speicher.
//    Weder Passwort noch Hash stehen im Programm.
//  - Ablage: verschlüsselt (AES-256-GCM) neben der Login-Datei, damit die Werte auf allen PCs gelten.
//    Jeder PC hält eine Kopie in seinen verschlüsselten Programmdaten und rechnet damit auch ohne Internet.
//  - Formeln werden nie als Programmcode ausgeführt, kalk.js zerlegt und rechnet sie selbst.
const { seal, open: unseal } = require('./vault');
const { LoginError, nameKey } = require('./logins');

const AAD = 'transoil:kalkulation';
const LAGER_KEY = 'transoil-heizoel-v1';
const MAX_JSON = 1024 * 1024;

/** Geänderte Kalkulationswerte im gemeinsamen Speicher. */
class KalkStore {
  constructor(store, file, K) { this.store = store; this.file = file; this.K = K; }

  async load() {
    const f = await this.store.getFile(this.file);
    if (!f) return { doc: null, sha: null };
    try {
      const d = JSON.parse(unseal(this.store.fileKey, JSON.parse(f.content.toString('utf8')).box, AAD).toString('utf8'));
      return { doc: this.normalize(d), sha: f.sha };
    } catch (e) { throw new LoginError('Die gespeicherten Kalkulationswerte können nicht gelesen werden.', 'data'); }
  }

  normalize(d) {
    return { ...this.K.clean(d), rev: Number.isInteger(d && d.rev) ? d.rev : 0, at: String((d && d.at) || ''), by: String((d && d.by) || '') };
  }

  /** rev = Stand, auf dem die Änderungen aufbauen. Hat ein anderer PC inzwischen gespeichert, wird abgelehnt. */
  async save(over, rev, by) {
    const cur = await this.load();
    if ((cur.doc ? cur.doc.rev : 0) !== rev) throw new LoginError('Die Werte wurden inzwischen an einem anderen PC geändert.', 'conflict');
    const doc = this.normalize({ ...over, rev: rev + 1, at: new Date().toISOString(), by });
    const outer = { v: 1, box: seal(this.store.fileKey, Buffer.from(JSON.stringify(doc), 'utf8'), AAD) };
    await this.store.putFile(this.file, Buffer.from(JSON.stringify(outer, null, 1), 'utf8'), cur.sha, 'TransOil: Kalkulation geändert');
    return doc;
  }
}

function setupDev(o) {
  const K = require(o.kalkFile);
  const URL_ = o.origin + '/__app/dev.html';
  const isUrl = (url) => typeof url === 'string' && url.split(/[?#]/)[0] === URL_;
  const kalk = () => new KalkStore(o.getStore(), o.config.dev.path, K);
  let win = null, who = null, draft = '', failed = 0, timer = null;

  const local = () => { try { return JSON.parse(o.getData().getAll()[K.STORE_KEY] || 'null'); } catch (e) { return null; } };

  /** Übernimmt einen Stand auf diesem PC und meldet ihn den offenen Seiten. */
  function apply(doc) {
    const old = local();
    if (!doc || (old && old.rev >= doc.rev)) return false;
    const json = JSON.stringify(doc);
    o.getData().set(K.STORE_KEY, json);
    for (const w of o.contentWindows()) if (!w.isDestroyed()) w.webContents.send('store:changed', K.STORE_KEY, json);
    return true;
  }

  async function sync() {
    const s = o.getStore();
    if (!o.ready() || !s || !s.configured()) return;
    const { doc } = await kalk().load();
    if (o.ready()) apply(doc);
  }

  function start() {
    sync().catch(() => {});
    if (!timer) timer = setInterval(() => { sync().catch(() => {}); }, Math.max(1, Number(o.config.dev.syncMinutes) || 5) * 60 * 1000);
  }

  function openWindow() {
    if (!o.ready()) return;
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
    who = null;
    const w = new o.BrowserWindow({
      width: 1440, height: 900, minWidth: 1000, minHeight: 620, title: 'DEV – TransOil', backgroundColor: '#000000', show: false, ...o.windowOptions(),
    });
    win = w;
    o.guard(w);
    o.shortcuts(w);
    w.loadURL(URL_);
    w.once('ready-to-show', () => w.show());
    w.on('close', (e) => {
      if (!draft) return;
      const c = o.dialog.showMessageBoxSync(w, {
        type: 'question', buttons: ['Änderungen verwerfen', 'Zurück'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'TransOil', message: 'Die Änderungen sind noch nicht gespeichert.', detail: 'Beim Schließen gehen sie verloren.',
      });
      if (c === 0) draft = ''; else e.preventDefault();
    });
    w.on('closed', () => { if (win === w) { win = null; who = null; } });
  }

  function handle(name, fn, needLogin = true) {
    o.ipcMain.handle('dev:' + name, async (e, ...args) => {
      if (!win || win.isDestroyed() || e.sender !== win.webContents || !isUrl(e.senderFrame && e.senderFrame.url) || !o.ready()) return { ok: false, error: 'Nicht erlaubt.' };
      if (needLogin && !who) return { ok: false, error: 'Bitte zuerst anmelden.' };
      try { return await fn(...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err), code: err && err.code }; }
    });
  }

  handle('login', async (name, pw) => {
    if (failed >= 3) await new Promise((r) => setTimeout(r, Math.min(30000, 1000 * 2 ** (failed - 3))));
    try {
      const u = await o.getStore().verify(String(name), String(pw));
      if (nameKey(u.name) !== nameKey(o.config.dev.user)) throw new LoginError('Dieser Nutzer hat keinen Zugang zum DEV-Bereich.', 'wrong');
      who = u;
    } catch (err) { if (err.code === 'wrong') failed++; throw err; }
    failed = 0;
    return { ok: true, name: who.fullName };
  }, false);

  handle('load', async () => {
    const { doc } = await kalk().load();
    if (doc) apply(doc);
    // Aufschläge und USt stehen im Lager in den Einstellungen: diese Werte sind dort der Anfangswert
    let lager = null;
    try { lager = JSON.parse(o.getData().getAll()[LAGER_KEY] || 'null').settings; } catch (e) { /* noch keine Lagerdaten */ }
    return { ok: true, doc: doc || { v: 1, sheets: {}, rev: 0, at: '', by: '' }, lager: lager ? { margins: lager.margins, basis: lager.basis, vat: lager.vat } : null, draft };
  });

  handle('draft', async (json) => { draft = typeof json === 'string' && json.length <= MAX_JSON ? json : ''; return { ok: true }; });

  handle('save', async (json, rev) => {
    if (typeof json !== 'string' || json.length > MAX_JSON) throw new Error('Zu viele Daten.');
    const over = K.clean(JSON.parse(json));
    for (const s of K.SHEETS) {
      const p = K.check(s.id, over)[0];
      if (p) throw new Error(s.name + ', Zelle ' + K.address(s, p.id) + ': ' + p.text);
    }
    const doc = await kalk().save(over, rev, who.name);
    draft = '';
    apply(doc);
    o.getData().flush();
    return { ok: true, doc };
  });

  handle('close', async () => { win.close(); return { ok: true }; }, false);

  return {
    open: openWindow, start, isUrl,
    destroy: () => { if (win && !win.isDestroyed()) win.destroy(); },
    isProtected: (key) => key === K.STORE_KEY,
    /** führt fn aus und stellt die Kalkulationswerte danach wieder her */
    keep: (fn) => { const v = o.getData().getAll()[K.STORE_KEY]; fn(); if (v !== undefined) o.getData().set(K.STORE_KEY, v); },
  };
}

module.exports = { setupDev, KalkStore, AAD };
