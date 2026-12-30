'use strict';
// Ende-zu-Ende-Test der kleinen Rückmeldungen (effekte.js) im echten Programm: Meldung unten rechts, Haken im Knopf,
// Wackeln bei fehlender Pflichtangabe, graue Platzhalter beim Laden. Adresssuche und Route sind nachgestellt.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGitHub } = require('./fake-github');
const wach = require('./wach');
const { LoginStore } = require('../lib/logins');
const { fileKeyFrom } = require('../lib/secrets');
const config = require('../config');

const APP = path.join(__dirname, '..');
const TOKEN = 'testtoken', KEY = 'test-datei-schluessel-123', PW = 'Nur-fuer-den-Test-1';
const SHOTS = process.env.E2E_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
function check(name, ok, info) {
  console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : ''));
  if (!ok) failures++;
}

(async () => {
  const gh = fakeGitHub(TOKEN);
  let bremse = 0; // so lange braucht der Online-Speicher für die kWh
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      if (bremse && req.url.includes('thg')) await sleep(bremse);
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port;
  const store = new LoginStore({ ...config.logins, recoveryPub: config.recovery.publicKey, token: TOKEN, fileKey: fileKeyFrom(KEY), fetch: gh.fetch, apiBase: api });
  await store.addUser('anna', 'Anna Test', PW);

  const errors = [];
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-effekte-'));
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  await wach(app);
  app.on('window', (p) => { p.on('pageerror', (e) => errors.push(p.url() + ': ' + e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(p.url() + ': ' + c.text()); }); });
  const w = await app.firstWindow();
  await w.waitForSelector('#pw');
  await w.fill('#user', 'anna'); await w.fill('#pw', PW); await w.click('button[type=submit]');
  let m = null;
  for (let i = 0; i < 100 && !m; i++) { m = app.windows().find((x) => /index\.html/.test(x.url())); await sleep(150); }
  await sleep(1500);
  const n = app.windows().find((x) => /#neu/.test(x.url()));
  if (n) await n.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
  const shot = async (name) => { if (SHOTS) await m.screenshot({ path: path.join(SHOTS, name) }); };
  const rot = () => m.evaluate(() => [...document.querySelectorAll('.to-fehlt')].map((e) => e.id || e.dataset.actual || e.tagName));
  const meldung = (re) => m.waitForFunction((r) => [...document.querySelectorAll('.to-meldung.on')].some((e) => new RegExp(r).test(e.textContent)), re, { timeout: 4000 }).then(() => true, () => false);

  check('Alle Seiten laden effekte.js', await m.evaluate(() => typeof toMeldung === 'function'));

  // ---------- Heizöl-Lager ----------
  // Adresssuche und Route kommen langsam, damit die Platzhalter zu sehen sind
  let sperre = true;
  const warte = async () => { while (sperre) await sleep(50); };
  await m.route(/nominatim\.openstreetmap\.org/, async (r) => { await warte(); await r.fulfill({ json: [{ lat: '46.61', lon: '13.85', display_name: 'Villach' }] }).catch(() => {}); });
  await m.route(/project-osrm\.org|routing\.openstreetmap\.de/, (r) => r.fulfill({ json: { code: 'Ok', routes: [{ distance: 41000, duration: 2700, geometry: { coordinates: [[14.04, 46.61], [13.85, 46.61], [14.04, 46.61]] }, legs: [{ distance: 20500, duration: 1350 }, { distance: 20500, duration: 1350 }] }] } }));
  await m.goto('app://transoil/heizoel-lager.html');
  await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 });
  await sleep(2800);

  await m.click('nav button[data-page="orders"]'); await sleep(900);
  await m.click('#daySave');
  check('Liefertag angelegt: Meldung unten rechts', await meldung('Auslieferungstag angelegt'));
  check('Liefertag angelegt: Haken im Knopf', await m.locator('#daySave .to-haken').count() === 1);
  await sleep(500); await shot('effekt-haken.png');
  await m.click('#daySave');
  check('Derselbe Tag noch einmal: Datum rot markiert', (await rot()).includes('dayInput'));

  await m.click('nav button[data-page="sale"]'); await sleep(900);
  await m.fill('#sQty', '1200'); await m.fill('#sUnit', '1.40');
  await m.click('#sSubmit');
  check('Ohne Kundennamen: nur dieses Feld rot, nichts gespeichert', (await rot()).join() === 'sRef' && await m.evaluate(() => data.orders.length) === 0, (await rot()).join());
  await sleep(500); await shot('effekt-fehlt.png');
  await m.fill('#sRef', '   '); await m.click('#sSubmit');
  check('Nur Leerzeichen als Name reicht nicht', (await rot()).join() === 'sRef' && /Kunde/.test(await m.textContent('#sMsg')));
  await m.fill('#sRef', 'Gasthof Post');
  check('Markierung verschwindet beim Tippen', (await rot()).length === 0);
  await m.fill('#sPlace', 'Villach'); await m.keyboard.press('Escape');
  m.on('dialog', (d) => d.accept().catch(() => {}));
  await m.click('#sSubmit');
  check('Vorbestellung gespeichert: genau eine Meldung dazu', await meldung('Vorbestellung gespeichert') && await m.locator('.to-meldung.on', { hasText: 'Vorbestellung' }).count() === 1);
  await sleep(700); await shot('effekt-meldung.png');

  await m.click('[data-confirm]');
  check('Bestätigen ohne Ist-Liter: Feld rot', (await rot()).length === 1 && await m.evaluate(() => document.querySelector('.to-fehlt').matches('[data-actual]')), (await rot()).join());

  // Meldung geht von selbst weg und stört den Ausdruck nicht
  await m.evaluate(() => { document.hasFocus = () => true; toMeldung('Kurz', { dauer: 400 }); });
  await sleep(1500);
  check('Meldung geht von selbst weg', await m.locator('.to-meldung', { hasText: 'Kurz' }).count() === 0);
  await m.evaluate(() => { document.hasFocus = () => false; window.geklickt = 0; toMeldung('<b>Text</b>', { dauer: 300, unter: '<i>x</i>', knopf: { text: 'Öffnen', klick: () => { window.geklickt++; } } }); });
  await sleep(1200);
  check('Im Hintergrund bleibt sie stehen, Text wird nie als HTML gelesen', await m.locator('.to-meldung', { hasText: '<b>Text</b>' }).count() === 1);
  await m.click('.to-meldung button'); await sleep(500);
  check('Knopf in der Meldung', await m.evaluate(() => window.geklickt) === 1 && await m.locator('.to-meldung', { hasText: 'Text' }).count() === 0);
  await m.emulateMedia({ media: 'print' });
  check('Beim Drucken ausgeblendet', await m.evaluate(() => getComputedStyle(document.getElementById('to-meldungen')).display) === 'none');
  await m.emulateMedia({ media: null });

  // Disposition: Platzhalter, bis Adresse und Route da sind
  await m.click('nav button[data-page="dispo"]');
  await m.waitForSelector('#dpCards .to-sk', { timeout: 5000 }).catch(() => {});
  check('Disposition: graue Platzhalter beim Laden', await m.locator('#dpCards .to-sk').count() === 2, await m.locator('#dispo .to-sk').count());
  await sleep(1200); await shot('effekt-platzhalter-route.png');
  sperre = false;
  check('Disposition: danach stehen die Werte da', await m.waitForFunction(() => /41 km/.test(document.getElementById('dpCards').textContent) && !document.querySelector('#dpCards .to-sk,#dpList .to-sk'), null, { timeout: 10000 }).then(() => true, () => false), (await m.textContent('#dpCards')).replace(/\s+/g, ' '));
  await sleep(600); await shot('effekt-route-da.png');

  // „Bewegungen reduzieren“ in Windows
  await m.emulateMedia({ reducedMotion: 'reduce' });
  await m.click('nav button[data-page="sale"]');
  await m.click('#sSubmit');
  check('Ohne Bewegung: Feld wird rot, wackelt aber nicht', await m.evaluate(() => { const e = document.getElementById('sRef'); return e.classList.contains('to-fehlt') && e.getAnimations().filter((a) => !(a instanceof CSSTransition)).length === 0; }));
  await m.emulateMedia({ reducedMotion: null });

  // ---------- THG-Portal ----------
  bremse = 6500; // länger als der Ladebildschirm
  await m.goto('app://transoil/thg.html');
  await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 });
  await sleep(1200);
  check('THG: Platzhalter statt Beispieldaten beim Laden', await m.evaluate(() => document.body.classList.contains('laedt') && getComputedStyle(document.getElementById('total')).color === 'rgba(0, 0, 0, 0)'));
  await shot('effekt-platzhalter-thg.png');
  check('THG: Platzhalter weg, sobald die Antwort da ist', await m.waitForFunction(() => !document.body.classList.contains('laedt'), null, { timeout: 12000 }).then(() => true, () => false), await m.textContent('#demoTxt'));
  bremse = 0;
  await m.click('#neu'); await m.click('#fOk');
  check('THG: alle fehlenden Pflichtangaben rot, Cursor in der ersten', (await rot()).join() === 'fWer,fJahr,fKwh', (await rot()).join());
  await sleep(500); await shot('effekt-fehlt-thg.png');
  check('THG: Cursor steht in „Wer?“', await m.evaluate(() => document.activeElement.id) === 'fWer');
  await m.fill('#fWer', 'Hotel Seeblick'); await m.locator('#fJahr label').first().click(); await m.fill('#fKwh', '12.500');
  check('THG: Markierungen verschwinden beim Ausfüllen', (await rot()).length === 0, (await rot()).join());
  await m.fill('#fOrt', 'Villach');
  await m.click('#fOk');
  await m.waitForSelector('#fOk .to-haken.on', { timeout: 10000 }).catch(() => {});
  check('THG: Haken im Knopf, dann schließt das Fenster', await m.locator('#fOk .to-haken').count() === 1);
  await sleep(300); await shot('effekt-haken-thg.png');
  check('THG: Meldung nach dem Speichern', await meldung('kWh gespeichert') && await m.evaluate(() => !document.getElementById('dlg').open));
  await sleep(500); await shot('effekt-meldung-thg.png');

  check('Keine Fehler in den Seiten', !errors.length, errors.join(' | ') || undefined);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.destroy())).catch(() => {});
  await app.close().catch(() => {});
  srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
