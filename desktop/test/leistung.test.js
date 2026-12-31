'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Leistung, schwach, ruhigCss, ruhigHtml } = require('../lib/leistung');

const GB = 2 ** 30;
const datei = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-leistung-')), 'leistung.json');
const pc = (o) => () => ({ kerne: 8, ram: 16 * GB, grafik: 'enabled', ...o });

test('Schwache PCs werden erkannt, starke nicht', () => {
  assert.ok(!schwach(pc()()));
  assert.ok(!schwach(pc({ ram: 7.8 * GB })()));
  assert.ok(!schwach(pc({ grafik: '' })()), 'Grafik noch unbekannt');
  assert.match(schwach(pc({ kerne: 4 })()), /4 Prozessorkerne/);
  assert.match(schwach(pc({ ram: 3.9 * GB })()), /Arbeitsspeicher/);
  assert.match(schwach(pc({ grafik: 'disabled_software' })()), /Grafik/);
});

test('Automatisch: erst wiederholtes Ruckeln schaltet um, und das bleibt gemerkt', () => {
  const file = datei(), l = new Leistung({ file, technik: pc() });
  assert.equal(l.leicht, false);
  assert.equal(l.messung(60), false);
  assert.equal(l.messung(16.7), false); // flüssig: zählt wieder von vorne
  assert.equal(l.messung(60), false);
  assert.equal(l.messung(60), true);
  assert.equal(l.messung(60), false, 'nur einmal melden');
  const neu = new Leistung({ file, technik: pc() });
  assert.equal(neu.leicht, true);
  assert.match(neu.status().grund, /geruckelt/);
});

test('Eigene Wahl geht vor', () => {
  const file = datei(), l = new Leistung({ file, technik: pc({ kerne: 2 }) });
  assert.equal(l.leicht, true);
  l.waehlen('voll');
  assert.equal(l.leicht, false);
  for (let i = 0; i < 5; i++) assert.equal(l.messung(80), false);
  assert.equal(new Leistung({ file, technik: pc({ kerne: 2 }) }).leicht, false);
  l.waehlen('leicht');
  assert.equal(new Leistung({ file, technik: pc() }).leicht, true);
  assert.throws(() => l.waehlen('turbo'));
});

test('Kaputte Datei und unsinnige Messwerte schaden nicht', () => {
  const file = datei();
  fs.writeFileSync(file, '{kaputt');
  const l = new Leistung({ file, technik: pc() });
  assert.equal(l.status().wahl, 'auto');
  for (const x of [NaN, Infinity, 0, -5]) l.messung(x);
  assert.equal(l.ruckelt, 0);
});

test('Alle Seiten: Stile umgestellt, Skripte bleiben Zeichen für Zeichen gleich', () => {
  const root = path.join(__dirname, '..', '..');
  for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(root, f), 'utf8'), neu = ruhigHtml(html);
    const skripte = (h) => [...h.matchAll(/<script>[\s\S]*?<\/script>/g)].map((x) => x[0]);
    assert.deepEqual(skripte(neu), skripte(html), f);
    assert.match(neu, /<html data-leicht/, f);
    assert.ok(!/@media \(prefers-reduced-motion/.test(neu.slice(0, neu.indexOf('<body'))), f);
  }
  assert.equal(ruhigCss('@media (prefers-reduced-motion:reduce){a{b:c}}@media (prefers-reduced-motion: no-preference){d{e:f}}'), '@media all{a{b:c}}@media not all{d{e:f}}');
});
