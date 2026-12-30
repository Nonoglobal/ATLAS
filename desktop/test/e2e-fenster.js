'use strict';
// Ende-zu-Ende-Test für mehrere Bildschirme im echten Programm: Fenster gehen dort auf, wo sie zuletzt waren,
// Reiter im Heizöl-Lager lassen sich als eigenes Fenster herausziehen, und Buchungen aus zwei offenen
// Fenstern überschreiben sich nicht.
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

  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-fenster-'));
  const placeFile = path.join(ud, 'fenster.json');
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test' };
  delete env.ELECTRON_RUN_AS_NODE;
  // „Was ist neu“ gehört nicht zu diesem Test
  fs.mkdirSync(path.join(ud, 'daten'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'daten', 'neuigkeiten.json'), JSON.stringify({ nr: 1e6 }));

  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(p.url() + ': ' + e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(p.url() + ': ' + c.text()); }); };
  const until = async (fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const r = await fn(); if (r) return r; } return null; };
  const waitWin = async (app, re) => {
    const m = await until(() => app.windows().find((x) => re.test(x.url())));
    if (!m) throw new Error('Fenster fehlt: ' + re);
    await m.waitForLoadState('domcontentloaded');
    return m;
  };
  const start = async () => {
    const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
    await wach(app);
    app.on('window', watch);
    return { app, w: await app.firstWindow() };
  };
  const signIn = async (w) => { await w.waitForSelector('#pw'); await w.fill('#user', 'anna'); await w.fill('#pw', PW); await w.click('button[type=submit]', { noWaitAfter: true }); };
  // Fenster im Hauptprozess, gesucht über die Adresse
  const info = (app, part) => app.evaluate(({ BrowserWindow, screen }, u) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(u));
    return w ? { ...w.getNormalBounds(), max: w.isMaximized(), vis: w.isVisible(), title: w.getTitle(), display: screen.getDisplayMatching(w.getBounds()).id } : null;
  }, part);
  const setBounds = (app, part, b) => app.evaluate(({ BrowserWindow }, a) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(a.part));
    if (w.isMaximized()) w.unmaximize();
    w.setBounds(a.b);
  }, { part, b });
  const cursor = (app, p) => app.evaluate(({ screen }, q) => { screen.getCursorScreenPoint = () => q; }, p);
  const near = (a, b, t = 12) => a && ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= t);
  const quit = async (app) => { const c = app.waitForEvent('close'); await app.evaluate(({ BrowserWindow }) => { const m = BrowserWindow.getAllWindows().find((x) => /index\.html|heizoel-lager\.html(?!\?)/.test(x.webContents.getURL())); m.close(); }).catch(() => {}); await c; };

  // ---------- 1. Fenster gehen dort auf, wo sie zuletzt waren ----------
  let { app, w } = await start();
  const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => ({ id: d.id, ...d.workArea })));
  const last = displays[displays.length - 1];
  console.log('INFO    Bildschirme: ' + JSON.stringify(displays));
  await signIn(w);
  let m = await waitWin(app, /index\.html/);
  await until(async () => (await info(app, 'index.html')).vis);
  const spot = { x: last.x + 40, y: last.y + 30, width: 970, height: 640 };
  await sleep(500); await setBounds(app, 'index.html', spot); await sleep(900);
  const placed = await info(app, 'index.html');
  await quit(app);

  ({ app, w } = await start());
  await w.waitForSelector('#pw');
  const login = await info(app, 'login.html');
  check('Anmeldung erscheint auf dem Bildschirm, auf dem das Programm zuletzt war', login.display === last.id, JSON.stringify(login));
  await signIn(w);
  m = await waitWin(app, /index\.html/);
  await until(async () => (await info(app, 'index.html')).vis); await sleep(500);
  let now = await info(app, 'index.html');
  check('Programm geht dort auf, wo es geschlossen wurde', near(now, placed) && !now.max, JSON.stringify(now) + ' statt ' + JSON.stringify(placed));

  // ---------- 2. Reiter herausziehen ----------
  await m.goto('app://transoil/heizoel-lager.html');
  await until(() => m.evaluate(() => document.getElementById('load').classList.contains('hide')));
  await sleep(600);
  const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const signs = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => /ziehen\.html/.test(x.webContents.getURL())).length);
  const drag = async (win, page, to, { drop = true, look } = {}) => {
    await cursor(app, { x: to.inside.x, y: to.inside.y });
    const b = await (await win.$('nav button[data-page=' + page + ']')).boundingBox();
    await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await win.mouse.down();
    await win.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2 + 6, { steps: 4 });
    const seen = await until(signs, 5000);
    await cursor(app, to.at); await sleep(250);
    if (look) await look();
    if (drop) await win.mouse.up(); else { await win.keyboard.press('Escape'); await sleep(100); await win.mouse.up(); }
    await sleep(300);
    return !!seen;
  };
  const inside = { x: placed.x + 200, y: placed.y + 200 };
  const out = { x: displays[0].x + displays[0].width - 6, y: displays[0].y + displays[0].height - 6 };
  const n0 = await count();
  await m.click('nav button[data-page=sale]');
  check('Klick auf einen Reiter öffnet ihn wie bisher', await m.evaluate(() => document.querySelector('.page.active').id) === 'sale' && (await count()) === n0);
  await drag(m, 'purchase', { inside, at: { x: inside.x + 50, y: inside.y + 50 } });
  check('Im Fenster losgelassen: kein neues Fenster, Reiter bleibt', (await count()) === n0 && await m.evaluate(() => document.querySelector('.page.active').id) === 'sale');
  await drag(m, 'purchase', { inside, at: out }, { drop: false });
  check('Esc bricht das Ziehen ab', (await count()) === n0);
  await m.fill('#sRef', 'Halb eingetippt'); await m.fill('#sQty', '1200');
  const sign = await drag(m, 'purchase', { inside, at: out }, { look: async () => { if (SHOTS) { const z = app.windows().find((x) => /ziehen/.test(x.url())); if (z) await z.screenshot({ path: path.join(SHOTS, 'ziehen.png') }); } } });
  check('Schild mit dem Namen folgt beim Ziehen', sign);
  const e = await waitWin(app, /heizoel-lager\.html\?fenster/);
  await e.waitForFunction(() => document.querySelector('.page.active').id === 'purchase', null, { timeout: 10000 }).catch(() => {});
  await until(async () => (await info(app, '?fenster')).vis);
  now = await info(app, '?fenster');
  check('Einkauf öffnet sich als eigenes Fenster', await e.evaluate(() => document.querySelector('.page.active').id) === 'purchase' && /Einkauf/.test(now.title), now.title);
  check('Neues Fenster liegt unter dem Mauszeiger, ganz auf diesem Bildschirm', now.display === displays[0].id && now.x >= displays[0].x && now.y >= displays[0].y && now.x + now.width <= displays[0].x + displays[0].width + 1 && now.y + now.height <= displays[0].y + displays[0].height + 1, JSON.stringify(now));
  check('Schild ist weg, Verkauf im ersten Fenster unverändert', (await signs()) === 0 && await m.evaluate(() => document.querySelector('.page.active').id === 'sale' && document.getElementById('sRef').value === 'Halb eingetippt'));

  // ---------- 3. Zwei Fenster, eine Buchhaltung ----------
  const stock = (p) => p.evaluate(() => ({ qty: state.qty, n: data.transactions.length, orders: data.orders.length }));
  const before = await stock(m);
  await m.evaluate(() => { const t = data.transactions; window.e2eToday = localDate() < START ? START : localDate(); return t.length; });
  await e.fill('#pQty', '3000'); await e.fill('#cost_ek', '0.85'); await e.fill('#pRef', 'E2E-Zug');
  await e.click('#pSubmit');
  await e.waitForSelector('#pMsg.success', { timeout: 5000 }).catch(() => {});
  await until(async () => (await stock(m)).n === before.n + 1, 5000);
  let a = await stock(m);
  check('Einkauf im zweiten Fenster ist sofort im ersten sichtbar', a.qty === before.qty + 3000 && a.n === before.n + 1, JSON.stringify(a) + ' ' + await e.textContent('#pMsg'));
  check('Halb eingetippter Verkauf bleibt dabei stehen', await m.evaluate(() => document.getElementById('sRef').value === 'Halb eingetippt' && document.getElementById('sQty').value === '1200'));

  await m.evaluate(() => { const d = copyData(); d.days.push('2027-01-15'); storeData(d); });
  await m.selectOption('#sDay', '2027-01-15'); await m.fill('#sUnit', '1.80');
  await m.click('#sSubmit');
  await until(async () => (await stock(e)).orders === before.orders + 1, 5000);
  a = await stock(e);
  check('Vorbestellung im ersten Fenster ist sofort im zweiten sichtbar, Einkauf noch da', a.orders === before.orders + 1 && a.n === before.n + 1, JSON.stringify(a));

  // Beide Fenster buchen, ohne dass eine Nachricht dazwischen ankommt (z. B. offene Rückfrage): nichts geht verloren
  const book = (p, ref) => p.evaluate((r) => { const c = { ek: 1, freight1: 0, pnr: 0, moest: 0, storage: 0, freight2: 0, co2: 0 }; commit({ type: 'buy', date: localDate() < START ? START : localDate(), ref: r, qty: 100, unit: 1, costs: c }); }, ref);
  await e.evaluate(() => { window.addEventListener('storage', (x) => x.stopImmediatePropagation(), true); });
  await book(m, 'A'); await book(e, 'B');
  await e.evaluate(() => { window.e2eAlt = localStorage.getItem(KEY); });
  await book(m, 'C');
  const refs = await m.evaluate(() => JSON.parse(localStorage.getItem('transoil-heizoel-v1')).transactions.map((t) => t.ref).join(' '));
  check('Abwechselnd gebucht: alle Buchungen gespeichert, jede Nummer einmal', refs === 'E2E-Zug A B C' && await m.evaluate(() => new Set(data.transactions.map((t) => t.id)).size === data.transactions.length), refs);
  const swap = await e.evaluate(() => { const old = window.e2eAlt; return { stale: localStorage.swapItem(KEY, old, old), same: JSON.parse(localStorage.getItem(KEY)).transactions.length }; });
  check('Veralteter Stand kann den neueren nicht überschreiben', swap.stale === false && swap.same === 4, JSON.stringify(swap));

  // In einem Fenster geöffnet, im anderen gelöscht: keine Wiederauferstehung
  await m.evaluate(() => show('ledger')); await m.click('[data-edit="1"]');
  await e.evaluate(() => { const d = copyData(); d.transactions = d.transactions.filter((t) => t.id !== 1); storeData(d); });
  await until(() => m.evaluate(() => /anderen Fenster/.test(document.getElementById('pMsg').textContent)), 5000);
  check('Im anderen Fenster gelöschte Buchung: Bearbeitung wird beendet', await m.evaluate(() => editId === null && /anderen Fenster/.test(document.getElementById('pMsg').textContent)));
  if (SHOTS) { await e.screenshot({ path: path.join(SHOTS, 'einkauf-eigenes-fenster.png') }); await m.screenshot({ path: path.join(SHOTS, 'lager-hauptfenster.png') }); }

  // Neu laden (F5) bleibt auf dem Reiter
  await e.evaluate(() => show('ledger')); await e.reload(); await e.waitForFunction(() => typeof data !== 'undefined');
  check('Nach dem Neuladen bleibt der Reiter offen', await e.evaluate(() => document.querySelector('.page.active').id) === 'ledger');

  // ---------- 4. Sperre gilt für alle Fenster ----------
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => x.isVisible()).map((x) => x.webContents.getURL()));
  const at = await info(app, '?fenster');
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('lock-screen'); });
  let l = await waitWin(app, /login\.html$/);
  await until(async () => (await visible()).length === 1);
  check('Pausen-Sperre versteckt auch das herausgezogene Fenster', (await visible()).every((u) => /login\.html/.test(u)), (await visible()).join(' '));
  await l.waitForSelector('#pw'); await l.fill('#pw', PW); await l.click('button[type=submit]', { noWaitAfter: true });
  await until(async () => (await visible()).length === 2);
  check('Nach dem Entsperren sind beide Fenster wieder am selben Platz', (await visible()).length === 2 && near(await info(app, '?fenster'), at), (await visible()).join(' '));
  await sleep(400);
  await m.evaluate(() => window.transoilDesktop.ui.action('lock'));
  l = await waitWin(app, /login\.html$/); await sleep(500);
  check('Sperren (Strg+L) schließt alle Fenster', (await count()) === 1, await count());

  // ---------- 5. Bildschirm fehlt ----------
  const c = app.waitForEvent('close'); await app.evaluate(({ app: q }) => q.quit()).catch(() => {}); await c;
  const weg = { x: 90000, y: 90000, width: 1000, height: 640, max: false, display: { x: 89000, y: 89000, width: 1920, height: 1080 } };
  fs.writeFileSync(placeFile, JSON.stringify({ main: weg, login: weg }));
  ({ app, w } = await start());
  await w.waitForSelector('#pw');
  const onScreen = (b) => displays.some((d) => b.x >= d.x - 12 && b.y >= d.y - 12 && b.x + b.width <= d.x + d.width + 12 && b.y + b.height <= d.y + d.height + 12);
  check('Bildschirm abgesteckt: Anmeldung trotzdem sichtbar', onScreen(await info(app, 'login.html')), JSON.stringify(await info(app, 'login.html')));
  await signIn(w);
  m = await waitWin(app, /index\.html/);
  await until(async () => (await info(app, 'index.html')).vis); await sleep(300);
  check('Bildschirm abgesteckt: Programm trotzdem sichtbar', onScreen(await info(app, 'index.html')), JSON.stringify(await info(app, 'index.html')));
  await quit(app);

  check('Keine Fehler in den Seiten', errors.length === 0, errors.join(' | ') || undefined);
  srv.close();
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (err) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
