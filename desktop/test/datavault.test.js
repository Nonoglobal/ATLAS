'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DataVault } = require('../lib/datavault');
const keys = require('../lib/keys');
const { seal } = require('../lib/vault');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-daten-'));
// Ersatz für Windows-DPAPI: hängt nur eine Kennung an, versteckt also NICHTS (strengster Fall)
const guard = { encrypt: (b) => Buffer.concat([Buffer.from('WIN'), b]), decrypt: (b) => { if (b.subarray(0, 3).toString() !== 'WIN') throw new Error('DPAPI'); return b.subarray(3); } };
const person = (key) => { const priv = keys.newPrivate(); return { key, priv, pub: keys.publicOf(priv) }; };
const access = (rec, ...ps) => ({ users: ps.map((p) => ({ key: p.key, pub: p.pub })), userKeys: ps.map((p) => p.key), recoveryPub: rec.pub });

test('Nur berechtigte Schlüssel öffnen; auf der Platte steht kein Datenschlüssel', () => {
  const dir = tmp(), a = person('a'), b = person('b'), c = person('c'), rec = person('rec');
  const v = new DataVault(dir, guard);
  v.open(a, access(rec, a, b));
  v.set('lager', 'KLARTEXT-1'); v.flush();
  const dek = Buffer.from(v.dek);
  v.lock();
  const disk = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('');
  assert.ok(!disk.includes('KLARTEXT') && !disk.includes(dek.toString('base64')) && !disk.includes(dek.toString('latin1')));
  assert.throws(() => v.open(c, access(rec, a, b, c)), (e) => e.code === 'no-access');
  assert.ok(!v.isOpen());
  v.open({ key: 'a', priv: c.priv, recPriv: rec.priv }, access(rec, a, b, c)); // Notfall-Schlüssel schaltet c frei
  assert.strictEqual(v.getAll().lager, 'KLARTEXT-1'); v.lock();
  v.open(c, null); v.lock(); // ohne Internet
  v.open(b, access(rec, b, c)); v.lock(); // a wurde entfernt
  assert.throws(() => v.open(a, null), (e) => e.code === 'no-access');
});

test('Übernahme aus Version 2.1: neue Dateien, alte erst nach der nächsten Anmeldung weg', () => {
  const dir = tmp(), a = person('a'), rec = person('rec');
  const dek = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, 'schluessel.dpapi'), guard.encrypt(dek));
  fs.writeFileSync(path.join(dir, 'daten.enc'), JSON.stringify({ v: 1, box: seal(dek, Buffer.from(JSON.stringify({ lager: 'alt' })), 'transoil:daten') }));
  // Abbruch vor dem Schlüsselbund: Daten müssen beim nächsten Mal noch übernommen werden
  let v = new DataVault(dir, guard);
  v.saveRing = () => { throw new Error('Strom weg'); };
  assert.throws(() => v.open(a, access(rec, a)), /Strom/);
  assert.throws(() => new DataVault(dir, guard).open(a, null), (e) => e.code === 'offline');
  v = new DataVault(dir, guard);
  v.open(a, access(rec, a));
  assert.strictEqual(v.getAll().lager, 'alt');
  assert.ok(!v.dek.equals(dek));
  assert.ok(fs.existsSync(path.join(dir, 'daten.enc')));
  v.set('neu', '1'); v.lock();
  v.open(a, access(rec, a));
  assert.deepStrictEqual(v.getAll(), { lager: 'alt', neu: '1' });
  assert.ok(!fs.existsSync(path.join(dir, 'daten.enc')) && !fs.existsSync(path.join(dir, 'schluessel.dpapi')));
  v.lock();
});

test('Beschädigte Dateien: .bak hilft, sonst Fehler statt leerer Daten', () => {
  const dir = tmp(), a = person('a'), rec = person('rec');
  const v = new DataVault(dir, guard);
  v.open(a, access(rec, a)); v.set('x', '1'); v.flush(); v.set('x', '2'); v.lock();
  v.open(a, access(rec, a)); v.remember({ key: 'a' }); v.lock();
  fs.writeFileSync(v.dataFile, 'kaputt'); fs.writeFileSync(v.ringFile, 'kaputt');
  v.open(a, access(rec, a));
  assert.ok(['1', '2'].includes(v.getAll().x));
  v.lock();
  fs.writeFileSync(v.ringFile, 'kaputt'); fs.writeFileSync(v.ringFile + '.bak', 'kaputt');
  assert.throws(() => v.open(a, access(rec, a)), (e) => e.code === 'broken');
  const aside = v.setAside();
  assert.ok(fs.existsSync(path.join(aside, 'daten2.enc')));
  v.open(a, access(rec, a));
  assert.deepStrictEqual(v.getAll(), {});
});

test('Schlüsselbund fehlt ganz: niemals still leer anfangen', () => {
  const dir = tmp(), a = person('a'), rec = person('rec');
  const v = new DataVault(dir, guard);
  v.open(a, access(rec, a)); v.set('x', '1'); v.lock();
  for (const f of fs.readdirSync(dir)) if (f.startsWith('schluessel2')) fs.unlinkSync(path.join(dir, f));
  assert.throws(() => v.open(a, access(rec, a)), (e) => e.code === 'broken');
});
