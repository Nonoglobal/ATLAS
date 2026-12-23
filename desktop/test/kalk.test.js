'use strict';
// Rechenkern: gleiche Ergebnisse wie die früheren fest eingebauten Rechnungen, Formeln wie in Excel.
const test = require('node:test');
const assert = require('node:assert');
const K = require('../../kalk.js');
const soll = require('./kalk-soll.json'); // aus dem Stand vor der Umstellung erzeugt

const none = { v: 1, sheets: {} };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' statt ' + b);
const over = (sheet, cells, labels) => K.clean({ v: 1, sheets: { [sheet]: { cells, labels } } });

test('Diesel rechnet wie bisher', () => {
  const s = K.sheet('diesel'), first = s.cols[0].id;
  const keys = ['spot', 'a5', 'a6', 'a7', 'einkauf', 'fracht', 'co2', 'pnr', 'moest', 'marge', 'preis'];
  for (const t of soll.diesel) {
    const c = s.cols.find((x) => x.lief === t.l && x.prod === t.p).id;
    const i = { ['spot.' + c]: t.spot, ['p_heute.' + first]: 2026 };
    if (t.m) { i['moest.' + c] = t.m[0]; i['marge.' + c] = t.m[1]; }
    if (t.P) { i['p_6.' + first] = t.P.p6; i['p_7.' + first] = t.P.p7; }
    const r = K.calc('diesel', i, none);
    keys.forEach((k, n) => near(r.num(k + '.' + c), t.r[n], c + ' ' + k));
  }
  assert.ok(soll.diesel.length > 100);
});

test('MÖSt für B7 und das THG-Ziel wechseln am 1.1.2027, B0 bleibt gleich', () => {
  const s = K.sheet('diesel'), r = (y) => K.calc('diesel', { 'p_heute.gunvor_b7adv': y }, none);
  for (const c of s.cols) {
    const b0 = c.prod === 'B0';
    near(r(2026).num('moest.' + c.id), b0 ? 0.425 : 0.382, c.id + ' 2026');
    near(r(2027).num('moest.' + c.id), b0 ? 0.425 : 0.397, c.id + ' 2027');
    // THG-Ziel 8 -> 9 %: nur Gunvor wird mit §7 gerechnet, 120 €/t auf 1 % von Energie x Referenzwert
    const thg = c.lief === 'Gunvor' ? 120 * r(2027).num('eges.' + c.id) * 94.1 * 0.01 / 1e6 : 0;
    near(r(2027).num('preis.' + c.id) - r(2026).num('preis.' + c.id), (b0 ? 0 : 0.015) + thg, c.id + ' Preis 2027');
  }
  near(r(2026).num('p_ziel.gunvor_b7adv'), 0.08, 'Ziel 2026'); near(r(2027).num('p_ziel.gunvor_b7adv'), 0.09, 'Ziel 2027');
  near(r(2035).num('p_ziel.gunvor_b7adv'), 0.13, 'nach 2030 gilt der letzte Wert');
  assert.strictEqual(K.calc('diesel', {}, none).num('p_heute.gunvor_b7adv'), new Date().getFullYear());
});

test('Heizöl rechnet wie bisher', () => {
  for (const t of soll.heizoel) {
    const r = K.calc('heizoel', { 'ek.w': t.ek }, none);
    for (const k of ['zs', 'ep', 'epb', 'kpg']) near(r.num(k + '.w'), t[k], k);
  }
});

test('Lager schlägt dieselben Preise vor wie bisher', () => {
  const ceil = (x) => { const c = x * 100; return Math.ceil(c - Number.EPSILON * Math.max(1, Math.abs(c)) * 4) / 100; };
  for (const t of soll.lager) {
    const i = t.q >= 3000 ? 3 : t.q >= 1500 ? 2 : t.q >= 1000 ? 1 : t.q >= 500 ? 0 : -1;
    if (i < 0) { assert.strictEqual(t.net, null); continue; }
    const r = K.calc('lager', { 'misch.s0': t.avg, 'ust.s0': t.set.vat, 'basis.s0': t.set.basis === 'gross' ? 'brutto' : 'netto', ['auf.s' + i]: t.set.margins[i] }, none);
    // die Seite sucht dazu den Nettopreis in vollen Cent
    const v = t.set.vat, g = r.num('brutto.s' + i);
    let n = Math.floor(g / (1 + v / 100) * 100 + 1e-6) / 100;
    for (let k = 0; k < 5 && ceil(n * (1 + v / 100)) < g - 1e-9; k++) n = Math.round(n * 100 + 1) / 100;
    near(n, t.net, JSON.stringify(t));
  }
});

test('Alle Zellen rechnen ohne Fehler, Anzeige als C5 geht verlustfrei hin und zurück', () => {
  for (const s of K.SHEETS) {
    const r = K.calc(s.id, {}, none);
    for (const id of Object.keys(s.cells)) {
      assert.ok(!r.result(id).err, s.id + ' ' + id);
      const d = s.cells[id].def;
      if (typeof d === 'string' && d[0] === '=') assert.strictEqual(K.readInput(s, id, K.toA1(s, d)), d);
    }
    assert.deepStrictEqual(K.check(s.id, none), []);
  }
});

const H = K.sheet('heizoel');
const f = (text) => K.calc('heizoel', {}, { v: 1, sheets: { heizoel: { cells: { 'z1.w': K.readInput(H, 'z1.w', text) } } } }).result('z1.w');

