'use strict';
// Ende-zu-Ende-Test des echten Programms (läuft lokal und in GitHub Actions unter Windows):
// Login anlegen, Buchung im Heizöl-Lager, Programm schließen, neu starten -> Buchung muss noch da sein.
// Danach: Update-Knopf findet eine neue Version, lädt sie (mit Weiterleitung) und startet den Installer.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fakeGitHub } = require('./fake-github');
const wach = require('./wach');
const { privateKeyFrom, publicKeyOf, sign } = require('../lib/signing');
const { fallbackPublicKey, seal } = require('../lib/vault');
const { AAD } = require('../lib/kalk-abgleich');
const { fileKeyFrom } = require('../lib/secrets');
const config = require('../config');

const REC = 'E2E-Notfall-Passwort';
const PW = 'E2E-Passwort-123';

const APP = path.join(__dirname, '..');
const TOKEN = 'testtoken';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
if (process.env.E2E_SHOTS) fs.mkdirSync(process.env.E2E_SHOTS, { recursive: true });
function check(name, ok, info) {
  console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : ''));
  if (!ok) failures++;
}

// GitHub-Ersatz: Contents-API (Logins) + Releases (Updates) + Download mit Weiterleitung
const SETUP = Buffer.concat([Buffer.from('MZ-TransOil-Test-Setup-'), crypto.randomBytes(300000)]);
async function startMock() {
  const signKey = await privateKeyFrom('e2e-unterschrift-geheimnis-0123456789');
  const SIG = Buffer.from(JSON.stringify(sign(signKey, { version: '9.9.9', size: SETUP.length, sha256: crypto.createHash('sha256').update(SETUP).digest('hex') })));
  const gh = fakeGitHub(TOKEN);
  const seen = { download: null };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const u = new URL(req.url, 'http://x');
      const json = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (/\/releases$/.test(u.pathname)) {
        if (req.headers.authorization !== 'Bearer ' + TOKEN) return json(401, {});
        return json(200, [
          { tag_name: 'desktop-update', draft: true, assets: [
            { id: 11, name: 'TransOil-Setup-9.9.9.exe', size: SETUP.length, state: 'uploaded', updated_at: '2026-12-15T10:00:00Z' },
            { id: 13, name: 'TransOil-Setup-9.9.9.exe.sig', size: SIG.length, state: 'uploaded' },
            { id: 14, name: 'TransOil-Setup-10.0.0.exe', size: 5, state: 'uploaded' }, // ohne Unterschrift: darf nie erscheinen
            { id: 10, name: 'TransOil-Setup-1.0.0.exe', size: 5, state: 'uploaded' },
          ] },
          { tag_name: 'etwas-anderes', assets: [{ id: 12, name: 'TransOil-Setup-99.0.0.exe', size: 5 }] },
        ]);
      }
      if (/\/releases\/assets\/13$/.test(u.pathname)) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(SIG); }
      if (/\/releases\/assets\/11$/.test(u.pathname)) {
        if (req.headers.authorization !== 'Bearer ' + TOKEN) return json(401, {});
        res.writeHead(302, { location: 'http://127.0.0.1:' + srv.address().port + '/download/setup?sig=abc' });
        return res.end();
      }
      if (u.pathname === '/download/setup') {
        seen.download = { auth: req.headers.authorization || null };
        if (req.headers.authorization) { res.writeHead(400); return res.end('auth not allowed'); }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': SETUP.length });
        return res.end(SETUP);
      }
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      json(r.status, await r.json());
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, gh, seen, pub: publicKeyOf(signKey), url: 'http://127.0.0.1:' + srv.address().port })));
}

