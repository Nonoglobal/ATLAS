'use strict';
// THG-Portal: „kWh eintragen“. Wer wie viele kWh gebracht hat, liegt für alle gemeinsam im Speicher-Repo.
//  - Ablage: verschlüsselt (AES-256-GCM) neben der Login-Datei, wie die Logins und die Kalkulationswerte.
//  - Lesen und ändern kann jeder, der im Programm angemeldet ist. Wer etwas eingetragen hat, setzt das Programm selbst.
//  - Tragen zwei PCs gleichzeitig ein, wird neu geladen und die eigene Änderung auf den neuen Stand gesetzt.
//  - Jeder PC merkt sich den letzten Stand in seinen verschlüsselten Programmdaten, zum Ansehen ohne Internet.
const { seal, open: unseal } = require('./vault');
const { LoginError } = require('./logins');

const AAD = 'transoil:thg';
const ARTEN = ['fahrzeug', 'halb', 'oeff'];
const MAX_KWH = 1e9;
// GitHub liefert Dateien nur bis 1 MB direkt aus, verschlüsselt wird der Inhalt rund ein Drittel größer
const MAX_JSON = 600 * 1024;

const txt = (v, max) => String(v === undefined || v === null ? '' : v).normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
/** Stand eines Eintrags: ändert sich mit jeder Änderung */
const stand = (x) => x.geaendertAm || x.am;

/** Prüft eine Eingabe aus der Seite. */
function check(e) {
  e = e && typeof e === 'object' ? e : {};
  if (!/^[0-9a-f-]{16,40}$/i.test(String(e.id))) throw new LoginError('Eintrag ohne gültige Nummer.', 'input');
  const wer = txt(e.wer, 80), kwh = typeof e.kwh === 'number' ? Math.round(e.kwh * 100) / 100 : NaN;
  if (wer.length < 2) throw new LoginError('Bitte eintragen, von wem die kWh sind.', 'input');
  if (!(kwh > 0 && kwh <= MAX_KWH)) throw new LoginError('Bitte die kWh als Zahl über 0 eintragen.', 'input');
  if (!ARTEN.includes(e.art)) throw new LoginError('Bitte die Art auswählen.', 'input');
  return { id: String(e.id), wer, kwh, art: e.art, ort: txt(e.ort, 60) };
}

class ThgStore {
  constructor(store, file) { this.store = store; this.file = file; }

  async load() {
    const f = await this.store.getFile(this.file);
    if (!f) return { entries: [], sha: null };
    let d = null;
    try { d = JSON.parse(unseal(this.store.fileKey, JSON.parse(f.content.toString('utf8')).box, AAD).toString('utf8')); } catch (e) { /* unten */ }
    // Nie mit leerer Liste weitermachen: sonst würde das nächste Speichern alles überschreiben
    if (!d || !Array.isArray(d.entries)) throw new LoginError('Die gespeicherten kWh können nicht gelesen werden.', 'data');
    return { entries: d.entries, sha: f.sha };
  }

  /** Ändert die Liste mit fn(entries) -> neue Liste (oder null: nichts zu tun). */
  async change(fn, message) {
    for (let attempt = 0; ; attempt++) {
      const cur = await this.load();
      const entries = fn(cur.entries);
      if (!entries) return cur;
      const json = JSON.stringify({ v: 1, entries });
      if (Buffer.byteLength(json) > MAX_JSON) throw new LoginError('Die Liste ist voll. Bitte alte Einträge löschen.', 'input');
      const outer = { v: 1, box: seal(this.store.fileKey, Buffer.from(json, 'utf8'), AAD) };
      try {
        const r = await this.store.putFile(this.file, Buffer.from(JSON.stringify(outer, null, 1), 'utf8'), cur.sha, message);
        return { entries, sha: (r && r.content && r.content.sha) || null };
      } catch (e) {
        if (e.code !== 'conflict' || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 100 + Math.random() * 400));
      }
    }
  }

  /** Neu eintragen (alt leer) oder ändern (alt = Stand, den der Nutzer vor sich hatte). */
  save(entry, alt, by) {
    const e = check(entry);
    const now = new Date().toISOString();
    return this.change((list) => {
      const i = list.findIndex((x) => x.id === e.id);
      if (i < 0) {
        if (alt) throw new LoginError('Diesen Eintrag hat inzwischen jemand gelöscht.', 'changed');
        return [...list, { ...e, von: by, am: now }];
      }
      const x = list[i];
      // Dieselbe Nummer noch einmal ohne Stand: erster Versuch kam an, nur die Antwort ging verloren
      if (alt && stand(x) !== alt) throw new LoginError('Diesen Eintrag hat inzwischen jemand geändert.', 'changed');
      return list.map((y, k) => (k === i ? { ...y, ...e, geaendertVon: by, geaendertAm: now } : y));
    }, 'TransOil: THG-kWh eingetragen');
  }

  remove(id, alt) {
    return this.change((list) => {
      const x = list.find((y) => y.id === id);
      if (!x) return null;
      if (stand(x) !== alt) throw new LoginError('Diesen Eintrag hat inzwischen jemand geändert.', 'changed');
      return list.filter((y) => y !== x);
    }, 'TransOil: THG-kWh gelöscht');
  }
}

/** Verbindet die Seite thg.html mit dem Speicher (Aufrufe aus preload.js). */
function setupThg(o) {
  const thg = () => new ThgStore(o.getStore(), o.config.thg.path);
  const allowed = (e) => { try { return o.active() && e.senderFrame.url.split(/[?#]/)[0] === o.origin + '/thg.html'; } catch (err) { return false; } };
  const cached = () => { const c = o.getData().intern && o.getData().intern.thg; return c && Array.isArray(c.entries) ? c : null; };

  function remember(r) {
    const c = cached(), at = new Date().toISOString();
    // Nur bei neuem Inhalt auf die Platte schreiben. Klappt das nicht, sind die Daten trotzdem online.
    try { if (o.active() && (!c || !r.sha || c.sha !== r.sha)) o.getData().setIntern('thg', { entries: r.entries, sha: r.sha, at }); } catch (e) { /* egal */ }
    return { ok: true, online: true, at, entries: r.entries };
  }

  function handle(name, fn) {
    o.ipcMain.handle('thg:' + name, async (e, ...args) => {
      if (!allowed(e)) return { ok: false, error: 'Nicht erlaubt.' };
      try { return await fn(...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err), code: err && err.code }; }
    });
  }

  handle('load', async () => {
    try { return remember(await thg().load()); } catch (err) {
      const c = cached();
      return { ok: true, online: false, error: err.message, at: c ? c.at : '', entries: c ? c.entries : [] };
    }
  });
  handle('save', async (entry, alt) => remember(await thg().save(entry, String(alt || ''), o.user().fullName)));
  handle('remove', async (id, alt) => remember(await thg().remove(String(id), String(alt || ''))));
}

module.exports = { setupThg, ThgStore, AAD };
