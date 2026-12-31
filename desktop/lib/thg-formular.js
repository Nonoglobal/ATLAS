'use strict';
// THG-Portal: Kunden unterwegs am Handy über ein Google-Formular eintragen.
//  - Das Formular und das kleine Skript dazu (google-formular.gs) liegen im Google-Konto von Trans-Oil.
//  - Jeder PC, auf dem jemand angemeldet ist, fragt alle paar Minuten nach neuen Antworten und legt sie zu den anderen Einträgen.
//    Fragen zwei PCs gleichzeitig, entsteht trotzdem nur ein Eintrag: Die Nummer kommt vom Formular.
//  - Erst wenn der Eintrag gespeichert ist, hakt das Programm die Antwort bei Google ab. Ist kein PC an, wartet sie im Formular.
//  - Adresse und Schlüssel der Verbindung liegen verschlüsselt neben der Login-Datei und gelten für alle PCs. Nichts davon steht im Code.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { seal, open: unseal } = require('./vault');
const { LoginError } = require('./logins');

const AAD = 'transoil:thg-formular';
const FEHLER = {
  belegt: 'Dieses Skript ist schon mit TransOil verbunden. Wähle im Skript oben die Funktion „trennen“, drücke „Ausführen“ und verbinde dann noch einmal.',
  schluessel: 'Das Google-Formular kennt diese Verbindung nicht mehr. Bitte trennen und neu verbinden.',
};

