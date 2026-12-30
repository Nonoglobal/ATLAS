'use strict';
// Fernsteuerung durch das TransOil Terminal Dev: Pause für alle PCs und „erst updaten, dann arbeiten“ für einzelne PCs.
//  - Die Befehle liegen im Speicher-Repo (steuerung/befehle.json) und sind digital unterschrieben. Den geheimen Schlüssel gibt es
//    nur auf dem Entwickler-PC. Hier steckt nur der öffentliche Teil (desktop/steuerung.json). Wer nur den Speicher verändern kann,
//    kann damit niemanden aussperren.
//  - Eine Pause endet spätestens nach 24 Stunden von selbst, auch ohne Internet und auch, wenn sie niemand beendet.
//  - Die Update-Pflicht sperrt nur, wenn wirklich ein neueres, gültig unterschriebenes Update zum Laden bereitliegt.
//  - Jeder PC meldet beim Start Name, Version und Nutzer. Lesen kann das nur der Entwickler-PC (versiegelt mit seinem Schlüssel).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { b64, unb64 } = require('./vault');
const keys = require('./keys');
const { compareVersions } = require('./updater');

const BEFEHLE = 'steuerung/befehle.json';
const PC_ORDNER = 'steuerung/pcs';
const MAX_PAUSE = 24 * 3600e3;
const INFO_PC = 'transoil:pc';
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const ID_RE = /^[0-9a-f-]{36}$/;
const nachricht = (inhalt) => Buffer.from('transoil-steuerung-v1|' + inhalt, 'utf8');

// ---------- Schlüssel und Unterschrift (das Terminal Dev benutzt dieselben Funktionen) ----------
function neueSchluessel() {
  const sign = Buffer.from(crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32));
  const box = keys.newPrivate();
  return { geheim: { sign: b64(sign), box: b64(box) }, oeffentlich: oeffentlich({ sign: b64(sign), box: b64(box) }) };
}
const privat = (sign) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, unb64(sign)]), format: 'der', type: 'pkcs8' });
function oeffentlich(geheim) {
  return { sign: b64(crypto.createPublicKey(privat(geheim.sign)).export({ format: 'der', type: 'spki' }).subarray(-32)), box: keys.publicOf(unb64(geheim.box)) };
}
function unterschreiben(geheim, befehle) {
  const inhalt = JSON.stringify(befehle);
  return { v: 1, inhalt, sig: b64(crypto.sign(null, nachricht(inhalt), privat(geheim.sign))) };
}

const zeit = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : NaN; };
/** Prüft Unterschrift und Aufbau. Gibt die Befehle zurück oder null. */
function pruefen(pub, datei) {
  try {
    if (!datei || typeof datei.inhalt !== 'string' || datei.inhalt.length > 200000) return null;
    const raw = unb64(pub);
    if (raw.length !== 32) return null;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
    if (!crypto.verify(null, nachricht(datei.inhalt), key, unb64(datei.sig))) return null;
    const d = JSON.parse(datei.inhalt);
    if (!d || d.v !== 1 || !Number.isInteger(d.nr)) return null;
    let pause = null;
    if (d.pause) {
      const von = zeit(d.pause.von), bis = Math.min(zeit(d.pause.bis), von + MAX_PAUSE);
      if (Number.isFinite(bis)) pause = { von, bis, text: String(d.pause.text || '').slice(0, 300), ausser: (Array.isArray(d.pause.ausser) ? d.pause.ausser : []).map(String) };
    }
    const pflicht = {};
    for (const [id, p] of Object.entries(d.pflicht || {})) if ((id === '*' || ID_RE.test(id)) && p && /^\d+\.\d+\.\d+$/.test(p.mindest)) pflicht[id] = { mindest: p.mindest, am: String(p.am || '') };
    return { v: 1, nr: d.nr, am: String(d.am || ''), schau: String(d.schau || '').slice(0, 40), still: d.still === true, pause, pflicht };
  } catch (e) { return null; }
}

/** Gilt für diesen PC gerade eine Pause? */
function pauseFuer(b, id, jetzt = Date.now()) {
  const p = b && b.pause;
  return p && jetzt >= p.von - 5 * 60e3 && jetzt < p.bis && !p.ausser.includes(id) ? { bis: p.bis, text: p.text } : null;
}
/** Muss dieser PC erst updaten? Gibt die verlangte Mindestversion zurück oder ''. */
function pflichtFuer(b, id, version) {
  const alle = [b && b.pflicht['*'], b && b.pflicht[id]].filter((p) => p && compareVersions(version, p.mindest) < 0).map((p) => p.mindest);
  return alle.sort(compareVersions).pop() || '';
}

/** Legt die Meldung eines PCs versiegelt in den Speicher. */
async function pcSchreiben(store, box, info) {
  const p = PC_ORDNER + '/' + info.id + '.json';
  for (let i = 0; i < 4; i++) {
    try {
      const alt = await store.getFile(p);
      const inhalt = JSON.stringify({ v: 1, box: keys.sealTo(box, Buffer.from(JSON.stringify(info), 'utf8'), INFO_PC) });
      await store.putFile(p, Buffer.from(inhalt, 'utf8'), alt && alt.sha, 'TransOil: PC gemeldet');
      return true;
    } catch (e) {
      if (e.code !== 'conflict') throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
    }
  }
  return false;
}

