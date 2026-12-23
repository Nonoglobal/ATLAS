'use strict';
// Ende-zu-Ende-Test des DEV-Bereichs im echten Programm: Knopf auf der Startseite, Anmeldung nur für den einen
// Nutzer, Wert und Formel in der Tabelle ändern, übernehmen, in den Kalkulationen prüfen, Anfangswerte.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGitHub } = require('./fake-github');
const { LoginStore } = require('../lib/logins');
const { KalkStore } = require('../lib/dev');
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
  await store.addUser('Gustl', 'Test Gustl', PW);
  await store.addUser('anna', 'Anna Test', PW);

  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-dev-'));
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test' };
  delete env.ELECTRON_RUN_AS_NODE;
  const waitWin = async (app, re) => {
    for (let i = 0; i < 100; i++) {
      const m = app.windows().find((x) => re.test(x.url()));
      if (m) { await m.waitForLoadState('domcontentloaded'); return m; }
      await sleep(150);
    }
    throw new Error('Fenster fehlt: ' + re);
  };
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(p.url() + ': ' + e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(p.url() + ': ' + c.text()); }); };
  const launch = async () => { // als anderer Nutzer anmelden: der DEV-Bereich fragt trotzdem selbst
    const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
    app.on('window', watch);
    const w = await app.firstWindow();
    await w.waitForSelector('#pw');
    await w.fill('#user', 'anna'); await w.fill('#pw', PW); await w.click('button[type=submit]');
    const m = await waitWin(app, /index\.html/);
    await sleep(1500);
    const n = app.windows().find((x) => /#neu/.test(x.url()));
    if (n) await n.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
    return { app, m };
  };
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n) }); };

  let { app, m } = await launch();
  await sleep(4500);
  check('DEV-Knopf auf der Startseite', await m.isVisible('#to-dev'));
  await shot(m, 'dev-startseite.png');

  // Preis in der Diesel-Kalkulation vor der Änderung
  const diesel = async () => {
    await m.goto('app://transoil/dieselkalkulation.html'); await sleep(1500);
    await m.waitForFunction(() => window.TransoilKalk && document.getElementById('preis'));
    // so rechnet auch die Seite: Preis des Angebots Petrol B7 mit den Werten des Programms
    return m.evaluate(() => TransoilKalk.calc('diesel', { 'spot.petrol_b7': 0.6 }).num('preis.petrol_b7'));
  };
  const vorher = await diesel();
  await m.goto('app://transoil/index.html'); await sleep(500);

  // Anmeldung
  await m.click('#to-dev');
  let d = await waitWin(app, /dev\.html/);
  await d.waitForSelector('#u');
  await shot(d, 'dev-anmeldung.png');
  const login = async (u, p) => { await d.fill('#u', u); await d.fill('#p', p); await d.click('#lb'); await d.waitForFunction(() => !document.getElementById('lb').disabled); };
  await login('anna', PW);
  check('Anderer Nutzer mit richtigem Passwort kommt nicht hinein', await d.isHidden('#app'), await d.textContent('#lm'));
  await login('Gustl', 'falsches-Passwort');
  check('Falsches Passwort kommt nicht hinein', await d.isHidden('#app'), await d.textContent('#lm'));
  const direkt = await d.evaluate(() => transoilDev.load());
  check('Ohne Anmeldung keine Daten', direkt.ok === false);
  await login('Gustl', PW);
  check('Gustl kommt hinein', await d.isVisible('#app'), await d.textContent('#lm'));

  // Zellen über ihre Adresse ansprechen
  const rows = await d.evaluate(() => TransoilKalk.sheet('diesel').rows.map((r) => r.id));
  const cell = (row, col) => d.locator('#grid tbody tr').nth(rows.indexOf(row)).locator('td').nth(col + 2); // col ab 0 = Spalte C
  const set = async (row, col, text) => { await cell(row, col).click(); await d.keyboard.type(text); await d.keyboard.press('Enter'); };
  const val = async (row, col) => (await cell(row, col).textContent()).trim();
  check('Tabelle Diesel vollständig', await d.locator('#grid tbody tr').count() === rows.length, rows.length + ' Zeilen');
  await shot(d, 'dev-tabelle.png');

  // Fixwert ändern
  const fracht = 'p_fracht', preis = 'preis';
  const p0 = await val(preis, 1), f0 = await val(fracht, 0);
  await set(fracht, 0, '0,5');
  const p1 = await val(preis, 1);
  check('Fixwert ändert den Preis sofort', p0 !== p1, 'Fracht ' + f0 + ' -> 0,5: ' + p0 + ' -> ' + p1);
  await d.keyboard.press('Control+z');
  check('Rückgängig', await val(preis, 1) === p0);
  await d.keyboard.press('Control+y');
  check('Wiederholen', await val(preis, 1) === p1);
  // Falsche Eingaben
  await cell(fracht, 0).click(); await d.keyboard.type('=SUMME(C1;'); await d.keyboard.press('Enter');
  check('Unfertige Formel wird nicht übernommen', await d.isVisible('#ced'), await d.textContent('#state'));
  await d.keyboard.press('Escape');
  // Formel mit Klick auf eine Zelle bauen
  await cell(preis, 1).click();
  const alt = await d.inputValue('#fin');
  await d.keyboard.type(alt + '+0,1*'); await cell(fracht, 0).click(); await shot(d, 'dev-formel.png'); await d.keyboard.press('Enter');
  const p2 = await val(preis, 1), z = (t) => Number(t.replace(/\./g, '').replace(',', '.'));
  check('Formel mit angeklickter Zelle', Math.abs(z(p2) - z(p1) - 0.05) < 0.0002, p1 + ' -> ' + p2);

  // Einfügen aus Excel und auf alle Spalten übertragen, danach wieder rückgängig
  const paste = (t) => d.evaluate((x) => { const c = new DataTransfer(); c.setData('text/plain', x); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: c, bubbles: true, cancelable: true })); }, t);
  await cell('fame', 0).click(); await paste('0,01\t0,02\r\n0,03\t0,04\r\n');
  check('Werte aus Excel einfügen', [await val('fame', 0), await val('fame', 1), await val('hvo', 0), await val('hvo', 1)].join(' ') === '0,0100 0,0200 0,0300 0,0400');
  await d.keyboard.press('Control+z');
  await cell('z1', 1).click(); await d.keyboard.type('=D5*2'); await d.keyboard.press('Enter'); await cell('z1', 1).click(); await d.click('#fill');
  await cell('z1', 3).click();
  check('Auf alle Spalten übertragen, Bezüge wandern mit', await d.inputValue('#fin') === '=F5*2', await d.inputValue('#fin'));
  await d.keyboard.press('Control+z'); await d.keyboard.press('Control+z');
  check('Alles wieder wie davor', await val(preis, 1) === p2 && /^2 Änderungen/.test(await d.textContent('#state')), await d.textContent('#state'));

  // Übernehmen
  await cell(preis, 1).click();
  await shot(d, 'dev-geaendert.png');
  await d.click('#save'); await d.waitForSelector('.box'); await shot(d, 'dev-speichern.png');
  await d.click('#da .main');
  await d.waitForFunction(() => document.getElementById('dlg').hidden, null, { timeout: 15000 });
  check('Gespeichert', /Gespeichert/.test(await d.textContent('#state')) && await d.isDisabled('#save'), await d.textContent('#state'));
  const raw = gh.files.get('logins/kalkulation.enc');
  check('Ablage verschlüsselt', !!raw && !/diesel|cells/i.test(raw.content.toString('utf8')));
  const nachher = await diesel();
  check('Diesel-Kalkulation rechnet mit den neuen Werten', typeof nachher === 'number' && nachher > vorher + 0.3, vorher + ' -> ' + nachher);
  await m.goto('app://transoil/index.html');

  // Ein anderer PC hat inzwischen gespeichert: nicht überschreiben, neuen Stand anbieten
  const K = require('../../kalk.js');
  const other = new KalkStore(store, config.dev.path, K), stand = await other.load();
  await other.save({ ...stand.doc, sheets: { ...stand.doc.sheets, thg: { cells: { 'satz.w': 0.07 }, labels: {} } } }, stand.doc.rev, 'Gustl');
  await set('p_pnr', 0, '0,02'); await d.keyboard.press('Control+s'); await d.click('#da .main');
  await d.waitForFunction(() => document.getElementById('dt').textContent === 'Nicht gespeichert', null, { timeout: 15000 });
  check('Änderung von einem anderen PC wird nicht überschrieben', /anderen PC/.test(await d.textContent('#db')));
  await d.click('#da .main'); await d.waitForFunction(() => document.getElementById('dlg').hidden, null, { timeout: 15000 });
  check('Neuer Stand geladen', await val('p_pnr', 0) === '0,0100' && await d.locator('#tabs button.mod').count() === 2);

  // Ohne offene Änderungen schließt das Fenster sofort
  const zu = d.waitForEvent('close'); await d.evaluate(() => { transoilDev.close(); }).catch((e) => { if (!/closed/i.test(e.message)) throw e; }); await zu; // Fenster kann vor der Antwort weg sein

  // Neustart: Werte sind noch da, auch ohne DEV-Anmeldung
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.close())); await closed;
  ({ app, m } = await launch());
  const neu = await diesel();
  check('Nach Neustart noch da', neu === nachher, neu);
  const text = await m.evaluate(() => { TransoilKalk; localStorage.removeItem(TransoilKalk.STORE_KEY); localStorage.setItem(TransoilKalk.STORE_KEY, '{}'); return 1; });
  await m.reload(); await sleep(1500);
  check('Seiten können die Werte nicht überschreiben', text === 1 && await diesel() === nachher);

  // Alle Rechnungen öffnen, dann Diesel auf Anfangswerte
  await m.goto('app://transoil/index.html'); await sleep(500); await m.click('#to-dev');
  d = await waitWin(app, /dev\.html/); await d.waitForSelector('#u'); await login('Gustl', PW);
  for (const [i, s] of (await d.evaluate(() => TransoilKalk.SHEETS.filter((x) => !x.pause).map((x) => [x.id, x.rows.length]))).entries()) {
    await d.click('#tabs button >> nth=' + i);
    check('Tabelle ' + s[0], await d.locator('#grid tbody tr').count() === s[1] && await d.locator('td.err').count() === 0);
    await shot(d, 'dev-tab-' + s[0] + '.png');
  }
  await d.click('#tabs button >> nth=0');
  await d.click('#sheetreset'); await d.click('#da .main');
  check('Anfangswerte in der Tabelle', await val(preis, 1) === p0 && await d.locator('td.mod').count() === 0, await val(preis, 1));
  await d.keyboard.press('Control+s'); await d.click('#da .main');
  await d.waitForFunction(() => document.getElementById('dlg').hidden, null, { timeout: 15000 });
  check('Kalkulation wieder auf Anfangswerten', await diesel() === vorher);

  check('Keine Fehler in den Seiten', !errors.length, errors.join(' | ') || undefined);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.destroy())).catch(() => {});
  await app.close().catch(() => {});
  srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
