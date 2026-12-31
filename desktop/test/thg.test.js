'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { LoginStore } = require('../lib/logins');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ThgStore, ZielStore, writeBackup, csv, setupThg } = require('../lib/thg');
const { fakeGitHub } = require('./fake-github');

const FILE = 'logins/thg.enc';
function setup() {
  const gh = fakeGitHub('tok');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store, a: new ThgStore(store, FILE), b: new ThgStore(store, FILE) };
}
const entry = (o) => ({ id: crypto.randomUUID(), wer: 'Hotel Test', kwh: 1200, art: 'halb', ort: 'Villach', jahr: 2026, ...o });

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
  for (const o of [{ wer: ' ' }, { kwh: 0 }, { kwh: -5 }, { kwh: NaN }, { kwh: '12' }, { kwh: 1e12 }, { art: 'x' }, { id: '../x' }, { jahr: undefined }, { jahr: 2025 }, { jahr: '2026' }]) {
    await assert.rejects(async () => a.save(entry(o), '', 'A'), (x) => x.code === 'input', JSON.stringify(o));
  }
  assert.strictEqual(gh.files.size, 0);
});

test('Schätzung: Startdatum im Prämienjahr, tatsächlicher Wert löscht sie, Backup bleibt jeden Tag gleich', async () => {
  const { a } = setup(), e = entry({ kwh: 3650, jahr: 2027, schaetz: true, ab: '2027-03-01' });
  const x = (await a.save(e, '', 'A')).entries[0];
  assert.deepStrictEqual([x.kwh, x.schaetz, x.ab], [3650, true, '2027-03-01']);
  assert.match(csv([x]), /;2027;3650;A;.*;01\.03\.2027;\r/);
  for (const ab of ['', '2026-12-31', '2027-02-30', '1.3.2027', undefined]) await assert.rejects(async () => a.save({ ...e, ab }, x.am, 'A'), (y) => y.code === 'input', String(ab));
  const neu = (await a.save({ ...e, kwh: 3900, schaetz: false }, x.am, 'B')).entries[0];
  assert.deepStrictEqual([neu.kwh, neu.schaetz, neu.ab], [3900, false, '']);
  assert.match(csv([neu]), /;2027;3900;A;.*;;\r/);
});