test('Formeln wie in Excel', () => {
  const ok = { '=1+2*3': 7, '=(1+2)*3': 9, '=-2^2': 4, '=2^3^2': 64, '=10%': 0.1, '=RUNDEN(1,005*100;0)': 100, '=AUFRUNDEN(1,2;2)': 1.2, '=AUFRUNDEN(1,201;2)': 1.21,
    '=ABRUNDEN(-1,29;1)': -1.2, '=WENN(1<2;5;6)': 5, '=WENN(UND(1=1;2<>2);5;6)': 6, '=MAX(1;7;3)': 7, '=SUMME(C5:C7)': 0.0349 + 0.01 + 0.098, '=WENNFEHLER(1/0;9)': 9,
    '=sum(1;2)': 3, '=IF("a"="A";1;0)': 1, '=C2': 0.9599, '=$C$2+C2': 1.9198, '=REST(-1;3)': 2, '=MITTELWERT(2;4)': 3, '="a"&1,5': 'a1,5' };
  for (const [t, v] of Object.entries(ok)) { const r = f(t); if (typeof v === 'number') near(r.v, v, t); else assert.strictEqual(r.v, v, t); }
  assert.strictEqual(f('=1/0').err, '#DIV/0!');
  assert.strictEqual(f('="x"+1').err, '#WERT!');
  assert.strictEqual(f('=C13').err, '#ZIRKEL!');
  assert.strictEqual(f('=SVERWEIS(9;C5:C6;1;FALSCH)').err, '#NV');
  for (const bad of ['=1+', '=(1', '=FOO(1)', '=0.5', '=C99', '=Z1', '=alert(1)', '=window', '=[1]', '=1;2', '={ek.w}x', '=RUNDEN(1)']) assert.throws(() => f(bad), K.CellError, bad);
});

test('Eingaben wie in Excel lesen', () => {
  const r = (t) => K.readInput(H, 'gew.w', t);
  assert.strictEqual(r('0,0349'), 0.0349); assert.strictEqual(r('0.0349'), 0.0349); assert.strictEqual(r('1.244'), 1.244);
  assert.strictEqual(r('1.234,5'), 1234.5); assert.strictEqual(r('6,6 %'), 0.066); assert.strictEqual(r('0,11 €'), 0.11);
  assert.throws(() => r('abc'), K.CellError); assert.throws(() => r(''), K.CellError);
  assert.strictEqual(K.readInput(K.sheet('lager'), 'kap.s0', '105.000'), 105000);
  assert.strictEqual(K.readInput(K.sheet('lager'), 'basis.s0', 'Brutto'), 'brutto');
  assert.throws(() => K.readInput(K.sheet('lager'), 'basis.s0', 'egal'), K.CellError);
});

test('Formeln verschieben sich beim Kopieren, $ bleibt fest', () => {
  const D = K.sheet('diesel');
  assert.strictEqual(K.shift(D, '={fame.petrol_b7}*{$e_fame.$gunvor_b7adv}', 0, 1), '={fame.petrol_b0}*{$e_fame.$gunvor_b7adv}');
  assert.throws(() => K.shift(D, '={fame.ludoil_b0}', 0, 1), K.CellError);
  assert.strictEqual(K.shift(D, 0.5, 3, 3), 0.5);
});

test('Änderungen wirken, ohne Änderung gelten die Anfangswerte', () => {
  const o = over('heizoel', { 'lager.w': 0.05, 'z1.w': 0.01, 'kpg.w': '={epb.w}+{gew.w}*2' }, { z1: 'Maut' });
  const r = K.calc('heizoel', { 'ek.w': 1 }, o);
  near(r.num('ep.w'), 1 + 0.05 + 0.01 + 0.098 + 0.006 + 0.0386 + 0.1452 + 0.01, 'ep');
  near(r.num('kpg.w'), r.num('epb.w') + 0.22, 'kpg');
  assert.deepStrictEqual(r.extras('w'), [{ label: 'Maut', v: 0.01 }]);
  // Eingabe des Nutzers geht vor
  near(K.calc('heizoel', { 'gew.w': 0 }, o).num('kpg.w'), K.calc('heizoel', {}, o).num('epb.w'), 'gew 0');
  near(K.calc('diesel', { 'p_heute.gunvor_b7adv': 2026 }, over('diesel', { 'p_moest7.gunvor_b7adv': 0.4 })).num('moest.ludoil_b7'), 0.4, 'MÖSt für alle B7');
});

test('Ungültige oder fremde Änderungen werden verworfen', () => {
  assert.deepStrictEqual(K.clean(null), none);
  assert.deepStrictEqual(K.clean({ v: 2, sheets: {} }), none);
  const c = over('lager', { 'netto.s0': 5, 'ek.s0': 5, 'gibtsnicht.s0': 5, constructor: 1, 'kap.s0': NaN, 'ust.s0': '=alert(1)', 'pnr.s0': 0.02 }, { pnr: 'x' });
  assert.deepStrictEqual(c.sheets.lager, { cells: { 'pnr.s0': 0.02 }, labels: {} });
});

test('Prüfung vor dem Speichern', () => {
  const bad = (sheet, cells) => assert.ok(K.check(sheet, over(sheet, cells)).length, JSON.stringify(cells));
  bad('heizoel', { 'ep.w': '=1/0' }); bad('heizoel', { 'ep.w': '={kpg.w}' }); bad('heizoel', { 'ust.w': -1 });
  bad('heizoel', { 'ep.w': '=1/({liter.w}-0)' }); // ohne Menge gäbe es keinen Preis
  bad('lager', { 'ab.s1': 100 }); bad('lager', { 'kap.s0': 0 }); bad('lager', { 'auf.s0': -1 }); bad('diesel', { 'p_jahr.gunvor_b7adv': 2050 });
  assert.deepStrictEqual(K.check('diesel', over('diesel', { 'p_jahr.gunvor_b7adv': 2027 })), []);
});
