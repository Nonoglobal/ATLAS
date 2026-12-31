'use strict';
// Eine neue Fassung vom Terminal Dev selbst einspielen. Das Fenster schließt dafür nie von allein: Eingespielt wird, wenn der
// Nutzer das Programm zumacht oder ausdrücklich „neu starten“ wählt. Die Arbeit macht fassung.ps1, wenn das Programm beendet ist.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { compareVersions } = require('../gemeinsam/updater');

const LAEUFT = 'fassung-laeuft.json', OEFFNEN = 'fassung-oeffnen', LAENGSTENS = 3 * 60e3;
const weg = (f) => { try { fs.unlinkSync(f); } catch (e) { /* gibt es nicht */ } };

/**
 * Beim Programmstart: Wird gerade eingespielt? Dann darf die alte Fassung nicht aufgehen, sonst sperrt sie ihre eigenen Dateien
 * und das Setup schließt sie gleich wieder. Der Wunsch wird gemerkt, fassung.ps1 öffnet danach die neue.
 */
function geradeDran(dir, version, jetzt = Date.now()) {
  let l = null;
  try { l = JSON.parse(fs.readFileSync(path.join(dir, LAEUFT), 'utf8')); } catch (e) { return false; }
  if (!l || !(l.bis > jetzt) || l.bis > jetzt + LAENGSTENS || compareVersions(l.version, version) <= 0) { weg(path.join(dir, LAEUFT)); weg(path.join(dir, OEFFNEN)); return false; }
  oeffnen(dir); return true;
}
/** Nach dem Einspielen soll das Programm aufgehen */
const oeffnen = (dir) => fs.writeFileSync(path.join(dir, OEFFNEN), 'x');

/** Liegt die geladene Datei noch unverändert da? Zwischen Laden und Einspielen können Stunden liegen. */
function heil(f, sha256) {
  return new Promise((ja) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('error', () => ja(false)).on('end', () => ja(h.digest('hex') === sha256)); });
}

/**
 * @param {object} o  dir: Ordner für die Merker, setup, app: Programmdatei, version, pid: darauf wird gewartet, neu: danach wieder öffnen (mit Ladefenster)
 * @returns {Promise<boolean>}  false: Das Hilfsskript kam nicht, das Setup läuft jetzt direkt
 */
async function einspielen(o) {
  const ordner = path.dirname(o.setup), bereit = path.join(ordner, 'bereit.ok'), abbruch = path.join(ordner, 'abbruch.ok'), skript = path.join(ordner, 'fassung.ps1');
  weg(bereit); weg(abbruch); weg(path.join(o.dir, OEFFNEN));
  fs.writeFileSync(path.join(o.dir, LAEUFT), JSON.stringify({ version: o.version, bis: Date.now() + LAENGSTENS }));
  if (o.neu) oeffnen(o.dir);
  // mit BOM, damit Windows PowerShell 5.1 die Datei als UTF-8 liest
  fs.writeFileSync(skript, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fs.readFileSync(path.join(__dirname, 'fassung.ps1'))]));
  // Über „start“ läuft PowerShell weiter, wenn sich das Programm beendet (siehe desktop/lib/restart.js)
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const zeile = 'start "" /min "' + ps + '" ' + ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', skript].map((a) => '"' + a + '"').join(' ');
  const c = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', zeile], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    env: { ...process.env, TD_SETUP: o.setup, TD_APP: o.app, TD_PID: String(o.pid), TD_BEREIT: bereit, TD_ABBRUCH: abbruch, TD_LAEUFT: path.join(o.dir, LAEUFT), TD_OEFFNEN: path.join(o.dir, OEFFNEN), TD_VERSION: o.version, TD_FENSTER: o.neu ? '1' : '' } });
  c.on('error', () => {}); c.unref();
  for (const ende = Date.now() + (o.warten || 8000); Date.now() < ende;) { if (fs.existsSync(bereit)) return true; await new Promise((r) => setTimeout(r, 100)); }
  fs.writeFileSync(abbruch, 'x'); weg(path.join(o.dir, LAEUFT));
  const s = spawn(o.setup, ['--updated', '/S', ...(o.neu ? ['--force-run'] : [])], { detached: true, stdio: 'ignore' }); s.on('error', () => {}); s.unref();
  return false;
}

module.exports = { geradeDran, oeffnen, heil, einspielen, LAEUFT, OEFFNEN };
