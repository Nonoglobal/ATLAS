'use strict';
// Benzin: gleiche Ergebnisse wie der Rechenkern aus dem Excel (Kraftstoffart „Benzin“), dazu der Wechsel zum Jahr 2027.
const test = require('node:test');
const assert = require('node:assert');
const K = require('../../kalk.js');
const soll = require('./benzin-soll.json'); // mit dem aus dem Excel übernommenen Rechenkern der Diesel-Seite (vor kalk.js) erzeugt

const none = { v: 1, sheets: {} };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' statt ' + b);
const s = K.sheet('benzin'), first = s.cols[0].id;

test('Benzin rechnet wie das Excel, bei allen Lieferanten', () => {
  const keys = ['spot', 'a5', 'a6', 'a7', 'einkauf', 'fracht', 'co2', 'pnr', 'moest', 'marge', 'preis'];
  for (const t of soll) {
    for (const c of s.cols.filter((x) => x.prod === t.p)) {
      const i = { ['spot.' + c.id]: t.spot, ['p_heute.' + first]: t.y };
      if (t.m) { i['moest.' + c.id] = t.m[0]; i['marge.' + c.id] = t.m[1]; }
      if (t.P) { i['p_6.' + first] = t.P.p6; i['p_7.' + first] = t.P.p7; }
      const r = K.calc('benzin', i, none);
      keys.forEach((k, n) => near(r.num(k + '.' + c.id), t.r[n], t.y + ' ' + c.id + ' ' + k));
    }
  }
  assert.strictEqual(s.cols.length, 8);
});

test('MÖSt und THG-Ziel wechseln mit dem Jahr', () => {
  const r = (y) => K.calc('benzin', { ['p_heute.' + first]: y }, none);
  near(r(2026).num('moest.petrol_e10'), 0.467, 'MÖSt 2026'); near(r(2027).num('moest.petrol_e5'), 0.482, 'MÖSt 2027');
  near(r(2026).num('p_ziel.' + first), 0.08, 'Ziel 2026'); near(r(2027).num('p_ziel.' + first), 0.09, 'Ziel 2027');
  near(r(2035).num('p_ziel.' + first), 0.13, 'nach 2030 gilt der letzte Wert');
});

test('Gespeicherte Werte ersetzen die Anfangswerte', () => {
  const o = K.clean({ v: 1, sheets: { benzin: { cells: { ['p_marge.' + first]: 0.03 } } } });
  for (const c of s.cols) near(K.calc('benzin', {}, o).num('marge.' + c.id), 0.03, c.id);
  assert.deepStrictEqual(K.check('benzin', o), []);
});

test('Vorerst ausgeblendet: keine Seite, keine Kachel, kein Tastenkürzel', () => {
  const fs = require('fs'), path = require('path'), root = path.resolve(__dirname, '..', '..');
  assert.strictEqual(s.pause, true);
  assert.ok(!fs.existsSync(path.join(root, 'benzin.html')));
  assert.ok(!/benzin/i.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8')));
  assert.ok(!fs.readFileSync(path.join(root, 'desktop', 'main.js'), 'utf8').includes('benzin.html'));
});
