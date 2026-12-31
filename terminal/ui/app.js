// Oberfläche des TransOil Terminal Dev
import { Mindmap } from './mindmap.js';
import { editor, vergleich } from './code.js';

const dev = window.dev, $ = (s) => document.querySelector(s);
function h(tag, a = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(a)) if (v == null || v === false) continue; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  for (const k of kinder.flat(9)) if (k != null && k !== false) e.append(k);
  return e;
}
const fuellen = (e, ...k) => e.replaceChildren(...k.flat().filter((x) => x != null && x !== false));
const uhr = (d) => new Date(d).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
function wann(d) {
  const m = (Date.now() - new Date(d)) / 6e4, t = new Date(d), heute = new Date(), gestern = new Date(Date.now() - 864e5);
  if (m < 1.5) return 'gerade eben'; if (m < 60) return 'vor ' + Math.round(m) + ' Minuten';
  if (t.toDateString() === heute.toDateString()) return 'heute, ' + uhr(d); if (t.toDateString() === gestern.toDateString()) return 'gestern, ' + uhr(d);
  return t.toLocaleDateString('de-AT', { day: 'numeric', month: 'long' }) + ', ' + uhr(d);
}
const anzahl = (n, ein, mehr) => n + ' ' + (n === 1 ? ein : mehr);
let meldeTimer;
function melden(text, schlecht) { const m = $('#meldung'); m.textContent = text; m.className = 'an' + (schlecht ? ' schlecht' : ''); clearTimeout(meldeTimer); meldeTimer = setTimeout(() => { m.className = schlecht ? 'schlecht' : ''; }, schlecht ? 7000 : 3600); }
async function ruf(fn, knopf) {
  const alt = knopf && knopf.textContent; if (knopf) { knopf.disabled = true; }
  try { const r = await fn(); if (!r.ok) { if (r.code === 'verbinden') tafel('verbindung'); melden(r.error, true); return null; } return r; } finally { if (knopf) { knopf.disabled = false; knopf.textContent = alt; } }
}

let S = null, blasen = new Map(), notizen = {}, entwuerfe = {}, filter = 'alles', ereignis = null, offen = null, vorgaenge = [], befehle = null, updatesKenn = '', frage = { was: '', bis: 0 };
const mm = new Mindmap($('#karte'), { klick: (id) => oeffnen(id), leer: () => { if (ereignis) ereignisWaehlen(null); else if (offen || auf) zu(); }, hover: (id) => erfassen(id), kamera: (k) => leiste(k) }, { szene: $('#szene'), radar: $('#radar') });

// ---------- Schloss ----------
const pw = $('#pw'), schloss = $('#schloss'), kugeln = [...document.querySelectorAll('.kugeln b')];
function kugelnZeigen() { const v = pw.value; kugeln.forEach((k, i) => { k.textContent = v[i] || ''; k.classList.toggle('voll', i < v.length); k.classList.toggle('naechste', i === v.length); }); }
let prueft = false;
async function versuchen() {
  if (prueft || !pw.value) return;
  prueft = true;
  const r = await dev.oeffnen(pw.value);
  prueft = false;
  if (!r.ok) {
    schloss.querySelector('p').textContent = pw.value !== pw.value.toUpperCase() ? 'Bitte in Großbuchstaben.' : r.error;
    schloss.classList.remove('falsch'); void schloss.offsetWidth; schloss.classList.add('falsch');
    setTimeout(() => { pw.value = ''; kugelnZeigen(); }, 380);
    return;
  }
  schloss.classList.add('auf'); pw.blur();
  const [n, e] = await Promise.all([dev.gemerkt('notizen'), dev.gemerkt('entwuerfe')]);
  notizen = n.wert || {}; entwuerfe = e.wert || {};
  setTimeout(() => { mm.an = true; document.body.classList.remove('zu'); if (S && !S.leer) zeigen(); gleiten(); }, 560);
}
pw.addEventListener('input', () => { schloss.classList.remove('falsch'); schloss.querySelector('p').textContent = 'Passwort eingeben'; kugelnZeigen(); if (pw.value.length === 3) setTimeout(versuchen, 230); });
schloss.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); versuchen(); });
schloss.addEventListener('pointerdown', (e) => { e.preventDefault(); pw.focus(); });
function sperren() { mm.maus = null; zu(true); mm.an = false; document.body.classList.add('zu'); schloss.className = ''; schloss.querySelector('p').textContent = 'Passwort eingeben'; pw.value = ''; kugelnZeigen(); setTimeout(() => pw.focus(), 50); }
dev.beiGesperrt(sperren);
kugelnZeigen(); setTimeout(() => pw.focus(), 60);

// ---------- Stand ----------
dev.beiLaden(() => { $('#status').className = 'laedt'; if (!S || S.leer) $('#status span').textContent = 'Lädt …'; });
dev.beiStand((neu) => {
  const alt = S && !S.leer ? S : null; S = neu;
  const st = $('#status'); st.className = neu.fehler ? 'fehler' : '';
  st.querySelector('span').textContent = neu.fehler ? 'Keine Verbindung' : neu.baut ? 'Version ' + neu.baut + ' wird gebaut' : 'Version ' + (neu.version || '?') + (neu.verbunden.token ? ', live' : '');
  st.title = neu.fehler || 'Zuletzt geladen um ' + uhr(neu.geladen || Date.now()) + '. Klicken lädt neu.';
  const un = document.querySelector('[data-tafel=updates]'), n = (neu.warten || []).filter((v) => v.neuer).length; un.querySelector('em')?.remove(); if (n) un.append(h('em', {}, n));
  // Nur neu zeichnen, wenn sich wirklich etwas geändert hat
  const kenn = JSON.stringify([neu.warten, neu.baut, neu.wartenFehler]);
  if (auf === 'updates' && !neu.leer && kenn !== updatesKenn) updatesBlatt();
  if (auf === 'verlauf' && !neu.leer && (!alt || alt.commit !== neu.commit || kenn !== updatesKenn)) setTimeout(() => { if (auf === 'verlauf') ganzerVerlauf(I.querySelector('.blatt')); });
  updatesKenn = kenn;
  document.querySelector('[data-tafel=verbindung]').classList.toggle('punkt', !neu.verbunden.aktiv);
  if (neu.fehler && !alt) melden(neu.fehler, true);
  if (neu.leer) return;
  if (mm.an) zeigen(alt);
  if (alt && alt.commit !== neu.commit) melden('Neu im Programm: ' + neu.verlauf[0].titel);
  else if (alt) { const a = neu.arbeiten.find((x) => !alt.arbeiten.some((y) => y.pr === x.pr)); if (a) melden('Wird gerade gebaut: ' + a.titel); }
  vorgaengeLaden();
  if (offen && blasen.has(offen.id) && alt && alt.commit !== neu.commit && !Object.keys(entwuerfe).some((k) => k.startsWith(offen.id + '#'))) oeffnen(offen.id, offen.reiter, true);
});
$('#status').addEventListener('click', () => ruf(() => dev.laden()));

const weg = (id) => { const l = []; for (let b = blasen.get(id); b; b = blasen.get(b.in)) l.unshift(b); return l; };
function zeigen(alt) {
  blasen = new Map(S.blasen.map((b) => [b.id, { ...b, art: '', index: -1, arbeiten: [] }]));
  for (const a of S.arbeiten) for (const f of a.frisch) if (!blasen.has(f.id) && blasen.has(f.in)) blasen.set(f.id, { ...f, art: 'geist', stand: 'geplant', index: -1, arbeiten: [], offen: [], dateien: [], zeilen: 0 });
  S.verlauf.forEach((v, i) => [...v.neu, ...v.geaendert].forEach((id) => { const b = blasen.get(id); if (b && b.index < 0) b.index = i; }));
  for (const a of S.arbeiten) for (const id of [...a.neu, ...a.geaendert]) if (blasen.has(id)) blasen.get(id).arbeiten.push(a);
  karteSetzen(!!alt && (alt.commit !== S.commit || alt.arbeiten.length !== S.arbeiten.length));
  verlaufZeigen(); filterZeigen();
}
function karteSetzen(feiern) {
  const l = [];
  for (const b of blasen.values()) {
    const v = S.verlauf[b.index], tage = v ? (Date.now() - new Date(v.datum)) / 864e5 : 99;
    l.push({ id: b.id, in: b.in, name: b.name, stand: b.stand, art: b.art, glut: v && tage < 7 ? Math.max(.12, 1 - b.index / 7) : 0, arbeit: b.arbeiten.length > 0 });
    b.offen.forEach((t, i) => l.push({ id: 'idee:' + b.id + ':' + i, in: b.id, name: t, art: 'idee' }));
    (notizen[b.id] || []).forEach((n) => l.push({ id: 'notiz:' + n.id, in: b.id, name: n.text.length > 60 ? n.text.slice(0, 58) + ' …' : n.text, art: 'idee', eigen: true }));
  }
  mm.setzen(l, { feiern });
}

