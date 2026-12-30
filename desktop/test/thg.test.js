'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { LoginStore } = require('../lib/logins');
const { ThgStore } = require('../lib/thg');
const { fakeGitHub } = require('./fake-github');

const FILE = 'logins/thg.enc';
function setup() {
  const gh = fakeGitHub('tok');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store, a: new ThgStore(store, FILE), b: new ThgStore(store, FILE) };
}
const entry = (o) => ({ id: crypto.randomUUID(), wer: 'Hotel Test', kwh: 1200, art: 'halb', ort: 'Villach', ...o });

test('Eintragen, auf dem anderen PC lesen, verschlüsselt', async () => {
  const { gh, a, b } = setup();
  assert.deepStrictEqual(await a.load(), { entries: [], sha: null });
  const r = await a.save(entry({ wer: '  Hotel   Test ', fremd: 1 }), '', 'Anna Test');
  const got = await b.load();
  assert.deepStrictEqual(got, r);
  const x = got.entries[0];
  assert.deepStrictEqual([x.wer, x.kwh, x.art, x.ort, x.von, x.fremd], ['Hotel Test', 1200, 'halb', 'Villach', 'Anna Test', undefined]);
  assert.ok(!/Hotel|Anna|1200/.test(gh.files.get(FILE).content.toString('utf8')));
});

test('Gleichzeitig von mehreren PCs: nichts geht verloren', async () => {
  const { a, b } = setup();
  await Promise.all([a.save(entry({ kwh: 1 }), '', 'A'), b.save(entry({ kwh: 2 }), '', 'B'), a.save(entry({ kwh: 3 }), '', 'A')]);
  assert.deepStrictEqual((await a.load()).entries.map((x) => x.kwh).sort(), [1, 2, 3]);
});

test('Nochmal gesendet: kein doppelter Eintrag', async () => {
  const { a } = setup();
  const e = entry();
  await a.save(e, '', 'A');
  assert.strictEqual((await a.save(e, '', 'A')).entries.length, 1);
});

test('Ändern und löschen nur auf dem aktuellen Stand', async () => {
  const { a, b } = setup();
  const e = entry();
  const am = (await a.save(e, '', 'Anna')).entries[0].am;
  await new Promise((r) => setTimeout(r, 5));
  const neu = (await b.save({ ...e, kwh: 1500 }, am, 'Bert')).entries[0];
  assert.deepStrictEqual([neu.kwh, neu.von, neu.am, neu.geaendertVon], [1500, 'Anna', am, 'Bert']);
  await assert.rejects(a.save({ ...e, kwh: 9 }, am, 'Anna'), (x) => x.code === 'changed');
  await assert.rejects(a.remove(e.id, am), (x) => x.code === 'changed');
  assert.strictEqual((await a.remove(e.id, neu.geaendertAm)).entries.length, 0);
  assert.strictEqual((await a.remove(e.id, neu.geaendertAm)).entries.length, 0);
  await assert.rejects(b.save(e, neu.geaendertAm, 'Bert'), (x) => x.code === 'changed');
});

test('Falsche Eingaben werden abgelehnt', async () => {
  const { gh, a } = setup();
  for (const o of [{ wer: ' ' }, { kwh: 0 }, { kwh: -5 }, { kwh: NaN }, { kwh: '12' }, { kwh: 1e12 }, { art: 'x' }, { id: '../x' }]) {
    await assert.rejects(async () => a.save(entry(o), '', 'A'), (x) => x.code === 'input', JSON.stringify(o));
  }
  assert.strictEqual(gh.files.size, 0);
});

test('Unlesbare Datei: Fehler, nichts wird überschrieben', async () => {
  const { gh, store, a } = setup();
  await a.save(entry(), '', 'A');
  const before = gh.files.get(FILE).sha;
  const other = new ThgStore(new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch }), FILE);
  await assert.rejects(other.load(), /nicht gelesen/);
  await assert.rejects(other.save(entry(), '', 'B'), /nicht gelesen/);
  assert.strictEqual(gh.files.get(FILE).sha, before);
});
