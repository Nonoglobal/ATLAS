const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const src = path.join(__dirname, '..', 'lib', 'update-neustart.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (const variant of ['sync', 'detached', 'detached-nohidden']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbg-'));
    const script = path.join(dir, 's.ps1');
    fs.writeFileSync(script, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fs.readFileSync(src)]));
    fs.writeFileSync(path.join(dir, 'setup.js'), 'setTimeout(()=>{}, 2000)');
    fs.writeFileSync(path.join(dir, 'app.js'), 'require("fs").writeFileSync(' + JSON.stringify(path.join(dir, 'app.ok')) + ', "ok")');
    const env = { ...process.env, TO_SETUP: process.execPath, TO_APP: process.execPath, TO_READY: path.join(dir, 'ready.ok'), TO_LOG: path.join(dir, 'log.txt'), TO_VERSION: '9.9.9',
      TO_SETUP_ARGS: '"' + path.join(dir, 'setup.js') + '"', TO_APP_ARGS: '"' + path.join(dir, 'app.js') + '"' };
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'].concat(variant === 'detached-nohidden' ? [] : ['-WindowStyle', 'Hidden']).concat(['-File', script]);
    console.log('==== ' + variant);
    if (variant === 'sync') {
      const r = spawnSync(ps, args, { env, encoding: 'utf8', timeout: 60000 });
      console.log('status', r.status, 'error', r.error && r.error.message);
      console.log('stdout', r.stdout); console.log('stderr', r.stderr);
    } else {
      const out = fs.openSync(path.join(dir, 'out.txt'), 'w');
      const c = spawn(ps, args, { env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
      c.on('error', (e) => console.log('spawn error', e.message));
      c.on('exit', (code) => console.log('exit', code));
      await sleep(20000);
      try { console.log('out:', fs.readFileSync(path.join(dir, 'out.txt'), 'utf8')); } catch (e) {}
    }
    console.log('files', fs.readdirSync(dir));
    try { console.log('log:', fs.readFileSync(path.join(dir, 'log.txt'), 'utf8')); } catch (e) { console.log('no log'); }
  }
})();