// ---------- Im Hauptprogramm ----------
/**
 * @param {object} o
 * @param {object} o.keys       öffentliche Schlüssel { sign, box }
 * @param {string} o.dir        Ordner für die gemerkten Befehle
 * @param {Function} o.version  () => Version, die gerade gilt
 * @param {Function} o.getStore Login-Speicher (getFile/putFile)
 * @param {Function} o.updateDa () => Promise<{version,size,date}|null> sucht ein neueres Update
 * @param {Function} o.onSchau  im Terminal Dev wurde etwas veröffentlicht: gleich nach Updates sehen
 * @param {Function} o.onStill  (an) => stille Updates bei geschlossenem Programm ein- oder ausschalten (beim Start und bei jeder Änderung)
 * @param {Function} o.onChange wird gerufen, wenn sich die Sperre ändert
 */
function setupSteuerung(o) {
  const file = path.join(o.dir, 'steuerung.json');
  const an = !!(o.keys && o.keys.sign && o.keys.box);
  const lesen = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; } };
  const mem = lesen();
  if (!ID_RE.test(mem.id || '')) mem.id = crypto.randomUUID();
  // Neuer Entwickler-Schlüssel: gemerkte Befehle des alten gelten nicht mehr
  if (mem.key !== (an ? o.keys.sign : '')) { mem.key = an ? o.keys.sign : ''; mem.datei = null; }
  const merken = () => { try { fs.mkdirSync(o.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(mem)); } catch (e) { /* nächstes Mal */ } };
  if (an) merken();

  let befehle = an ? pruefen(o.keys.sign, mem.datei) : null;
  let update = null;      // Update, das wegen der Pflicht zuerst installiert werden muss
  let stand = '';
  let timer = null, laeuft = null;

  const status = () => {
    const pause = pauseFuer(befehle, mem.id);
    const mindest = pflichtFuer(befehle, mem.id, o.version());
    return { pause, pflicht: mindest && update ? { mindest, ...update } : null };
  };
  function melden() {
    const s = status(), neu = JSON.stringify(s);
    if (neu === stand) return;
    stand = neu;
    o.onChange(s);
  }

  let still = null;
  function stillMelden() {
    const neu = !!(befehle && befehle.still);
    if (neu === still || !o.onStill) return;
    still = neu; o.onStill(neu);
  }

  async function holen() {
    if (!an) return;
    const store = o.getStore();
    if (!store || !store.configured()) return;
    try {
      const f = await store.getFile(BEFEHLE);
      const datei = f ? JSON.parse(f.content.toString('utf8')) : null;
      const neu = pruefen(o.keys.sign, datei);
      // Ältere Befehle noch einmal unterschieben geht nicht: die Nummer muss steigen
      if (neu && (!befehle || neu.nr > befehle.nr)) {
        const schau = neu.schau && neu.schau !== (befehle && befehle.schau);
        befehle = neu; mem.datei = datei; merken();
        if (schau && o.onSchau) o.onSchau();
      }
    } catch (e) { /* kein Internet: der gemerkte Stand gilt weiter, eine Pause höchstens bis zu ihrem Ende */ }
    stillMelden();
    await pflichtPruefen();
    melden();
  }
  async function pflichtPruefen() {
    const mindest = pflichtFuer(befehle, mem.id, o.version());
    if (!mindest) { update = null; return; }
    if (update) return;
    try { const u = await o.updateDa(); update = u ? { version: u.version, size: u.size, date: u.date } : null; } catch (e) { update = null; }
  }
  const einmal = () => { if (!laeuft) laeuft = holen().finally(() => { laeuft = null; }); return laeuft; };

  /** Meldet dem Entwickler-PC, dass es diesen PC gibt (beim Start und nach der Anmeldung). */
  let gemeldet = '';
  async function pcMelden(user) {
    if (!an) return;
    const store = o.getStore();
    if (!store || !store.configured()) return;
    if (user) mem.user = user;
    const kennung = (mem.user || '') + '|' + o.version();
    if (gemeldet === kennung) return;
    gemeldet = kennung;
    mem.start = new Date().toISOString();
    const info = { v: 1, id: mem.id, name: os.hostname().slice(0, 80), user: String(mem.user || '').slice(0, 80), version: o.version(), start: mem.start, still: !!(befehle && befehle.still) };
    merken();
    if (!await pcSchreiben(store, o.keys.box, info).catch(() => false)) gemeldet = '';
  }

  function start(sekunden) {
    if (!an || timer) return;
    let n = 0;
    const alle = Math.max(1, Math.round(sekunden / 5));
    // Alle 5 Sekunden prüfen, ob eine Pause abgelaufen ist; nur jedes n-te Mal online nachsehen
    timer = setInterval(() => { if (++n % alle === 0) einmal(); else melden(); }, 5000);
  }

  return { an, id: mem.id, status, holen: einmal, start, pcMelden };
}

/** Öffnet die Meldung eines PCs (nur im Terminal Dev, dort liegt der geheime Schlüssel). */
function pcLesen(geheim, datei) {
  try { return JSON.parse(keys.openSealed(unb64(geheim.box), datei.box, INFO_PC).toString('utf8')); } catch (e) { return null; }
}

module.exports = { setupSteuerung, neueSchluessel, oeffentlich, unterschreiben, pruefen, pauseFuer, pflichtFuer, pcLesen, pcSchreiben, BEFEHLE, PC_ORDNER, MAX_PAUSE };
