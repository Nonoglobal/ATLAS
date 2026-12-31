'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../lib/fassung');

const neu = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fassung-'));
const merker = (d, o) => fs.writeFileSync(path.join(d, F.LAEUFT), typeof o === 'string' ? o : JSON.stringify(o));

test('Während des Einspielens geht die alte Fassung nicht auf und merkt sich den Wunsch', () => {
  const d = neu(); merker(d, { version: '1.0.20', bis: Date.now() + 60e3 });
  assert.strictEqual(F.geradeDran(d, '1.0.19'), true);
  assert.ok(fs.existsSync(path.join(d, F.OEFFNEN)));
});
test('Die neue Fassung, abgelaufene und kaputte Merker sperren nie aus', () => {
  const d = neu();
  assert.strictEqual(F.geradeDran(path.join(d, 'gibtsnicht'), '1.0.19'), false);
  for (const [o, v] of [[{ version: '1.0.20', bis: Date.now() + 60e3 }, '1.0.20'], [{ version: '1.0.20', bis: Date.now() - 1 }, '1.0.19'], [{ version: '1.0.20', bis: Date.now() + 1e9 }, '1.0.19'], ['kaputt', '1.0.19'], ['null', '1.0.19']]) {
    merker(d, o); assert.strictEqual(F.geradeDran(d, v), false, JSON.stringify(o)); assert.ok(!fs.existsSync(path.join(d, F.OEFFNEN)));
  }
});
test('Eine veränderte Datei wird nicht eingespielt', async () => {
  const f = path.join(neu(), 'x.exe'); fs.writeFileSync(f, 'abc');
  assert.strictEqual(await F.heil(f, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'), true);
  fs.writeFileSync(f, 'abd');
  assert.strictEqual(await F.heil(f, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'), false);
  assert.strictEqual(await F.heil(f + '.weg', ''), false);
});