/** Adresse der Web-App aus dem, was eingefügt wurde. */
function adresse(text, test) {
  const t = String(text || '').trim().replace(/[?#].*$/, '');
  if (test && t.startsWith(test)) return t;
  const m = /^https:\/\/script\.google\.com\/(?:(a\/macros\/[\w.-]+)|(?:a\/([\w.-]+)\/)?macros(?:\/u\/\d+)?)\/s\/([\w-]{20,})\/(exec|dev)$/.exec(t);
  if (!m) throw new LoginError('Das ist nicht der Link der Web-App. Er beginnt mit https://script.google.com/macros/ und endet auf /exec.', 'input');
  if (m[4] === 'dev') throw new LoginError('Das ist der Test-Link. Bitte den Link kopieren, der auf /exec endet.', 'input');
  return m[1] || m[2] ? t : 'https://script.google.com/macros/s/' + m[3] + '/exec';
}

/** Macht aus einer Antwort im Formular einen Eintrag. Wirft, wenn etwas nicht passt. */
function eintrag(a, check) {
  const art = String(a.art || '').toLowerCase(), jahr = Number(a.jahr);
  const schaetz = /^sch/i.test(String(a.wert || '')), ab = String(a.ab || '');
  const zeit = new Date(Number(a.zeit)), von = String(a.von || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const e = check({
    id: a.id, wer: a.wer, ort: a.ort, jahr, schaetz,
    // Das Formular nimmt nur ganze Zahlen an, Punkte und Leerzeichen trennen Tausender
    kwh: /^[\d. ]+$/.test(String(a.kwh || '')) ? Number(String(a.kwh).replace(/\D/g, '')) : NaN,
    art: /halb/.test(art) ? 'halb' : /öffentlich/.test(art) ? 'oeff' : /auto/.test(art) ? 'fahrzeug' : '',
    halter: /firma/.test(art) ? 'firma' : 'person',
    ab: ab.startsWith(jahr + '-') ? ab : jahr + '-01-01',
  });
  return { ...e, von: (von || 'unbekannt') + ' (Handy)', am: (isNaN(zeit) ? new Date() : zeit).toISOString() };
}

/** o: wie bei setupThg, dazu o.fetch. t: handle, check und uebernehmen aus thg.js */
function setupFormular(o, t) {
  const cfg = o.config.thg.formular;
  if (!cfg) return { start() {} };
  let timer = null, laeuft = null, neuerSchluessel = '', offen = null;
  let letztes = { am: '', fehler: '', nicht: [] }; // Ergebnis der letzten Abfrage auf diesem PC

  async function laden() {
    const store = o.getStore(), f = await store.getFile(cfg.path);
    if (!f) return { v: null, sha: null };
    try { return { v: JSON.parse(unseal(store.fileKey, JSON.parse(f.content.toString('utf8')).box, AAD).toString('utf8')), sha: f.sha }; } catch (e) {
      throw new LoginError('Die Verbindung zum Google-Formular kann nicht gelesen werden.', 'data');
    }
  }
  function sichern(v, sha, text) {
    const store = o.getStore(), outer = { v: 1, box: seal(store.fileKey, Buffer.from(JSON.stringify(v), 'utf8'), AAD) };
    return store.putFile(cfg.path, Buffer.from(JSON.stringify(outer, null, 1), 'utf8'), sha, text);
  }

  async function rufe(url, daten, sekunden = 30) {
    let r, text;
    try {
      // Google antwortet mit einer Weiterleitung, die Antwort selbst wird danach mit GET geholt
      r = await o.fetch(url, { method: 'POST', body: JSON.stringify(daten), headers: { 'content-type': 'text/plain;charset=utf-8' }, credentials: 'omit', signal: AbortSignal.timeout(sekunden * 1000) });
      text = await r.text();
    } catch (e) { throw new LoginError('Google ist gerade nicht erreichbar.', 'netz'); }
    let d = null;
    try { d = JSON.parse(text); } catch (e) { /* unten */ }
    if (!d || typeof d !== 'object') {
      if (/accounts\.google\.com/.test(r.url || '') || r.status === 401 || r.status === 403) throw new LoginError('Google verlangt eine Anmeldung. Bitte bei der Bereitstellung unter „Zugriff“ die Option „Jeder“ auswählen.', 'zugriff');
      throw new LoginError('Das Google-Skript hat nicht richtig geantwortet. Bitte prüfen, ob die ganze Vorlage eingefügt und als Web-App bereitgestellt ist.', 'antwort');
    }
    if (!d.ok) throw new LoginError(FEHLER[d.code] || 'Fehler im Google-Skript: ' + String(d.fehler || d.code || 'unbekannt').slice(0, 200), d.code || 'skript');
    return d;
  }

  /** Kann man das Formular ohne Google-Anmeldung öffnen? null: gerade nicht feststellbar */
  async function erreichbar(url) {
    try {
      const r = await o.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
      return r.status === 401 || r.status === 403 || /accounts\.google\.com/.test(r.url || '') ? false : r.ok ? true : null;
    } catch (e) { return null; }
  }

  async function abfragen() {
    const { v } = await laden();
    if (!v) { letztes = { am: '', fehler: '', nicht: [] }; return []; }
    const d = await rufe(v.url, { aktion: 'holen', schluessel: v.schluessel });
    const gut = [], nicht = [];
    for (const a of (Array.isArray(d.eintraege) ? d.eintraege : []).slice(0, 50)) {
      try { gut.push(eintrag(a, t.check)); } catch (e) { nicht.push(String(a.wer || 'ohne Namen').slice(0, 80) + ': ' + e.message); }
    }
    let neu = [];
    if (gut.length) {
      if (!o.active()) return [];
      neu = await t.uebernehmen(gut);
      await rufe(v.url, { aktion: 'fertig', schluessel: v.schluessel, ids: gut.map((x) => x.id) });
    }
    letztes = { am: new Date().toISOString(), fehler: '', nicht };
    return neu;
  }

  /** Fragt nach neuen Antworten. Läuft schon eine Abfrage, wird auf diese gewartet. */
  function holen() {
    if (laeuft) return laeuft;
    laeuft = abfragen().catch((e) => { letztes = { ...letztes, fehler: e.message }; throw e; }).finally(() => { laeuft = null; });
    return laeuft;
  }

  async function still() {
    if (!o.active()) return;
    let neu;
    try { neu = await holen(); } catch (e) { return; } // steht im Fenster „Handy-Formular“, der nächste Versuch kommt von selbst
    if (!neu.length) return;
    const namen = neu.slice(0, 3).map((x) => x.wer).join(', ') + (neu.length > 3 ? ' und ' + (neu.length - 3) + ' weitere' : '');
    // Etwas später, damit bei gustl auch die Meldung zum Backup zu sehen ist
    setTimeout(() => { if (o.active()) o.melden({ ok: true, titel: neu.length === 1 ? 'Neuer THG-Kunde vom Handy' : neu.length + ' neue THG-Kunden vom Handy', text: namen + (neu.length === 1 ? ', eingetragen von ' + neu[0].von.replace(/ \(Handy\)$/, '') : '') + '.' }); }, 1500);
  }

  // Schlüssel und Adresse des Skripts bleiben im Hauptprozess, die Seite bekommt nur die Links zum Formular
  const fuerSeite = (v) => (v ? { ok: true, verbunden: true, formular: v.formular, bearbeiten: v.bearbeiten, offen, ...letztes } : { ok: true, verbunden: false });

  t.handle('formularStand', async () => {
    const { v } = await laden();
    if (v) offen = await erreichbar(v.formular);
    return fuerSeite(v);
  });
  t.handle('formularVorlage', () => ({ ok: true, text: fs.readFileSync(path.join(__dirname, 'google-formular.gs'), 'utf8') }));
  t.handle('formularVerbinden', async (url, jahre) => {
    const ziel = adresse(url, o.formularTest), vorher = await laden();
    if (vorher.v) throw new LoginError('Es ist schon ein Google-Formular verbunden.', 'changed');
    // Bei einem zweiten Versuch derselbe Schlüssel, falls nur die Antwort verloren ging
    neuerSchluessel = neuerSchluessel || crypto.randomBytes(32).toString('hex');
    const d = await rufe(ziel, { aktion: 'verbinden', schluessel: neuerSchluessel, jahre: (Array.isArray(jahre) ? jahre : []).filter((j) => Number.isInteger(j) && j >= 2026 && j <= 2100).slice(0, 30) }, 90);
    const link = (l) => typeof l === 'string' && (/^https:\/\/docs\.google\.com\/[\w\-./?=&]+$/.test(l) || (!!o.formularTest && l.startsWith(o.formularTest)));
    if (!link(d.formular) || !link(d.bearbeiten)) throw new LoginError('Das Google-Skript hat keinen Link zum Formular geliefert.', 'antwort');
    const v = { url: ziel, schluessel: neuerSchluessel, formular: d.formular, bearbeiten: d.bearbeiten, von: o.user().fullName, am: new Date().toISOString() };
    await sichern(v, vorher.sha, 'TransOil: Handy-Formular verbunden');
    neuerSchluessel = '';
    letztes = { am: '', fehler: '', nicht: [] };
    offen = await erreichbar(v.formular);
    return fuerSeite(v);
  });
  t.handle('formularHolen', async () => {
    const neu = await holen().catch(() => []);
    return { ...fuerSeite((await laden()).v), neu: neu.length };
  });
  t.handle('formularTrennen', async () => {
    const { v, sha } = await laden();
    if (!v) return fuerSeite(null);
    // Ist das Skript nicht mehr da, trotzdem hier trennen
    try { await rufe(v.url, { aktion: 'trennen', schluessel: v.schluessel }); } catch (e) { if (e.code === 'netz') throw e; }
    await sichern(null, sha, 'TransOil: Handy-Formular getrennt');
    return fuerSeite(null);
  });

  function start() {
    setTimeout(still, 5000);
    if (!timer) timer = setInterval(still, o.formularSekunden * 1000 || Math.max(1, Number(cfg.minutes) || 2) * 60000);
  }
  return { start };
}

module.exports = { setupFormular, adresse, eintrag };
