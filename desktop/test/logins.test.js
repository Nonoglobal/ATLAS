'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { LoginStore } = require('../lib/logins');
const { fakeGitHub } = require('./fake-github');

function setup() {
  const gh = fakeGitHub('tok');
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'logins/logins.enc', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  return { gh, store };
}

test('Nutzer anlegen, anmelden, Passwort ändern – Datei im Repo verschlüsselt', async () => {
  const { gh, store } = setup();
  await store.addUser('luka', 'Luka Gauster', 'Passwort123');
  await store.addUser('Anna', 'Anna Muster', 'Geheim4567');
  await assert.rejects(store.addUser('LUKA', 'X Y', 'Passwort123'), /gibt es schon/);
  const raw = gh.files.get('logins/logins.enc').content.toString('utf8');
  assert.ok(!raw.includes('Luka') && !raw.includes('Passwort123') && !raw.includes('Anna'));
  assert.deepStrictEqual(await store.verify('LUKA', 'Passwort123'), { name: 'luka', fullName: 'Luka Gauster' });
  await assert.rejects(store.verify('luka', 'falsch'), /falsch/);
  await assert.rejects(store.verify('niemand', 'Passwort123'), /falsch/);
  await store.setPassword('luka', 'NeuesPasswort1');
  await assert.rejects(store.verify('luka', 'Passwort123'));
  assert.strictEqual((await store.verify('luka', 'NeuesPasswort1')).fullName, 'Luka Gauster');
  assert.strictEqual((await store.verify('anna', 'Geheim4567')).name, 'Anna');
});

test('Falscher Schlüssel oder Token', async () => {
  const { gh, store } = setup();
  await store.addUser('luka', 'Luka Gauster', 'Passwort123');
  const other = new LoginStore({ ...store, fileKey: crypto.randomBytes(32), fetch: gh.fetch });
  await assert.rejects(other.verify('luka', 'Passwort123'), /nicht gelesen/);
  const noTok = new LoginStore({ ...store, token: 'x', fetch: gh.fetch });
  await assert.rejects(noTok.verify('luka', 'Passwort123'), /verweigert/);
  const offline = new LoginStore({ ...store, fetch: async () => { throw new Error('ENOTFOUND'); } });
  await assert.rejects(offline.verify('luka', 'Passwort123'), /Keine Verbindung/);
  const none = new LoginStore({ ...store, fileKey: null });
  await assert.rejects(none.verify('luka', 'Passwort123'), /nicht eingerichtet/);
});

test('Gleichzeitige Änderung wird nachgeladen', async () => {
  const { store } = setup();
  await store.addUser('a1', 'A Eins', 'Passwort123');
  await Promise.all([store.addUser('b2', 'B Zwei', 'Passwort123'), store.addUser('c3', 'C Drei', 'Passwort123')]);
  assert.ok(await store.exists('b2'));
  assert.ok(await store.exists('c3'));
  assert.ok(await store.exists('a1'));
});
