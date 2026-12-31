'use strict';
// Ende-zu-Ende-Test des Medienplans im echten Programm: Kachel auf der Startseite, Anzeige eintragen, in eine andere Woche
// ziehen, Export als Excel, Excel wieder laden, Plan bleibt gespeichert. Alle Namen und Preise sind erfunden.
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
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port;
  const store = new LoginStore({ ...config.logins, recoveryPub: config.recovery.publicKey, token: TOKEN, fileKey: fileKeyFrom(KEY), fetch: gh.fetch, apiBase: api });
  await store.addUser('anna', 'Anna Test', PW);

  const errors = [];
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-plan-'));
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
  const datei = path.join(ud, 'export.xlsx');
  // Nur das Hauptfenster ansprechen: Das Anmeldefenster schließt sich gerade und ist dann schon weg („Object has been destroyed“)
  await (await app.browserWindow(m)).evaluate((win, ziel) => {
    win.webContents.session.on('will-download', (e, item) => { global.planName = item.getFilename(); item.setSavePath(ziel); item.once('done', (e2, st) => { global.planFertig = st; }); });
  }, datei);

  await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 }); await sleep(4200);
  await shot('medienplan-startseite.png');
  const kachel = await m.locator('a.t-plan').boundingBox(), gross = await m.locator('a.tile.main').boundingBox();
  check('Kachel „Medienplan“ ist da und kleiner als die anderen', kachel.height < gross.height * 0.7, Math.round(kachel.height) + ' statt ' + Math.round(gross.height) + ' px hoch');
  await m.click('a.t-plan');
  await m.waitForURL(/medienplan\.html/); await m.waitForSelector('#sLeer');
  await m.click('#sLeer');

  const wo = (k) => m.locator('[data-kw="' + k + '"]'), text = (s) => m.textContent(s), erste = Number(await m.locator('.wo').first().getAttribute('data-kw'));
  const eintragen = async (kw, medium, anbieter, online, preis) => {
    await wo(kw).locator('.plus').click();
    await m.fill('#aMedium', medium); await m.selectOption('#aGruppe', ''); await m.fill('#aNeuName', anbieter); await m.click('#aArt [data-o="' + (online ? 1 : 0) + '"]');
    await m.fill('#aPreis', preis); await m.click('#aOk');
  };
  await eintragen(erste, 'Testblatt Nord', 'Verlag Eins', false, '1.234,50');
  await eintragen(erste + 2, 'Testportal', 'Verlag Zwei', true, '100');
  check('Budget: Werbeabgabe nur auf Print', /1\.334,50/.test(await text('#zahlen')) && /1\.675,47/.test(await text('#zahlen')), await text('#zahlen'));
  await wo(erste).locator('.anz').dragTo(wo(erste + 4));
  check('Anzeige in eine andere Woche gezogen', await wo(erste + 4).locator('.anz').count() === 1 && await wo(erste).locator('.anz').count() === 0);
  await wo(erste).locator('.plus').click(); await m.click('#merkL .chip >> text=Testportal');
  check('Bekanntes Medium füllt alles aus', await m.inputValue('#aGruppe') === 'Verlag Zwei' && await m.inputValue('#aPreis') === '100');
  await m.click('#dAnz [data-zu]');
  await shot('medienplan.png');

  await m.click('#bExport');
  let fertig = null; for (let i = 0; i < 60 && !fertig; i++) { await sleep(100); fertig = await app.evaluate(() => global.planFertig); }
  const name = await app.evaluate(() => global.planName);
  check('Export speichert eine Excel-Datei', fertig === 'completed' && /^Medienplan_KW\d+-\d+_\d{4}\.xlsx$/.test(name) && fs.readFileSync(datei).subarray(0, 2).toString() === 'PK', name);

  await m.reload(); await m.waitForSelector('.anz');
  check('Plan ist nach dem Neuladen noch da', await m.locator('.anz').count() === 2);
  await m.click('#bNeu'); check('Neuer Plan ist leer', await m.locator('.anz').count() === 0);
  await m.click('.to-meldung.on button >> text=Rückgängig'); check('Rückgängig holt den Plan zurück', await m.locator('.anz').count() === 2);
  await m.click('#bNeu');
  await m.setInputFiles('#datei', datei); await m.waitForSelector('.anz');
  check('Exportierte Excel lässt sich wieder laden', await m.locator('.anz').count() === 2 && await wo(erste + 4).locator('.anz').count() === 1 && /1\.675,47/.test(await text('#zahlen')));

  check('Keine Fehler in den Seiten', !errors.length, errors.join(' | ') || undefined);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.destroy())).catch(() => {});
  await app.close().catch(() => {});
  srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
