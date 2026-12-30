'use strict';
// Das echte Programm im Hintergrundlauf: ohne Fenster laden, prüfen, installieren (hier nur aufgeschrieben) und beenden.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fakeGitHub } = require('./fake-github');
const { privateKeyFrom, publicKeyOf, sign } = require('../lib/signing');
const S = require('../lib/steuerung');

let failures = 0;
const check = (name, ok, info) => { console.log((ok ? 'OK    ' : 'FEHLER') + '  ' + name + (info !== undefined ? '  (' + info + ')' : '')); if (!ok) failures++; };
const SETUP = crypto.randomBytes(200000);

(async () => {
  const gh = fakeGitHub('testtoken'), k = S.neueSchluessel(), key = await privateKeyFrom('e2e-unterschrift-geheimnis-0123456789');
  const sig = (inhalt) => Buffer.from(JSON.stringify(sign(key, { version: '9.9.9', size: inhalt.length, sha256: crypto.createHash('sha256').update(inhalt).digest('hex') })));
  let SIG = sig(SETUP);
  const srv = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (/\/releases$/.test(p)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([{ tag_name: 'desktop-update', assets: [{ id: 11, name: 'TransOil-Setup-9.9.9.exe', size: SETUP.length, state: 'uploaded' }, { id: 13, name: 'TransOil-Setup-9.9.9.exe.sig', size: SIG.length, state: 'uploaded' }] }])); }
    if (/\/assets\/1[13]$/.test(p)) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(/13$/.test(p) ? SIG : SETUP); }
    const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization } });
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-hg-')), dry = path.join(ud, 'installer.json');
  const env = { ...process.env, TRANSOIL_USER_DATA: ud, TRANSOIL_UPDATE_PUB: publicKeyOf(key), TRANSOIL_LOGIN_TOKEN: 'testtoken', TRANSOIL_LOGIN_KEY: 'test-datei-schluessel-123',
    TRANSOIL_LOGIN_API: 'http://127.0.0.1:' + srv.address().port, TRANSOIL_UPDATE_DRYRUN: dry, TRANSOIL_STEUER_PUB: JSON.stringify(k.oeffentlich) };
  delete env.ELECTRON_RUN_AS_NODE;
  let nr = 0;
  const legen = (still) => gh.files.set(S.BEFEHLE, { content: Buffer.from(JSON.stringify(S.unterschreiben(k.geheim, { v: 1, nr: ++nr, pause: null, pflicht: {}, still }))), sha: 's' + nr });
  const lauf = () => new Promise((fertig) => {
    let aus = '';
    const c = spawn(require('electron'), [path.join(__dirname, '..'), '--hintergrund', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env });
    c.stdout.on('data', (d) => { aus += d; });
    const t = setTimeout(() => c.kill(), 60000);
    c.on('close', (code) => { clearTimeout(t); fertig({ code, r: (/Hintergrund: (.*)/.exec(aus) || [])[1] }); });
  });

  legen(false);
  let r = await lauf();
  check('Ausgeschaltet: beendet sich ohne Installation', r.code === 0 && /^aus/.test(r.r) && !fs.existsSync(dry), r.r);
  legen(true);
  r = await lauf();
  const d = fs.existsSync(dry) && JSON.parse(fs.readFileSync(dry, 'utf8'));
  check('Eingeschaltet: lädt und installiert still', r.code === 0 && /^installiert/.test(r.r) && d && d.args.join(' ') === '--updated /S', r.r);
  check('Geladene Datei ist unverändert', d && fs.readFileSync(d.file).equals(SETUP));
  fs.rmSync(dry, { force: true });
  SIG = Buffer.from(JSON.stringify({ ...JSON.parse(SIG), sha256: '0'.repeat(64) }));
  r = await lauf();
  check('Gefälschte Unterschrift wird nie installiert', /^aktuell/.test(r.r) && !fs.existsSync(dry), r.r);
  srv.close();
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
