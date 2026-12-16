const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const src = path.join(__dirname, '..', 'lib', 'update-neustart.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.argv[2] === 'launch') {
  // Kindprozess: startet PowerShell und beendet sich sofort (wie TransOil)
  const o = JSON.parse(process.argv[3]);
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', o.script];
  let c;
  if (o.variant === 'nodetach') c = spawn(ps, args, { env: o.env, detached: false, stdio: 'ignore', windowsHide: true });
  else if (o.variant === 'cmdstart') c = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'start "" /min "' + ps + '" ' + args.map((a) => '"' + a + '"').join(' ')], { env: o.env, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  else c = spawn(ps, args, { env: o.env, detached: true, stdio: 'ignore', windowsHide: true });
  c.on('error', (e) => fs.writeFileSync(o.err, e.message));
  c.unref();
  setTimeout(() => process.exit(0), 300);
} else (async () => {
  for (const variant of ['nodetach', 'cmdstart', 'detached']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbg-'));
    const script = path.join(dir, 's.ps1');
    fs.writeFileSync(script, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fs.readFileSync(src)]));
    fs.writeFileSync(path.join(dir, 'setup.js'), 'setTimeout(()=>{}, 2000)');
    fs.writeFileSync(path.join(dir, 'app.js'), 'require("fs").writeFileSync(' + JSON.stringify(path.join(dir, 'app.ok')) + ', "ok")');
    const env = { ...process.env, TO_SETUP: process.execPath, TO_APP: process.execPath, TO_READY: path.join(dir, 'ready.ok'), TO_LOG: path.join(dir, 'log.txt'), TO_VERSION: '9.9.9',
      TO_SETUP_ARGS: '"' + path.join(dir, 'setup.js') + '"', TO_APP_ARGS: '"' + path.join(dir, 'app.js') + '"' };
    console.log('==== ' + variant);
    const l = spawn(process.execPath, [__filename, 'launch', JSON.stringify({ variant, script, env, err: path.join(dir, 'err.txt') })], { stdio: 'inherit' });
    await new Promise((r) => l.on('exit', r));
    await sleep(15000);
    console.log('files', fs.readdirSync(dir));
    try { console.log('log:', fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').split('\n').filter((x) => /PS>|Error|error|Fehler|Exception/.test(x)).join('\n')); } catch (e) { console.log('no log'); }
  }
})();
