'use strict';
// Vor dem Start und vor dem Bauen: Oberfläche bündeln (fertig/) und die Teile holen, die das Hauptprogramm auch benutzt (gemeinsam/).
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..'), HAUPT = path.join(ROOT, '..');
const neu = (d) => { fs.rmSync(path.join(ROOT, d), { recursive: true, force: true }); fs.mkdirSync(path.join(ROOT, d), { recursive: true }); };

neu('gemeinsam');
// Unterschrift und Aufbau der Befehle dürfen sich nie unterscheiden, darum dieselben Dateien wie im Hauptprogramm
for (const f of ['steuerung.js', 'keys.js', 'vault.js', 'updater.js', 'signing.js', 'seiten.js', 'freigabe.js', 'restart.js', 'update-neustart.ps1']) fs.copyFileSync(path.join(HAUPT, 'desktop', 'lib', f), path.join(ROOT, 'gemeinsam', f));

neu('fertig');
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'ui', 'app.js')], bundle: true, minify: true, format: 'iife', target: 'chrome140', outfile: path.join(ROOT, 'fertig', 'app.js'), legalComments: 'none' });
fs.copyFileSync(path.join(ROOT, 'karte.json'), path.join(ROOT, 'fertig', 'karte.json'));
for (const f of ['index.html', 'app.css']) fs.copyFileSync(path.join(ROOT, 'ui', f), path.join(ROOT, 'fertig', f));
for (const f of ['InterTight-500.woff2', 'InterTight-600.woff2', 'InterTight-700.woff2', 'JetBrainsMono-400.woff2', 'JetBrainsMono-500.woff2', 'JetBrainsMono-700.woff2', 'OFL-InterTight.txt', 'OFL-JetBrainsMono.txt']) fs.copyFileSync(path.join(HAUPT, 'schrift', f), path.join(ROOT, 'fertig', f));
console.log('Oberfläche gebaut.');