// ---------- Messwerte: erfasste Funktion oben rechts, Leiste unten. Alles echte Werte, nichts Ausgedachtes. ----------
const zahlen = (n) => n.toLocaleString('de-AT');
function erfassen(id) {
  if (!S || S.leer || !blasen.size) return;
  const k = id && mm.knoten.get(id), b = blasen.get(k && k.idee ? k.in : id), ziel = $('#erfasst'), l = [...blasen.values()], zeile = (n, w, art) => w ? h('div', { class: art || '' }, h('dt', {}, n), h('dd', {}, w)) : null;
  const v = b && S.verlauf[b.index], jung = S.verlauf[0];
  ziel.classList.toggle('ziel', !!b);
  fuellen(ziel, h('small', {}, b ? weg(b.id).slice(0, -1).map((x) => x.name).join(' / ') || 'Alles zusammen' : 'Überblick'), h('h2', {}, k && k.idee ? k.name : b ? b.name : 'TransOil'), k && k.idee && h('p', {}, k.eigen ? 'Deine Notiz' : 'Idee für später'),
    h('dl', {}, b ? [zeile('Code', b.zeilen ? zahlen(b.zeilen) + ' Zeilen' : ''), zeile('Dateien', b.dateien.length ? b.dateien.slice(0, 3).map((x) => x.split('/').pop()).join(', ') + (b.dateien.length > 3 ? ' +' + (b.dateien.length - 3) : '') : ''), zeile('Geändert', v ? wann(v.datum) : 'länger her'), zeile('Stand', b.arbeiten.length ? 'in Arbeit' : { pausiert: 'nicht im Programm', geplant: 'geplant' }[b.stand] || 'im Programm', b.arbeiten.length ? 'signal' : '')]
      : [zeile('Funktionen', zahlen(l.length)), zeile('In Arbeit', String(l.filter((x) => x.arbeiten.length).length), l.some((x) => x.arbeiten.length) ? 'signal' : ''), zeile('Version', S.version || ''), zeile('Zuletzt', jung ? wann(jung.datum) : '')]));
}
const LEISTE = {}; let kameraJetzt = null;
function leiste(k) {
  const e = $('#leiste'); if (k) kameraJetzt = k;
  if (!e.firstChild) for (const [w, n] of [['zeit', 'Zeit'], ['kurs', 'Kurs'], ['neigung', 'Neigung'], ['abstand', 'Zoom'], ['stand', 'Codestand'], ['geladen', 'Geladen'], ['rechner', 'PC'], ['hilfe', '']]) e.append(h('span', { class: w }, n && h('small', {}, n), LEISTE[w] = h('b')));
  const c = kameraJetzt || { az: 0, ne: 0, ab: 0 }, da = S && !S.leer, w = { zeit: new Date().toLocaleTimeString('de-AT'), kurs: String(Math.round(c.az) % 360).padStart(3, '0') + '°', neigung: Math.round(c.ne) + '°', abstand: c.ab ? Math.round(180000 / c.ab) + ' %' : '…', stand: da ? S.commit.slice(0, 7) : '…', geladen: da ? uhr(S.geladen || Date.now()) : '…', rechner: (S && S.pc) || '…', hilfe: 'Ziehen dreht, rechte Maustaste schiebt, Mausrad zoomt' };
  for (const n in w) if (LEISTE[n].textContent !== w[n]) LEISTE[n].textContent = w[n];
}
leiste(); setInterval(() => leiste(), 1000);

// ---------- Filter, Verlauf, Suche ----------
const mitEltern = (ids) => new Set(ids.flatMap((id) => weg(id).map((b) => b.id)));
function filterSatz() {
  if (ereignis) return mitEltern([...ereignis.neu, ...ereignis.geaendert].filter((id) => blasen.has(id)));
  const l = [...blasen.values()];
  if (filter === 'geaendert') return mitEltern(l.filter((b) => b.index >= 0).map((b) => b.id));
  if (filter === 'arbeit') return mitEltern(l.filter((b) => b.arbeiten.length).map((b) => b.id));
  if (filter === 'ideen') { const s = mitEltern(l.filter((b) => b.offen.length || (notizen[b.id] || []).length || b.stand !== 'aktiv').map((b) => b.id)); for (const k of mm.knoten.keys()) if (/^(idee|notiz):/.test(k)) s.add(k); return s; }
  return null;
}
function filterZeigen() {
  const l = [...blasen.values()], zahl = { geaendert: l.filter((b) => b.index >= 0).length, arbeit: l.filter((b) => b.arbeiten.length).length, ideen: l.reduce((s, b) => s + b.offen.length + (notizen[b.id] || []).length, 0) };
  for (const b of document.querySelectorAll('#filter button')) { b.classList.toggle('an', b.dataset.f === filter); b.querySelector('em')?.remove(); if (zahl[b.dataset.f]) b.append(h('em', {}, zahl[b.dataset.f])); }
  mm.nur = filterSatz(); gleiten(); erfassen(mm.maus);
}
function gleiten() { const b = $('#filter .an'), g = $('#filter .gleiter'); if (b) { g.style.width = b.offsetWidth + 'px'; g.style.transform = `translateX(${b.offsetLeft}px)`; } }
document.fonts.ready.then(gleiten);
$('#filter').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; ereignis = null; verlaufMarkieren(); filterZeigen(); if (filter === 'arbeit' && !S.arbeiten.length) melden('Gerade wird an nichts gearbeitet.'); if (!offen) mm.alles(); });
$('#lupe').addEventListener('click', (e) => { const z = Number((e.target.closest('button') || { dataset: { z: 1 } }).dataset.z); if (isNaN(z)) mm.kippen(); else if (z) mm.zoom(z); else mm.alles(); });

function verlaufZeigen() {
  const ol = $('#zeit ol'), erst = !ol.children.length;
  ol.replaceChildren(...S.verlauf.map((v, i) => {
    const n = v.neu.length, g = v.geaendert.length, was = n || g ? [n && n + ' neu', g && g + ' geändert'].filter(Boolean).join(', ') : 'unter der Haube';
    const li = h('li', { class: i < 3 ? 'frisch' : '', tabIndex: 0, onclick: () => ereignisWaehlen(ereignis === v ? null : v), onkeydown: (e) => { if (e.key === 'Enter') e.target.click(); } }, v.titel, h('small', {}, wann(v.datum) + ', ' + was));
    li.style.animationDelay = erst ? .7 + Math.min(i, 14) * .045 + 's' : '0s'; if (!erst) li.style.animationDuration = '.01s'; li.v = v;
    return li;
  }));
  if (ereignis) ereignis = S.verlauf.find((v) => v.sha === ereignis.sha) || null;
  verlaufMarkieren();
}
function verlaufMarkieren() { for (const li of $('#zeit ol').children) li.classList.toggle('an', li.v === ereignis); }
function ereignisWaehlen(v) {
  if (v && !v.neu.length && !v.geaendert.length) return melden('Diese Änderung betrifft keine einzelne Funktion.');
  ereignis = v; verlaufMarkieren(); mm.nur = filterSatz(); if (!offen) mm.alles();
  if (v) for (const id of [...v.neu, ...v.geaendert]) { const k = mm.knoten.get(id); if (k) mm.ringe.push({ k, start: performance.now() + Math.random() * 260 }); }
}

const such = $('#such'), liste = $('#treffer'); let platz = 0;
function suchen() {
  const q = such.value.trim().toLowerCase();
  if (!q) { liste.hidden = true; return; }
  const l = [...blasen.values()].map((b) => ({ b, p: b.name.toLowerCase().startsWith(q) ? 3 : b.name.toLowerCase().includes(q) ? 2 : (b.text + ' ' + b.dateien.join(' ')).toLowerCase().includes(q) ? 1 : 0 })).filter((x) => x.p).sort((a, b) => b.p - a.p).slice(0, 9);
  platz = Math.min(platz, Math.max(0, l.length - 1)); liste.hidden = false;
  liste.replaceChildren(...(l.length ? l.map(({ b }, i) => h('li', { class: i === platz ? 'an' : '', onpointerdown: (e) => { e.preventDefault(); wahl(b.id); } }, b.name, h('small', {}, weg(b.id).slice(1, -1).map((x) => x.name).join(' / ') || 'TransOil'))) : [h('li', {}, 'Nichts gefunden')]));
  liste.l = l;
}
function wahl(id) { such.value = ''; liste.hidden = true; such.blur(); oeffnen(id); }
such.addEventListener('input', () => { platz = 0; suchen(); });
such.addEventListener('blur', () => { liste.hidden = true; });
such.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); platz = Math.max(0, platz + (e.key === 'ArrowDown' ? 1 : -1)); suchen(); } else if (e.key === 'Enter' && liste.l && liste.l[platz]) wahl(liste.l[platz].b.id); else if (e.key === 'Escape') { such.value = ''; such.blur(); }
});
addEventListener('keydown', (e) => {
  if (document.body.classList.contains('zu')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); such.focus(); } else if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement !== such) { if (offen || $('#tafel').classList.contains('an')) zu(); else if (ereignis) ereignisWaehlen(null); }
});

