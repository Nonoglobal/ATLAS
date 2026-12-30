'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { LoginStore } = require('../lib/logins');
const { KalkStore, AAD } = require('../lib/kalk-abgleich');
const { seal } = require('../lib/vault');
const { fakeGitHub } = require('./fake-github');
const K = require('../../kalk.js');

const FILE = 'logins/kalkulation.enc';
function setup() {
  const gh = fakeGitHub('tok');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store, a: new KalkStore(store, FILE, K) };
}
const over = (v) => ({ v: 1, sheets: { heizoel: { cells: { 'pnr.w': v }, labels: {} } } });

/** legt einen Stand so ab, wie er im Speicher-Repo liegt */
const put = (store, doc) => store.putFile(FILE, Buffer.from(JSON.stringify({ v: 1, box: seal(store.fileKey, Buffer.from(JSON.stringify(doc), 'utf8'), AAD) }), 'utf8'), null, 'test');

test('Kalkulationswerte: leer, dann vorhandenen Stand laden', async () => {
  const { store, a } = setup();
  assert.deepStrictEqual(await a.load(), { doc: null, sha: null });
  // Format der Datei ist fest: so haben es frühere Versionen gespeichert
  assert.strictEqual(AAD, 'transoil:kalkulation');
  await put(store, { ...over(0.5), rev: 3, at: '2026-12-23', by: 'Gustl' });
  const { doc } = await a.load();
  assert.strictEqual(doc.sheets.heizoel.cells['pnr.w'], 0.5);
  assert.strictEqual(doc.rev, 3);
  assert.strictEqual(doc.by, 'Gustl');
});

test('Falscher Schlüssel und fremde Inhalte', async () => {
  const { gh, store, a } = setup();
  await put(store, { v: 1, rev: 1, sheets: { heizoel: { cells: { 'pnr.w': 0.5, 'gibtsnicht.w': 1 } }, fremd: { cells: { x: 1 } } } });
  assert.deepStrictEqual(Object.keys((await a.load()).doc.sheets), ['heizoel']);
  assert.deepStrictEqual(Object.keys((await a.load()).doc.sheets.heizoel.cells), ['pnr.w']);
  const other = new KalkStore(new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch }), FILE, K);
  await assert.rejects(other.load(), /nicht gelesen/);
});

test('Formeln laufen nie als Programmcode', () => {
  for (const f of ['../kalk.js', 'lib/kalk-abgleich.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\beval\s*\(|new\s+Function|setTimeout\(\s*['"`]/.test(src), f);
  }
});
