'use strict';
// Ende-zu-Ende-Test des leichten Modus (lib/leistung.js) im echten Programm: Ein schwacher PC bekommt ihn von selbst,
// Seiten sind ohne Ladebildschirm da, nichts bewegt sich, Rechnen klappt. Im Konto lässt er sich umschalten, und
// wiederholtes Ruckeln schaltet ihn auf einem starken PC ein.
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

  async function starten(art) {
    const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-leistung-'));
    const env = { ...process.env, TRANSOIL_PC: art, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test' };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
    await wach(app);
    app.on('window', (p) => { p.on('pageerror', (e) => errors.push(p.url() + ': ' + e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(p.url() + ': ' + c.text()); }); });
    const w = await app.firstWindow();
    await w.waitForSelector('#pw');
    await w.fill('#user', 'anna'); await w.fill('#pw', PW); await w.click('button[type=submit]');
    let m = null;
    for (let i = 0; i < 100 && !m; i++) { m = app.windows().find((x) => /index\.html/.test(x.url())); await sleep(100); }
    await sleep(1800);
    const n = app.windows().find((x) => /#neu/.test(x.url()));
    if (n) await n.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
    return { app, m, ud };
  }
  const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name) }); };
  const bewegt = (m) => m.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  // Ab wann ist die Seite ohne Ladebildschirm da (gemessen in der Seite selbst)?
  const bereit = (m) => m.evaluate(() => { const L = document.getElementById('load'); return !L || (L.classList.contains('hide') && getComputedStyle(L).opacity === '0'); });

  // ---------- Schwacher PC ----------
  const s = await starten('schwach');
  for (const f of ['index', 'dieselkalkulation', 'heizoel', 'bitumen', 'heizoel-lager', 'thg', 'medienplan']) {
    await s.m.goto('app://transoil/' + f + '.html', { waitUntil: 'load' });
    const da = await bereit(s.m);
    await sleep(150);
    const r = await s.m.evaluate(() => ({ leicht: document.documentElement.hasAttribute('data-leicht'), rm: matchMedia('(prefers-reduced-motion: reduce)').matches, video: !!(document.querySelector('video') || {}).src, pre: document.body.classList.contains('pre') }));
    check(f + ': sofort da, ohne Ladevideo und Bewegung', da && r.leicht && r.rm && !r.video && !r.pre && await bewegt(s.m) === 0, JSON.stringify(r));
    if (f === 'index') await shot(s.m, 'leicht-startseite.png');
  }
  await s.m.goto('app://transoil/dieselkalkulation.html', { waitUntil: 'load' });
  await s.m.click('#demo').catch(() => {});
  await s.m.evaluate(() => { const p = document.getElementById('preis'); if (!p.value) { p.value = '700'; p.dispatchEvent(new Event('input', { bubbles: true })); } });
  const t0 = Date.now();
  await s.m.evaluate(() => document.querySelector('.go').click());
  const erg = await s.m.waitForFunction(() => document.getElementById('res').classList.contains('show'), null, { timeout: 5000 }).then(() => true, () => false);
  check('Berechnen zeigt das Ergebnis sofort', erg && Date.now() - t0 < 1200, (Date.now() - t0) + ' ms');
  await shot(s.m, 'leicht-ergebnis.png');

  // ---------- Umschalten im Konto ----------
  await s.m.goto('app://transoil/index.html', { waitUntil: 'load' });
  await s.m.evaluate(() => window.transoilDesktop.ui.action('konto'));
  let k = null;
  for (let i = 0; i < 60 && !k; i++) { k = s.app.windows().find((x) => /#konto/.test(x.url())); await sleep(100); }
  await k.waitForSelector('.wahl button.an');
  check('Konto: steht auf Automatisch und nennt den Grund', await k.getAttribute('.wahl button.an', 'data-wahl') === 'auto' && /leichten Modus \(2 Prozessorkerne\)/.test(await k.textContent('#view')));
  await k.locator('.wahl').scrollIntoViewIfNeeded(); await shot(k, 'leicht-konto.png');
  await k.click('[data-wahl=voll]');
  check('Voll: Startseite wechselt gleich', await s.m.waitForFunction(() => !document.documentElement.hasAttribute('data-leicht'), null, { timeout: 5000 }).then(() => true, () => false));
  check('Wahl ist auf diesem PC gemerkt', JSON.parse(fs.readFileSync(path.join(s.ud, 'leistung.json'), 'utf8')).wahl === 'voll');
  await s.app.close().catch(() => {});

  // ---------- Starker PC ----------
  const g = await starten('stark');
  check('Starker PC: volle Darstellung', await g.m.evaluate(() => !document.documentElement.hasAttribute('data-leicht') && !!document.getElementById('vid').src));
  await g.m.evaluate(() => { window.transoilDesktop.messung(16.7); window.transoilDesktop.messung(70); });
  await sleep(200);
  check('Einmal ruckeln reicht nicht', await g.m.locator('.to-meldung', { hasText: 'Leichter Modus' }).count() === 0);
  await g.m.evaluate(() => window.transoilDesktop.messung(70));
  check('Zweimal ruckeln: Meldung mit Knopf zum Konto', await g.m.waitForFunction(() => [...document.querySelectorAll('.to-meldung.on')].some((e) => /Leichter Modus ist an/.test(e.textContent) && /Konto öffnen/.test(e.textContent)), null, { timeout: 4000 }).then(() => true, () => false));
  await g.m.goto('app://transoil/heizoel.html', { waitUntil: 'load' });
  check('Nächste Seite läuft im leichten Modus', await g.m.evaluate(() => document.documentElement.hasAttribute('data-leicht')) && await bereit(g.m));
  await g.app.close().catch(() => {});

  check('Keine Fehler in den Seiten', errors.length === 0, errors.slice(0, 3).join(' | '));
  srv.close();
  console.log(failures ? failures + ' Fehler' : 'Alles in Ordnung');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