// ---------- Rechte Tafel ----------
const T = $('#tafel'), I = T.querySelector('.inhalt'); let auf = null, ansichten = [], takt = null, ruht = null;
function raeumen() { ansichten.forEach((a) => a.weg()); ansichten = []; clearInterval(takt); }
// Groß: die Tafel füllt das Fenster, die Mindmap ruht dahinter. Für Updates, PCs, Pause und Verbindung merkt sich das Programm die Wahl.
let vollMerken = localStorage.getItem('voll') === '1';
function vollSetzen(an) {
  T.classList.toggle('voll', an); const k = T.querySelector('.voll-knopf'); k.setAttribute('aria-pressed', an); k.title = an ? 'Wieder klein an der Seite' : 'Groß über den ganzen Bildschirm'; k.setAttribute('aria-label', k.title);
}
T.querySelector('.voll-knopf').addEventListener('click', () => { const an = !T.classList.contains('voll'); if (NAV.includes(auf)) { vollMerken = an; localStorage.setItem('voll', an ? '1' : ''); } vollSetzen(an); platzMachen(); if (offen && !an) mm.hin(offen.id); });
$('#verlaufGross').addEventListener('click', () => tafel('verlauf'));
const NAV = ['updates', 'pcs', 'pause', 'verbindung', 'hochladen'];

function platzMachen() {
  const voll = T.classList.contains('an') && T.classList.contains('voll'); clearTimeout(ruht); if (voll) ruht = setTimeout(() => { mm.verdeckt = true; }, 800); else mm.verdeckt = false;
  const an = T.classList.contains('an') && !voll, b = an ? T.offsetWidth : 0, eng = innerWidth - b < 760;
  mm.rand = { l: !eng ? 312 : 0, r: b || (innerWidth > 1100 ? 190 : 0), t: 84, b: 84 };
  const frei = innerWidth - b - (eng ? 0 : 304), radar = frei > 620; document.body.classList.toggle('knapp', !radar);
  document.documentElement.style.setProperty('--mitte', (eng ? 0 : 304) + (frei - (radar && innerWidth > 900 ? 190 : 0)) / 2 + 'px');
  // Dort liegen Tafeln, da soll kein Name darunter verschwinden
  mm.sperren = [[-999, 0, eng ? 4 : 304, 9999], [innerWidth - 4, 0, 99999, 9999], ...(an ? [[innerWidth - b, 0, 9999, 9999]] : innerWidth > 1100 ? [[innerWidth - 262, 0, 9999, 262], [innerWidth - 194, innerHeight - 262, 9999, 9999]] : []), [0, innerHeight - 80, 9999, 9999]];
  $('#links').style.cssText = eng ? 'transform:translateX(-110%);opacity:0' : '';
  document.documentElement.style.setProperty('--rechts', b + 'px');
  $('#filter').style.opacity = innerWidth - b < 480 ? 0 : '';
  if (mm.uebersicht && mm.knoten.size) mm.alles();
}
addEventListener('resize', platzMachen); platzMachen();
function tafelAuf(schmal, voll) { vollSetzen(!!voll); document.body.classList.add('offen'); T.classList.toggle('schmal', schmal); T.classList.add('an'); T.setAttribute('aria-hidden', 'false'); platzMachen(); }
function zu(sofort) { document.body.classList.remove('offen'); T.classList.remove('an'); T.setAttribute('aria-hidden', 'true'); const war = offen; offen = null; auf = null; mm.wahl = null; navZeigen(); platzMachen(); if (war || !sofort) mm.alles(); setTimeout(() => { if (!T.classList.contains('an')) { raeumen(); I.replaceChildren(); } }, sofort === true ? 0 : 650); }
T.querySelector('.zu-knopf').addEventListener('click', () => zu());
const navZeigen = () => document.querySelectorAll('#kopf nav button').forEach((b) => b.classList.toggle('an', b.dataset.tafel === (auf === 'hochladen' ? 'updates' : auf)));
document.querySelectorAll('#kopf nav button').forEach((b) => b.addEventListener('click', () => auf === b.dataset.tafel ? zu() : tafel(b.dataset.tafel)));
T.querySelector('.zieher').addEventListener('pointerdown', (e) => {
  e.preventDefault(); const z = e.target; z.setPointerCapture(e.pointerId); T.style.transition = 'none';
  const zieh = (m) => { document.documentElement.style.setProperty('--breit', Math.max(420, Math.min(innerWidth - 260, innerWidth - m.clientX)) + 'px'); platzMachen(); };
  z.addEventListener('pointermove', zieh); z.addEventListener('pointerup', () => { z.removeEventListener('pointermove', zieh); T.style.transition = ''; }, { once: true });
});

// ---------- Eine Funktion ansehen ----------
let lauf = 0;
async function oeffnen(id, reiter = 'code', leise) {
  if (/^(idee|notiz):/.test(id)) { const k = mm.knoten.get(id); return k && oeffnen(k.in, 'notizen'); }
  const b = blasen.get(id); if (!b) return;
  const nr = ++lauf; raeumen(); offen = { id, reiter }; auf = null; navZeigen(); mm.wahl = id;
  tafelAuf(false); if (!leise) mm.hin(id);
  const v = S.verlauf[b.index], blatt = h('div', { class: 'blatt' }), fuss = h('div', { hidden: true });
  const r = h('div', { class: 'reiter', role: 'tablist' }, [['code', 'Code'], ['verlauf', 'Änderungen'], ['notizen', 'Ideen und Notizen']].map(([k, n]) => h('button', { type: 'button', 'data-r': k, onclick: () => { offen.reiter = k; laden(); } }, n)));
  I.replaceChildren(
    h('div', { class: 'kopf' },
      h('div', { class: 'weg' }, weg(id).slice(0, -1).flatMap((x, i) => [i ? '/' : null, h('button', { type: 'button', onclick: () => oeffnen(x.id) }, x.name)])),
      h('h1', {}, b.name), h('p', {}, b.text),
      h('div', { class: 'zeichen' },
        b.arbeiten.map((a) => h('span', { class: 'akzent' }, 'In Arbeit: ' + a.titel)),
        b.stand === 'pausiert' && h('span', {}, 'Zurzeit nicht im Programm'), b.stand === 'geplant' && b.art !== 'geist' && h('span', {}, 'Geplant'), b.art === 'geist' && h('span', {}, 'Kommt neu dazu'),
        v && h('span', {}, 'Geändert ' + wann(v.datum)), b.zeilen > 0 && h('span', {}, anzahl(b.zeilen, 'Zeile', 'Zeilen')))),
    r, blatt, fuss);
  async function laden() {
    ansichten.forEach((a) => a.weg()); ansichten = []; blatt.replaceChildren(); fuss.hidden = true;
    r.querySelectorAll('button').forEach((x) => x.classList.toggle('an', x.dataset.r === offen.reiter));
    if (offen.reiter === 'code') await codeZeigen(b, blatt, fuss, () => nr === lauf && offen && offen.reiter === 'code');
    else if (offen.reiter === 'verlauf') verlaufBlatt(b, blatt); else notizBlatt(b, blatt);
  }
  // Erst die Tafel hereinfahren lassen, dann den Code aufbauen: so bleibt die Bewegung weich
  if (leise) laden(); else setTimeout(() => { if (nr === lauf) laden(); }, 260);
}

