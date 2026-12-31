'use strict';
// THG-Portal: „kWh eintragen“. Wer wie viele kWh gebracht hat, liegt für alle gemeinsam im Speicher-Repo.
//  - Ablage: verschlüsselt (AES-256-GCM) neben der Login-Datei, wie die Logins und die Kalkulationswerte.
//  - Lesen und ändern kann jeder, der im Programm angemeldet ist. Wer etwas eingetragen hat, setzt das Programm selbst.
//  - Schätzung (geeichter Zähler): kwh ist die Menge bis zum Jahresende, die Seite zählt davon jeden Tag den Anteil seit „ab“.
//    Wird der tatsächliche Wert eingetragen, ist schaetz wieder false und der Wert bleibt fest.
//  - Tragen zwei PCs gleichzeitig ein, wird neu geladen und die eigene Änderung auf den neuen Stand gesetzt.
//  - Jeder PC merkt sich den letzten Stand in seinen verschlüsselten Programmdaten, zum Ansehen ohne Internet.
//  - Ziel: Ein gemeinsames kWh-Ziel für alle PCs, ändern kann es jeder Angemeldete. Es liegt in einer eigenen Datei, denn
//    Versionen, die das Ziel noch nicht kennen, würden es beim Speichern eines Eintrags aus der Liste werfen.
//  - Backup: Ist der Nutzer aus config.thg.backup angemeldet, liegt die Liste auf diesem PC auch als CSV-Datei.
const fs = require('fs');
const path = require('path');
const { seal, open: unseal } = require('./vault');
const { LoginError, nameKey } = require('./logins');
const { setupFormular } = require('./thg-formular');

const AAD = 'transoil:thg', AAD_ZIEL = 'transoil:thg-ziel';
const ARTEN = ['fahrzeug', 'halb', 'oeff'];
// Nur bei „Privat (E-Auto)“: Wer meldet an? Leer bei Einträgen aus Versionen, die das noch nicht abgefragt haben.
const HALTER = { person: 'Privatperson', firma: 'Firma' };
const MAX_KWH = 1e9;
// GitHub liefert Dateien nur bis 1 MB direkt aus, verschlüsselt wird der Inhalt rund ein Drittel größer
const MAX_JSON = 600 * 1024;

const txt = (v, max) => String(v === undefined || v === null ? '' : v).normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
/** Stand eines Eintrags: ändert sich mit jeder Änderung */
const stand = (x) => x.geaendertAm || x.am;
/** Prämienjahr. Einträge bis Version 2.2.93 haben keines, für sie gilt das Jahr, in dem sie eingetragen wurden. */
const mitJahr = (x) => (x.jahr ? x : { ...x, jahr: Math.max(2026, Number(String(x.am).slice(0, 4)) || 0) });

/** Gibt es dieses Datum (JJJJ-MM-TT) und liegt es im Prämienjahr? */
const imJahr = (ab, jahr) => /^\d{4}-\d\d-\d\d$/.test(ab) && Number(ab.slice(0, 4)) === jahr && !isNaN(Date.parse(ab)) && new Date(ab).toISOString().slice(0, 10) === ab;

/** Prüft eine Eingabe aus der Seite. */
function check(e) {
  e = e && typeof e === 'object' ? e : {};
  if (!/^[0-9a-f-]{16,40}$/i.test(String(e.id))) throw new LoginError('Eintrag ohne gültige Nummer.', 'input');
  const wer = txt(e.wer, 80), kwh = typeof e.kwh === 'number' ? Math.round(e.kwh * 100) / 100 : NaN;
  if (wer.length < 2) throw new LoginError('Bitte eintragen, von wem die kWh sind.', 'input');
  if (!(kwh > 0 && kwh <= MAX_KWH)) throw new LoginError('Bitte die kWh als Zahl über 0 eintragen.', 'input');
  if (!ARTEN.includes(e.art)) throw new LoginError('Bitte die Art auswählen.', 'input');
  if (!Number.isInteger(e.jahr) || e.jahr < 2026 || e.jahr > 2100) throw new LoginError('Bitte auswählen, für welches Jahr die Prämie gilt.', 'input');
  const halter = e.art === 'fahrzeug' ? String(e.halter || '') : '';
  if (halter && !Object.hasOwn(HALTER, halter)) throw new LoginError('Bitte auswählen, ob es eine Privatperson oder eine Firma ist.', 'input');
  const schaetz = e.schaetz === true, ab = schaetz ? String(e.ab || '') : '';
  if (schaetz && !imJahr(ab, e.jahr)) throw new LoginError('Bitte ein Datum im Jahr ' + e.jahr + ' auswählen, ab dem die Schätzung zählt.', 'input');
  return { id: String(e.id), wer, kwh, art: e.art, halter, ort: txt(e.ort, 60), jahr: e.jahr, schaetz, ab };
}

