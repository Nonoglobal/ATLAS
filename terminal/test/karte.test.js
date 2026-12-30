'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { blasen, noetig, vergleich, stelle } = require('../lib/karte');

const HAUPT = path.join(__dirname, '..', '..');
const karte = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'karte.json'), 'utf8'));
const pfade = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: HAUPT, encoding: 'utf8' }).trim().split('\n').filter((p) => fs.existsSync(path.join(HAUPT, p)));
const dateien = Object.fromEntries(noetig(pfade).map((p) => [p, fs.readFileSync(path.join(HAUPT, p), 'utf8').replace(/\r\n/g, '\n')]));

test('Jede Blase findet ihren Code', () => {
  const l = blasen(karte, dateien, pfade);
  const fehler = l.flatMap((b) => b.fehler.map((f) => b.id + ': ' + f.datei + ' – ' + f.fehler));
  assert.deepStrictEqual(fehler, [], 'terminal/karte.json an die neue Stelle im Code anpassen');
  assert.deepStrictEqual(l.filter((b) => b.auto).map((b) => b.id), [], 'Neue Dateien bitte in terminal/karte.json eintragen');
});

test('Jede Blase hängt an einer anderen und kommt einmal vor', () => {
  const ids = karte.blasen.map((b) => b.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.deepStrictEqual(karte.blasen.filter((b) => !b.in).map((b) => b.id), ['transoil']);
  for (const b of karte.blasen) if (b.in) assert.ok(ids.includes(b.in), b.id + ' hängt an „' + b.in + '“, das gibt es nicht');
});

test('Änderungen und neue Dateien werden erkannt', () => {
  const k = { blasen: [{ id: 'a', name: 'A', code: [['x.js', 'A1', 'B1']] }, { id: 'b', in: 'a', name: 'B', code: [['x.js', 'B1']] }] };
  const alt = blasen(k, { 'x.js': 'A1\neins\nB1\nzwei' }, ['x.js']);
  const neu = blasen(k, { 'x.js': 'A1\neins\nB1\ndrei', 'neu.html': '<title>Neue Seite – TransOil</title>' }, ['x.js', 'neu.html']);
  assert.deepStrictEqual(vergleich(alt, neu), { neu: ['datei:neu.html'], geaendert: ['b'], weg: [] });
  assert.strictEqual(neu[2].name, 'Neue Seite');
  assert.deepStrictEqual(stelle(['x.js', 'eins', 'zwei'], { 'x.js': 'A1\neins\nB1\nzwei' }), { datei: 'x.js', start: 1, ende: 3, text: 'eins\nB1' });
});