const merken = (was, wert) => { clearTimeout(merken[was]); merken[was] = setTimeout(() => dev.merken(was, wert), 400); };
async function codeZeigen(b, blatt, fuss, gilt) {
  if (b.art === 'geist') return blatt.replaceChildren(h('p', { class: 'leer' }, 'Diese Funktion wird gerade gebaut. Der Code erscheint hier, sobald sie im Hauptprogramm ist.'));
  const r = await dev.code(b.id); if (!gilt()) return;
  if (!r.ok) return blatt.replaceChildren(h('p', { class: 'leer' }, r.error));
  if (!r.stellen.length) return blatt.replaceChildren(h('p', { class: 'leer' }, 'Hier gibt es noch keinen Code.'));
  const schluessel = (i) => b.id + '#' + i;
  const eigene = () => Object.keys(entwuerfe).filter((k) => k.startsWith(b.id + '#'));
  let sendet = false;
  const leiste = () => {
    const n = eigene().length;
    if (!n) { fuss.hidden = true; return; }
    if (!fuss.hidden && fuss.querySelector('b')) { fuss.querySelector('b').textContent = anzahl(n, 'Stelle', 'Stellen') + ' geändert'; return; }
    const titel = h('input', { class: 'feld', type: 'text', placeholder: 'Was hast du geändert? Zum Beispiel: Schrift im Titel größer', maxLength: 120 });
    const zeigenAn = h('input', { type: 'checkbox' }), los = h('button', { class: 'knopf', type: 'submit' }, 'Übertragen');
    fuss.hidden = false; fuss.replaceChildren(h('form', { class: 'senden', onsubmit: async (e) => {
      e.preventDefault(); if (sendet) return; sendet = true; los.textContent = 'Wird geprüft …';
      const aend = eigene().map((k) => entwuerfe[k]).map(({ datei, alt, neu }) => ({ datei, alt, neu })), keys = eigene();
      const x = await ruf(() => dev.uebertragen(aend, { titel: titel.value, zeigen: zeigenAn.checked }), los); sendet = false; if (!x) return;
      for (const k of keys) delete entwuerfe[k]; dev.merken('entwuerfe', entwuerfe);
      melden('Übertragen. Die Änderung wird jetzt unter Windows geprüft.'); fuss.hidden = true; vorgaengeLaden(); if (gilt()) oeffnen(b.id, 'code', true);
    } }, h('b', {}, anzahl(n, 'Stelle', 'Stellen') + ' geändert'), titel, h('div', { class: 'reihe' }, los,
      h('button', { class: 'knopf leise', type: 'button', onclick: () => stuecke.forEach((s) => s.e.zuruecksetzen()) }, 'Zurücksetzen'),
      h('label', { class: 'schalter' }, zeigenAn, 'In „Was ist neu“ anzeigen'))));
    fuss.firstChild.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.22,1,.36,1)' });
  };
  const stuecke = [];
  for (const [i, s] of r.stellen.entries()) {
    const kasten = h('div', { class: 'stueck' }, h('header', {}, s.datei, h('span', {}, s.nurLesen ? 'nur ansehen' : 'Zeile ' + (s.start + 1) + ' bis ' + s.ende), h('button', { type: 'button', onclick: () => ruf(() => dev.kopieren(s.text)).then((x) => x && melden('Code kopiert.')) }, 'Kopieren')));
    kasten.style.animationDelay = Math.min(i, 6) * .06 + 's';
    blatt.append(kasten);
    const e0 = entwuerfe[schluessel(i)];
    if (e0) { kasten.classList.add('anders'); if (e0.alt !== s.text) { kasten.append(h('p', { class: 'hinweis', style: 'padding:10px 12px' }, 'Achtung: Diese Stelle wurde inzwischen auch im Hauptprogramm geändert. Grün und Rot zeigen den Unterschied zum jetzigen Stand.')); e0.alt = s.text; } }
    const e = editor(kasten, { ...s, entwurf: e0 && e0.neu, geaendert: (neu) => {
      if (neu == null) delete entwuerfe[schluessel(i)]; else entwuerfe[schluessel(i)] = { id: b.id, datei: s.datei, alt: s.text, neu };
      kasten.classList.toggle('anders', neu != null); merken('entwuerfe', entwuerfe); leiste();
    } });
    stuecke.push({ e }); ansichten.push(e);
    if (i % 2) { await new Promise((x) => requestAnimationFrame(x)); if (!gilt()) return; }
  }
  leiste();
}

function verlaufBlatt(b, blatt) {
  const l = S.verlauf.filter((v) => v.neu.includes(b.id) || v.geaendert.includes(b.id));
  if (!l.length && !b.arbeiten.length) return blatt.append(h('p', { class: 'leer' }, 'In letzter Zeit hat sich hier nichts geändert.'));
  const eintrag = (titel, zeit, vor, nach) => {
    const platz = h('div'); let da = false;
    return h('div', { class: 'ereignis' }, h('button', { type: 'button', onclick: async () => {
      if (da) { platz.hidden = !platz.hidden; return; } da = true; platz.append(h('p', { class: 'hinweis' }, 'Wird verglichen …'));
      const r = await dev.unterschied(b.id, vor, nach); platz.replaceChildren();
      if (!r.ok) { da = false; return platz.append(h('p', { class: 'fehler-text' }, r.error)); }
      for (const t of r.teile) { const k = h('div', { class: 'stueck' }, h('header', {}, t.datei)); platz.append(k); ansichten.push(vergleich(k, t)); }
      if (!r.teile.length) platz.append(h('p', { class: 'hinweis' }, 'Kein sichtbarer Unterschied an dieser Stelle.'));
    } }, h('b', {}, titel), h('small', {}, zeit)), platz);
  };
  for (const a of b.arbeiten) blatt.append(eintrag('In Arbeit: ' + a.titel, 'seit ' + wann(a.von), S.commit, a.sha));
  for (const v of l) blatt.append(eintrag(v.titel, wann(v.datum) + (v.version ? ', ' + v.version : ''), v.vor, v.sha));
}

function notizBlatt(b, blatt) {
  const kopieren = (text) => ruf(() => dev.kopieren('TransOil, Bereich „' + weg(b.id).slice(1).map((x) => x.name).join(' / ') + '“' + (b.dateien.length ? ' (' + b.dateien.join(', ') + ')' : '') + ': ' + text)).then((r) => r && melden('Kopiert. Im Projekt-Chat einfügen, dann baue ich es.'));
  const feld = h('textarea', { class: 'feld', rows: 3, placeholder: 'Was könnte man hier noch ändern?' });
  const liste = h('div'), eigene = () => notizen[b.id] || [];
  const malen = () => liste.replaceChildren(
    ...eigene().map((n) => h('div', { class: 'idee' }, h('p', {}, n.text), h('button', { type: 'button', onclick: () => kopieren(n.text) }, 'Für Claude kopieren'), h('button', { type: 'button', onclick: () => { notizen[b.id] = eigene().filter((x) => x !== n); if (!notizen[b.id].length) delete notizen[b.id]; sichern(); } }, 'Erledigt'))),
    ...b.offen.map((t) => h('div', { class: 'idee' }, h('p', {}, t), h('button', { type: 'button', onclick: () => kopieren(t) }, 'Für Claude kopieren'))));
  const sichern = () => { dev.merken('notizen', notizen); malen(); karteSetzen(true); filterZeigen(); };
  blatt.append(h('form', { style: 'display:grid;gap:10px;margin-bottom:18px', onsubmit: (e) => { e.preventDefault(); const t = feld.value.trim(); if (!t) return; notizen[b.id] = [{ id: Date.now().toString(36), text: t, am: new Date().toISOString() }, ...eigene()]; feld.value = ''; sichern(); } },
    feld, h('div', { class: 'reihe' }, h('button', { class: 'knopf klein', type: 'submit' }, 'Merken'), h('span', { class: 'hinweis' }, 'Erscheint als kleine Blase in der Mindmap.'))), liste);
  feld.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) feld.form.requestSubmit(); });
  malen();
}

