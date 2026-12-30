'use strict';
// Seiten im Hauptordner: Der Browser führt ein eingebautes Skript nur aus, wenn seine Prüfsumme oben in der Seite steht.
// Passt sie nach einer Änderung nicht mehr, bliebe die Seite ohne Funktion. Das fällt hier auf, bevor es auf die PCs kommt.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const seiten = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
for (const f of seiten) {
  test(f + ': Skripte gültig, Prüfsumme passt', () => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
    const csp = (/Content-Security-Policy" content="([^"]*)"/.exec(html) || [])[1] || '';
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      assert.doesNotThrow(() => new vm.Script(m[1], { filename: f }));
      if (csp) assert.ok(csp.includes("'sha256-" + crypto.createHash('sha256').update(m[1], 'utf8').digest('base64') + "'"), 'Prüfsumme in ' + f + ' passt nicht zum Skript');
    }
  });
}
for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.js'))) {
  test(f + ': Skript gültig', () => { assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'), { filename: f })); });
}
