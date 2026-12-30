'use strict';
// Warteliste und Veröffentlichen. Fertig gebaute Versionen liegen im Speicher, sind für die PCs aber unsichtbar,
// solange ihre Unterschrift auf „.wartet“ endet. Veröffentlichen heißt: Unterschrift in „.sig“ umbenennen.
// Benutzt vom Terminal Dev und als Ersatzweg von scripts/freigeben.js (GitHub Actions).
const { compareVersions } = require('./updater');
const { PAKET_RE } = require('./seiten');

const SETUP_RE = /^TransOil-Setup-(\d+\.\d+\.\d+)\.exe$/;
const ENDEN = ['sig', 'wartet', 'zurueck'];

/** @param {Array} releases  @returns {Array} neueste zuerst: { version, setup, seiten: null|'sig'|'wartet'|'zurueck', programm, am, groesse, ... } */
function versionen(releases, kanal) {
  const nach = new Map();
  for (const r of releases) {
    if (!r || r.tag_name !== kanal) continue;
    for (const a of r.assets || []) {
      const s = SETUP_RE.exec(a.name), p = PAKET_RE.exec(a.name), m = s || p;
      if (!m) continue;
      const v = nach.get(m[1]) || { version: m[1], setup: null, seiten: null, programm: '', am: '', groesse: 0, sig: {} };
      nach.set(m[1], v);
      const art = s ? 'setup' : 'seiten', sig = (r.assets || []).find((x) => ENDEN.some((e) => x.name === a.name + '.' + e));
      if (sig) { v[art] = sig.name.split('.').pop(); v.sig[art] = { id: sig.id, name: a.name }; }
      if (s) { v.am = a.created_at || ''; v.groesse = a.size; } else { v.programm = p[2]; v.klein = a.size; }
    }
  }
  return [...nach.values()].filter((v) => v.setup).sort((a, b) => compareVersions(b.version, a.version));
}

const freigegeben = (l) => l.find((v) => v.setup === 'sig') || null;
/** Geht das ohne Neustart? Nur wenn sich am Windows-Programm selbst nichts geändert hat. */
const gehtKlein = (v, l) => { const f = freigegeben(l); return !!(v.seiten && v.programm && f && f.programm === v.programm); };

/** @param {Function} umbenennen (assetId, neuerName) => Promise */
async function veroeffentlichen(l, version, klein, umbenennen) {
  const v = l.find((x) => x.version === version);
  if (!v) throw new Error('Version ' + version + ' liegt nicht bereit.');
  if (klein && !gehtKlein(v, l)) throw new Error('Version ' + version + ' ändert auch das Windows-Programm und geht nur als normales Update.');
  // Erst die Seiten, dann das Setup: so bietet kein PC kurz das große Update an
  if (klein && v.seiten !== 'sig') await umbenennen(v.sig.seiten.id, v.sig.seiten.name + '.sig');
  if (v.setup !== 'sig') await umbenennen(v.sig.setup.id, v.sig.setup.name + '.sig');
}
async function zuruecknehmen(l, version, umbenennen) {
  const v = l.find((x) => x.version === version);
  if (!v || (v.setup !== 'sig' && v.seiten !== 'sig')) throw new Error('Version ' + version + ' ist nicht veröffentlicht.');
  if (l.filter((x) => x.setup === 'sig').length < 2) throw new Error('Das ist die einzige veröffentlichte Version.');
  for (const art of ['setup', 'seiten']) if (v[art] === 'sig') await umbenennen(v.sig[art].id, v.sig[art].name + '.zurueck');
}

module.exports = { versionen, freigegeben, gehtKlein, veroeffentlichen, zuruecknehmen };