// ---------- Eigene Änderungen auf dem Weg ins Programm ----------
let vorTimer = null, vorBild = ''; const scharf = new Map(); // scharf: einmal gedrückt, gilt 4 Sekunden, auch wenn die Liste neu geladen wird
async function vorgaengeLaden() {
  clearTimeout(vorTimer);
  const r = await dev.vorgaenge(); if (!r.ok) return;
  const alt = vorgaenge; vorgaenge = r.liste;
  for (const v of vorgaenge) { const a = alt.find((x) => x.pr === v.pr); if (a && a.pruefung !== v.pruefung && v.pruefung === 'gut') melden('Geprüft und bereit: ' + v.titel); }
  clearTimeout(vorTimer); if (vorgaenge.some((v) => v.pruefung !== 'gut' && v.pruefung !== 'fehler')) vorTimer = setTimeout(vorgaengeLaden, 30e3);
  const neu = JSON.stringify(vorgaenge); if (neu === vorBild) { vorgaenge = alt; return; } vorBild = neu;
  const s = $('#vorgaenge'); s.hidden = !vorgaenge.length;
  s.replaceChildren(h('h2', {}, 'Deine Änderungen'), ...vorgaenge.map((v) => {
    const gut = v.pruefung === 'gut', schlecht = v.pruefung === 'fehler', sicher = () => scharf.get(v.pr) > Date.now(), text = () => { frei.textContent = sicher() ? 'Wirklich übernehmen?' : 'Übernehmen'; };
    const frei = h('button', { class: 'knopf klein', type: 'button', onclick: async (e) => {
      if (!sicher()) { scharf.set(v.pr, Date.now() + 4000); text(); setTimeout(text, 4020); return; }
      if (await ruf(() => dev.freigeben(v.pr), e.currentTarget)) { melden('Übernommen. In etwa 10 Minuten steht es unter „Updates“ bereit.'); vorgaenge = vorgaenge.filter((x) => x !== v); e.target.closest('.vor').remove(); $('#vorgaenge').hidden = !vorgaenge.length; }
    } }); text(); if (sicher()) setTimeout(text, scharf.get(v.pr) - Date.now() + 20);
    return h('div', { class: 'vor' }, v.titel, h('p', {}, !gut && !schlecht && h('i', { class: 'dreh' }), gut ? 'Geprüft und bereit.' : schlecht ? 'Die Prüfung hat einen Fehler gefunden.' : 'Wird unter Windows geprüft …'),
      h('div', { class: 'knoepfe' }, gut && frei, schlecht && h('button', { class: 'knopf klein leise', type: 'button', onclick: () => ruf(() => dev.link(v.pruefLink || v.link)) }, 'Fehler ansehen'),
        h('button', { class: 'knopf klein leise', type: 'button', onclick: async (e) => { if (await ruf(() => dev.verwerfen(v.pr), e.currentTarget)) { melden('Verworfen.'); vorgaengeLaden(); } } }, 'Verwerfen')));
  }));
}

// ---------- PCs, Pause, Verbindung ----------
/** Kleiner Bildschirm aus echten Flächen im Raum */
const pcBild = () => h('div', { class: 'geraet' }, ['vorn', 'hinten', 'links', 'rechts', 'oben', 'fuss', 'platte'].map((f) => h('i', { class: f })));
function befehleSetzen(b) { befehle = b; mm.haelt = !!(b && b.pause && b.pause.bis > Date.now()); document.body.classList.toggle('pausiert', mm.haelt); }
async function tafel(name) {
  raeumen(); ++lauf; offen = null; mm.wahl = null; auf = name; navZeigen(); T.classList.toggle('breit', name === 'updates' || name === 'verlauf'); tafelAuf(true, name === 'verlauf' || vollMerken); mm.alles();
  const blatt = h('div', { class: 'blatt ' + name }), kopf = (t, u) => h('div', { class: 'kopf', style: 'padding-bottom:8px' }, h('h1', {}, t), h('p', {}, u));
  if (name === 'hochladen') { I.replaceChildren(kopf('Dateien hochladen', 'Geänderte Dateien von TransOil hier hineinziehen. Sie werden geprüft und warten dann bei „Updates“, bis du sie veröffentlichst.'), blatt); return hochladenBlatt(); }
  if (name === 'updates') { I.replaceChildren(kopf('Updates', 'Fertige Updates warten hier, bis du sie veröffentlichst.'), blatt); return updatesBlatt(); }
  if (name === 'verlauf') { I.replaceChildren(kopf('Verlauf', 'Alles, was sich an TransOil und am Terminal Dev geändert hat. Ein Klick auf eine Funktion öffnet sie.'), blatt); return ganzerVerlauf(blatt); }
  if (name === 'verbindung') { I.replaceChildren(kopf('Verbindung', 'Einmal einrichten, dann bleibt alles auf diesem PC gespeichert.'), blatt); return verbindung(blatt); }
  I.replaceChildren(name === 'pcs' ? kopf('PCs', 'Hier stehen alle PCs, auf denen TransOil läuft.') : kopf('Pause', 'Hält TransOil auf allen PCs an, zum Beispiel für ein großes Update.'), blatt);
  if (!S || !S.verbunden.token || !S.verbunden.schluessel) return blatt.append(h('div', { class: 'block' }, h('h3', {}, 'Noch nicht verbunden'), h('p', { class: 'hinweis' }, 'Damit nur dein PC Befehle geben kann, braucht das Terminal einmalig eine Verbindung und einen eigenen Schlüssel.'), h('button', { class: 'knopf', type: 'button', onclick: () => tafel('verbindung') }, 'Jetzt einrichten')));
  blatt.append(h('p', { class: 'leer' }, 'Wird geladen …'));
  const r = await ruf(() => dev.pcs()); if (auf !== name) return;
  if (!r) return blatt.replaceChildren(h('p', { class: 'leer' }, 'Das hat nicht geklappt. Bitte nochmal öffnen.'));
  befehleSetzen(r.befehle);
  if (name === 'pcs') pcsBlatt(blatt, r); else pauseBlatt(blatt, r);
}

// ---------- Eigene Dateien hochladen ----------
let hoch = { dateien: [], plan: null, titel: '', zeigen: false, nr: 0 };
const alsBase64 = (f) => new Promise((ok, nein) => { const l = new FileReader(); l.onload = () => ok(String(l.result).replace(/^[^,]*,/, '')); l.onerror = () => nein(l.error); l.readAsDataURL(f); });
/** Gezogene Ordner auspacken, der Pfad hilft beim Zuordnen */
async function ausZug(dt) {
  const out = [], eintraege = [...dt.items].map((x) => x.webkitGetAsEntry && x.webkitGetAsEntry()).filter(Boolean);
  const gehe = async (e, weg) => {
    if (out.length > 60) return;
    if (e.isFile) return void out.push({ name: weg + e.name, datei: await new Promise((ok, nein) => e.file(ok, nein)) });
    if (/^(node_modules|\.git|dist)$/.test(e.name)) return;
    const l = e.createReader();
    for (;;) { const t = await new Promise((ok, nein) => l.readEntries(ok, nein)); if (!t.length) break; for (const x of t) await gehe(x, weg + e.name + '/'); }
  };
  for (const e of eintraege) await gehe(e, '');
  return out;
}
async function hochNehmen(l) {
  if (!l.length) return;
  const nr = ++hoch.nr, gross = l.find((x) => x.datei.size > 15 * 1048576);
  if (gross) return melden(gross.name + ' ist größer als 15 MB und gehört nicht zu TransOil.', true);
  if (auf !== 'hochladen') tafel('hochladen');
  hoch.laedt = true; hochladenBlatt();
  try {
    const neu = await Promise.all(l.map(async (x) => ({ name: x.name, daten: await alsBase64(x.datei) })));
    const namen = new Set(neu.map((x) => x.name)), dateien = [...hoch.dateien.filter((x) => !namen.has(x.name)), ...neu], r = await ruf(() => dev.hochladenAnsehen(dateien));
    if (nr !== hoch.nr) return;
    if (r) { hoch.dateien = dateien; hoch.plan = r; }
  } catch (e) { melden('Die Datei lässt sich nicht lesen.', true); } finally { if (nr === hoch.nr) { hoch.laedt = false; hochladenBlatt(); } }
}
async function hochWeg(name) {
  hoch.dateien = hoch.dateien.filter((x) => x.name !== name); hoch.plan = hoch.dateien.length ? await ruf(() => dev.hochladenAnsehen(hoch.dateien)) : null; hochladenBlatt();
}
function hochladenBlatt() {
  const blatt = auf === 'hochladen' && I.querySelector('.blatt'); if (!blatt) return;
  const wahl = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => hochNehmen([...wahl.files].map((datei) => ({ name: datei.name, datei }))) }), p = hoch.plan;
  const lage = (e) => e.fehler ? e.fehler : e.gleich ? 'Unverändert, wird ausgelassen' : (e.neu ? 'Neue Datei' : e.pfad) + (e.plus !== undefined ? (e.neu ? ', ' + anzahl(e.plus, 'Zeile', 'Zeilen') : ', ' + e.plus + ' Zeilen dazu, ' + e.minus + ' weg') : ', ' + e.kb + ' KB');
  const titel = h('input', { class: 'feld', type: 'text', placeholder: 'Was ist neu? Zum Beispiel: Neues Foto auf der Startseite', maxLength: 120, value: hoch.titel, oninput: () => { hoch.titel = titel.value; } });
  const zeigenAn = h('input', { type: 'checkbox', checked: hoch.zeigen, onchange: () => { hoch.zeigen = zeigenAn.checked; } });
  fuellen(blatt,
    h('button', { class: 'ablage', type: 'button', onclick: () => wahl.click() }, h('b', {}, hoch.laedt ? 'Wird angesehen …' : 'Dateien hierher ziehen'), h('span', { class: 'hinweis' }, 'oder klicken und auswählen')), wahl,
    p && p.liste.map((e) => h('div', { class: 'version datei' + (e.fehler ? ' schlecht' : e.gleich ? ' gleich' : '') }, h('span', { class: 'art' + (e.fehler || e.gleich ? '' : ' klein') }, e.fehler ? 'Fehler' : e.gleich ? 'gleich' : e.neu ? 'neu' : 'anders'),
      h('div', {}, h('b', {}, e.name.split('/').pop()), h('small', {}, lage(e)), e.mehrere && h('small', { class: 'warn' }, 'Gibt es mehrfach (' + e.mehrere.join(', ') + '). Ziehe den ganzen Ordner hinein, wenn eine andere gemeint ist.'), e.viel && h('small', { class: 'warn' }, 'Hier fällt viel weg. Ist das vielleicht eine ältere Fassung?')),
      h('button', { class: 'knopf leise klein', type: 'button', onclick: () => hochWeg(e.name) }, 'Weg'))),
    p && p.bereit && h('form', { class: 'block', style: 'margin-top:14px', onsubmit: async (ev) => {
      ev.preventDefault(); const los = ev.currentTarget.querySelector('[type=submit]');
      const x = await ruf(() => dev.hochladen(hoch.dateien, { titel: titel.value, zeigen: zeigenAn.checked }), los); if (!x) return;
      hoch = { dateien: [], plan: null, titel: '', zeigen: false, nr: hoch.nr }; hochladenBlatt(); vorgaengeLaden(); melden('Hochgeladen. Die Änderung wird jetzt unter Windows geprüft.');
    } }, h('p', { class: 'hinweis' }, p.art === 'klein' ? 'Das kann ein kleines Update ohne Neustart werden.' : 'Das ändert auch das Windows-Programm und wird ein normales Update mit Installation.'),
      titel, h('div', { class: 'reihe' }, h('button', { class: 'knopf', type: 'submit' }, 'Hochladen'), h('label', { class: 'schalter' }, zeigenAn, 'In „Was ist neu“ anzeigen'))));
}
let zugTiefe = 0;
const hatDateien = (e) => S && !document.body.classList.contains('zu') && e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragenter', (e) => { if (hatDateien(e)) { zugTiefe++; document.body.classList.add('zieht'); } });
addEventListener('dragleave', (e) => { if (hatDateien(e) && --zugTiefe <= 0) { zugTiefe = 0; document.body.classList.remove('zieht'); } });
addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = hatDateien(e) ? 'copy' : 'none'; });
addEventListener('drop', async (e) => { e.preventDefault(); zugTiefe = 0; document.body.classList.remove('zieht'); if (hatDateien(e)) hochNehmen(await ausZug(e.dataTransfer)); });

