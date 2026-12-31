'use strict';
// Bitumen: Transport je Strecke, Angebotspreis je Tonne, dazu Seite, Kachel und Tastenkürzel.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const K = require('../../kalk.js');

const root = path.resolve(__dirname, '..', '..');
// Unter Windows holt git die Dateien mit \r\n, der Browser rechnet die Prüfsumme immer mit \n
const lies = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const none = { v: 1, sheets: {} };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' statt ' + b);
const s = K.sheet('bitumen');

test('Strecken und Transport je Tonne wie vorgegeben', () => {
  const r = K.calc('bitumen', {}, none);
  assert.deepStrictEqual(s.cols.map((c) => [c.lief, c.region, c.ort, r.num('transport.' + c.id)]), [
    ['ALMA Ravenna', 'Kärnten', 'Villach', 65],
    ['ALMA Ravenna', 'Kärnten', 'Priebelsdorf', 75],
    ['ALMA Ravenna', 'Zagreb', 'Cista Mlaka', 85],
    ['IP Falconara', 'Kärnten', 'Villach', 90],
    ['IP Falconara', 'Kärnten', 'Priebelsdorf', 95],
    ['IP Falconara', 'Kärnten', 'Lavamünd', 98],
    ['IP Falconara', 'Zagreb', 'Cista Mlaka', 110],
  ]);
});

test('Angebotspreis = Einkaufspreis + Transport + Marge', () => {
  const r = K.calc('bitumen', { 'spot.ip_villach': 1200, 'transport.ip_villach': 92, 'marge.ip_villach': 30, 'menge.ip_villach': 25.5 }, none);
  near(r.num('preis.ip_villach'), 1322, 'Angebotspreis');
  near(r.num('gesamt.ip_villach'), 33711, 'Gesamtpreis');
  near(r.num('gewinn.ip_villach'), 765, 'Gewinn');
});

test('Gespeicherte Werte ersetzen die Anfangswerte', () => {
  const o = K.clean({ v: 1, sheets: { bitumen: { cells: { 'p_marge.alma_villach': 12, 'transport.ip_mlaka': 120 } } } });
  const r = K.calc('bitumen', { 'spot.ip_mlaka': 400 }, o);
  near(r.num('preis.ip_mlaka'), 532, 'Angebotspreis');
  assert.deepStrictEqual(K.check('bitumen', o), []);
});

test('Seite, Kachel und Tastenkürzel sind da, das Skript passt zur Sicherheitsregel', () => {
  const seite = lies('bitumen.html');
  const skript = [...seite.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.strictEqual(skript.length, 1);
  assert.ok(seite.includes("'sha256-" + crypto.createHash('sha256').update(skript[0]).digest('base64') + "'"));
  assert.ok(lies('index.html').includes('href="bitumen.html"'));
  assert.ok(lies('desktop/main.js').includes("5: 'bitumen.html'"));
});
