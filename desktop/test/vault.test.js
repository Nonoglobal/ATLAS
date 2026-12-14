'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Vault, fallbackPublicKey, normalizeCode } = require('../lib/vault');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-vault-'));
const FALLBACK = 'Test-Notfall-' + Math.random().toString(36).slice(2);

test('Konto anlegen, Daten verschlüsselt speichern, mit Passwort wieder öffnen', async () => {
  const dir = tmp();
  const pub = await fallbackPublicKey(FALLBACK);
  let v = new Vault(dir, { recovery: { type: 'fixed', publicKey: pub } });
  await v.create('Test', 'Passwort123');
  v.set('lager', JSON.stringify({ menge: 4711, text: 'KLARTEXT-PRUEFUNG' }));
  v.lock();
  const raw = fs.readFileSync(path.join(dir, 'daten.enc'), 'utf8') + fs.readFileSync(path.join(dir, 'konto.json'), 'utf8');
  assert.ok(!raw.includes('KLARTEXT'));
  assert.ok(!raw.includes('Passwort123'));
  assert.ok(!raw.includes(FALLBACK));

  v = new Vault(dir, { recovery: { type: 'fixed', publicKey: pub } });
  await assert.rejects(v.unlockWithPassword('falsch'));
  assert.ok(!v.isUnlocked());
  await v.unlockWithPassword('Passwort123');
  assert.strictEqual(JSON.parse(v.getAll().lager).menge, 4711);
  v.lock();
});

test('Festes Notfall-Passwort öffnet, falsches nicht; danach neues Passwort', async () => {
  const dir = tmp();
  const pub = await fallbackPublicKey(FALLBACK);
  let v = new Vault(dir, { recovery: { type: 'fixed', publicKey: pub } });
  await v.create('Test', 'Passwort123');
  v.set('k', 'wert');
  v.lock();
  v = new Vault(dir, { recovery: { type: 'fixed', publicKey: pub } });
  await assert.rejects(v.unlockWithRecovery(FALLBACK.toLowerCase() + 'x'));
  await v.unlockWithRecovery(FALLBACK);
  assert.strictEqual(v.getAll().k, 'wert');
  await v.setPassword('NeuesPasswort1');
  v.lock();
  v = new Vault(dir, { recovery: { type: 'fixed', publicKey: pub } });
  await assert.rejects(v.unlockWithPassword('Passwort123'));
  await v.unlockWithPassword('NeuesPasswort1');
  assert.strictEqual(v.getAll().k, 'wert');
});

test('Wiederherstellungscode-Modus', async () => {
  const dir = tmp();
  let v = new Vault(dir, { recovery: { type: 'code' } });
  const { recoveryCode } = await v.create('Test', 'Passwort123');
  assert.match(recoveryCode, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  v.lock();
  v = new Vault(dir, { recovery: { type: 'code' } });
  await v.unlockWithRecovery(recoveryCode.toLowerCase().replace(/-/g, ' '));
  assert.ok(v.isUnlocked());
  assert.strictEqual(normalizeCode('ab-cd'), 'ABCD');
});

test('Beschädigte Datendatei: letzte Sicherung wird benutzt', async () => {
  const dir = tmp();
  let v = new Vault(dir, { recovery: { type: 'code' } });
  await v.create('Test', 'Passwort123');
  v.set('a', '1'); v.flush();
  v.set('a', '2'); v.flush();
  v.lock();
  fs.writeFileSync(path.join(dir, 'daten.enc'), '{"v":1,"box":{"iv":"AAAA","tag":"AAAA","ct":"AAAA"}}');
  v = new Vault(dir, { recovery: { type: 'code' } });
  await v.unlockWithPassword('Passwort123');
  assert.strictEqual(v.getAll().a, '2'); // lock() hat zuletzt '2' gesichert
});