const neuer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const STILL_AB = '2.2.112'; // erste TransOil-Fassung, die sich im Hintergrund aktualisieren kann
let befehleHolen = false;

/** Der ganze Verlauf, nach Tagen sortiert */
function ganzerVerlauf(blatt) {
  if (!S || S.leer) return fuellen(blatt, h('p', { class: 'leer' }, 'Wird geladen …'));
  const raus = (S.warten || []).find((v) => !v.neuer && v.setup === 'sig'), tage = new Map(), heute = new Date().toDateString(), gestern = new Date(Date.now() - 864e5).toDateString();
  for (const v of S.verlauf) { const t = new Date(v.datum).toDateString(); if (!tage.has(t)) tage.set(t, []); tage.get(t).push(v); }
  const funktion = (id, neu) => { const b = blasen.get(id); return b && h('button', { type: 'button', class: neu ? 'neu' : '', title: neu ? 'Neu dazugekommen' : 'Geändert', onclick: () => oeffnen(id) }, b.name); };
  const zeile = (v) => h('div', { class: 'eintrag' }, h('time', {}, uhr(v.datum)), h('div', {}, h('b', {}, v.titel), h('div', { class: 'funktionen' }, [...v.neu.map((id) => funktion(id, true)), ...v.geaendert.map((id) => funktion(id))].filter(Boolean), !v.neu.length && !v.geaendert.length && h('small', {}, 'Unter der Haube, betrifft keine einzelne Funktion'))),
    h('small', {}, v.version ? [v.version, raus && h('em', { class: neuer(v.version, raus.version) ? 'wartet' : '' }, neuer(v.version, raus.version) ? 'wartet' : 'veröffentlicht')] : ''));
  fuellen(blatt, [...tage].map(([t, l]) => h('section', { class: 'tag' }, h('h3', {}, t === heute ? 'Heute' : t === gestern ? 'Gestern' : new Date(l[0].datum).toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long' }), h('small', {}, anzahl(l.length, 'Änderung', 'Änderungen'))), h('div', {}, l.map(zeile)))));
}

// Zeichnet sich eine Tafel genau zwischen Drücken und Loslassen neu, geht der Klick verloren. Darum wartet sie so lange.
let gedrueckt = false, nachholen = false;
addEventListener('pointerdown', () => { gedrueckt = true; }, true);
for (const e of ['pointerup', 'pointercancel', 'blur']) addEventListener(e, () => setTimeout(() => { gedrueckt = false; if (nachholen) { nachholen = false; if (auf === 'updates') updatesBlatt(); } }), true);

/** Warteliste: was ist fertig, was davon geht klein (ohne Neustart), was ist draußen. */
function updatesBlatt() {
  const blatt = I.querySelector('.blatt'); if (!blatt || !S) return;
  if (gedrueckt) { nachholen = true; return; }
  if (!S.verbunden.token) return fuellen(blatt, h('div', { class: 'block' }, h('h3', {}, 'Noch nicht verbunden'), h('p', { class: 'hinweis' }, 'Zum Veröffentlichen braucht das Terminal einmalig die Verbindung mit GitHub.'), h('button', { class: 'knopf', type: 'button', onclick: () => tafel('verbindung') }, 'Jetzt einrichten')));
  const alle = S.warten || [], neu = alle.filter((v) => v.neuer), raus = alle.filter((v) => !v.neuer && v.setup === 'sig');
  const namen = (v) => { const l = v.blasen.map((id) => blasen.get(id)).filter(Boolean).map((b) => b.name); return l.length ? l.slice(0, 5).join(', ') + (l.length > 5 ? ' und ' + (l.length - 5) + ' weitere' : '') : 'Unter der Haube'; };
  const zeigen = (v) => { const e = S.verlauf.find((x) => x.version === v.version); if (e) { zu(); ereignisWaehlen(e); } };
  // Die Rückfrage gilt vier Sekunden und übersteht es, wenn dazwischen neue Daten kommen
  const fragt = (v, art) => frage.was === v.version + art && Date.now() < frage.bis;
  const wort = (v, art, normal) => fragt(v, art) ? 'Wirklich an alle PCs?' : normal;
  const senden = async (v, art, knopf, text) => {
    if (!fragt(v, art)) { frage = { was: v.version + art, bis: Date.now() + 4000 }; updatesBlatt(); setTimeout(() => { if (auf === 'updates' && Date.now() >= frage.bis && frage.was) { frage = { was: '', bis: 0 }; updatesBlatt(); } }, 4050); return; }
    frage = { was: '', bis: 0 }; knopf.textContent = 'Einen Moment …';
    if (await ruf(() => dev.veroeffentlichen(v.version, art), knopf)) { if (art === 'still') befehleSetzen({ pflicht: {}, ...befehle, still: true }); melden(text); } if (auf === 'updates') updatesBlatt();
  };
  // Ob „Im Hintergrund“ schon läuft, steht bei den Befehlen für die PCs
  if (!befehle && S.verbunden.schluessel && !befehleHolen) { befehleHolen = true; dev.pcs().then((r) => { befehleHolen = false; if (r.ok) { befehleSetzen(r.befehle); if (auf === 'updates') updatesBlatt(); } }); }
  const laeuftStill = !!(befehle && befehle.still), bereit = S.verbunden.aktiv, erstDanach = !raus[0] || neuer(STILL_AB, raus[0].version);
  const weg = (v, art, titel, text, geht, stark, fertig) => h('div', { class: geht ? '' : 'aus' }, h('div', {}, h('b', {}, titel), h('p', { class: 'hinweis' }, text)), h('button', { class: 'knopf' + (stark ? '' : ' leise'), type: 'button', disabled: !geht, onclick: (e) => senden(v, art, e.currentTarget, fertig) }, wort(v, art, art === 'still' ? 'Im Hintergrund veröffentlichen' : titel.split(' ')[0].replace(/es$/, '') + ' veröffentlichen')));
  const spitze = neu[0], mb = (n) => Math.max(1, Math.round(n / 1048576)) + ' MB';
  fuellen(blatt, h('div', { class: 'spalte' },
    S.baut && h('p', { class: 'hinweis bau' }, h('i', { class: 'dreh' }), 'Version ' + S.baut + ' wird gerade gebaut und geprüft.'),
    S.wartenFehler && h('p', { class: 'fehler-text' }, S.wartenFehler),
    spitze ? h('div', { class: 'block frei' },
      h('div', { class: 'stapel', 'aria-hidden': 'true' }, [...neu.slice(0, 5), ...raus.slice(0, 2).map(() => null)].map((v, i, l) => { const e = h('i', { class: !v ? 'raus' : v.klein ? 'klein' : '' }); e.style.setProperty('--n', l.length - 1 - i); return e; })),
      h('div', { class: 'gross' }, spitze.version), h('p', { class: 'hinweis' }, neu.length > 1 ? 'Bringt alle ' + neu.length + ' wartenden Updates auf einmal.' : 'Bereit zum Veröffentlichen.'),
      h('div', { class: 'wege' },
        weg(spitze, 'klein', 'Kleines Update', spitze.klein ? 'Ohne Neustart. Erscheint beim Start und während der Arbeit, ' + mb(spitze.paket) + '.' : 'Geht hier nicht, weil sich auch das Windows-Programm selbst geändert hat.', spitze.klein, spitze.klein, 'Veröffentlicht. Die PCs holen es sich in etwa einer Minute.'),
        weg(spitze, 'still', 'Im Hintergrund', !bereit ? 'Dafür muss zuerst der Schlüssel unter „Verbindung“ eingerichtet sein.' : 'Installiert sich von selbst, solange TransOil auf dem PC geschlossen ist. Beim nächsten Öffnen ist es da. Wer gerade arbeitet, sieht nur den Hinweis oben.' + (erstDanach ? ' Die PCs können das ab Version ' + STILL_AB + ', ältere bekommen es noch als normales Update.' : ''), bereit, !spitze.klein && bereit, 'Veröffentlicht. Geschlossene PCs holen es sich innerhalb einer Stunde.'),
        weg(spitze, 'normal', 'Normales Update', 'Jeder installiert es selbst über den Hinweis oben im Programm, mit Neustart, ' + mb(spitze.groesse) + '.' + (laeuftStill ? ' Geschlossene PCs holen es sich trotzdem von selbst, weil das unter „PCs“ eingeschaltet ist.' : ''), true, !spitze.klein && !bereit, 'Veröffentlicht. Alle PCs bekommen den Hinweis.'))) : !S.baut && h('p', { class: 'leer' }, 'Alles Fertige ist veröffentlicht.')), h('div', { class: 'spalte' },
    neu.length > 0 && h('h3', { class: 'zwischen' }, 'Das ist drin'),
    neu.map((v) => h('button', { class: 'version', type: 'button', onclick: () => zeigen(v) }, h('span', { class: 'art' + (v.klein ? ' klein' : '') }, v.klein ? 'klein' : 'groß'), h('div', {}, h('b', {}, v.titel || 'Version ' + v.version), h('small', {}, namen(v))), h('small', {}, v.version))),
    h('button', { class: 'ablage klein', type: 'button', onclick: () => tafel('hochladen') }, h('b', {}, 'Eigene Dateien hochladen'), h('span', { class: 'hinweis' }, 'auswählen oder einfach ins Fenster ziehen')),
    raus.length > 0 && h('h3', { class: 'zwischen' }, 'Schon veröffentlicht'),
    raus.slice(0, 12).map((v, i) => h('div', { class: 'version' }, h('span', { class: 'art' + (v.seiten === 'sig' ? ' klein' : '') }, v.seiten === 'sig' ? 'klein' : 'normal'), h('div', {}, h('b', {}, v.titel || 'Version ' + v.version), h('small', {}, v.version + (v.am ? ', gebaut ' + wann(v.am) : ''))),
      i === 0 && raus.length > 1 && h('button', { class: 'knopf leise klein', type: 'button', title: v.seiten === 'sig' ? 'Alle PCs kehren zur Fassung davor zurück' : 'Wer es noch nicht installiert hat, bekommt es nicht mehr angeboten', onclick: (e) => senden(v, 'zurueck', e.currentTarget, v.seiten === 'sig' ? 'Zurückgenommen. Die PCs kehren in etwa einer Minute zurück.' : 'Zurückgenommen. Wer es schon installiert hat, behält es bis zum nächsten Update.') }, wort(v, 'zurueck', 'Zurücknehmen'))))));
}

function pcsBlatt(blatt, r) {
  const zeile = (id, name, unter, fehlt, version) => {
    const p = befehle.pflicht[id], an = !!p && (!version || neuer(p.mindest, version));
    const s = h('input', { type: 'checkbox', checked: an, disabled: !an && version && !fehlt, onchange: async () => {
      const soll = s.checked, x = await ruf(() => dev.pflicht(id, soll)); if (!x) { s.checked = !soll; return; }
      befehleSetzen(x.befehle); melden(soll ? name + ' muss zuerst updaten.' : 'Aufgehoben.');
    } });
    return h('div', { class: 'pc' + (fehlt ? ' alt' : '') }, h('div', { class: 'bild' }, pcBild()), h('div', {}, h('b', {}, name), h('small', {}, unter)), h('label', { class: 'schalter', title: 'Muss zuerst updaten, bevor TransOil benutzt werden kann' }, s));
  };
  const still = h('input', { type: 'checkbox', checked: !!befehle.still, onchange: async () => {
    const soll = still.checked, x = await ruf(() => dev.still(soll)); if (!x) { still.checked = !soll; return; }
    befehleSetzen(x.befehle); melden(soll ? 'PCs aktualisieren sich jetzt im Hintergrund.' : 'Ausgeschaltet.');
  } });
  const lage = { admin: 'braucht Admin-Rechte, bitte dort einmal von Hand updaten', fehler: 'stilles Update klappt dort nicht, bitte von Hand updaten' };
  fuellen(blatt, h('div', { class: 'block' }, h('label', { class: 'schalter' }, still, h('b', {}, 'Im Hintergrund aktualisieren')), h('p', { class: 'hinweis' }, 'Veröffentlichte Updates installieren sich von selbst, solange TransOil auf dem PC geschlossen ist. Der PC sieht etwa einmal pro Stunde nach.')),
    h('h3', { class: 'zwischen' }, 'Zuerst updaten'), h('p', { class: 'hinweis', style: 'margin:0 4px 12px' }, 'Schalter an: Der PC muss beim nächsten Anmelden zuerst auf ' + (S.version || 'die neueste Version') + ' updaten. Offene Arbeit wird nicht unterbrochen.'),
    h('div', { class: 'liste' }, zeile('*', 'Alle PCs', 'Gilt auch für PCs, die hier noch fehlen'),
      r.liste.map((p) => zeile(p.id, p.name + (p.dieser ? ' (dieser PC)' : ''), [p.user, p.version + (p.fehlt ? ', ' + anzahl(p.fehlt, 'Update fehlt', 'Updates fehlen') : ', aktuell'), p.start && 'zuletzt ' + wann(p.start), lage[p.hinweis]].filter(Boolean).join(' · '), p.fehlt, p.version))),
    !r.liste.length && h('p', { class: 'leer' }, 'Noch hat sich kein PC gemeldet. Jeder PC erscheint hier, sobald er die Version mit der Steuerung hat und TransOil einmal geöffnet wurde.'));
}

const DAUER = [[30, '30 Minuten'], [60, '1 Stunde'], [120, '2 Stunden'], [240, '4 Stunden'], [720, '12 Stunden'], [1440, '24 Stunden']];
function pauseBlatt(blatt, r) {
  clearInterval(takt);
  const eigen = r.liste.filter((p) => p.dieser).map((p) => p.id), p = befehle.pause;
  const wahl = (start, cb) => { const d = h('div', { class: 'dauer' }, DAUER.map(([m, n]) => h('button', { type: 'button', class: m === start ? 'an' : '', onclick: (e) => { d.querySelectorAll('button').forEach((x) => x.classList.toggle('an', x === e.currentTarget)); cb(m); } }, n))); return d; };
  let min = 60;
  if (p && p.bis > Date.now()) {
    const zahl = h('div', { class: 'gross' }), alle = h('input', { type: 'checkbox', checked: false });
    const ticken = () => { const s = Math.max(0, Math.round((p.bis - Date.now()) / 1000)); zahl.textContent = (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); if (!s) { befehleSetzen({ ...befehle, pause: null }); pauseBlatt(blatt, r); } };
    blatt.replaceChildren(h('div', { class: 'block' }, h('h3', {}, 'TransOil ist angehalten'), zahl, h('p', { class: 'hinweis' }, 'Danach geht es auf allen PCs von selbst weiter, spätestens um ' + uhr(p.bis) + ' Uhr.')),
      h('div', { class: 'block' }, h('label', { class: 'schalter' }, alle, 'Danach müssen alle zuerst updaten'), h('button', { class: 'knopf', type: 'button', style: 'margin-top:14px', onclick: async (e) => { const x = await ruf(() => dev.pauseEnde({ alleUpdaten: alle.checked }), e.currentTarget); if (x) { befehleSetzen(x.befehle); melden('Pause beendet. Alle können weiterarbeiten.'); pauseBlatt(blatt, r); } } }, 'Pause beenden')),
      h('div', { class: 'block' }, h('h3', {}, 'Ab jetzt neu einstellen'), wahl(0, async (m) => { const x = await ruf(() => dev.pause({ minuten: m, text: p.text, ausser: p.ausser })); if (x) { befehleSetzen(x.befehle); pauseBlatt(blatt, r); } })));
    ticken(); takt = setInterval(ticken, 1000);
    return;
  }
  const text = h('textarea', { class: 'feld', rows: 2, maxLength: 200, placeholder: 'Zum Beispiel: Kurze Pause wegen eines großen Updates.' }), ich = h('input', { type: 'checkbox', checked: true });
  const knopf = h('button', { class: 'halten', type: 'button' }, h('i'), h('span', {}, 'Gedrückt halten zum Anhalten')); let t = null;
  // Gezählt wird nur, solange das Fenster wirklich läuft: hängt es kurz, wird aus einem Antippen kein Halten
  const balken = knopf.firstChild, stopp = () => { if (t) { cancelAnimationFrame(t); t = null; knopf.classList.remove('druck'); balken.style.transform = ''; } };
  const start = () => {
    if (knopf.disabled || t) return; knopf.classList.add('druck'); let vor = performance.now(), da = 0;
    const weiter = async (jetzt) => {
      da += Math.min(100, Math.max(0, jetzt - vor)); vor = jetzt; balken.style.transform = `scaleX(${Math.min(1, da / 1300)})`;
      if (da < 1300) { t = requestAnimationFrame(weiter); return; }
      const x = await ruf(() => dev.pause({ minuten: min, text: text.value, ausser: ich.checked ? eigen : [] })); stopp();
      if (x) { befehleSetzen(x.befehle); melden('TransOil hält auf allen PCs an.'); pauseBlatt(blatt, r); }
    };
    t = requestAnimationFrame(weiter);
  };
  knopf.addEventListener('pointerdown', start); for (const e of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) knopf.addEventListener(e, stopp);
  knopf.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(); }); knopf.addEventListener('keyup', stopp);
  blatt.replaceChildren(h('div', { class: 'block' }, h('h3', {}, 'Wie lange höchstens?'), h('p', { class: 'hinweis' }, 'Du kannst jederzeit früher beenden.'), wahl(60, (m) => { min = m; })),
    h('div', { class: 'block' }, h('h3', {}, 'Was sollen die anderen lesen?'), h('p'), text, h('label', { class: 'schalter', style: 'margin-top:14px' }, ich, 'Dieser PC bleibt offen')),
    knopf, h('p', { class: 'hinweis', style: 'margin-top:12px' }, 'Alle bekommen eine Minute vorher Bescheid. Was offen ist, bleibt erhalten.'));
}

const TOKEN_LINK = 'https://github.com/settings/personal-access-tokens/new?name=TransOil+Terminal+Dev&description=Zugang+f%C3%BCr+das+Terminal+Dev&target_name=Nonoglobal&expires_in=365&contents=write&pull_requests=write&actions=read';
function verbindung(blatt) {
  const v = (S && S.verbunden) || {}, schritt = (nr, ok, titel, ...k) => h('div', { class: 'block schritt' + (ok ? ' ok' : '') }, h('i', {}, ok ? '✓' : nr), h('div', {}, h('h3', {}, titel), k));
  const feld = h('input', { class: 'feld', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: false });
  const wartet = vorgaenge.some((x) => /Schlüssel des Terminal Dev/.test(x.titel));
  fuellen(blatt,
    schritt(1, v.token, 'Mit GitHub verbinden', v.token ? [h('p', { class: 'hinweis' }, 'Verbunden. Der Zugang liegt verschlüsselt auf diesem PC.'), h('button', { class: 'knopf leise klein', type: 'button', onclick: async () => { if (await ruf(() => dev.trennen())) { S.verbunden.token = false; verbindung(blatt); } } }, 'Trennen')] : [
      h('p', { class: 'hinweis' }, 'Damit kannst du Code übertragen, Pausen setzen und die PCs sehen.'), h('button', { class: 'knopf', type: 'button', onclick: () => ruf(() => dev.link(TOKEN_LINK)) }, 'GitHub öffnen'),
      h('ul', {}, h('li', {}, 'Bei „Repository access“ ', h('b', {}, 'Only select repositories'), ' wählen'), h('li', {}, h('b', {}, 'ATLAS'), ' und ', h('b', {}, 'TransOil-Speicher'), ' auswählen'), h('li', {}, 'Ganz unten ', h('b', {}, 'Generate token'), ' drücken und kopieren')),
      h('form', { class: 'reihe', style: 'margin-top:14px;flex-wrap:nowrap', onsubmit: async (e) => { e.preventDefault(); const x = await ruf(() => dev.verbinden(feld.value), e.submitter); if (x) { feld.value = ''; S.verbunden = x.verbunden; melden('Verbunden.'); verbindung(blatt); } } }, feld, h('button', { class: 'knopf', type: 'submit' }, 'Verbinden'))]),
    schritt(2, v.aktiv, 'Schlüssel hinterlegen', h('p', { class: 'hinweis' }, v.aktiv ? 'Fertig. Pause und Update-Pflicht nehmen die PCs nur von diesem PC an.' : wartet ? 'Der Schlüssel ist unterwegs. Links unter „Deine Änderungen“ übernehmen, sobald er geprüft ist.' : 'Der geheime Schlüssel entsteht hier und verlässt diesen PC nie. Ins Hauptprogramm kommt nur das Gegenstück zum Prüfen.'),
      !v.aktiv && !wartet && h('button', { class: 'knopf', type: 'button', disabled: !v.token, onclick: async (e) => { const x = await ruf(() => dev.schluessel(), e.currentTarget); if (!x) return; S.verbunden.schluessel = true; melden(x.schonDa ? 'Der Schlüssel ist schon hinterlegt.' : 'Wird geprüft. Danach links einmal übernehmen.'); await vorgaengeLaden(); if (auf === 'verbindung') verbindung(blatt); } }, 'Schlüssel erstellen')),
    h('p', { class: 'hinweis', style: 'padding:4px 6px' }, 'Terminal Dev ' + ((S && S.fassung) || '')));
}

const fassung = $('#fassung');
let fassungDa = '';
const fassungGeladen = (v) => { fassungDa = v; fassung.hidden = false; fassung.textContent = 'Jetzt neu starten'; fassung.title = 'Fassung ' + v + ' ist geladen. Sie wird eingespielt, sobald du das Programm schließt.'; };
dev.beiFassung((v) => { fassung.hidden = false; fassung.title = 'Terminal Dev ' + v; });
dev.beiFassungLaden((p) => { if (!fassungDa) fassung.textContent = 'Wird geladen, ' + p + ' %'; });
dev.beiFassungGeladen(fassungGeladen);
fassung.addEventListener('click', async () => {
  if (fassungDa) return ruf(() => dev.fassungStarten(), fassung);
  const r = await ruf(() => dev.fassung(), fassung); if (!r) return;
  fassungGeladen(r.version); melden('Fassung ' + r.version + ' ist geladen. Du kannst weiterarbeiten, sie kommt beim nächsten Schließen von selbst.');
});

// Läuft gerade eine Pause? Beim Start und dann alle zwei Minuten nachsehen
setInterval(async () => { if (!mm.an || !S || !S.verbunden || !S.verbunden.token || !S.verbunden.schluessel || auf) return; const r = await dev.pcs(); if (r.ok) befehleSetzen(r.befehle); }, 120e3);
window.__karte = mm;
