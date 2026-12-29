'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Updater, compareVersions } = require('../lib/updater');
const { privateKeyFrom, publicKeyOf, sign, verify } = require('../lib/signing');

const SECRET = 'test-unterschrift-geheimnis-0123456789';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('Versionen vergleichen', () => {
  assert.strictEqual(compareVersions('2.1.10', '2.1.9'), 1);
  assert.strictEqual(compareVersions('2.0.0', '2.1.0'), -1);
  assert.strictEqual(compareVersions('2.1.3', '2.1.3'), 0);
});

test('Unterschrift: fester Schlüssel, jede Änderung fällt auf', async () => {
  const priv = await privateKeyFrom(SECRET);
  const pub = publicKeyOf(priv);
  assert.strictEqual(pub, publicKeyOf(await privateKeyFrom(SECRET)));
  const s = sign(priv, { version: '2.1.50', size: 5, sha256: sha('hallo') });
  assert.ok(verify(pub, s));
  for (const bad of [{ version: '2.1.51' }, { size: 6 }, { sha256: sha('x') }, { sig: '' }]) assert.ok(!verify(pub, { ...s, ...bad }));
  assert.ok(!verify(publicKeyOf(await privateKeyFrom(SECRET + 'x')), s));
  assert.ok(!verify('', s) && !verify(pub, null));
  await assert.rejects(privateKeyFrom('kurz'), /zu kurz/);
});

test('bietet nur richtig unterschriebene, neuere Setups an und prüft die Datei', async () => {
  const priv = await privateKeyFrom(SECRET);
  const evil = await privateKeyFrom(SECRET + '-fremd');
  const exe = Buffer.from('MZ-setup');
  const files = new Map();
  let id = 0;
  const add = (name, buf) => { files.set(++id, buf); return { id, name, size: buf.length, state: 'uploaded' }; };
  const setup = (v, key) => {
    const n = 'TransOil-Setup-' + v + '.exe';
    const out = [add(n, exe)];
    if (key) out.push(add(n + '.sig', Buffer.from(JSON.stringify(sign(key, { version: v, size: exe.length, sha256: sha(exe) })))));
    return out;
  };
  const wrong = setup('2.1.45', null); // Unterschrift einer anderen Version daneben gelegt
  wrong.push(add('TransOil-Setup-2.1.45.exe.sig', Buffer.from(JSON.stringify(sign(priv, { version: '2.1.41', size: exe.length, sha256: sha(exe) })))));
  const list = [
    { tag_name: 'desktop-update', assets: [...setup('2.1.40', priv), ...setup('2.1.41', priv), ...setup('2.1.42', null), ...setup('2.1.43', evil), ...wrong] },
    { tag_name: 'fremd', assets: setup('9.0.0', priv) },
  ];
  const fetch = async (url, o) => {
    assert.strictEqual(o.headers.Authorization, 'Bearer t');
    if (/\/releases\?per_page=50$/.test(url)) return { ok: true, status: 200, json: async () => list };
    return new Response(files.get(Number(/assets\/(\d+)$/.exec(url)[1])));
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-upd-'));
  const mk = (current) => new Updater({ owner: 'o', repo: 'r', token: 't', publicKey: publicKeyOf(priv), channels: ['desktop-update', ''], current, fetch, dir });
  const u = mk('2.1.30');
  const r = await u.check();
  assert.strictEqual(r.latest.version, '2.1.41');
  assert.ok(fs.readFileSync(await u.download(r.latest)).equals(exe));
  files.set(r.latest.id, Buffer.from('MZ-SETUP')); // nach der Unterschrift ausgetauscht, gleiche Größe
  await assert.rejects(u.download(r.latest), /beschädigt/);
  assert.strictEqual((await mk('2.1.41').check()).latest, null);
  assert.ok(!new Updater({ owner: 'o', repo: 'r', token: 't', channels: ['x'] }).configured());
});

test('gesperrte Setup-Datei: wartet, kopiert notfalls und meldet es verständlich', async (t) => {
  const exe = Buffer.from('MZ-setup');
  const info = { id: 1, name: 'TransOil-Setup-2.2.80.exe', size: exe.length, sha256: sha(exe) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-upd-'));
  const u = new Updater({ owner: 'o', repo: 'r', token: 't', channels: ['x'], current: '2.2.69', dir, renameWaits: [1, 1, 1], fetch: async () => new Response(exe) });
  const locked = () => { throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); };
  const rename = fs.renameSync;

  // Rest eines früheren Versuchs mit gleichem Namen stört nicht
  fs.mkdirSync(path.join(dir, info.name));
  let n = 0;
  const mock = t.mock.method(fs, 'renameSync', (a, b) => (++n < 3 ? locked() : rename(a, b)));
  const first = await u.download(info);
  assert.strictEqual(n, 3);
  assert.ok(fs.readFileSync(first).equals(exe));

  // Umbenennen bleibt gesperrt: Kopie, wieder in einem eigenen Ordner
  mock.mock.mockImplementation(locked);
  const second = await u.download(info);
  assert.notStrictEqual(second, first);
  assert.strictEqual(path.basename(second), info.name);
  assert.ok(fs.readFileSync(second).equals(exe));

  // Auch Kopieren geht nicht: klare Meldung, nichts bleibt liegen
  const before = fs.readdirSync(dir).length;
  t.mock.method(fs, 'copyFileSync', locked);
  await assert.rejects(u.download(info), (e) => e.code === 'locked' && /PC neu starten/.test(e.message));
  assert.strictEqual(fs.readdirSync(dir).length, before);

  // Andere Fehler (z. B. Platte voll) nicht verschlucken
  mock.mock.mockImplementation(() => { throw Object.assign(new Error('voll'), { code: 'ENOSPC' }); });
  await assert.rejects(u.download(info), /voll/);

  u.cleanup();
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

// Echte Windows-Sperre: ein anderes Programm hält die alte Setup-Datei offen, ohne Löschen oder Umbenennen zu erlauben
test('Windows: gesperrte Datei eines früheren Versuchs blockiert das Update nicht', { skip: process.platform !== 'win32' }, async () => {
  const exe = Buffer.from('MZ-setup');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-upd-'));
  const old = path.join(dir, 'TransOil-Setup-2.2.80.exe');
  fs.writeFileSync(old, 'alt');
  const ps = spawn('powershell.exe', ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:DATEI,'Open','Read','Read'); 'zu'; [Console]::In.ReadLine() | Out-Null; $f.Close()"], { env: { ...process.env, DATEI: old } });
  try {
    await new Promise((ok, no) => { ps.stdout.once('data', ok); ps.once('exit', () => no(new Error('Sperre nicht gesetzt'))); });
    fs.writeFileSync(old + '.teil', 'x');
    assert.throws(() => fs.renameSync(old + '.teil', old), /EPERM|EBUSY|EACCES/); // so scheiterte es bisher
    const u = new Updater({ owner: 'o', repo: 'r', token: 't', channels: ['x'], current: '2.2.69', dir, fetch: async () => new Response(exe) });
    const file = await u.download({ id: 1, name: 'TransOil-Setup-2.2.80.exe', size: exe.length, sha256: sha(exe) });
    assert.ok(fs.readFileSync(file).equals(exe));
    u.cleanup(); // darf an der gesperrten Datei nicht scheitern
    assert.ok(fs.existsSync(old) && !fs.existsSync(file));
  } finally {
    ps.stdin.end('\n');
  }
});
