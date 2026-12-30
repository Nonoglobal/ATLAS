'use strict';
// Stilles Update bei geschlossenem Programm (lib/hintergrund.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const H = require('../lib/hintergrund');
const S = require('../lib/steuerung');
const { LoginStore } = require('../lib/logins');
const { fakeGitHub } = require('./fake-github');

const ID = '11111111-2222-3333-4444-555555555555';
function aufbau(o = {}) {
  const gh = fakeGitHub('t'), k = S.neueSchluessel(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-hg-'));
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'x', token: 't', fileKey: Buffer.alloc(32, 1), recoveryPub: '', fetch: gh.fetch });
  const legen = (b, key = k) => gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(S.unterschreiben(key.geheim, { v: 1, nr: 5, pause: null, pflicht: {}, ...b }))), sha: 's' + Math.random() });
  fs.writeFileSync(path.join(dir, 'steuerung.json'), JSON.stringify({ id: ID, user: 'luka', start: '2026-12-30T08:00:00.000Z', key: k.oeffentlich.sign }));
  const log = [], stand = { offen: false, latest: { version: '2.2.110' }, ...o };
  const lauf = (version = '2.2.100') => H.einmal({ keys: k.oeffentlich, dir, version, programmDir: o.programmDir || dir, store,
    updater: { cleanup() {}, check: async () => ({ latest: stand.latest }), download: async () => { if (stand.beimLaden) stand.beimLaden(stand); return 'setup.exe'; } },
    offen: async () => stand.offen, installieren: (d) => log.push(d) });
  const pc = () => { const f = gh.files.get(S.PC_ORDNER + '/' + ID + '.json'); return f && S.pcLesen(k.geheim, JSON.parse(f.content.toString())); };
  return { gh, k, dir, legen, lauf, log, stand, pc };
}

test('Ohne eingeschalteten, gültigen Befehl passiert nichts', async () => {
  const a = aufbau();
  assert.equal(await a.lauf(), 'aus');
  a.legen({});
  assert.equal(await a.lauf(), 'aus');
  a.legen({ still: true }, S.neueSchluessel());
  assert.equal(await a.lauf(), 'aus');
  assert.deepEqual(a.log, []);
});

test('Eingeschaltet und geschlossen: installiert, danach meldet der PC die neue Version', async () => {
  const a = aufbau(); a.legen({ still: true });
  assert.equal(await a.lauf(), 'installiert');
  assert.deepEqual(a.log, ['setup.exe']);
  a.stand.latest = null;
  assert.equal(await a.lauf('2.2.110'), 'aktuell');
  assert.equal(a.pc().version, '2.2.110');
  assert.equal(a.pc().start, '2026-12-30T08:00:00.000Z', 'letzte Benutzung bleibt stehen');
  assert.equal(a.pc().user, 'luka');
});

test('Offenes Programm wird nie angefasst, auch wenn es erst beim Laden geöffnet wird', async () => {
  const a = aufbau({ offen: true }); a.legen({ still: true });
  assert.equal(await a.lauf(), 'offen');
  a.stand.offen = false; a.stand.beimLaden = (s) => { s.offen = true; };
  assert.equal(await a.lauf(), 'offen');
  assert.deepEqual(a.log, []);
});

test('Ein älterer Befehl kann das Ausschalten nicht rückgängig machen', async () => {
  const a = aufbau(), aus = S.unterschreiben(a.k.geheim, { v: 1, nr: 9, pause: null, pflicht: {}, still: false });
  fs.writeFileSync(path.join(a.dir, 'steuerung.json'), JSON.stringify({ id: ID, key: a.k.oeffentlich.sign, datei: aus }));
  a.legen({ nr: 8, still: true });
  assert.equal(await a.lauf(), 'aus');
});

test('Dieselbe Version wird höchstens dreimal versucht, dann Hinweis ans Terminal Dev', async () => {
  const a = aufbau(); a.legen({ still: true });
  for (let i = 0; i < 3; i++) assert.equal(await a.lauf(), 'installiert');
  assert.equal(await a.lauf(), 'aufgegeben');
  assert.equal(a.pc().hinweis, 'fehler');
  a.stand.latest = { version: '2.2.111' };
  assert.equal(await a.lauf(), 'installiert');
});

test('Programmordner nicht beschreibbar: nichts installieren, nur melden', async () => {
  const a = aufbau({ programmDir: path.join(os.tmpdir(), 'gibt-es-nicht-' + Date.now()) }); a.legen({ still: true });
  assert.equal(await a.lauf(), 'admin');
  assert.equal(a.pc().hinweis, 'admin');
  assert.deepEqual(a.log, []);
});

test('Prozessliste von Windows wird richtig gelesen', () => {
  assert.deepEqual(H.pids('"TransOil.exe","4711","Console","1","120.000 K"\r\n"TransOil.exe","12","Console","1","1 K"\r\n'), [4711, 12]);
  assert.deepEqual(H.pids('INFORMATION: Es werden keine Aufgaben ausgeführt.'), []);
});

test('Echte Windows-Aufgabenplanung: anlegen, ausführen, gestarteter Installer läuft weiter, löschen', { skip: process.platform !== 'win32', timeout: 90000 }, async () => {
  const name = 'TransOil Test ' + process.pid, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-task-')), ok = path.join(dir, 'ok.txt'), js = path.join(dir, 'a.js');
  // Wie im Programm: die Aufgabe startet einen losgelösten Prozess und beendet sich sofort
  fs.writeFileSync(js, 'const c=require("child_process").spawn(process.execPath,["-e",' + JSON.stringify('setTimeout(()=>require("fs").writeFileSync(' + JSON.stringify(ok) + ',"ok"),4000)') + '],{detached:true,stdio:"ignore",windowsHide:true});c.unref();');
  await H.aufgabeAn(process.execPath, { name, args: '"' + js + '"' });
  try {
    assert.equal(await H.aufgabeDa(name), true);
    require('child_process').execFileSync('schtasks.exe', ['/Run', '/TN', name]);
    for (let i = 0; i < 40 && !fs.existsSync(ok); i++) await new Promise((r) => setTimeout(r, 500));
    assert.ok(fs.existsSync(ok), 'losgelöster Prozess lief nach dem Ende der Aufgabe weiter');
  } finally { await H.aufgabeAus(name); }
  assert.equal(await H.aufgabeDa(name), false);
  assert.equal(await H.offen('gibt-es-nicht.exe', () => []), false);
  assert.equal(await H.offen(process.execPath, () => []), true);
});
