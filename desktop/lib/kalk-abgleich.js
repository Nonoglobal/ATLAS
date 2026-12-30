'use strict';
// Gespeicherte Kalkulationswerte (Abweichungen von den Anfangswerten in kalk.js) auf diesen PC holen.
//  - Ablage: verschlüsselt (AES-256-GCM) neben der Login-Datei, damit die Werte auf allen PCs gelten.
//    Jeder PC hält eine Kopie in seinen verschlüsselten Programmdaten und rechnet damit auch ohne Internet.
//  - Formeln werden nie als Programmcode ausgeführt, kalk.js zerlegt und rechnet sie selbst.
const { open: unseal } = require('./vault');
const { LoginError } = require('./logins');

const AAD = 'transoil:kalkulation';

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

}

function setupKalk(o) {
  const { app } = require('electron');
  // Kleine Updates können kalk.js tauschen, darum jedes Mal die geltende Fassung holen
  const K = () => o.kalkModul();
  const kalk = () => new KalkStore(o.getStore(), o.config.kalk.path, K());
  let timer = null;

  const local = () => { try { return JSON.parse(o.getData().getAll()[K().STORE_KEY] || 'null'); } catch (e) { return null; } };

  /** Übernimmt einen Stand auf diesem PC und meldet ihn den offenen Seiten. */
  function apply(doc) {
    const old = local();
    if (!doc || (old && old.rev >= doc.rev)) return false;
    const json = JSON.stringify(doc);
    o.getData().set(K().STORE_KEY, json);
    for (const w of o.contentWindows()) if (!w.isDestroyed()) w.webContents.send('store:changed', K().STORE_KEY, json);
    return true;
  }

  // Abgleich mit dem gemeinsamen Speicher: alle paar Sekunden und sobald ein Programmfenster nach vorne kommt.
  // Klappt es nicht (z. B. kein Internet), werden die Abstände größer.
  let busy = false, last = 0, fails = 0;
  const every = Math.max(10, Number(o.config.kalk.syncSeconds) || 30) * 1000;
  async function sync(gap) {
    const s = o.getStore();
    if (busy || !o.ready() || !s || !s.configured() || Date.now() - last < (fails ? Math.min(every * (2 ** fails - 1), 10 * 60 * 1000) : gap)) return;
    busy = true; last = Date.now();
    try {
      const { doc } = await kalk().load();
      fails = 0;
      if (o.ready()) apply(doc);
    } catch (e) { fails++; } finally { busy = false; }
  }

  function start() {
    last = 0; fails = 0;
    sync(0);
    if (timer) return;
    timer = setInterval(() => sync(5000), every);
    app.on('browser-window-focus', () => sync(5000));
  }

  return {
    start,
    isProtected: (key) => key === K().STORE_KEY,
    /** führt fn aus und stellt die Kalkulationswerte danach wieder her */
    keep: (fn) => { const v = o.getData().getAll()[K().STORE_KEY]; fn(); if (v !== undefined) o.getData().set(K().STORE_KEY, v); },
  };
}

module.exports = { setupKalk, KalkStore, AAD };
