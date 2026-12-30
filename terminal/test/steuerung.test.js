'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGithub } = require('./fake-github');
const { Quelle } = require('../lib/quelle');
const { Steuern, rueckstand } = require('../lib/steuern');
const S = require('../gemeinsam/steuerung');
const haupt = require('../../desktop/lib/steuerung');

const [CHEF, BUERO, LAGER] = ['a', 'b', 'c'].map((x) => x.repeat(8) + '-0000-0000-0000-' + x.repeat(12));

test('Pause und Update-Pflicht kommen im Hauptprogramm an, fremde Befehle nicht', async () => {
  const g = await fakeGithub(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-')), k = S.neueSchluessel(), fremd = S.neueSchluessel();
  const q = new Quelle({ fetch, owner: 'Nonoglobal', repo: 'ATLAS', apiBase: g.url, rawBase: g.url + '/raw', dir, token: () => g.token });
  const s = new Steuern({ quelle: q, speicher: 'TransOil-Speicher', geheim: () => k.geheim });
  const lesen = (pub = k.oeffentlich.sign) => haupt.pruefen(pub, JSON.parse(Buffer.from(g.speicher.get(S.BEFEHLE).content, 'base64')));

  await s.pause({ minuten: 60, text: 'Großes Update', ausser: [CHEF] });
  let b = lesen();
  assert.ok(haupt.pauseFuer(b, BUERO, Date.now())); assert.ok(!haupt.pauseFuer(b, CHEF, Date.now()));
  assert.ok(!haupt.pauseFuer(b, BUERO, Date.now() + 61 * 60e3), 'endet von selbst');
  assert.strictEqual(lesen(fremd.oeffentlich.sign), null, 'anderer Schlüssel zählt nicht');
  await s.pflicht(BUERO, '2.2.105');
  const nr = lesen().nr; b = lesen();
  assert.ok(haupt.pauseFuer(b, BUERO, Date.now()), 'Pause bleibt'); assert.ok(haupt.pflichtFuer(b, BUERO, '2.2.99')); assert.ok(!haupt.pflichtFuer(b, LAGER, '2.2.99')); assert.ok(!haupt.pflichtFuer(b, BUERO, '2.2.105'));
  await s.pauseEnde({ version: '2.2.106' });
  b = lesen(); assert.ok(b.nr > nr); assert.ok(!haupt.pauseFuer(b, BUERO, Date.now())); assert.ok(haupt.pflichtFuer(b, LAGER, '2.2.105'));
  await s.pflicht('*', ''); assert.ok(!haupt.pflichtFuer(lesen(), LAGER, '2.2.1'));
  assert.throws(() => s.pause({ minuten: 5000 }), /24 Stunden/);
  await Promise.all([s.pflicht(CHEF, '2.2.1'), s.pflicht(LAGER, '2.2.1')]);
  assert.deepStrictEqual(Object.keys(lesen().pflicht).sort(), [CHEF, LAGER], 'gleichzeitige Befehle gehen nicht verloren');
  assert.strictEqual(rueckstand('2.2.9', ['2.2.11', '2.2.10', '2.2.9']), 2);
  g.zu(); fs.rmSync(dir, { recursive: true, force: true });
});