test('Privatperson oder Firma: nur bei privat, alte Einträge bleiben ohne Angabe', async () => {
  const { a } = setup();
  for (const halter of ['person', 'firma', '']) await a.save(entry({ art: 'fahrzeug', halter }), '', 'A');
  const halb = entry({ halter: 'firma' });
  await a.save(halb, '', 'A');
  const list = (await a.load()).entries;
  assert.deepStrictEqual(list.map((x) => x.halter), ['person', 'firma', '', '']);
  await assert.rejects(async () => a.save(entry({ art: 'fahrzeug', halter: 'constructor' }), '', 'A'), (x) => x.code === 'input');
  // Von privat auf halböffentlich geändert: die Angabe verschwindet
  const x = list[1];
  assert.strictEqual((await a.save({ ...x, art: 'halb' }, x.am, 'B')).entries[1].halter, '');
  const zeilen = csv([list[0], list[1], { ...list[2], halter: undefined }, list[3]]).split('\r\n');
  assert.deepStrictEqual(zeilen.slice(0, 5).map((z) => z.split(';').pop()), ['halter', 'Privatperson', 'Firma', '', '']);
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

test('Einträge aus älteren Versionen ohne Jahr: Jahr des Eintragens', async () => {
  const { store, a } = setup();
  const { seal } = require('../lib/vault');
  const e = { ...entry(), von: 'Anna', am: '2027-02-01T10:00:00.000Z' }; delete e.jahr;
  await store.putFile(FILE, Buffer.from(JSON.stringify({ v: 1, box: seal(store.fileKey, Buffer.from(JSON.stringify({ v: 1, entries: [e] })), 'transoil:thg') })), null, 'alt');
  assert.strictEqual((await a.load()).entries[0].jahr, 2027);
});

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'thg-backup-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const verlauf = (d) => fs.readdirSync(path.join(d, 'Verlauf')).length;

test('Backup: Excel-taugliche CSV, Verlauf nur bei Änderung', (t) => {
  const d = tmp(t), e = { ...entry({ wer: 'Hotel "A"; B', kwh: 12.5 }), von: '=1+1', am: '2026-12-30T10:00:00.000Z' };
  assert.deepStrictEqual(writeBackup(d, [e], { now: new Date(2026, 11, 30, 11, 0, 0) }), { offen: false });
  const text = fs.readFileSync(path.join(d, 'THG-kWh aktuell.csv'), 'utf8');
  assert.match(text, /^\ufeffname;art;ort;jahr;kwh;/);
  assert.match(text, /"Hotel ""A""; B";halböffentlich;Villach;2026;12,5;'=1\+1;30\.12\.2026/);
  assert.deepStrictEqual(fs.readdirSync(path.join(d, 'Verlauf')), ['THG-kWh 2026-12-30 11-00-00.csv']);
  assert.strictEqual(writeBackup(d, [e]), null);
  assert.deepStrictEqual(writeBackup(d, [e], { immer: true }), { offen: false });
  assert.strictEqual(verlauf(d), 1);
  assert.deepStrictEqual(writeBackup(d, []), { offen: false });
  assert.strictEqual(verlauf(d), 2);
  assert.strictEqual(csv([]).split('\r\n').length, 2);
});

test('Gemeinsames Ziel: für alle PCs, verschlüsselt, bleibt beim Speichern von Einträgen', async () => {
  const { gh, store, a } = setup(), F = 'logins/thg-ziel.enc', x = new ZielStore(store, F), y = new ZielStore(store, F);
  assert.deepStrictEqual(await y.load(), { ziel: null, sha: null });
  await x.save({ kwh: 1000000, halb: 5000, oeff: 10000, fremd: 1 }, 'Anna');
  await a.save(entry(), '', 'A');
  const z = (await y.load()).ziel;
  assert.deepStrictEqual([z.kwh, z.halb, z.oeff, z.von, z.fremd], [1000000, 5000, 10000, 'Anna', undefined]);
  assert.ok(!/1000000|Anna/.test(gh.files.get(F).content.toString('utf8')));
  await Promise.all([x.save({ kwh: 1, halb: 1, oeff: 1 }, 'A'), y.save({ kwh: 2, halb: 1, oeff: 1 }, 'B')]);
  assert.ok([1, 2].includes((await x.load()).ziel.kwh));
  for (const o of [{ kwh: 0 }, { kwh: NaN }, { kwh: '5' }, { halb: -1 }, { oeff: undefined }, { kwh: 1e12 }]) await assert.rejects(x.save({ kwh: 9, halb: 9, oeff: 9, ...o }, 'A'), (e) => e.code === 'input', JSON.stringify(o));
  // Unlesbar: nichts überschreiben
  const other = new ZielStore(new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch }), F);
  await assert.rejects(other.save({ kwh: 9, halb: 9, oeff: 9 }, 'A'), /nicht gelesen/);
});

test('Backup nur für gustl, eine Meldung je Speichern', async (t) => {
  const { a, store } = setup(), d = tmp(t), h = {}, msgs = [];
  let user = { key: 'anna', fullName: 'Anna' };
  setupThg({
    config: { thg: { path: FILE, backup: { user: 'gustl', minutes: 2 } } }, origin: 'app://x', active: () => true, getStore: () => store, user: () => user,
    getData: () => ({ intern: {}, setIntern() {} }), ipcMain: { handle: (n, f) => { h[n] = f; } }, backupDir: () => path.join(d, 'b'), melden: (m) => msgs.push(m),
  });
  const ev = { senderFrame: { url: 'app://x/thg.html' } }, e = entry();
  assert.strictEqual((await h['thg:save'](ev, e, '')).ok, true);
  assert.ok(!fs.existsSync(path.join(d, 'b')) && !msgs.length);
  user = { key: 'gustl', fullName: 'Gustl' };
  await h['thg:load'](ev); await h['thg:load'](ev);
  assert.deepStrictEqual(msgs.map((m) => m.text), ['1 Eintrag auf diesem PC gesichert.']);
  await h['thg:save'](ev, entry(), '');
  assert.strictEqual(msgs.length, 2);
  // Ordner nicht beschreibbar: genau eine Fehlermeldung
  fs.rmSync(path.join(d, 'b'), { recursive: true }); fs.writeFileSync(path.join(d, 'b'), 'x');
  await h['thg:load'](ev); await h['thg:load'](ev);
  assert.deepStrictEqual(msgs.slice(2).map((m) => m.ok), [false]);
  assert.strictEqual((await a.load()).entries.length, 2);
});