/** Prüft das Ziel: kwh ist das Ziel, halb und oeff sind die angenommenen kWh je Ladestelle im Jahr. */
function checkZiel(z) {
  z = z && typeof z === 'object' ? z : {};
  const zahl = (v, was) => { v = typeof v === 'number' ? Math.round(v) : NaN; if (!(v > 0 && v <= MAX_KWH)) throw new LoginError('Bitte ' + was + ' als Zahl über 0 eintragen.', 'input'); return v; };
  return { kwh: zahl(z.kwh, 'das Ziel'), halb: zahl(z.halb, 'die kWh je halböffentlicher Ladestelle'), oeff: zahl(z.oeff, 'die kWh je öffentlicher Ladestelle') };
}

/** Das gemeinsame Ziel. Ändern es zwei PCs gleichzeitig, gilt die spätere Änderung. */
class ZielStore {
  constructor(store, file) { this.store = store; this.file = file; }

  async load() {
    const f = await this.store.getFile(this.file);
    if (!f) return { ziel: null, sha: null };
    let d = null;
    try { d = JSON.parse(unseal(this.store.fileKey, JSON.parse(f.content.toString('utf8')).box, AAD_ZIEL).toString('utf8')); } catch (e) { /* unten */ }
    if (!d || !d.ziel || !(d.ziel.kwh > 0)) throw new LoginError('Das gespeicherte Ziel kann nicht gelesen werden.', 'data');
    return { ziel: d.ziel, sha: f.sha };
  }

