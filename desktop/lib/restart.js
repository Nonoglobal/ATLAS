'use strict';
// Update installieren und TransOil danach neu starten (Windows). Ein kleines PowerShell-Fenster zeigt
// währenddessen eine Ladeanimation. Klappt das nicht, startet der Installer direkt (--force-run).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function powershellPath() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * @param {object} o
 * @param {string} o.dir      Arbeitsordner (Temp)
 * @param {string} o.setup    Setup-Datei
 * @param {string} o.app      TransOil.exe
 * @param {Buffer} [o.logo]   Logo (PNG) für das Ladefenster
 * @param {string} [o.version]
 * @param {object} [o.extraEnv]  nur für Tests
 * @returns {{ready: string|null}}  Datei, die erscheint, sobald das Ladefenster sichtbar ist
 */
function startUpdateRestart(o) {
  fs.mkdirSync(o.dir, { recursive: true });
  const ready = path.join(o.dir, 'ladefenster.ok');
  const abort = path.join(o.dir, 'abbruch.ok');
  for (const f of [ready, abort]) { try { fs.unlinkSync(f); } catch (e) { /* egal */ } }
  try {
    const script = path.join(o.dir, 'update-neustart.ps1');
    // mit BOM, damit Windows PowerShell 5.1 die Datei als UTF-8 liest
    fs.writeFileSync(script, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fs.readFileSync(path.join(__dirname, 'update-neustart.ps1'))]));
    let logo = '';
    if (o.logo) { logo = path.join(o.dir, 'logo.png'); fs.writeFileSync(logo, o.logo); }
    // Über „start“ bekommt PowerShell eine eigene (versteckte) Konsole und läuft weiter, wenn TransOil sich beendet.
    // Direkt mit detached gestartet beendet sich Windows PowerShell sofort, ohne das Skript auszuführen.
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script];
    const line = 'start "" /min "' + powershellPath() + '" ' + args.map((a) => '"' + a + '"').join(' ');
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], {
      detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
      env: { ...process.env, TO_SETUP: o.setup, TO_APP: o.app, TO_LOGO: logo, TO_READY: ready, TO_ABORT: abort, TO_VERSION: o.version || '', ...(o.extraEnv || {}) },
    });
    child.on('error', () => fallback(o.setup));
    child.unref();
    return { ready, abort };
  } catch (e) {
    fallback(o.setup);
    return { ready: null, abort: null };
  }
}

/** Ladefenster kam nicht: Hilfsskript abbrechen und den Installer direkt starten */
function giveUp(r, setup) {
  if (r && r.abort) { try { fs.writeFileSync(r.abort, 'x'); } catch (e) { /* egal */ } }
  fallback(setup);
}

let fellBack = false;
function fallback(setup) {
  if (fellBack) return;
  fellBack = true;
  const c = spawn(setup, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
  c.on('error', () => {});
  c.unref();
}

/** wartet, bis die Datei da ist (höchstens ms) */
function waitForFile(file, ms) {
  return new Promise((resolve) => {
    if (!file) return resolve(false);
    const end = Date.now() + ms;
    const tick = () => {
      if (fs.existsSync(file)) return resolve(true);
      if (Date.now() > end) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

module.exports = { startUpdateRestart, waitForFile, giveUp };
