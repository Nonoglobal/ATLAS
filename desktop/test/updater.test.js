'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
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