(async () => {
  const mock = await startMock();
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-e2e-'));
  const dry = path.join(ud, 'installer.json');
  const env = {
    ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_RECOVERY_PUB: await fallbackPublicKey(REC), TRANSOIL_UPDATE_PUB: mock.pub, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: 'test-datei-schluessel-123',
    TRANSOIL_LOGIN_API: mock.url, TRANSOIL_UPDATE_CHANNEL: 'desktop-test', TRANSOIL_UPDATE_DRYRUN: dry,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = async (dir = ud) => {
    const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env: { ...env, TRANSOIL_USER_DATA: dir } });
    await wach(app);
    const w = await app.firstWindow();
    await w.waitForLoadState('domcontentloaded');
    return { app, w };
  };
  const waitWin = async (app, re) => {
    for (let i = 0; i < 100; i++) {
      const m = app.windows().find((x) => re.test(x.url()));
      if (m) { await m.waitForLoadState('domcontentloaded'); return m; }
      await sleep(150);
    }
    throw new Error('Fenster fehlt: ' + re);
  };
  const login = async (w) => {
    await w.waitForSelector('#pw');
    await w.fill('#user', 'luka'); await w.fill('#pw', PW);
    await w.click('button[type=submit]');
  };

  mock.gh.files.set(config.kalk.path, { sha: 'kalk1', content: Buffer.from(JSON.stringify({ v: 1, box: seal(fileKeyFrom('test-datei-schluessel-123'), Buffer.from(JSON.stringify({ v: 1, rev: 1, sheets: { heizoel: { cells: { 'pnr.w': 0.5 }, labels: {} } } })), AAD) })) });

  // 1. Login anlegen und anmelden
  let { app, w } = await launch();
  await w.waitForSelector('#user');
  await w.click('text=Login anlegen'); await w.waitForSelector('#full');
  await w.fill('#full', 'Test Person'); await w.fill('#user', 'luka');
  await w.fill('#pw1', PW); await w.fill('#pw2', PW); await w.fill('#appr', REC);
  await w.click('button[type=submit]');
  await w.waitForSelector('.msg.success', { timeout: 20000 });
  check('Login im (Ersatz-)Repo angelegt', mock.gh.files.has('logins/logins.enc'));
  // Bestand aus Version 2.1 (Schlüssel nur mit Windows-Konto geschützt): muss übernommen werden
  const alt = crypto.randomBytes(32);
  const altKey = await app.evaluate(({ safeStorage }, k) => safeStorage.encryptString(k).toString('base64'), alt.toString('base64'));
  fs.mkdirSync(path.join(ud, 'daten'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'daten', 'schluessel.dpapi'), Buffer.from(altKey, 'base64'));
  fs.writeFileSync(path.join(ud, 'daten', 'daten.enc'), JSON.stringify({ v: 1, box: seal(alt, Buffer.from(JSON.stringify({ 'e2e-alt': 'AUS-2.1' })), 'transoil:daten') }));
  await login(w);
  let m = await waitWin(app, /index\.html/);
  // Früher gespeicherte Kalkulationswerte gelten weiter
  await m.waitForFunction(() => /"pnr\.w":0\.5/.test(localStorage.getItem('transoil-kalkulation') || ''), null, { timeout: 15000 }).catch(() => {});
  check('Gespeicherte Kalkulationswerte kommen auf diesen PC', await m.evaluate(() => /"pnr\.w":0\.5/.test(localStorage.getItem('transoil-kalkulation') || '')));
  check('Daten aus Version 2.1 übernommen', (await m.evaluate(() => localStorage.getItem('e2e-alt'))) === 'AUS-2.1');
  // „Was ist neu“ erscheint beim ersten Start dieser Version
  const nw = await waitWin(app, /login\.html#neu/);
  await nw.waitForSelector('.news');
  const neuste = require('../aenderungen.json').slice(-1)[0];
  check('Fenster „Was ist neu“ mit Änderungen', (await nw.textContent('#view')).includes(neuste.punkte[0].slice(0, 30)));
  if (process.env.E2E_SHOTS) await nw.screenshot({ path: path.join(process.env.E2E_SHOTS, 'neu.png') });
  // Das Fenster schließt sich beim Klick sofort; das darf den Klick nicht als Fehler werten
  await nw.click('text=Alles klar', { noWaitAfter: true }).catch((e) => { if (!/closed/i.test(e.message)) throw e; });
  await sleep(600);
  check('„Was ist neu“ schließt mit „Alles klar“', !app.windows().some((x) => /#neu/.test(x.url())));

  // Sicherheit: kommt nicht mehr von selbst, sondern über das Symbol oben rechts
  const shot = async (win, name) => { if (process.env.E2E_SHOTS) await win.screenshot({ path: path.join(process.env.E2E_SHOTS, name), fullPage: true }); };
  await sleep(2000);
  check('Kein Fenster drängt sich nach „Was ist neu“ auf', !app.windows().some((x) => /login\.html/.test(x.url())));
  await m.click('#to-tools [aria-label^="Sicherheit"]');
  const s = await waitWin(app, /login\.html#sicherheit/);
  await s.waitForSelector('#a0');
  await shot(s, 'sicherheit.png');
  check('Keine Sicherung mehr im Fenster „Sicherheit“', !/Sicherung/.test(await s.textContent('#view')));
  await s.fill('#a0', REC); await s.fill('#a1', 'E2E-Genehmigung'); await s.fill('#a2', 'E2E-Genehmigung');
  await s.click('text=Genehmigungspasswort festlegen');
  await s.waitForSelector('text=Genehmigungspasswort gespeichert.', { timeout: 20000 }).then(() => check('Genehmigungspasswort festgelegt', true), () => check('Genehmigungspasswort festgelegt', false));
  await s.click('text=Schließen', { noWaitAfter: true }).catch((e) => { if (!/closed/i.test(e.message)) throw e; });
  await sleep(400);

  // Pause: Fenster versteckt, Anmeldung davor, danach alles wieder da
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => x.isVisible()).map((x) => x.webContents.getURL()));
  await m.evaluate(() => { window.e2eOffen = 'noch da'; });
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('lock-screen'); });
  const lw = await waitWin(app, /login\.html$/);
  await lw.waitForSelector('#pw'); await sleep(500);
  const vis = await visible();
  check('Sperre in der Pause versteckt das Programm', vis.length === 1 && /login\.html$/.test(vis[0]), vis.join(' '));
  await shot(lw, 'gesperrt.png');
  await lw.fill('#pw', 'falsch'); await lw.click('button[type=submit]');
  await lw.waitForSelector('.msg.error', { timeout: 20000 });
  check('Falsches Passwort entsperrt nicht', (await visible()).length === 1);
  await lw.fill('#pw', PW); await lw.click('button[type=submit]', { noWaitAfter: true });
  for (let i = 0; i < 60 && !(await visible()).some((x) => /index\.html/.test(x)); i++) await sleep(200);
  check('Nach dem Entsperren ist alles Offene noch da', (await visible()).some((x) => /index\.html/.test(x)) && (await m.evaluate(() => window.e2eOffen)) === 'noch da');

  // Aufbau-Animation: Startseite -> Diesel-Kalkulation (einmal pro Programmstart)
  await m.goto('app://transoil/dieselkalkulation.html');
  const animOn = await m.waitForSelector('#to-cur', { timeout: 12000 }).then(() => true, () => false);
  check('Aufbau-Animation mit Mauszeigern läuft', animOn);
  if (animOn && process.env.E2E_SHOTS) { await sleep(900); await m.screenshot({ path: path.join(process.env.E2E_SHOTS, 'aufbau.png') }); }
  await m.waitForFunction(() => !document.getElementById('to-cur') && !document.querySelector('.to-pre'), null, { timeout: 15000 })
    .then(() => check('Seite danach vollständig sichtbar', true), () => check('Seite danach vollständig sichtbar', false));
  await m.goto('app://transoil/index.html'); await sleep(800);
  await m.goto('app://transoil/dieselkalkulation.html'); await sleep(5000);
  check('Animation kommt im selben Programmlauf nicht nochmal', !(await m.$('#to-cur')) && !(await m.$('.to-pre')));
  await m.goto('app://transoil/index.html'); await sleep(500);

  // 2. Buchung im Heizöl-Lager
  await m.goto('app://transoil/heizoel-lager.html'); await sleep(3000);
  const sb = await m.evaluate(() => { const d = document.createElement('div'); d.style.height = '4000px'; document.body.appendChild(d); const r = { over: document.documentElement.scrollHeight > innerHeight, w: innerWidth - document.documentElement.clientWidth }; d.remove(); return r; });
  check('Keine Scrollleiste am Fensterrand', sb.over && sb.w === 0, JSON.stringify(sb));
  check('Programmleiste (Shim) läuft auf der Lager-Seite', await m.evaluate(() => !!document.getElementById('to-bar')));
  await m.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('transoil-heizoel-v1') || '{}');
    d.e2eMarker = 'BUCHUNG-123';
    localStorage.setItem('transoil-heizoel-v1', JSON.stringify(d));
  });
  await sleep(50); // sofort schließen, wie ein Nutzer
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.close()));
  await closed;
  check('Datendatei auf der Platte', fs.existsSync(path.join(ud, 'daten', 'daten2.enc')));

  // 3. Neustart -> Buchung noch da
  ({ app, w } = await launch());
  await login(w);
  m = await waitWin(app, /index\.html/);
  await sleep(2000);
  check('Alte Dateien aus Version 2.1 sind nach der zweiten Anmeldung weg', !fs.existsSync(path.join(ud, 'daten', 'schluessel.dpapi')) && !fs.existsSync(path.join(ud, 'daten', 'daten.enc')));
  check('„Was ist neu“ kommt nach dem Neustart nicht nochmal', !app.windows().some((x) => /#neu/.test(x.url())));
  await m.goto('app://transoil/heizoel-lager.html'); await sleep(3000);
  const marker = await m.evaluate(() => (JSON.parse(localStorage.getItem('transoil-heizoel-v1') || '{}')).e2eMarker);
  check('Buchung nach Neustart noch da', marker === 'BUCHUNG-123', marker);

  // 3b. Daten aus der Zeit mit Aufschlägen und Direktlieferungen: Bestand und Lagerwert bleiben, nichts geht verloren
  await m.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('transoil-heizoel-v1'));
    delete d.settings.vk;
    Object.assign(d.settings, { margins: [0.26, 0.15, 0.12, 0.1], basis: 'net' });
    const cust = { ref: 'Kunde X', qty: 29000, netQuote: 1.3 };
    d.tours = [{ id: 1, day: '2026-12-15', ref: 'Zug A', qty: 33000, ep: 1.2, vat: 20, customers: [cust], done: { day: '2026-12-15', qty: 33000, rest: 4000, actual: [29000] } }];
    d.transactions = [
      { id: 1, tourId: 1, type: 'sale', source: 'direct', date: '2026-12-15', ref: 'Kunde X', qty: 29000, ep: 1.2, unit: 1.3, vat: 20, grossUnit: 1.56, netQuote: 1.3 },
      { id: 2, tourId: 1, type: 'buy', date: '2026-12-15', ref: 'Rest Direktlieferung Zug A', qty: 4000, unit: 1.2, costs: { ek: 1.2, freight1: 0, pnr: 0, moest: 0, storage: 0, freight2: 0, co2: 0 } }];
    localStorage.setItem('transoil-heizoel-v1', JSON.stringify(d));
  });
  await m.goto('app://transoil/heizoel-lager.html'); await sleep(2500);
  const bombe = await m.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('transoil-heizoel-v1'));
    const wert = 24976 * 1.2441 + 32719 * 1.2409 + 33120 * 1.1694 + 4000 * 1.2;
    return { qty: state.qty, wert: Math.abs(state.value - wert) < 1e-6, archiv: d.archivDirekt.tours.length + d.archivDirekt.transactions.length, vor: !!localStorage.getItem('transoil-heizoel-v1-vor-bombe'), vk: d.settings.vk.join(' '),
      weg: !/direktlieferungen|rohertrag/i.test(document.querySelector('main').innerText) };
  });
  check('Umstieg: Bestand und Lagerwert bleiben gleich', bombe.qty === 94815 && bombe.wert, JSON.stringify(bombe));
  check('Umstieg: alte Direktlieferungen aufgehoben, Kopie der alten Daten da', bombe.archiv === 2 && bombe.vor);
  check('Umstieg: bisherige Preise als Startwerte, Direktlieferungen und Rohertrag weg', /^1\.\d+ 1\.\d+ 1\.\d+ 1\.\d+$/.test(bombe.vk) && bombe.weg, bombe.vk);
  await m.click('nav button[data-page=settings]');
  for (const [i, p] of ['1.80', '1.70', '1.60', '1.55'].entries()) await m.fill('#vk' + i, p);
  await m.click('#settingsForm button[type=submit]');
  await m.click('nav button[data-page=dashboard]');
  const karten = (await m.$$eval('#priceCards b', (b) => b.map((x) => x.textContent.replace(/\s/g, '')))).join(' ');
  check('Eingetragene Bruttopreise stehen auf der Übersicht', karten === '1,80€ 1,70€ 1,60€ 1,55€', karten);
  if (process.env.E2E_SHOTS) await m.screenshot({ path: path.join(process.env.E2E_SHOTS, 'lager-bombe.png') });

  // 3c. Verkaufspreise drucken: Blatt „Heizölberechnung“
  const lagerPdf = async (name) => {
    if (!process.env.E2E_SHOTS) return;
    const pdf = await app.evaluate(async ({ BrowserWindow }) => {
      const x = BrowserWindow.getAllWindows().find((y) => /heizoel-lager/.test(y.webContents.getURL()));
      return (await x.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })).toString('base64');
    });
    fs.writeFileSync(path.join(process.env.E2E_SHOTS, name), Buffer.from(pdf, 'base64'));
  };
  await m.evaluate(() => { window.print = () => { window.e2eBlatt = document.getElementById('printOrders').textContent.replace(/\s+/g, ' '); }; });
  for (const [seite, knopf] of [['dashboard', '#dashboard [data-preisdruck]'], ['settings', '#pricePrint']]) {
    await m.click('nav button[data-page=' + seite + ']');
    await m.evaluate(() => { window.e2eBlatt = ''; });
    await m.click(knopf);
    const blatt = await m.evaluate(() => window.e2eBlatt);
    // Mischpreis 1,2157 netto = 1,46 brutto (aufgerundet)
    check('Verkaufspreise drucken (' + seite + ')', ['Heizölberechnung', '1,46+ 9 c/ltab3000 lt=1,55', '1,46+ 14 c/ltab1500 lt=1,60', '1,46+ 24 c/ltab1000 lt=1,70', '1,46+ 34 c/ltab500 lt=1,80', 'Heizölauslieferungen'].every((t) => blatt.includes(t)), blatt.slice(0, 420));
  }
  await m.fill('#vk0', '1.99'); await m.evaluate(() => { window.e2eBlatt = ''; }); await m.click('#pricePrint');
  check('Nicht gespeicherte Preise werden nicht gedruckt', (await m.evaluate(() => window.e2eBlatt)) === '' && /zuerst/.test(await m.textContent('#settingsMsg')));
  await m.fill('#vk0', '1.80');
  if (process.env.E2E_SHOTS) await m.screenshot({ path: path.join(process.env.E2E_SHOTS, 'einstellungen.png'), fullPage: true });
  await m.evaluate('printPrices=true;buildPrintOrders()'); await lagerPdf('verkaufspreise.pdf'); await m.evaluate('printPrices=false');
  await m.click('nav button[data-page=dashboard]');

  // 4. Liefernotiz: Vorbestellungen eines Liefertags
  await m.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('transoil-heizoel-v1') || '{}');
    const mk = (id, day, ref, qty, netQuote) => {
      const vat = 20; const grossUnit = grossPrice(netQuote, vat); // grossPrice kommt aus der Lager-Seite
      return { id, day, booked: '2026-12-15', ref, qty, netQuote, vat, grossUnit, unit: grossUnit / (1 + vat / 100),
        ...(id === 1 ? { custNo: 'K-1042', place: 'Hauptstraße 12, 9500 Villach', note: 'Tank im Keller' } : {}) };
    };
    d.days = [...new Set([...(d.days || []), '2026-12-18', '2026-12-19'])];
    d.orders = [mk(1, '2026-12-18', 'Huber, Villach', 1500, 0.99), mk(2, '2026-12-18', 'Gasthof Post', 3000, 0.95),
      mk(3, '2026-12-18', 'Maier', 800, 1.02), mk(4, '2026-12-19', 'Anderer Tag', 999, 1)];
    d.nextOrderId = 5;
    localStorage.setItem('transoil-heizoel-v1', JSON.stringify(d));
  });
  await m.goto('app://transoil/heizoel-lager.html'); await sleep(2500);
  for (const st of ['standard', 'anduril']) {
    await m.evaluate((v) => { const e = document.getElementById('printStyle'); e.value = v; e.onchange({ target: e }); }, st); await sleep(400);
    await m.evaluate('printDay=null;buildPrintOrders()'); await lagerPdf('vorbestellungen-' + st + '.pdf');
  }
  await m.evaluate(() => { const e = document.getElementById('printStyle'); e.value = 'standard'; e.onchange({ target: e }); });
  check('Vorbestellungen drucken: Bogen, Titel und Strich unten', await m.evaluate(() => { buildPrintOrders(); return !!document.querySelector('#printOrders .to-ecke path') && document.querySelector('#printOrders h1').textContent === 'Vorbestellungen Heizöl' && !!document.querySelector('#printOrders .to-strich'); }));
  await m.click('#to-tools button.liefernotiz');
  const n = await waitWin(app, /liefernotiz\.html/);
  await n.waitForFunction(() => document.querySelectorAll('#pRows tr').length > 0);
  await n.selectOption('#tag', '2026-12-18');
  await sleep(200);
  const rows = await n.$$eval('#pRows tr', (t) => t.length);
  check('Liefernotiz: 3 Vorbestellungen am 18.12.', rows === 3, rows);
  const total = (await n.textContent('#pGesamt')).replace(/\s/g, ' ');
  check('Liefernotiz: Gesamtliter unten', /5[.\u202f ]?300 Liter/.test(total), total);
  check('Liefernotiz: Name der Person', (await n.textContent('#pFoot')).includes('von Test Person'));
  check('Liefernotiz: Bogen, Titel und Strich unten', await n.evaluate(() => !!document.querySelector('#page .to-ecke path') && document.querySelector('#page .to-kopf h1').textContent === 'Liefernotiz Heizöl' && !!document.querySelector('#page .to-strich')));
  const rowText = await n.textContent('#pRows');
  check('Liefernotiz: Kundennummer, Lieferort und Notiz', rowText.includes('K-1042') && rowText.includes('9500 Villach') && rowText.includes('Tank im Keller'));
  if (process.env.E2E_SHOTS) {
    await n.setViewportSize({ width: 1240, height: 1180 }).catch(() => {});
    await n.screenshot({ path: path.join(process.env.E2E_SHOTS, 'liefernotiz.png') });
    const pdf = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => /liefernotiz/.test(x.webContents.getURL()));
      return (await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })).toString('base64');
    });
    fs.writeFileSync(path.join(process.env.E2E_SHOTS, 'liefernotiz.pdf'), Buffer.from(pdf, 'base64'));
    await n.click('.seg label:nth-child(2)'); await sleep(500);
    const pdf2 = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => /liefernotiz/.test(x.webContents.getURL()));
      return (await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })).toString('base64');
    });
    fs.writeFileSync(path.join(process.env.E2E_SHOTS, 'liefernotiz-anduril.pdf'), Buffer.from(pdf2, 'base64'));
    await n.click('.seg label:nth-child(1)'); await sleep(200);
  }
  await n.close();

  // 4b. Disposition: Reihenfolge, Karte und Druck
  await m.click('nav button[data-page="dispo"]');
  await m.waitForFunction(() => document.querySelectorAll('#dpList li[data-id]').length > 0, null, { timeout: 10000 }).catch(() => {});
  await m.selectOption('#dpDay', '2026-12-18');
  await sleep(500);
  const dpIds = await m.$$eval('#dpList li[data-id]', (l) => l.map((x) => Number(x.dataset.id)));
  check('Disposition: 3 Bestellungen am 18.12.', dpIds.join(',') === '1,2,3', dpIds.join(','));
  await m.click('[data-dp-down="1"]');
  // die Liste wird im nächsten Bild neu gezeichnet
  await m.waitForFunction(() => [...document.querySelectorAll('#dpList li[data-id]')].map((x) => x.dataset.id).join(',') === '2,1,3', null, { timeout: 5000 }).catch(() => {});
  const dpAfter = await m.$$eval('#dpList li[data-id]', (l) => l.map((x) => Number(x.dataset.id)));
  const dpSaved = await m.evaluate(() => ((JSON.parse(localStorage.getItem('transoil-heizoel-v1') || '{}').dispo || {}).seq || {})['2026-12-18']);
  check('Disposition: Reihenfolge verschieben und speichern', dpAfter.join(',') === '2,1,3' && (dpSaved || []).join(',') === '2,1,3', dpAfter.join(',') + ' / ' + JSON.stringify(dpSaved));
  check('Disposition: Karte da', await m.evaluate(() => !!document.querySelector('#dpMap.leaflet-container')));
  // Internet (Kartenbilder, Adresssuche, Route) nur zur Info, nicht als Fehler
  await m.waitForFunction(() => /Straßenroute/.test(document.getElementById('dpRouteInfo').textContent), null, { timeout: 30000 }).catch(() => {});
  const tiles = await m.evaluate(() => ({ ok: document.querySelectorAll('#dpMap img.leaflet-tile-loaded').length, all: document.querySelectorAll('#dpMap img.leaflet-tile').length }));
  console.log('INFO    Disposition Kartenbilder geladen: ' + tiles.ok + ' von ' + tiles.all);
  check('Disposition: Karte zeigt nur Kärnten', /Karte: Kärnten ·/.test(await m.textContent('#dpRouteInfo')) && await m.evaluate(() => document.querySelectorAll('#dpMap .leaflet-dpMask-pane path').length === 2), await m.textContent('#dpRouteInfo'));
  check('Disposition: nur ein Google-Maps-Knopf', await m.evaluate(() => document.querySelectorAll('#dpGmaps a').length <= 1 && !/Teil/.test(document.getElementById('dpGmaps').textContent)), await m.textContent('#dpGmaps'));
  // Routenart: mit / ohne Autobahn (je Liefertag gespeichert)
  check('Disposition: Routenart wählbar (mit/ohne Autobahn)', await m.evaluate(() => document.querySelectorAll('#dpVia [data-dp-via]').length === 2));
  await m.click('[data-dp-via="ohne"]');
  await m.waitForFunction(() => window.transoilDispo.via() === 'ohne', null, { timeout: 5000 }).catch(() => {});
  const viaSaved = await m.evaluate(() => ((JSON.parse(localStorage.getItem('transoil-heizoel-v1') || '{}').dispo || {}).via || {})['2026-12-18']);
  check('Disposition: ohne Autobahn gespeichert', viaSaved === 'ohne', String(viaSaved));
  await m.waitForFunction(() => /Straßenroute/.test(document.getElementById('dpRouteInfo').textContent) && !/…/.test(document.getElementById('dpVia').textContent), null, { timeout: 30000 }).catch(() => {});
  console.log('INFO    Disposition Routenarten: ' + (await m.textContent('#dpVia')).replace(/Autobahn/g, 'Autobahn ') + ' | ' + (await m.textContent('#dpRouteInfo')));
  await m.click('[data-dp-via="mit"]');
  await sleep(300);
  // Ortsvorschläge im Lieferort-Feld
  check('Ortsvorschläge am Lieferort-Feld', await m.evaluate(() => !!document.querySelector('#sPlace[data-ort] + .ort-list')));
  await m.click('nav button[data-page="sale"]');
  await m.fill('#sPlace', '');
  await m.type('#sPlace', 'Arnoldst', { delay: 60 });
  await m.waitForSelector('.ort-list:not([hidden]) li[data-i]', { timeout: 10000 }).catch(() => {});
  console.log('INFO    Ortsvorschläge für „Arnoldst“: ' + JSON.stringify(await m.$$eval('.ort-list li', (l) => l.map((x) => x.innerText.replace(/\s*\n\s*/g, ' | ')))));
  await m.fill('#sPlace', ''); await m.keyboard.press('Escape');
  await m.type('#sPlace', 'Latschach', { delay: 60 });
  await m.waitForSelector('.ort-list:not([hidden]) li[data-i]', { timeout: 10000 }).catch(() => {});
  console.log('INFO    Ortsvorschläge für „Latschach“: ' + JSON.stringify(await m.$$eval('.ort-list li', (l) => l.map((x) => x.innerText.replace(/\s*\n\s*/g, ' | ')))));
  await m.fill('#sPlace', ''); await m.keyboard.press('Escape');
  await m.click('nav button[data-page="dispo"]');
  await sleep(500);
  console.log('INFO    Disposition Route: ' + (await m.textContent('#dpRouteInfo')) + ' | ' + (await m.textContent('#dpCards')).replace(/\s+/g, ' '));
  if (process.env.E2E_SHOTS) {
    await sleep(2500);
    await m.screenshot({ path: path.join(process.env.E2E_SHOTS, 'disposition.png'), fullPage: true });
    for (const st of ['standard', 'anduril']) {
      await m.selectOption('#dpPrintStyle', st);
      await m.evaluate(() => { window.__dpPrinted = false; window.print = () => { window.__dpPrinted = true; }; });
      await m.click('#dpPrint');
      await m.waitForFunction(() => window.__dpPrinted, null, { timeout: 30000 }).catch(() => {});
      const pdf = await app.evaluate(async ({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => /heizoel-lager/.test(x.webContents.getURL()));
        return (await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })).toString('base64');
      });
      fs.writeFileSync(path.join(process.env.E2E_SHOTS, 'disposition-' + st + '.pdf'), Buffer.from(pdf, 'base64'));
      await m.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    }
    await m.selectOption('#dpPrintStyle', 'standard');
  }

  // 5. Update-Knopf
  await m.waitForSelector('#to-upd.on', { timeout: 25000 })
    .then(() => check('Hinweisfenster „Update verfügbar“ oben', true), () => check('Hinweisfenster „Update verfügbar“ oben', false));
  check('Hinweisfenster nennt Version 9.9.9', ((await m.textContent('#to-upd').catch(() => '')) || '').includes('9.9.9'));
  await m.click('#to-upd button.x').catch(() => {});
  await m.goto('app://transoil/heizoel-lager.html'); await sleep(2000);
  check('Hinweisfenster kommt nach „Später“ nicht nochmal', !(await m.$('#to-upd')));
  await m.waitForFunction(() => { const b = document.querySelector('#to-tools button.update'); return b && b.classList.contains('has'); }, null, { timeout: 20000 })
    .then(() => check('Update-Symbol zeigt neue Version an', true), () => check('Update-Symbol zeigt neue Version an', false));
  await m.click('#to-tools button.update');
  const u = await waitWin(app, /login\.html#update/);
  await u.waitForSelector('text=Jetzt aktualisieren', { timeout: 15000 });
  check('Update-Fenster nennt Version 9.9.9', (await u.textContent('#view')).includes('9.9.9'));
  if (process.env.E2E_SHOTS) await u.screenshot({ path: path.join(process.env.E2E_SHOTS, 'update.png') });
  const quit = app.waitForEvent('close', { timeout: 30000 });
  await u.click('text=Jetzt aktualisieren');
  await quit.then(() => check('Programm beendet sich für die Installation', true),
    async () => check('Programm beendet sich für die Installation', false, await u.textContent('.msg').catch(() => '?')));
  const inst = fs.existsSync(dry) ? JSON.parse(fs.readFileSync(dry, 'utf8')) : null;
  check('Installer still (--updated /S), danach Neustart von TransOil', !!inst && inst.args.join(' ') === '--updated /S' && !!inst.app);
  check('Download ohne Zugang an den Download-Server', !!mock.seen.download && mock.seen.download.auth === null);
  check('Heruntergeladene Datei vollständig', !!inst && fs.existsSync(inst.file) && fs.readFileSync(inst.file).equals(SETUP));

  // 6. Zweiter Login, der an diesem PC erst freigeschaltet werden muss
  {
    const ud2 = path.join(ud, 'neuer-pc'); fs.mkdirSync(ud2);
    let { app: a2, w: w2 } = await launch(ud2);
    await login(w2);
    let m2 = await waitWin(a2, /index\.html/);
    const n2 = await waitWin(a2, /#neu/);
    await n2.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
    await m2.evaluate(() => localStorage.setItem('e2e-alt', 'VON-LUKA'));
    const end = async (x) => { const c = x.waitForEvent('close'); await x.evaluate(({ app: q }) => q.exit(0)).catch(() => {}); await c; };
    await sleep(500); await end(a2);

    ({ app: a2, w: w2 } = await launch(ud2));
    await w2.waitForSelector('#user');
    await w2.click('text=Login anlegen'); await w2.waitForSelector('#full');
    await w2.fill('#full', 'Zweite Person'); await w2.fill('#user', 'zwei');
    await w2.fill('#pw1', PW); await w2.fill('#pw2', PW); await w2.fill('#appr', 'E2E-Genehmigung');
    await w2.click('button[type=submit]'); await w2.waitForSelector('.msg.success', { timeout: 20000 });
    await w2.fill('#pw', PW); await w2.click('button[type=submit]');
    await w2.waitForSelector('#gp', { timeout: 20000 });
    check('Neuer Login kommt ohne Freischaltung nicht an die Daten', !a2.windows().some((x) => /index\.html/.test(x.url())));
    await shot(w2, 'freischalten.png');
    await w2.fill('#gp', REC); await w2.click('button[type=submit]', { noWaitAfter: true });
    m2 = await waitWin(a2, /index\.html/);
    check('Mit Notfall-Passwort freigeschaltet', (await m2.evaluate(() => localStorage.getItem('e2e-alt'))) === 'VON-LUKA');
    await end(a2);
  }

  // Windows: Ladefenster + Installer + Neustart wirklich ausführen (mit Platzhaltern statt Setup/TransOil)
  if (process.platform === 'win32') {
    const { startUpdateRestart, waitForFile } = require('../lib/restart');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-neustart-'));
    const mark = path.join(dir, 'neustart.ok');
    fs.writeFileSync(path.join(dir, 'setup.js'), 'setTimeout(()=>{}, 3000)');
    fs.writeFileSync(path.join(dir, 'app.js'), 'require("fs").writeFileSync(' + JSON.stringify(mark) + ', process.argv.slice(2).join(" ") || "ok")');
    const t0 = Date.now();
    const r = startUpdateRestart({ dir, setup: process.execPath, app: process.execPath, version: '9.9.9',
      logo: fs.readFileSync(path.join(APP, 'web', 'Asset 2@1x.png')),
      extraEnv: { TO_LOG: path.join(dir, 'log.txt'), TO_SETUP_ARGS: '"' + path.join(dir, 'setup.js') + '"', TO_APP_ARGS: '"' + path.join(dir, 'app.js') + '"' } });
    check('Ladefenster erscheint', await waitForFile(r.ready, 15000));
    const started = await waitForFile(mark, 30000);
    check('Nach dem Installer startet das Programm neu', started, ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    if (!started) {
      console.log('--- PowerShell-Protokoll ---');
      try { console.log(fs.readFileSync(path.join(dir, 'log.txt'), 'utf8')); } catch (e) { console.log('(kein Protokoll)', e.message); }
      console.log('Dateien:', fs.readdirSync(dir));
    }
  }

  mock.srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
