'use strict';
// Ende-zu-Ende-Test „kWh eintragen“ im echten Programm: zwei PCs mit verschiedenen Nutzern und einem Online-Speicher.
// Eintragen, am anderen PC sehen, bearbeiten, löschen, ohne Internet ansehen. Dazu Nettovergütung je Jahr, Punkte auf
// der Karte (Kärnten und andere Länder), gemeinsames Ziel, Rangliste und das Backup auf dem PC von gustl.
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
  let offline = false;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      if (offline) { req.socket.destroy(); return; }
      const r = await gh.fetch('http://x' + req.url, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(await r.json()));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = 'http://127.0.0.1:' + srv.address().port;
  const store = new LoginStore({ ...config.logins, recoveryPub: config.recovery.publicKey, token: TOKEN, fileKey: fileKeyFrom(KEY), fetch: gh.fetch, apiBase: api });
  await store.addUser('anna', 'Anna Test', PW);
  await store.addUser('gustl', 'Gustl Test', PW);

  const dirs = [], errors = [];
  const launch = async (user) => {
    const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-thg-')); dirs.push(ud);
    const bak = path.join(ud, 'dokumente', 'THG-Backup');
    const env = { ...process.env, TRANSOIL_BACKUP_DIR: bak, TRANSOIL_USER_DATA: ud, TRANSOIL_LOGIN_TOKEN: TOKEN, TRANSOIL_LOGIN_KEY: KEY, TRANSOIL_LOGIN_API: api, TRANSOIL_UPDATE_CHANNEL: 'desktop-test' };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ executablePath: require('electron'), args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
    await wach(app);
    app.on('window', (p) => { p.on('pageerror', (e) => errors.push(p.url() + ': ' + e.message)); p.on('console', (c) => { if (c.type() === 'error' && /Content Security|Refused/.test(c.text())) errors.push(p.url() + ': ' + c.text()); }); });
    const w = await app.firstWindow();
    await w.waitForSelector('#pw');
    await w.fill('#user', user); await w.fill('#pw', PW); await w.click('button[type=submit]');
    let m = null;
    for (let i = 0; i < 100 && !m; i++) { m = app.windows().find((x) => /index\.html/.test(x.url())); await sleep(150); }
    await sleep(1500);
    const n = app.windows().find((x) => /#neu/.test(x.url()));
    if (n) await n.click('text=Alles klar', { noWaitAfter: true }).catch(() => {});
    await m.goto('app://transoil/thg.html');
    await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 });
    await sleep(2800);
    return { app, m, bak };
  };
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n) }); };
  // Tausender-Trennzeichen je nach System verschieden, darum nur die Ziffern vergleichen
  const total = async (m) => (await m.textContent('#total')).replace(/\D/g, '');
  const waitTotal = (m, t, ms = 8000) => m.waitForFunction((x) => document.getElementById('total').textContent.replace(/\D/g, '') === x, t, { timeout: ms }).then(() => true, () => false);

  const punkte = (p, sel) => p.locator(sel + ' .pt').count();
  const { app, m, bak: bakAnna } = await launch('anna');
  check('Button da, ohne Einträge Beispieldaten', await m.isVisible('#neu') && /Noch keine kWh/.test(await m.textContent('#demoTxt')), await m.textContent('#demoTxt'));
  await shot(m, 'thg-start.png');

  await m.click('#neu');
  await m.click('#fOk');
  check('Ohne Namen wird nicht gespeichert', /von wem/.test(await m.textContent('#fErr')));
  await m.fill('#fWer', 'Hotel Seeblick'); await m.fill('#fKwh', 'abc'); await m.click('#fOk');
  check('Jahr muss ausgewählt werden', /welches Jahr/.test(await m.textContent('#fErr')) && /10 ct.*12 ct/.test(await m.textContent('#fJahr')), await m.textContent('#fJahr'));
  await m.check('#fJahr input[value="2026"]', { force: true }); await m.click('#fOk');
  check('Ohne Zahl wird nicht gespeichert', /Zahl/.test(await m.textContent('#fErr')) && gh.files.get(config.thg.path) === undefined);
  await m.fill('#fKwh', '12.500'); await m.check('#fArt input[value=halb]', { force: true }); await m.fill('#fOrt', 'villach');
  await sleep(300); await shot(m, 'thg-eintragen.png');
  await m.click('#fOk');
  await m.waitForFunction(() => !document.getElementById('dlg').open, null, { timeout: 15000 });
  check('Eintrag zählt statt der Beispieldaten', await waitTotal(m, '12500') && await m.locator('#tbl tr').count() === 1, await m.textContent('#demoTxt'));
  const row = await m.textContent('#tbl tr');
  check('Liste: Name, Ort, Bezirk, wer eingetragen hat', /Hotel Seeblick/.test(row) && /Villach Stadt/.test(row) && /Anna Test/.test(row), row);
  const raw = gh.files.get(config.thg.path);
  check('Online verschlüsselt abgelegt', !!raw && !/Seeblick|Anna|12500/.test(raw.content.toString('utf8')));

  check('Karte: Punkt in Kärnten mit Namen, keine anderen Länder', await punkte(m, '#mapsvg') === 1 && await m.textContent('#mapsvg .ptl') === 'Hotel Seeblick' && await m.isHidden('#laender') && await m.isHidden('#ohne'));

  check('Ring gefüllt, wenn es nur eine Art gibt', await m.locator('#ring circle').count() === 2);

  // Zweiter PC, anderer Nutzer
  const p2 = await launch('gustl');
  const aktuell = () => { try { return fs.readFileSync(path.join(p2.bak, 'THG-kWh aktuell.csv'), 'utf8'); } catch (e) { return ''; } };
  check('Backup bei gustl nach der Anmeldung', /Hotel Seeblick;halböffentlich;Villach;2026;12500;Anna Test/.test(aktuell()), aktuell());
  check('Anderer Nutzer am anderen PC sieht den Eintrag', await waitTotal(p2.m, '12500'), await total(p2.m));
  await p2.m.click('#neu'); await p2.m.fill('#fWer', 'E-Autos Firma'); await p2.m.fill('#fKwh', '3000'); await p2.m.check('#fArt input[value=fahrzeug]', { force: true });
  await p2.m.check('#fJahr input[value="2027"]', { force: true });
  await p2.m.click('#fOk');
  check('Privat: Privatperson oder Firma muss ausgewählt werden', /Privatperson oder eine Firma/.test(await p2.m.textContent('#fErr')));
  await p2.m.check('#fArt input[value=halb]', { force: true });
  check('Auswahl nur bei privat', await p2.m.isHidden('#fHalter'));
  await p2.m.check('#fArt input[value=fahrzeug]', { force: true }); await p2.m.check('#fHalter input[value=firma]', { force: true });
  await p2.m.locator('#fOrt').pressSequentially('80331'); await p2.m.waitForSelector('.ort-list li[data-i]');
  await sleep(300); await shot(p2.m, 'thg-ort-auswaehlen.png');
  await p2.m.click('.ort-list li[data-i="0"]');
  check('Ort aus der Liste', await p2.m.inputValue('#fOrt') === '80331 München (DE)' && /Bayern · Deutschland/.test(await p2.m.textContent('#fOrtInfo')), await p2.m.textContent('#fOrtInfo'));
  await p2.m.click('#fOk');
  await waitTotal(p2.m, '15500');
  check('Deutschland taucht mit Punkt auf', await p2.m.locator('[data-land=DE] .pt.a-fahrzeug').count() === 1 && await p2.m.locator('.land').count() === 1 && await punkte(p2.m, '#mapsvg') === 1);
  check('Liste zeigt die Firma', /Firma \(Firmenwagen\)/.test(await p2.m.textContent('#tbl')));
  check('Backup auch nach dem Eintragen, Verlauf wächst', /E-Autos Firma;.*;Firma\r/.test(aktuell()) && fs.readdirSync(path.join(p2.bak, 'Verlauf')).length >= 1);
  await p2.m.waitForSelector('.to-meldung.on', { timeout: 5000 }).catch(() => {});
  check('Meldung nach dem Speichern', /THG-Backup gespeichert/.test(await p2.m.textContent('#to-meldungen').catch(() => '')) && /2 Einträge/.test(await p2.m.textContent('#to-meldungen').catch(() => '')), await p2.m.textContent('#to-meldungen').catch(() => ''));
  await shot(p2.m, 'thg-backup-meldung.png');
  const t0 = Date.now();
  check('Neuer Eintrag erscheint am ersten PC von selbst', await waitTotal(m, '15500', 40000), Math.round((Date.now() - t0) / 1000) + ' s');
  check('Prämie rechnet mit', /^1\D610/.test(await m.textContent('#eur')), await m.textContent('#eur'));
  await sleep(800); await shot(m, 'thg-eintraege.png');
  if (SHOTS) { await m.locator('.mapcard').screenshot({ path: path.join(SHOTS, 'thg-karte.png') }); }
  await m.click('#jahre [data-j="2027"]');
  check('Jahr 2027 gewählt: nur 2027', await waitTotal(m, '3000') && /^360/.test(await m.textContent('#eur')) && await punkte(m, '#mapsvg') === 0, await m.textContent('#eur'));
  await m.click('#jahre [data-j="2027"]'); await waitTotal(m, '15500');
  if (SHOTS) await m.screenshot({ path: path.join(SHOTS, 'thg-ganz.png'), fullPage: true });

  // Gemeinsames Ziel: am einen PC ändern, am anderen erscheint es. 15.500 von 250.000 kWh
  const fehl = async (p) => (await p.textContent('#fehl')).replace(/[^\dA-Za-zäöü ]/g, '');
  const wartFehl = (p, t) => p.waitForFunction((x) => document.getElementById('fehl').textContent.replace(/[^\dA-Za-zäöü ]/g, '').includes(x), t, { timeout: 40000 }).then(() => true, () => false);
  check('Ziel: was noch fehlt', /fehlen noch 234500 kWh.*157 Privatpersonen oder 47 halböffentliche oder 24 öffentliche/.test(await fehl(m)), await m.textContent('#fehl'));
  await m.click('#chips [data-f=oeff]');
  check('Ziel zählt immer alle Arten', /234500/.test(await fehl(m)) && await waitTotal(m, '0'));
  await m.click('#chips [data-f=alle]'); await waitTotal(m, '15500');
  await m.click('#zielBtn'); await m.fill('#zKwh', '0'); await m.click('#zOk');
  check('Ziel: 0 geht nicht', /über 0/.test(await m.textContent('#zErr')) && !gh.files.has(config.thg.ziel));
  await m.fill('#zKwh', '1.000.000'); await m.fill('#zOeff', '20000'); await sleep(600); await shot(m, 'thg-ziel-aendern.png'); await m.click('#zOk');
  check('Neues Ziel gilt', await wartFehl(m, '984500 kWh') && /657 Privatpersonen oder 197 halböffentliche oder 50 öffentliche/.test(await fehl(m)), await m.textContent('#fehl'));
  check('Neues Ziel am zweiten PC von selbst', await wartFehl(p2.m, '984500 kWh') && /1\D?000\D?000/.test(await p2.m.textContent('#goalZ')), await p2.m.textContent('#goalZ'));
  check('Rangliste: Platz 1 und 2', /^1Hotel Seeblick.*12\D?500 kWh2E-Autos Firma.*3\D?000 kWh/.test(await m.textContent('#top')), await m.textContent('#top'));

  // Bearbeiten und löschen
  const edit = (p, name) => p.locator('#tbl tr', { hasText: name }).locator('.edit').click();
  await edit(p2.m, 'Seeblick');
  check('Bearbeiten: Felder ausgefüllt', await p2.m.inputValue('#fKwh') === '12.500' && await p2.m.inputValue('#fOrt') === 'Villach' && await p2.m.isChecked('#fArt input[value=halb]'));
  await p2.m.fill('#fKwh', '13.000,5'); await p2.m.click('#fOk');
  check('Geändert', await waitTotal(p2.m, '16001'), await total(p2.m));
  await edit(p2.m, 'E-Autos'); check('Bearbeiten: Firma ist ausgewählt', await p2.m.isChecked('#fHalter input[value=firma]')); await sleep(1500); await shot(p2.m, 'thg-firma.png');
  await p2.m.click('#fDel');
  check('Löschen fragt nach', await p2.m.textContent('#fDel') === 'Wirklich löschen?' && await total(p2.m) === '16001');
  await shot(p2.m, 'thg-bearbeiten.png');
  await p2.m.click('#fDel');
  check('Gelöscht', await waitTotal(p2.m, '13001'), await total(p2.m));
  check('Auch am ersten PC', await waitTotal(m, '13001', 40000));

  // Ohne Internet: letzter Stand bleibt sichtbar, Speichern meldet den Fehler und behält die Eingabe
  offline = true;
  await m.reload(); await m.waitForSelector('#load.hide', { state: 'attached', timeout: 15000 });
  check('Ohne Internet gilt das letzte Ziel', /1\D?000\D?000/.test(await m.textContent('#goalZ')), await m.textContent('#goalZ'));
  check('Ohne Internet letzter Stand', await waitTotal(m, '13001') && /Angezeigt wird der Stand/.test(await m.textContent('#demoTxt')), await m.textContent('#demoTxt'));
  await m.click('#neu'); await m.fill('#fWer', 'Test <i>x</i>'); await m.fill('#fKwh', '100'); await m.check('#fJahr input[value="2026"]', { force: true }); await m.click('#fOk');
  check('Ohne Ort: Hinweis vor dem Speichern', /Ort eintragen/.test(await m.textContent('#fErr')));
  await m.click('#fOk'); await m.waitForFunction(() => /nicht|Internet/.test(document.getElementById('fErr').textContent) && !/Ort/.test(document.getElementById('fErr').textContent), null, { timeout: 15000 }).catch(() => {});
  await m.waitForSelector('#fErr:not([hidden])', { timeout: 15000 });
  check('Ohne Internet nicht gespeichert, Eingabe bleibt', await m.inputValue('#fKwh') === '100', await m.textContent('#fErr'));
  offline = false;
  await m.click('#fOk');
  check('Mit Internet klappt es dann', await waitTotal(m, '13101'));
  check('Eintrag ohne Ort ist erkennbar', /1 Eintrag fehlt.*kein Ort/.test(await m.textContent('#ohne')) && await m.locator('#tbl .fehlt').count() === 1, await m.textContent('#ohne'));
  await m.locator('.mapcard').scrollIntoViewIfNeeded(); await shot(m, 'thg-ohne-ort.png');
  check('Kein Backup bei anderen Nutzern', !fs.existsSync(bakAnna));
  check('Namen werden nie als HTML gelesen', /Test <i>x<\/i>/.test(await m.textContent('#tbl')) && /Test <i>x<\/i>/.test(await m.textContent('#top')));

  // Schätzung für einen geeichten Zähler: wächst täglich bis 31.12., der tatsächliche Wert bleibt fest
  const datum = (p, iso) => p.evaluate((t) => { // stellt nur die Uhr dieser Seite
    const D = window.EchteZeit = window.EchteZeit || Date, plus = new D(t).getTime() - D.now();
    window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + plus])); } };
    window.dispatchEvent(new Event('focus'));
  }, iso);
  const seh = m; // PC von anna
  await datum(seh, '2027-01-01T12:00:00'); await seh.click('#neu');
  await seh.fill('#fWer', 'Zähler Test'); await seh.check('#fArt input[value=halb]', { force: true }); await seh.fill('#fOrt', 'villach');
  await seh.check('#fJahr input[value="2027"]', { force: true }); await seh.check('#fSch input[value="1"]', { force: true }); await seh.fill('#fKwh', '36.500');
  check('Schätzung: Datum vorbelegt, Vorschau', await seh.inputValue('#fAb') === '2027-01-01' && /31\.12\.2027.*heute zählen 100 kWh/.test(await seh.textContent('#fCalc')), await seh.textContent('#fCalc'));
  await seh.fill('#fAb', '2026-05-01'); await seh.click('#fOk');
  check('Schätzung: Datum muss im Jahr liegen', /Datum im Jahr 2027/.test(await seh.textContent('#fErr')));
  await seh.fill('#fAb', '2027-01-01'); await sleep(600); await shot(seh, 'thg-schaetzung-eintragen.png'); await seh.click('#fOk');
  await seh.waitForFunction(() => !document.getElementById('dlg').open, null, { timeout: 15000 });
  await seh.click('#jahre [data-j="2027"]');
  check('Schätzung: 1. Jänner ein Tag', await waitTotal(seh, '100'), await total(seh));
  await datum(seh, '2027-07-01T12:00:00');
  check('Ziel rechnet mit der ganzen Schätzung', /963500 kWh.*Schätzungen/.test(await fehl(seh)), await seh.textContent('#fehl'));
  check('Schätzung: wächst von selbst weiter (1. Juli)', await waitTotal(seh, '18200') && /36\D?500 bis 31\.12\./.test(await seh.textContent('#tbl')) && await seh.isHidden('#offen'), await total(seh));
  await sleep(800); await shot(seh, 'thg-schaetzung-juli.png');
  if (SHOTS) await seh.locator('.list').screenshot({ path: path.join(SHOTS, 'thg-schaetzung-liste.png') });
  await edit(seh, 'Zähler Test');
  check('Schätzung bearbeiten: ganze Menge im Feld', await seh.inputValue('#fKwh') === '36.500' && await seh.isChecked('#fSch input[value="1"]'));
  await seh.click('#fNo');
  await datum(seh, '2028-01-05T12:00:00');
  check('Schätzung: nach Jahresende voll, Erinnerung', await waitTotal(seh, '36500') && /tatsächlichen Wert/.test(await seh.textContent('#offen')), await total(seh));
  await seh.locator('.list').scrollIntoViewIfNeeded(); await sleep(500); await shot(seh, 'thg-schaetzung-jahresende.png');
  await seh.click('#offen [data-id]'); await seh.fill('#fKwh', '34.120');
  check('Geänderter Wert gilt als tatsächlicher Wert', await seh.isChecked('#fSch input[value=""]') && await seh.isHidden('#fAbF'));
  await seh.click('#fOk');
  check('Tatsächlicher Wert übernommen, Erinnerung weg', await waitTotal(seh, '34120') && await seh.isHidden('#offen') && !/Schätzung/.test(await seh.textContent('#tbl')), await total(seh));
  await datum(seh, '2027-07-01T12:00:00'); await sleep(1500);
  check('Tatsächlicher Wert bleibt fest', await total(seh) === '34120', await total(seh));
  check('Backup hat den tatsächlichen Wert', await (async () => { for (let i = 0; i < 40; i++) { if (/Zähler Test;.*;2027;34120;.*;;\r/.test(aktuell())) return true; await sleep(1000); } return false; })());

  // Nur das THG-Portal darf an die Einträge
  await m.goto('app://transoil/index.html'); await sleep(500);
  const fremd = await m.evaluate(() => transoilDesktop.thg.load());
  check('Andere Seiten bekommen keine Einträge', fremd.ok === false, fremd.error);

  check('Keine Fehler in den Seiten', !errors.length, errors.join(' | ') || undefined);
  for (const a of [app, p2.app]) {
    await a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.destroy())).catch(() => {});
    await a.close().catch(() => {});
  }
  srv.close();
  for (const d of dirs) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* egal */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ABBRUCH', e); process.exit(1); });
