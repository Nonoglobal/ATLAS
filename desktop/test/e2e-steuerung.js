'use strict';
// Pause und Update-Pflicht aus dem Terminal Dev am echten Programm: Sperre vor und nach der Anmeldung, Weiterarbeiten danach.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fakeGitHub } = require('./fake-github');
const wach = require('./wach');
const { privateKeyFrom, publicKeyOf, sign } = require('../lib/signing');
const { fallbackPublicKey } = require('../lib/vault');
const { fileKeyFrom } = require('../lib/secrets');
const { LoginStore } = require('../lib/logins');
const S = require('../lib/steuerung');
const config = require('../config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, info) => { console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : '')); if (!ok) failures++; };
const shot = async (w, n) => { if (process.env.E2E_SHOTS) { fs.mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await w.screenshot({ path: path.join(process.env.E2E_SHOTS, n) }); } };
const PW = 'E2E-Passwort-123', SETUP = crypto.randomBytes(200000);

(async () => {
  const gh = fakeGitHub('testtoken'), k = S.neueSchluessel(), signKey = await privateKeyFrom('e2e-unterschrift-geheimnis-0123456789');
  const SIG = Buffer.from(JSON.stringify(sign(signKey, { version: '9.9.9', size: SETUP.length, sha256: crypto.createHash('sha256').update(SETUP).digest('hex') })));
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const p = new URL(req.url, 'http://x').pathname;
      if (/\/releases$/.test(p)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([{ tag_name: 'desktop-update', assets: [{ id: 11, name: 'TransOil-Setup-9.9.9.exe', size: SETUP.length, state: 'uploaded' }, { id: 13, name: 'TransOil-Setup-9.9.9.exe.sig', size: SIG.length, state: 'uploaded' }] }])); }
      if (/\/assets\/1[13]$/.test(p)) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(/13$/.test(p) ? SIG : SETUP); }
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port, rec = await fallbackPublicKey('E2E-Notfall-Passwort');
  await new LoginStore({ ...config.logins, token: 'testtoken', fileKey: fileKeyFrom('test-datei-schluessel-123'), apiBase: api, recoveryPub: rec, fetch }).addUser('luka', 'Test Person', PW);
  let nr = 0;
  const legen = (b) => gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(S.unterschreiben(k.geheim, { v: 1, nr: ++nr, pause: null, pflicht: {}, ...b }))), sha: 's' + nr });
  const pause = (text) => ({ von: new Date().toISOString(), bis: new Date(Date.now() + 3600e3).toISOString(), text });

  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-st-')), dry = path.join(ud, 'installer.json');
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_RECOVERY_PUB: rec, TRANSOIL_UPDATE_PUB: publicKeyOf(signKey), TRANSOIL_LOGIN_TOKEN: 'testtoken', TRANSOIL_LOGIN_KEY: 'test-datei-schluessel-123',
    TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_DRYRUN: dry, TRANSOIL_STEUER_PUB: JSON.stringify(k.oeffentlich), TRANSOIL_PAUSE_FRIST: '3000', TRANSOIL_STEUER_SEKUNDEN: '5' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  await wach(app);
  const fenster = async (re) => { for (let i = 0; i < 100; i++) { const m = app.windows().find((x) => re.test(x.url())); if (m) return m; await sleep(150); } throw new Error('Fenster fehlt: ' + re); };
  const sichtbar = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => x.isVisible()).map((x) => x.webContents.getURL()));
  const anmelden = async (w) => { await w.waitForSelector('#pw', { timeout: 20000 }); await w.fill('#user', 'luka'); await w.fill('#pw', PW); await w.click('button[type=submit]', { noWaitAfter: true }); };

  // 1. Normal anmelden, dann kommt eine Pause
  await anmelden(await fenster(/login\.html$/));
  const m = await fenster(/index\.html/);
  const id = JSON.parse(fs.readFileSync(path.join(ud, 'steuerung.json'), 'utf8')).id;
  let pc = null;
  for (let i = 0; i < 40 && !(pc && pc.user); i++) { await sleep(250); const f = gh.files.get(S.PC_ORDNER + '/' + id + '.json'); pc = f && S.pcLesen(k.geheim, JSON.parse(f.content.toString())); }
  check('PC meldet sich beim Terminal Dev', !!pc && pc.user === 'luka' && pc.name === os.hostname(), pc && pc.version);
  await m.evaluate(() => { window.e2eOffen = 'noch da'; });
  legen({ pause: pause('Großes Update läuft.') });
  await m.waitForFunction(() => /in Pause/.test(document.body.innerText), null, { timeout: 20000 }).then(() => check('Vorwarnung im Programm', true), () => check('Vorwarnung im Programm', false));
  await shot(m, 'pause-vorwarnung.png');
  let lw = await fenster(/login\.html$/);
  await lw.waitForSelector('.ruhe', { timeout: 15000 });
  await sleep(1500);
  const v = await sichtbar();
  check('Pause versteckt das Programm und zeigt den Pausenschirm', v.length === 1 && (await lw.textContent('#view')).includes('Großes Update läuft.'), v.join(' '));
  await shot(lw, 'pause.png');
  const trotzdem = await lw.evaluate((pw) => window.transoilAuth.login('luka', pw), PW);
  check('Anmelden während der Pause geht nicht', trotzdem.ok === false && /Pause/.test(trotzdem.error));

  // 2. Pause zu Ende, danach verlangt das Terminal ein Update auf diesem PC
  legen({});
  await lw.waitForSelector('#pw', { timeout: 20000 });
  check('Nach der Pause kommt von selbst die Anmeldung', true);
  await anmelden(lw);
  for (let i = 0; i < 60 && !(await sichtbar()).some((x) => /index\.html/.test(x)); i++) await sleep(200);
  check('Offenes ist nach der Pause noch da', (await m.evaluate(() => window.e2eOffen)) === 'noch da');
  legen({ pflicht: { [id]: { mindest: '9.9.9', am: '' } } });
  await sleep(7000);
  check('Update-Pflicht stört nicht mitten in der Arbeit', (await sichtbar()).some((x) => /index\.html/.test(x)));
  await m.evaluate(() => window.transoilDesktop.ui.action('lock'));
  lw = await fenster(/login\.html$/);
  await lw.waitForSelector('text=Zuerst kurz aktualisieren', { timeout: 15000 });
  await shot(lw, 'pflicht-update.png');
  const nein = await lw.evaluate((pw) => window.transoilAuth.login('luka', pw), PW);
  check('Ohne Update keine Anmeldung', nein.ok === false && /Update/.test(nein.error));
  await lw.click('text=Jetzt aktualisieren', { noWaitAfter: true });
  for (let i = 0; i < 80 && !fs.existsSync(dry); i++) await sleep(150);
  check('Ein Klick lädt und installiert die neueste Version', fs.existsSync(dry));
  await Promise.race([app.close().catch(() => {}), sleep(4000)]);
  srv.close();
  console.log(failures ? failures + ' Fehler' : 'Alles in Ordnung');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
