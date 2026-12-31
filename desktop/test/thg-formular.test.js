'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { LoginStore } = require('../lib/logins');
const { setupThg, ThgStore, check } = require('../lib/thg');
const { adresse, eintrag } = require('../lib/thg-formular');
const { fakeGitHub } = require('./fake-github');
const { googleErsatz } = require('./google-ersatz');

const URL_ = 'https://script.google.com/macros/s/AKfycbTest_Test-Test1234567890/exec';
const KUNDE = { Kunde: 'Hotel Seeblick', Art: 'Halböffentliche Ladestelle', Ort: '9500 Villach', 'Für welches Jahr?': '2027', 'Wie viele kWh?': '12.500', 'Tatsächlicher Wert oder Schätzung?': 'Tatsächlicher Wert', 'Wer trägt ein?': 'Max' };

function aufbau() {
  const gh = fakeGitHub('tok'), google = googleErsatz(), ev = { senderFrame: { url: 'app://x/thg.html' } }, netz = { an: true, fertigVerloren: false };
  const store = new LoginStore({ owner: 'o', repo: 'r', branch: 'main', path: 'l', token: 'tok', fileKey: crypto.randomBytes(32), fetch: gh.fetch, apiBase: 'https://example.test' });
  const fetch = async (url, opts = {}) => {
    if (!netz.an) throw new Error('offline');
    if (opts.method !== 'POST') return { ok: true, status: 200, url, text: async () => '' };
    assert.strictEqual(url, URL_);
    if (netz.anmeldung) return { ok: true, status: 200, url: 'https://accounts.google.com/x', text: async () => '<html>' };
    if (netz.fertigVerloren && /"fertig"/.test(opts.body)) throw new Error('weg');
    const t = google.post(opts.body); return { ok: true, status: 200, url, text: async () => t };
  };
  const pc = () => {
    const h = {}, msgs = [];
    setupThg({
      config: { thg: { path: 'thg.enc', backup: { user: 'gustl' }, formular: { path: 'f.enc', minutes: 2 } } }, origin: 'app://x', active: () => true, getStore: () => store,
      user: () => ({ key: 'anna', fullName: 'Anna' }), getData: () => ({ intern: {}, setIntern() {} }), ipcMain: { handle: (n, f) => { h[n] = f; } }, melden: (m) => msgs.push(m), fetch,
    });
    return (n, ...a) => h['thg:' + n](ev, ...a);
  };
  return { gh, google, netz, a: pc(), b: pc(), thg: new ThgStore(store, 'thg.enc') };
}

test('Verbinden, ausfüllen, abholen: ein Eintrag für alle PCs', async () => {
  const { gh, google, a, b, thg } = aufbau();
  assert.deepStrictEqual(await a('formularStand'), { ok: true, verbunden: false });
  const v = await a('formularVerbinden', URL_, [2026, 2027]);
  assert.strictEqual(v.verbunden, true, v.error);
  assert.ok(google.form().veroeffentlicht && /docs\.google\.com/.test(v.formular));
  assert.ok(!JSON.stringify(v).includes(google.props.get('schluessel')) && !JSON.stringify(v).includes('script.google'));
  assert.ok(!/script\.google|docs\.google/.test(gh.files.get('f.enc').content.toString('utf8')));
  assert.strictEqual((await b('formularStand')).verbunden, true);
  assert.strictEqual((await b('formularVerbinden', URL_, [2026])).ok, false);

  google.ausfuellen(KUNDE, new Date('2026-12-31T10:00:00Z'));
  await Promise.all([a('formularHolen'), b('formularHolen')]);
  const { entries } = await thg.load();
  assert.strictEqual(entries.length, 1);
  const x = entries[0];
  assert.deepStrictEqual([x.wer, x.kwh, x.art, x.halter, x.ort, x.jahr, x.schaetz, x.von, x.am], ['Hotel Seeblick', 12500, 'halb', '', '9500 Villach', 2027, false, 'Max (Handy)', '2026-12-31T10:00:00.000Z']);

  // Wird er im Portal gelöscht, kommt er nicht wieder
  await b('remove', x.id, x.am);
  assert.strictEqual((await a('formularHolen')).neu, 0);
  assert.strictEqual((await thg.load()).entries.length, 0);
  await a('formularHolen');
  assert.ok(google.form().abfragen.at(-1) instanceof Date); // nur noch die letzten Tage
  google.ausfuellen({ ...KUNDE, Kunde: 'Zweiter' });
  assert.strictEqual((await b('formularHolen')).neu, 1);
});

