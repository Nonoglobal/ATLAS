'use strict';
// Ende-zu-Ende-Test „Handy-Formular“ im echten Programm: verbinden, ein Kunde wird am Handy eingetragen, er erscheint im Portal.
// Google wird durch einen kleinen Server ersetzt, der die echte Vorlage (lib/google-formular.gs) ausführt und wie Google weiterleitet.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGitHub } = require('./fake-github');
const { googleErsatz } = require('./google-ersatz');
const wach = require('./wach');
const { LoginStore } = require('../lib/logins');
const { fileKeyFrom } = require('../lib/secrets');
const config = require('../config');

const TOKEN = 'testtoken', KEY = 'test-datei-schluessel-123', PW = 'Nur-fuer-den-Test-1', SHOTS = process.env.E2E_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
function check(name, ok, info) {
  console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : ''));
  if (!ok) failures++;
}

(async () => {
  const gh = fakeGitHub(TOKEN), antworten = [];
  let google = null;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      if (req.url === '/google/exec' && req.method === 'POST') { antworten.push(google.post(body)); res.writeHead(302, { location: '/google/echo?' + (antworten.length - 1) }); return res.end(); }
      if (req.url.startsWith('/google/echo?') && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(antworten[Number(req.url.split('?')[1])]); }
      if (req.url.startsWith('/google/')) { res.writeHead(req.url === '/google/viewform' ? 200 : 405); return res.end('Formular'); }
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port, basis = api + '/google/';
  google = googleErsatz(basis + 'viewform');
  const store = new LoginStore({ ...config.logins, recoveryPub: config.recovery.publicKey, token: TOKEN, fileKey: fileKeyFrom(KEY), fetch: gh.fetch, apiBase: api });
  await store.addUser('anna', 'Anna Test', PW);

  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-formular-')), errors = [];
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test', TRANSOIL_FORMULAR_TEST: basis, TRANSOIL_FORMULAR_SEKUNDEN: '20' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  await wach(app);
  app.on('window', (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(c.text()); }); });
  const w = await app.firstWindow();
  await w.waitForSelector('#pw');
  await w.fill('#user', 'anna'); await w.fill('#pw', PW); await w.click('button[type=submit]');
  let m = null;
  for (let i = 0; i < 100 && !m; i++) { m = app.windows().find((x) => /index\.html/.test(x.url())); await sleep(150); }
  await sleep(1500);
  const n = app.windows().find((x) => /#neu/.test(x.url()));
  if (n) await n.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
  await m.goto('app://transoil/thg.html');
  await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 });
  await sleep(2800);
  const shot = async (name) => { if (SHOTS) { await sleep(600); await m.screenshot({ path: path.join(SHOTS, name) }); } };

  await m.click('#handy'); await m.waitForSelector('#hOk:not([hidden])');
  check('Noch nicht verbunden: Anleitung', await m.isVisible('#hNeu') && await m.isHidden('#hDa'));
  await m.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.kopiert = t; }; });
  await m.click('#hVorl'); await m.waitForFunction(() => window.kopiert);
  check('Vorlage wird kopiert', /function doPost/.test(await m.evaluate(() => window.kopiert)));
  await m.fill('#hUrl', 'https://docs.google.com/forms/x'); await m.click('#hOk'); await m.waitForSelector('#hErr:not([hidden])');
  check('Falscher Link wird erklärt', /\/exec/.test(await m.textContent('#hErr')), await m.textContent('#hErr'));
  await shot('formular-verbinden.png');
  await m.fill('#hUrl', basis + 'exec'); await m.click('#hOk');
  await m.waitForSelector('#hQr svg', { timeout: 15000 });
  check('Verbunden: Link und QR-Code', await m.getAttribute('#hAuf', 'href') === basis + 'viewform' && await m.isHidden('#hOffen') && await m.isHidden('#hErr'));
  check('Formular hat die Jahre aus der Kalkulation', [...google.form().items[3]._setChoiceValues].join() === '2026,2027', [...google.form().items[3]._setChoiceValues].join());
  await shot('formular-verbunden.png');

  google.ausfuellen({ Kunde: 'Hotel <i>Seeblick</i>', Art: 'Halböffentliche Ladestelle', Ort: '9500 Villach', 'Für welches Jahr?': '2027', 'Wie viele kWh?': '12.500', 'Tatsächlicher Wert oder Schätzung?': 'Tatsächlicher Wert', 'Wer trägt ein?': 'Max' });
  await m.click('#hHol');
  await m.waitForFunction(() => /1 neuer Eintrag/.test(document.getElementById('hStand').textContent), null, { timeout: 15000 }).catch(() => {});
  check('Abgeholt', /1 neuer Eintrag/.test(await m.textContent('#hStand')), await m.textContent('#hStand'));
  await m.click('#hNo');
  await m.waitForFunction(() => /Seeblick/.test(document.getElementById('tbl').textContent), null, { timeout: 10000 }).catch(() => {});
  const zeile = await m.textContent('#tbl');
  check('Kunde steht im Portal, mit Bezirk und Namen', /Hotel <i>Seeblick<\/i>/.test(zeile) && /Villach Stadt/.test(zeile) && /Max \(Handy\)/.test(zeile), zeile);
  check('Punkt auf der Karte', await m.locator('#mapsvg .pt').count() === 1);
  await sleep(1200); await shot('formular-kunde-im-portal.png');
  if (SHOTS) await m.locator('.list').screenshot({ path: path.join(SHOTS, 'formular-liste.png') });

  // Die Meldung verschwindet nach ein paar Sekunden, darum mitschreiben
  await m.evaluate(() => { window.meldungen = ''; const t = window.toMeldung; window.toMeldung = (x, o) => { window.meldungen += x + ': ' + (o && o.unter) + '|'; return t(x, o); }; });
  google.ausfuellen({ Kunde: 'E-Auto Eva', Art: 'E-Auto, Privatperson', Ort: '9601 Arnoldstein', 'Für welches Jahr?': '2027', 'Wie viele kWh?': '1500', 'Tatsächlicher Wert oder Schätzung?': 'Tatsächlicher Wert', 'Wer trägt ein?': 'Max' });
  check('Zweiter Kunde kommt von selbst', await m.waitForFunction(() => /E-Auto Eva/.test(document.getElementById('tbl').textContent), null, { timeout: 60000 }).then(() => true, () => false));
  const meldungen = await m.evaluate(() => window.meldungen);
  check('Meldung mit Namen', /Neuer THG-Kunde vom Handy: E-Auto Eva, eingetragen von Max\./.test(meldungen), meldungen);

  await m.click('#handy'); await m.waitForSelector('#hWeg:not([hidden])'); await m.waitForFunction(() => !document.getElementById('hWeg').disabled);
  await m.click('#hWeg'); check('Trennen fragt nach', await m.textContent('#hWeg') === 'Wirklich trennen?' && google.props.has('schluessel'));
  await m.click('#hWeg'); await m.waitForSelector('#hNeu:not([hidden])', { timeout: 15000 });
  check('Getrennt, Kunden bleiben', !google.props.has('schluessel') && /Seeblick/.test(await m.textContent('#tbl')));

  check('Keine Fehler in den Seiten', !errors.length, errors.join(' | ') || undefined);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.destroy())).catch(() => {});
  await app.close().catch(() => {});
  srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
