'use strict';
// Kopiert die Webseite (Hauptordner des Repos) in desktop/web, damit sie ins Programm gepackt wird.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const out = path.resolve(__dirname, '..', 'web');
const SKIP = new Set(['desktop', 'terminal', 'node_modules', '.git', '.github']);
const EXT = new Set(['.html', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.webp', '.css', '.js', '.woff2', '.txt']);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

let n = 0;
function copyDir(src, dst, top) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (top && SKIP.has(e.name)) continue;
    if (e.name.startsWith('.')) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyDir(s, d, false);
    } else if (EXT.has(path.extname(e.name).toLowerCase())) {
      fs.copyFileSync(s, d);
      n++;
    }
  }
}
copyDir(root, out, true);
if (!fs.existsSync(path.join(out, 'index.html'))) throw new Error('index.html nicht gefunden in ' + root);
console.log('Webseite kopiert: ' + n + ' Dateien -> ' + out);
