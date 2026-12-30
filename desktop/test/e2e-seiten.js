'use strict';
// Kleines Update am laufenden Programm: neue Seite ohne Neustart, Eingaben bleiben, Zurücknehmen.
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fakeGitHub } = require('./fake-github');
const wach = require('./wach');
const { privateKeyFrom, publicKeyOf, sign, SEITEN } = require('../lib/signing');
const { packen } = require('../lib/seiten');
const { fallbackPublicKey } = require('../lib/vault');
const { fileKeyFrom } = require('../lib/secrets');
const { LoginStore } = require('../lib/logins');
const S = require('../lib/steuerung');
const config = require('../config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, info) => { console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : '')); if (!ok) failures++; };
const shot = async (w, n) => { if (process.env.E2E_SHOTS) { fs.mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await w.screenshot({ path: path.join(process.env.E2E_SHOTS, n) }); } };
const PW = 'E2E-Passwort-123', PROGRAMM = '0123456789ab', WEB = path.join(__dirname, '..', 'web');

(async () => {
  const gh = fakeGitHub('testtoken'), k = S.neueSchluessel(), signKey = await privateKeyFrom('e2e-unterschrift-geheimnis-0123456789'), dateien = new Map(), assets = [];
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-se-')), kopie = path.join(ud, 'webneu');
  const paket = (version, titel) => {
    fs.rmSync(kopie, { recursive: true, force: true }); fs.cpSync(WEB, kopie, { recursive: true });
    for (const f of ['index.html', 'heizoel.html']) fs.writeFileSync(path.join(kopie, f), fs.readFileSync(path.join(WEB, f), 'utf8').replace(/<body([^>]*)>/, '<body$1 data-probe="' + version + '">'));
    const b = packen({ web: kopie, version, programm: PROGRAMM, titel, aenderungen: null }), n = 'TransOil-Seiten-' + version + '-' + PROGRAMM + '.gz';
    for (const [name, inhalt] of [[n, b], [n + '.sig', Buffer.from(JSON.stringify(sign(signKey, { version, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }, SEITEN)))]]) { const id = 100 + dateien.size; dateien.set(id, inhalt); assets.push({ id, name, size: inhalt.length, state: 'uploaded' }); }
  };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const p = new URL(req.url, 'http://x').pathname, a = /\/assets\/(\d+)$/.exec(p);
      if (/\/releases$/.test(p)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([{ tag_name: 'desktop-update', assets }])); }
      if (a) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(dateien.get(Number(a[1]))); }
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port, rec = await fallbackPublicKey('E2E-Notfall-Passwort');
  await new LoginStore({ ...config.logins, token: 'testtoken', fileKey: fileKeyFrom('test-datei-schluessel-123'), apiBase: api, recoveryPub: rec, fetch }).addUser('luka', 'Test Person', PW);
  let nr = 0;
  const schau = () => gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(S.unterschreiben(k.geheim, { v: 1, nr: ++nr, pause: null, pflicht: {}, schau: String(nr) }))), sha: 's' + nr });
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_RECOVERY_PUB: rec, TRANSOIL_UPDATE_PUB: publicKeyOf(signKey), TRANSOIL_LOGIN_TOKEN: 'testtoken', TRANSOIL_LOGIN_KEY: 'test-datei-schluessel-123',
    TRANSOIL_LOGIN_API: api, TRANSOIL_STEUER_PUB: JSON.stringify(k.oeffentlich), TRANSOIL_STEUER_SEKUNDEN: '5', TRANSOIL_PROGRAMM: PROGRAMM };
  delete env.ELECTRON_RUN_AS_NODE;
  const starten = async () => {
    const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
    await wach(app);
    const fenster = async (re) => { for (let i = 0; i < 100; i++) { const m = app.windows().find((x) => re.test(x.url())); if (m) return m; await sleep(150); } throw new Error('Fenster fehlt: ' + re); };
    const l = await fenster(/login\.html$/);
    await l.waitForSelector('#pw', { timeout: 20000 }); await l.fill('#user', 'luka'); await l.fill('#pw', PW); await l.click('button[type=submit]', { noWaitAfter: true });
    return { app, m: await fenster(/index\.html/) };
  };
  const probe = async (m, soll, ms = 20000) => { for (let i = 0; i * 200 < ms; i++) { try { if (((await m.evaluate(() => document.body && document.body.dataset.probe)) || '') === soll) return true; } catch (e) { /* lädt gerade neu */ } await sleep(200); } return false; };
  const text = async (m, re) => { for (let i = 0; i < 60; i++) { try { if (re.test(await m.evaluate(() => (document.getElementById('to-meldungen') || {}).innerText || ''))) return true; } catch (e) { /* lädt */ } await sleep(150); } return false; };

  let { app, m } = await starten();
  await sleep(3000);
  check('Vorher die eingebaute Seite', await probe(m, '', 2000));
  paket('9.0.1', 'Neue Überschrift'); schau();
  check('Unberührte Seite wechselt ohne Neustart', await probe(m, '9.0.1'));
  check('Kleine Meldung unten sagt, was neu ist', await text(m, /Kleines Update ist da[\s\S]*Neue Überschrift/)); await shot(m, 'kleines-update.png');

  await m.evaluate(() => { location.href = 'heizoel.html'; }); await sleep(2500);
  check('Andere Seiten sind auch neu', await probe(m, '9.0.1'));
  await m.click('#preis'); await m.keyboard.type('77');
  paket('9.0.2', 'Kleinere Knöpfe'); schau();
  check('Wer gerade tippt, bekommt nur einen Hinweis', await text(m, /sobald du die Seite neu öffnest/)); await shot(m, 'kleines-update-beim-tippen.png');
  check('Eingabe bleibt stehen', (await m.inputValue('#preis')).startsWith('77') && await probe(m, '9.0.1', 500));
  await m.evaluate(() => { location.href = 'index.html'; });
  check('Beim nächsten Öffnen kommt die neue Fassung', await probe(m, '9.0.2'));
  await app.close(); ({ app, m } = await starten());
  check('Nach dem Neustart gilt sie von Anfang an', await probe(m, '9.0.2'));
  await sleep(1500);
  for (const a of assets) if (a.name.includes('9.0.2') || a.name.includes('9.0.1')) a.name = a.name.replace(/\.sig$/, '.zurueck');
  schau();
  check('Zurückgenommen: wieder die Seite von vorher', await probe(m, ''));
  await Promise.race([app.close().catch(() => {}), sleep(4000)]);
  srv.close();
  console.log(failures ? failures + ' Fehler' : 'Alles in Ordnung');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
