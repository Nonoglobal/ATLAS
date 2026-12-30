'use strict';
// Beim Bauen: schreibt bau.json (Programmstand, kommt ins Programm) und paket/TransOil-Seiten-<Version>-<Programmstand>.gz,
// mit dem dieselben Seiten ohne Neustart auf PCs mit gleichem Programmstand kommen können. Aufruf nach „npm run web“ bzw. copy-web.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { programmstand, packen } = require('../lib/seiten');

const ROOT = path.join(__dirname, '..'), lies = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
let titel = '';
try { const z = execFileSync('git', ['log', '-1', '--format=%B'], { cwd: ROOT, encoding: 'utf8' }).split('\n').map((x) => x.trim()).filter(Boolean); titel = (/^Merge /.test(z[0]) ? z[1] : z[0]) || ''; } catch (e) { /* ohne Titel */ }
const version = lies('package.json').version, programm = programmstand(ROOT);
fs.writeFileSync(path.join(ROOT, 'bau.json'), JSON.stringify({ programm }));
const b = packen({ web: path.join(ROOT, 'web'), version, programm, titel, aenderungen: lies('aenderungen.json') });
fs.rmSync(path.join(ROOT, 'paket'), { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, 'paket'));
fs.writeFileSync(path.join(ROOT, 'paket', 'TransOil-Seiten-' + version + '-' + programm + '.gz'), b);
console.log('Seiten-Paket ' + version + ', Programmstand ' + programm + ', ' + (b.length / 1048576).toFixed(1) + ' MB');
