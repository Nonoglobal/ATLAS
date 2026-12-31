'use strict';
// Nur Windows (GitHub Actions): das echte Setup installieren und das Einspielen einer neuen Fassung am installierten Programm durchspielen.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const F = require('../lib/fassung');

const DIST = path.join(__dirname, '..', 'dist'), SETUP = path.join(DIST, fs.readdirSync(DIST).find((f) => /^TransOil-Terminal-Dev-Setup-.*\.exe$/.test(f)));
const NAME = 'TransOil Terminal Dev', DIR = path.join(process.env.APPDATA, NAME, 'terminal');
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let schlecht = 0;
const pruefe = (n, ok, info = '') => { console.log((ok ? 'OK      ' : 'FEHLER  ') + n + (ok ? '' : ' ' + info)); if (!ok) schlecht++; };
async function bis(fn, ms) { for (const e = Date.now() + ms; Date.now() < e; await warte(300)) { const r = fn(); if (r) return r; } return null; }
const ps = (c) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
/** Hauptfenster des Programms: Prozessnummer oder 0 */
const offen = () => Number(ps(`(Get-Process '${NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).Id`) || 0);
const laeuft = () => Number(ps(`@(Get-Process '${NAME}' -ErrorAction SilentlyContinue).Count`));
const zu = (pid) => ps(`(Get-Process -Id ${pid}).CloseMainWindow() | Out-Null`);

(async () => {
  execFileSync(SETUP, ['/S'], { stdio: 'inherit' });
  const app = await bis(() => [path.join(process.env.LOCALAPPDATA, 'Programs', 'transoil-terminal-dev', NAME + '.exe'), path.join(process.env.LOCALAPPDATA, 'Programs', NAME, NAME + '.exe')].find((f) => fs.existsSync(f)), 60e3);
  pruefe('Setup installiert', !!app); if (!app) process.exit(1);
  const auf = () => { const c = spawn(app, [], { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref(); };
  const lauf = async (neu, waehrend) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fassung-')), setup = path.join(tmp, path.basename(SETUP)); fs.copyFileSync(SETUP, setup);
    if (!offen()) auf();
    const pid = await bis(offen, 40e3); if (!pid) throw new Error('Das Programm geht nicht auf.');
    await warte(1500); const vor = fs.statSync(app).ctimeMs, t = Date.now();
    const ok = await F.einspielen({ dir: DIR, setup, app, version: '99.0.0', pid, neu });
    pruefe('Hilfsskript läuft', ok); await warte(2000);
    pruefe('Solange der Nutzer nicht schließt, bleibt das Programm offen', offen() === pid);
    zu(pid); if (waehrend) await waehrend();
    pruefe('Setup ist durchgelaufen', await bis(() => !fs.existsSync(path.join(DIR, F.LAEUFT)), 120e3) && fs.statSync(app).ctimeMs !== vor); console.log('        nach ' + Math.round((Date.now() - t) / 1000) + ' s');
    return pid;
  };
  const bleibtOffen = async (n, alt) => { const p = await bis(offen, 40e3); await warte(12e3); pruefe(n, p && p !== alt && offen() === p, p + ' ' + offen()); };

  if (process.env.HEUTE) { // Weg der Fassungen bis 1.0.19
    const R = require('../../desktop/lib/restart'); auf(); const pid = await bis(offen, 40e3), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'heute-')), setup = path.join(tmp, path.basename(SETUP)); fs.copyFileSync(SETUP, setup);
    const r = R.startUpdateRestart({ dir: tmp, setup, app, logo: null, version: '99.0.0', extraEnv: { TO_LOG: path.join(tmp, 'log.txt') } }), ok = await R.waitForFile(r.ready, 6000); console.log('HEUTE Ladefenster', ok); if (!ok) R.giveUp(r, setup); zu(pid);
    for (let i = 0; i < 30; i++) { await warte(2000); console.log('HEUTE', (i + 1) * 2, 's Fenster', offen(), 'Prozesse', laeuft()); }
    try { console.log(fs.readFileSync(path.join(tmp, 'log.txt'), 'utf8').slice(-1500)); } catch (e) { console.log('kein Protokoll'); }
  }
  await bleibtOffen('Neu starten: geht wieder auf und bleibt offen', await lauf(true));
  await lauf(false); await warte(8000);
  pruefe('Nur geschlossen: bleibt zu', laeuft() === 0);
  await bleibtOffen('Beim Einspielen wieder geöffnet: geht danach auf und bleibt offen', await lauf(false, async () => { await bis(() => !laeuft(), 15e3); await warte(700); auf(); }));
  ps(`Get-Process '${NAME}' -ErrorAction SilentlyContinue | Stop-Process -Force`);
  console.log(schlecht ? schlecht + ' Fehler' : 'Alles OK'); process.exit(schlecht ? 1 : 0);
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
