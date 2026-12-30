'use strict';
// Pause und Update-Pflicht: nur mit gültiger Unterschrift, nie für immer, und nie ohne passendes Update.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/steuerung');
const { LoginStore } = require('../lib/logins');
const { fakeGitHub } = require('./fake-github');

const H = 3600e3;
const iso = (ms) => new Date(ms).toISOString();
const setup = () => {
  const gh = fakeGitHub('t');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'x', token: 't', fileKey: Buffer.alloc(32, 1), recoveryPub: '', fetch: gh.fetch });
  const k = S.neueSchluessel(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-st-'));
  const legen = (b, key = k) => gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(S.unterschreiben(key.geheim, b))), sha: 's' + Math.random() });
  const pc = (o = {}) => { const log = []; const s = S.setupSteuerung({ keys: k.oeffentlich, dir, version: () => '2.2.99', getStore: () => store, updateDa: async () => null, onChange: (x) => log.push(x), ...o }); return Object.assign(s, { log }); };
  return { gh, store, k, dir, legen, pc };
};

test('Pause gilt mit richtiger Unterschrift und endet von selbst', async () => {
  const { legen, pc } = setup(), t = Date.now();
  legen({ v: 1, nr: 1, pause: { von: iso(t), bis: iso(t + 2 * H), text: 'Großes Update' }, pflicht: {} });
  const s = pc();
  await s.holen();
  assert.equal(s.status().pause.text, 'Großes Update');
  assert.equal(s.log.length, 1);
  const b = S.pruefen(setup().k.oeffentlich.sign, null);
  assert.equal(b, null);
});

test('Falsche oder veränderte Befehle werden ignoriert', async () => {
  const { gh, legen, pc, k } = setup(), t = Date.now();
  const b = { v: 1, nr: 5, pause: { von: iso(t), bis: iso(t + H) }, pflicht: {} };
  legen(b, S.neueSchluessel());
  const s = pc();
  await s.holen();
  assert.equal(s.status().pause, null);
  const d = S.unterschreiben(k.geheim, b);
  d.inhalt = d.inhalt.replace('"nr":5', '"nr":6');
  gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(d)), sha: 'y' });
  await s.holen();
  assert.equal(s.status().pause, null);
});

test('Eine Pause dauert höchstens 24 Stunden, auch wenn mehr drinsteht', () => {
  const k = S.neueSchluessel(), t = Date.now();
  const b = S.pruefen(k.oeffentlich.sign, S.unterschreiben(k.geheim, { v: 1, nr: 1, pause: { von: iso(t), bis: iso(t + 900 * H) }, pflicht: {} }));
  assert.ok(S.pauseFuer(b, 'x', t + 23.9 * H));
  assert.equal(S.pauseFuer(b, 'x', t + 24.1 * H), null);
});

test('Ausgenommener PC arbeitet weiter', () => {
  const k = S.neueSchluessel(), t = Date.now();
  const b = S.pruefen(k.oeffentlich.sign, S.unterschreiben(k.geheim, { v: 1, nr: 1, pause: { von: iso(t), bis: iso(t + H), ausser: ['ich'] }, pflicht: {} }));
  assert.equal(S.pauseFuer(b, 'ich'), null);
  assert.ok(S.pauseFuer(b, 'andere'));
});

test('Alte Befehle lassen sich nicht wieder unterschieben, ohne Internet gilt der gemerkte Stand', async () => {
  const { gh, legen, pc } = setup(), t = Date.now();
  legen({ v: 1, nr: 7, pause: { von: iso(t), bis: iso(t + H) }, pflicht: {} });
  const s = pc();
  await s.holen();
  const alt = gh.files.get(S.BEFEHLE);
  assert.ok(pc().status().pause, 'nach Neustart ohne Internet noch in Pause');
  legen({ v: 1, nr: 8, pause: null, pflicht: {} });
  await s.holen();
  assert.equal(s.status().pause, null);
  gh.files.set(S.BEFEHLE, alt);
  await s.holen();
  assert.equal(s.status().pause, null);
});

test('Update-Pflicht: nur der gewählte PC, nur solange ein Update bereitliegt', async () => {
  const { legen, pc } = setup();
  let da = null;
  const s = pc({ updateDa: async () => da });
  legen({ v: 1, nr: 1, pause: null, pflicht: { [s.id]: { mindest: '2.2.105' } } });
  await s.holen();
  assert.equal(s.status().pflicht, null, 'kein Update da: nicht aussperren');
  da = { version: '2.2.107', size: 5, date: null };
  await s.holen();
  assert.equal(s.status().pflicht.version, '2.2.107');
  assert.equal(S.pflichtFuer({ pflicht: { [s.id]: { mindest: '2.2.105' } } }, s.id, '2.2.105'), '', 'nach dem Update erledigt');
  assert.equal(S.pflichtFuer({ pflicht: { [s.id]: { mindest: '2.2.105' } } }, 'anderer', '2.2.99'), '');
  assert.equal(S.pflichtFuer({ pflicht: { '*': { mindest: '2.2.105' } } }, 'anderer', '2.2.99'), '2.2.105');
});

test('PC-Meldung kann nur der Entwickler-PC lesen', async () => {
  const { gh, pc, k } = setup();
  const s = pc();
  await s.pcMelden('luka');
  const f = JSON.parse(gh.files.get(S.PC_ORDNER + '/' + s.id + '.json').content.toString());
  assert.equal(S.pcLesen(k.geheim, f).user, 'luka');
  assert.equal(S.pcLesen(S.neueSchluessel().geheim, f), null);
  assert.ok(!JSON.stringify(f).includes(os.hostname()));
});

test('Ohne hinterlegten Schlüssel ist alles aus', async () => {
  const { pc, gh } = setup();
  const s = pc({ keys: { sign: '', box: '' } });
  await s.holen(); await s.pcMelden('x');
  assert.equal(s.an, false);
  assert.equal(gh.calls.length, 0);
});