  async save(ziel, by) {
    const neu = { ...checkZiel(ziel), von: by, am: new Date().toISOString() };
    const box = Buffer.from(JSON.stringify({ v: 1, box: seal(this.store.fileKey, Buffer.from(JSON.stringify({ v: 1, ziel: neu }), 'utf8'), AAD_ZIEL) }, null, 1), 'utf8');
    for (let attempt = 0; ; attempt++) {
      const { sha } = await this.load();
      try { await this.store.putFile(this.file, box, sha, 'TransOil: THG-Ziel geändert'); return neu; } catch (e) {
        if (e.code !== 'conflict' || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 100 + Math.random() * 400));
      }
    }
  }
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
    return { entries: d.entries.map(mitJahr), sha: f.sha };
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

  /** Einträge vom Handy-Formular anhängen. Hat sie ein anderer PC schon übernommen, passiert nichts. */
  async uebernehmen(liste) {
    let neu = [];
    const r = await this.change((list) => {
      neu = liste.filter((e) => !list.some((x) => x.id === e.id));
      return neu.length ? [...list, ...neu] : null;
    }, 'TransOil: THG-kWh vom Handy-Formular');
    return { ...r, neu };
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

// ---------- Backup als CSV (öffnet sich in Excel, passt auch zu „CSV laden“ im Portal) ----------
const ART = { fahrzeug: 'fahrzeug', halb: 'halböffentlich', oeff: 'öffentlich' };
const zwei = (n) => String(n).padStart(2, '0');
const datum = (t) => { const d = new Date(t); return isNaN(d) ? '' : zwei(d.getDate()) + '.' + zwei(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + zwei(d.getHours()) + ':' + zwei(d.getMinutes()); };
// Bei einer Schätzung steht unter kwh die ganze Jahresmenge. So ändert sich das Backup nicht jeden Tag.
function csv(entries) {
  // Beginnt ein Name wie eine Formel, stellt ein Hochkomma sicher, dass Excel ihn als Text liest
  const cell = (v) => { v = String(v === undefined || v === null ? '' : v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = entries.map((x) => [x.wer, ART[x.art] || x.art, x.ort, x.jahr, String(x.kwh).replace('.', ','), x.von, datum(x.am), x.geaendertVon, x.geaendertAm ? datum(x.geaendertAm) : '', x.schaetz && x.ab ? x.ab.split('-').reverse().join('.') : '', (x.art === 'fahrzeug' && HALTER[x.halter]) || ''].map(cell).join(';'));
  return '\ufeff' + ['name;art;ort;jahr;kwh;eingetragen von;eingetragen am;geändert von;geändert am;schätzung ab;halter', ...rows].join('\r\n') + '\r\n';
}

/**
 * Legt die Liste im Ordner ab: „THG-kWh aktuell.csv“ immer, dazu bei jeder Änderung eine Datei mit Datum und Uhrzeit
 * im Ordner „Verlauf“, damit auch gelöschte Einträge auffindbar bleiben. Ohne Änderung wird nur mit immer geschrieben.
 * Rückgabe: null = nichts Neues, offen = die aktuelle Datei ist gerade in Excel geöffnet und wurde nicht erneuert.
 */
function writeBackup(dir, entries, { immer = false, verlauf = true, now = new Date() } = {}) {
  const text = csv(entries), main = path.join(dir, 'THG-kWh aktuell.csv'), alt = path.join(dir, 'Verlauf');
  let old = null;
  try { old = fs.readFileSync(main, 'utf8'); } catch (e) { /* noch keines */ }
  if (old === text && !immer) return null;
  fs.mkdirSync(alt, { recursive: true });
  if (old !== text && verlauf) {
    const tag = now.getFullYear() + '-' + zwei(now.getMonth() + 1) + '-' + zwei(now.getDate()) + ' ' + zwei(now.getHours()) + '-' + zwei(now.getMinutes()) + '-' + zwei(now.getSeconds());
    fs.writeFileSync(path.join(alt, 'THG-kWh ' + tag + '.csv'), text);
  }
  try { fs.writeFileSync(main, text); } catch (e) {
    if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
    return { offen: true };
  }
  return { offen: false };
}

/** Verbindet die Seite thg.html mit dem Speicher (Aufrufe aus preload.js). */
function setupThg(o) {
  const thg = () => new ThgStore(o.getStore(), o.config.thg.path);
  const allowed = (e) => { try { return o.active() && e.senderFrame.url.split(/[?#]/)[0] === o.origin + '/thg.html'; } catch (err) { return false; } };
  const cached = () => { const c = o.getData().intern && o.getData().intern.thg; return c && Array.isArray(c.entries) ? c : null; };

  // Gemeinsames Ziel. null: noch nie geändert, dann gilt die Vorgabe aus kalk.js
  const ziele = () => new ZielStore(o.getStore(), o.config.thg.ziel);
  const zielCache = () => (o.getData().intern && o.getData().intern.thgZiel) || null;
  let zielNr = 0; // zählt mit, damit eine ältere Antwort nicht über ein neueres Ziel geschrieben wird
  function zielMerken(z) {
    try { if (z && o.active() && JSON.stringify(z) !== JSON.stringify(zielCache())) o.getData().setIntern('thgZiel', z); } catch (e) { /* egal */ }
    return z;
  }
  /** Lädt das Ziel. Klappt das nicht, gilt der letzte Stand, die Einträge sollen trotzdem kommen. */
  async function zielLaden() {
    const nr = zielNr;
    try { const { ziel } = await ziele().load(); return nr === zielNr ? zielMerken(ziel) : zielCache(); } catch (e) { return zielCache(); }
  }

  let gespeichert = 0; // zählt mit, damit eine ältere Antwort nicht über ein neueres Backup geschrieben wird
  function remember(r, neu = true) {
    const c = cached(), at = new Date().toISOString();
    // Nur bei neuem Inhalt auf die Platte schreiben. Klappt das nicht, sind die Daten trotzdem online.
    try { if (o.active() && (!c || !r.sha || c.sha !== r.sha)) o.getData().setIntern('thg', { entries: r.entries, sha: r.sha, at }); } catch (e) { /* egal */ }
    if (neu) backup(r);
    return { ok: true, online: true, at, entries: r.entries };
  }

  // ---------- Backup auf diesem PC, nur für einen Nutzer ----------
  const cfg = o.config.thg.backup;
  let timer = null, erst = false, fehler = false, offen = '', busy = false; // erst: seit der Anmeldung noch nicht gesichert
  const mine = () => o.active() && !!o.user() && o.user().key === nameKey(cfg.user);

  function backup(r) {
    if (!mine() || !r.sha) return; // noch nie etwas eingetragen
    try {
      const w = writeBackup(o.backupDir(), r.entries, { immer: erst, verlauf: offen !== r.sha });
      const gemeldet = !w || (w.offen && offen === r.sha);
      erst = fehler = false; offen = w && w.offen ? r.sha : '';
      if (gemeldet) return;
      const n = r.entries.length + (r.entries.length === 1 ? ' Eintrag' : ' Einträge');
      o.melden({ ok: true, titel: 'THG-Backup gespeichert', text: w.offen ? n + '. „THG-kWh aktuell.csv“ ist gerade geöffnet, das Backup liegt im Ordner „Verlauf“.' : n + ' auf diesem PC gesichert.' });
    } catch (e) {
      if (!fehler) o.melden({ ok: false, titel: 'THG-Backup nicht gespeichert', text: String((e && e.message) || e) });
      fehler = true;
    }
  }

  async function sync() {
    if (busy || !mine()) return;
    busy = true;
    // Ohne Internet still bleiben, der nächste Versuch kommt von selbst
    try { const g = gespeichert, r = await thg().load(); if (g === gespeichert) backup(r); } catch (e) { /* später */ } finally { busy = false; }
  }

  /** Nach jeder Anmeldung: einmal sichern, danach nur noch bei Änderungen. */
  function start() {
    erst = true; fehler = false; offen = '';
    setTimeout(sync, 2500);
    if (!timer) timer = setInterval(sync, Math.max(1, Number(cfg.minutes) || 2) * 60000);
  }

  function handle(name, fn) {
    o.ipcMain.handle('thg:' + name, async (e, ...args) => {
      if (!allowed(e)) return { ok: false, error: 'Nicht erlaubt.' };
      try { return await fn(...args); } catch (err) { return { ok: false, error: (err && err.message) || String(err), code: err && err.code }; }
    });
  }

  handle('load', async () => {
    const zielP = zielLaden();
    try { const g = gespeichert, r = await thg().load(), ziel = await zielP; return { ...remember(r, g === gespeichert), ziel }; } catch (err) {
      const c = cached();
      return { ok: true, online: false, error: err.message, at: c ? c.at : '', entries: c ? c.entries.map(mitJahr) : [], ziel: await zielP };
    }
  });
  const danach = (r) => { gespeichert++; return remember(r); };
  handle('save', async (entry, alt) => danach(await thg().save(entry, String(alt || ''), o.user().fullName)));
  handle('remove', async (id, alt) => danach(await thg().remove(String(id), String(alt || ''))));
  handle('ziel', async (z) => { const ziel = await ziele().save(z, o.user().fullName); zielNr++; return { ok: true, ziel: zielMerken(ziel) }; });

  const formular = setupFormular(o, { handle, check, uebernehmen: async (liste) => { const r = await thg().uebernehmen(liste); danach(r); return r.neu; } });

  return { start: () => { start(); formular.start(); } };
}

module.exports = { setupThg, ThgStore, ZielStore, writeBackup, csv, check, AAD };