test('Abhaken geht verloren: kein doppelter Eintrag', async () => {
  const { google, netz, a, thg } = aufbau();
  await a('formularVerbinden', URL_, [2026]); google.ausfuellen({ ...KUNDE, 'Für welches Jahr?': '2026' });
  netz.fertigVerloren = true;
  assert.match((await a('formularHolen')).fehler, /nicht erreichbar/);
  netz.fertigVerloren = false;
  assert.strictEqual((await a('formularHolen')).fehler, '');
  assert.strictEqual((await thg.load()).entries.length, 1);
});

test('Fremder Schlüssel, fehlender Zugriff, trennen', async () => {
  const { google, netz, a } = aufbau();
  netz.anmeldung = true;
  assert.match((await a('formularVerbinden', URL_, [2026])).error, /„Jeder“/);
  netz.anmeldung = false;
  await a('formularVerbinden', URL_, [2026]); google.ausfuellen({ ...KUNDE, 'Für welches Jahr?': '2026' });
  for (const d of [{ aktion: 'holen' }, { aktion: 'holen', schluessel: 'x'.repeat(64) }, { aktion: 'trennen', schluessel: '' }]) assert.deepStrictEqual(JSON.parse(google.post(JSON.stringify(d))), { ok: false, code: 'schluessel' });
  assert.strictEqual(JSON.parse(google.post(JSON.stringify({ aktion: 'verbinden', schluessel: 'x'.repeat(64) }))).code, 'belegt');
  assert.strictEqual(JSON.parse(google.post('kaputt')).ok, false);
  assert.strictEqual((await a('formularTrennen')).verbunden, false);
  assert.strictEqual((await a('formularVerbinden', URL_, [2026])).verbunden, true);
  assert.strictEqual((await a('formularHolen')).neu, 1);
});

test('Antwort wird ein gültiger Eintrag', () => {
  const a = { id: 'a'.repeat(32), zeit: 1, wer: 'Eva', art: 'E-Auto, Privatperson', ort: 'Villach', jahr: '2027', kwh: '1500', wert: 'Schätzung (geeichter Zähler)', von: 'Max' };
  const e = (o) => { const x = eintrag({ ...a, ...o }, check); return [x.art, x.halter, x.kwh, x.schaetz, x.ab]; };
  assert.deepStrictEqual(e(), ['fahrzeug', 'person', 1500, true, '2027-01-01']);
  assert.deepStrictEqual(e({ art: 'E-Auto, Firma (Firmenwagen)', ab: '2027-05-03', kwh: '1 250 000' }), ['fahrzeug', 'firma', 1250000, true, '2027-05-03']);
  assert.deepStrictEqual(e({ art: 'Öffentliche Ladestelle', ab: '2026-05-03' }), ['oeff', '', 1500, true, '2027-01-01']);
  for (const o of [{ kwh: '12,5' }, { kwh: 'viel' }, { art: 'x' }, { jahr: '1999' }, { wer: '' }, { id: '../x' }]) assert.throws(() => e(o), undefined, JSON.stringify(o));
});

test('Nur Links von Google Apps Script', () => {
  assert.strictEqual(adresse(' ' + URL_ + '?x=1 '), URL_);
  assert.strictEqual(adresse(URL_.replace('macros/', 'macros/u/1/')), URL_);
  assert.ok(adresse('https://script.google.com/a/macros/firma.at/s/AKfycbTest_Test-Test1234567890/exec'));
  for (const u of ['', 'http://script.google.com/macros/s/AKfycbTest_Test-Test1234567890/exec', 'https://script.google.com.boese.at/macros/s/AKfycbTest_Test-Test1234567890/exec', URL_.replace('exec', 'dev'), 'https://script.google.com/home/projects/x/edit']) assert.throws(() => adresse(u));
});
