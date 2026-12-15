'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Updater, compareVersions } = require('../lib/updater');

test('Versionen vergleichen', () => {
  assert.strictEqual(compareVersions('2.1.10', '2.1.9'), 1);
  assert.strictEqual(compareVersions('2.0.0', '2.1.0'), -1);
  assert.strictEqual(compareVersions('2.1.3', '2.1.3'), 0);
});

test('findet nur neuere Setups im richtigen Kanal', async () => {
  const list = [
    { tag_name: 'desktop-update', assets: [
      { id: 1, name: 'TransOil-Setup-2.1.40.exe', size: 10 },
      { id: 2, name: 'TransOil-Setup-2.1.41.exe', size: 10, digest: 'sha256:ab' },
      { id: 3, name: 'TransOil-Setup-2.1.42.exe', size: 0 },
      { id: 4, name: 'irgendwas.zip', size: 10 },
    ] },
    { tag_name: 'fremd', assets: [{ id: 5, name: 'TransOil-Setup-9.0.0.exe', size: 10 }] },
  ];
  const fetch = async (url, o) => {
    assert.match(url, /\/repos\/o\/r\/releases\?per_page=50$/);
    assert.strictEqual(o.headers.Authorization, 'Bearer t');
    return { ok: true, status: 200, json: async () => list };
  };
  const mk = (current) => new Updater({ owner: 'o', repo: 'r', token: 't', channels: ['desktop-update', ''], current, fetch, dir: '/tmp' });
  const r = await mk('2.1.30').check();
  assert.strictEqual(r.latest.version, '2.1.41');
  assert.strictEqual(r.latest.id, 2);
  assert.strictEqual((await mk('2.1.41').check()).latest, null);
});
