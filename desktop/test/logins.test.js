'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { LoginStore, offlineLogin } = require('../lib/logins');
const { seal, open, scrypt, fallbackPublicKey, b64 } = require('../lib/vault');
const { move } = require('../scripts/umzug');
const { fakeGitHub } = require('./fake-github');

const REC = 'Test-Notfall-Passwort-1';
let recoveryPub;
test.before(async () => { recoveryPub = await fallbackPublicKey(REC); });

function setup(gh = fakeGitHub('tok'), fileKey = crypto.randomBytes(32)) {
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey, recoveryPub, fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store };
}
/** Nutzer im Format der Version 2.1 (ohne Schlüsselpaar) */
async function oldFile(gh, fileKey, name, pw) {
  const salt = crypto.randomBytes(16);
  const kdf = { alg: 'scrypt', N: 1 << 17, r: 8, p: 1 };
  const doc = { v: 1, users: [{ name, fullName: name + ' Muster', key: name.toLowerCase(), salt: b64(salt), kdf, hash: b64(await scrypt(pw, salt, kdf)) }] };
  const content = Buffer.from(JSON.stringify({ v: 1, box: seal(fileKey, Buffer.from(JSON.stringify(doc)), 'transoil:logins') }));
  gh.files.set('logins/logins.enc', { content, sha: 'alt' });
}

test('Nutzer anlegen, anmelden, Passwort ändern: Schlüssel bleibt gleich', async () => {
  const { gh, store } = setup();
  await store.addUser('luka', 'Luka Gauster', 'Passwort12345');
  await store.addUser('Anna', 'Anna Muster', 'Geheim456789');
  await assert.rejects(store.addUser('LUKA', 'X Y', 'Passwort12345'), /gibt es schon/);
  const raw = gh.files.get('logins/logins.enc').content.toString('utf8');
  assert.ok(!raw.includes('Luka') && !raw.includes('Passwort12345') && !raw.includes('Anna'));
  const a = await store.login('LUKA', 'Passwort12345');
  assert.strictEqual(a.user.fullName, 'Luka Gauster');
  assert.strictEqual(a.users.length, 2);
  assert.deepStrictEqual(await store.verify('luka', 'Passwort12345'), { name: 'luka', fullName: 'Luka Gauster' });
  await assert.rejects(store.verify('luka', 'falsch'), /falsch/);
  await assert.rejects(store.login('luka', 'falsch'), /falsch/);
  await assert.rejects(store.login('niemand', 'Passwort12345'), /falsch/);
  await assert.rejects(store.changePassword('luka', 'falsch', 'NeuesPasswort1'), /Bisheriges/);
  await store.changePassword('luka', 'Passwort12345', 'NeuesPasswort1');
  await assert.rejects(store.login('luka', 'Passwort12345'));
  const b = await store.login('luka', 'NeuesPasswort1');
  assert.ok(a.priv.equals(b.priv));
  assert.ok((await store.loginWithKey('luka', b.priv)).user.key === 'luka');
  await assert.rejects(store.loginWithKey('anna', b.priv), /passt nicht/);
});

test('Nutzer aus Version 2.1 bekommt beim Anmelden ein Schlüsselpaar', async () => {
  const { gh, store } = setup();
  await oldFile(gh, store.fileKey, 'Luka', 'Alt12345');
  const a = await store.login('luka', 'Alt12345');
  const b = await store.login('luka', 'Alt12345');
  assert.ok(a.priv.equals(b.priv));
});

