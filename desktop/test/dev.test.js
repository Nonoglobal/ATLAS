'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { LoginStore } = require('../lib/logins');
const { KalkStore, AAD } = require('../lib/dev');
const vault = require('../lib/vault');
const { fakeGitHub } = require('./fake-github');
const K = require('../../kalk.js');

const FILE = 'logins/kalkulation.enc';
function setup() {
  const gh = fakeGitHub('tok');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store, a: new KalkStore(store, FILE, K), b: new KalkStore(store, FILE, K) };
}
const over = (v) => ({ v: 1, sheets: { heizoel: { cells: { 'pnr.w': v }, labels: {} } } });

test('Kalkulationswerte: leer, speichern, laden, verschlüsselt', async () => {
  const { gh, store, a, b } = setup();
  assert.deepStrictEqual(await a.load(), { doc: null, sha: null });
  const doc = await a.save(over(0.5), 0, 'Gustl');
  assert.strictEqual(doc.rev, 1);
  const got = (await b.load()).doc;
  assert.strictEqual(got.sheets.heizoel.cells['pnr.w'], 0.5);
  assert.strictEqual(got.by, 'Gustl');
  const raw = gh.files.get(FILE).content.toString('utf8');
  assert.ok(!raw.includes('heizoel') && !raw.includes('Gustl'));
  // Format der Datei ist fest: andere Programmteile ziehen sie um
  const outer = JSON.parse(raw);
  assert.strictEqual(outer.v, 1);
  assert.strictEqual(AAD, 'transoil:kalkulation');
  assert.strictEqual(JSON.parse(vault.open(store.fileKey, outer.box, AAD).toString('utf8')).rev, 1);
});

test('Zwei PCs gleichzeitig: der zweite wird abgelehnt', async () => {
  const { a, b } = setup();
  await a.save(over(0.5), 0, 'Gustl');
  await assert.rejects(b.save(over(0.7), 0, 'Gustl'), (e) => e.code === 'conflict');
  assert.strictEqual((await b.save(over(0.7), 1, 'Gustl')).rev, 2);
});

test('Falscher Schlüssel und fremde Inhalte', async () => {
  const { gh, store, a } = setup();
  await a.save({ v: 1, sheets: { heizoel: { cells: { 'pnr.w': 0.5, 'gibtsnicht.w': 1 } }, fremd: { cells: { x: 1 } } } }, 0, 'Gustl');
  assert.deepStrictEqual(Object.keys((await a.load()).doc.sheets), ['heizoel']);
  assert.deepStrictEqual(Object.keys((await a.load()).doc.sheets.heizoel.cells), ['pnr.w']);
  const other = new KalkStore(new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch }), FILE, K);
  await assert.rejects(other.load(), /nicht gelesen/);
});

test('Formeln laufen nie als Programmcode', () => {
  for (const f of ['../kalk.js', 'lib/dev.js', 'ui/dev.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\beval\s*\(|new\s+Function|setTimeout\(\s*['"`]/.test(src), f);
  }
});