test('Passwort vergessen, Notfall- und Genehmigungspasswort ändern', async () => {
  const { store } = setup();
  // Solange keines festgelegt ist, genehmigt das Notfall-Passwort
  await store.approve(REC);
  await assert.rejects(store.approve('irgendwas'), /Notfall-Passwort/);
  await store.addUser('luka', 'Luka Gauster', 'Passwort12345');
  const a = await store.login('luka', 'Passwort12345');
  await assert.rejects(store.recover('luka', 'falsch', 'NeuesPasswort1'), /Notfall-Passwort falsch/);
  const r = await store.recover('luka', REC, 'NeuesPasswort1');
  assert.ok(r.priv.equals(a.priv) && r.recPriv);
  await assert.rejects(store.setApproval('falsch', 'Genehmigung-1'), /falsch/);
  await store.setApproval(REC, 'Genehmigung-1');
  await store.approve('Genehmigung-1');
  await assert.rejects(store.approve(REC), /falsch/);
  await store.setRecovery(REC, 'Neues-Notfall-Passwort-2');
  assert.deepStrictEqual(await store.status(), { approvalSet: true, recoverySet: true });
  await assert.rejects(store.recover('luka', REC, 'NochEinPasswort1'), /falsch/);
  const r2 = await store.recover('luka', 'Neues-Notfall-Passwort-2', 'NochEinPasswort1');
  assert.ok(r2.priv.equals(a.priv));
  assert.ok((await store.login('luka', 'NochEinPasswort1')).priv.equals(a.priv));
});

test('Anmelden ohne Internet mit gemerktem Eintrag', async () => {
  const { store } = setup();
  await store.addUser('luka', 'Luka Gauster', 'Passwort12345');
  const a = await store.login('luka', 'Passwort12345');
  const o = await offlineLogin(a.record, 'Passwort12345');
  assert.ok(o.offline && o.priv.equals(a.priv));
  await assert.rejects(offlineLogin(a.record, 'falsch'), /falsch/);
});

test('Falscher Schlüssel oder Token', async () => {
  const { gh, store } = setup();
  await store.addUser('luka', 'Luka Gauster', 'Passwort12345');
  const other = new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch });
  await assert.rejects(other.login('luka', 'Passwort12345'), /nicht gelesen/);
  const noTok = new LoginStore({ ...store, token: 'x', fetch: gh.fetch });
  await assert.rejects(noTok.login('luka', 'Passwort12345'), /verweigert/);
  const offline = new LoginStore({ ...store, fetch: async () => { throw new Error('ENOTFOUND'); } });
  await assert.rejects(offline.login('luka', 'Passwort12345'), /Keine Verbindung/);
  const none = new LoginStore({ ...store, fileKey: null });
  await assert.rejects(none.login('luka', 'Passwort12345'), /nicht eingerichtet/);
});

test('Gleichzeitige Änderung wird nachgeladen', async () => {
  const { store } = setup();
  await store.addUser('a1', 'A Eins', 'Passwort12345');
  await Promise.all([store.addUser('b2', 'B Zwei', 'Passwort12345'), store.addUser('c3', 'C Drei', 'Passwort12345')]);
  assert.deepStrictEqual((await store.load()).users.map((u) => u.key).sort(), ['a1', 'b2', 'c3']);
});

test('Umzug: neu verschlüsselt, zweiter Lauf überschreibt nichts', async () => {
  const from = setup(), to = setup();
  await oldFile(from.gh, from.store.fileKey, 'Luka', 'Alt12345');
  from.gh.files.set('logins/kalkulation.enc', { sha: 'k', content: Buffer.from(JSON.stringify({ v: 1, box: seal(from.store.fileKey, Buffer.from('{"werte":{"a":1}}'), 'transoil:kalkulation') })) });
  await move(from.store, to.store, () => {});
  await to.store.login('luka', 'Alt12345');
  const k = JSON.parse(to.gh.files.get('logins/kalkulation.enc').content);
  assert.strictEqual(open(to.store.fileKey, k.box, 'transoil:kalkulation').toString(), '{"werte":{"a":1}}');
  await to.store.changePassword('luka', 'Alt12345', 'NeuesPasswort1');
  await move(from.store, to.store, () => {});
  await to.store.login('luka', 'NeuesPasswort1');
});
