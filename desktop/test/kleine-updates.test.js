'use strict';
// Kleine Updates ohne Neustart (lib/seiten.js) und die Warteliste zum Veröffentlichen (lib/freigabe.js)
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Updater } = require('../lib/updater');
const { Seiten, programmstand, packen } = require('../lib/seiten');
const F = require('../lib/freigabe');
const { privateKeyFrom, publicKeyOf, sign, SEITEN } = require('../lib/signing');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const P = 'aaaaaaaaaaaa', ANDERES = 'bbbbbbbbbbbb';

async function lager() {
  const priv = await privateKeyFrom('test-unterschrift-geheimnis-0123456789'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-seiten-')), web = path.join(dir, 'web');
  fs.mkdirSync(path.join(web, 'bilder'), { recursive: true });
  const seite = (t) => { fs.writeFileSync(path.join(web, 'index.html'), t); fs.writeFileSync(path.join(web, 'bilder', 'a.jpg'), Buffer.from([255, 0, 254])); fs.writeFileSync(path.join(web, 'kalk.js'), 'module.exports = { WERT: ' + JSON.stringify(t) + ' };'); };
  const dateien = new Map(), rel = { tag_name: 'desktop-update', assets: [] };
  const add = (name, buf) => { const id = dateien.size + 1; dateien.set(id, buf); rel.assets.push({ id, name, size: buf.length, created_at: '2026-01-01', state: 'uploaded' }); };
  const umbenennen = async (id, name) => { rel.assets.find((a) => a.id === id).name = name; };
  const bauen = (version, programm = P, o = {}) => {
    seite('Seite ' + version);
    const b = packen({ web, version, programm, titel: 'Titel ' + version, aenderungen: [{ nr: 1 }] }), exe = Buffer.from('MZ' + version), n = 'TransOil-Seiten-' + version + '-' + (o.name || programm) + '.gz';
    add(n, b); add(n + '.wartet', Buffer.from(JSON.stringify(sign(o.key || priv, { version: o.sigVersion || version, size: b.length, sha256: sha(b) }, o.art || SEITEN))));
    add('TransOil-Setup-' + version + '.exe', exe); add('TransOil-Setup-' + version + '.exe' + (o.frei ? '.sig' : '.wartet'), Buffer.from(JSON.stringify(sign(priv, { version, size: exe.length, sha256: sha(exe) }))));
  };
  const fetch = async (url) => (/releases\?/.test(url) ? { ok: true, status: 200, json: async () => [rel] } : new Response(dateien.get(Number(/(\d+)$/.exec(url)[1]))));
  const updater = new Updater({ owner: 'o', repo: 'r', token: 't', publicKey: publicKeyOf(priv), channels: ['desktop-update'], current: '2.2.100', fetch, dir });
  const rufe = [], pc = (o = {}) => new Seiten({ dir: path.join(dir, 'pc'), web, version: '2.2.100', programm: P, publicKey: publicKeyOf(priv), updater, neu: (x) => rufe.push(x), ...o });
  const liste = () => F.versionen([rel], 'desktop-update');
  return { bauen, rel, updater, pc, rufe, liste, umbenennen, seite, ende: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('Kleines Update: erst nach dem Veröffentlichen, bleibt nach dem Neustart, lässt sich zurücknehmen', async () => {
  const l = await lager(); l.bauen('2.2.100', P, { frei: true }); l.bauen('2.2.101'); l.seite('eingebaut');
  let s = l.pc();
  assert.strictEqual(await s.abgleichen([l.rel]), '2.2.100'); assert.strictEqual(s.lesen('index.html'), null);
  await F.veroeffentlichen(l.liste(), '2.2.101', true, l.umbenennen);
  assert.strictEqual(await s.abgleichen([l.rel]), '2.2.101');
  assert.strictEqual(s.lesen('index.html').toString(), 'Seite 2.2.101'); assert.deepStrictEqual([...s.lesen('bilder/a.jpg')], [255, 0, 254]);
  assert.strictEqual(s.modul('kalk.js').WERT, 'Seite 2.2.101'); assert.deepStrictEqual(l.rufe.map((r) => [r.version, r.titel, r.zurueck]), [['2.2.101', 'Titel 2.2.101', false]]);
  l.updater.current = s.stand; assert.strictEqual((await l.updater.check([l.rel])).latest, null, 'kein zusätzliches großes Update');
  s = l.pc(); assert.strictEqual(s.stand, '2.2.101', 'nach dem Neustart noch da');
  assert.strictEqual(l.pc({ version: '2.2.102' }).stand, '2.2.102', 'neueres Programm bringt eigene Seiten mit');
  l.bauen('2.2.102'); await F.veroeffentlichen(l.liste(), '2.2.102', true, l.umbenennen); s = l.pc(); await s.abgleichen([l.rel]); assert.strictEqual(s.stand, '2.2.102');
  await F.zuruecknehmen(l.liste(), '2.2.102', l.umbenennen); await F.veroeffentlichen(l.liste(), '2.2.101', true, l.umbenennen);
  await s.abgleichen([l.rel]); assert.strictEqual(s.stand, '2.2.101'); assert.strictEqual(l.rufe.at(-1).zurueck, true);
  await F.zuruecknehmen(l.liste(), '2.2.101', l.umbenennen); await s.abgleichen([l.rel]);
  assert.strictEqual(s.stand, '2.2.100'); assert.strictEqual(s.lesen('index.html'), null);
  l.ende();
});

test('Änderungen am Windows-Programm gehen nur als normales Update', async () => {
  const l = await lager(); l.bauen('2.2.100', P, { frei: true }); l.bauen('2.2.101', ANDERES);
  assert.strictEqual(F.gehtKlein(l.liste()[0], l.liste()), false);
  await assert.rejects(F.veroeffentlichen(l.liste(), '2.2.101', true, l.umbenennen), /nur als normales Update/);
  assert.strictEqual((await l.updater.check([l.rel])).latest, null, 'wartet');
  await F.veroeffentlichen(l.liste(), '2.2.101', false, l.umbenennen);
  assert.strictEqual((await l.updater.check([l.rel])).latest.version, '2.2.101');
  // PC mit altem Programmstand bekommt bei einem späteren kleinen Update das Setup, der andere nur die Seiten
  l.bauen('2.2.102', ANDERES); await F.veroeffentlichen(l.liste(), '2.2.102', true, l.umbenennen);
  const alt = l.pc(); assert.strictEqual(await alt.abgleichen([l.rel]), '2.2.100');
  const neu = l.pc({ version: '2.2.101', programm: ANDERES }); assert.strictEqual(await neu.abgleichen([l.rel]), '2.2.102');
  l.ende();
});

test('Gefälschte oder vertauschte Pakete werden nicht benutzt', async () => {
  const fremd = await privateKeyFrom('fremder-schluessel-fremder-schluessel');
  for (const o of [{ key: fremd }, { sigVersion: '2.2.99' }, { art: 'transoil-update-v1' }, { name: P, programm: ANDERES }]) {
    const l = await lager(); l.bauen('2.2.100', P, { frei: true }); l.bauen('2.2.101', o.programm || P, o);
    for (const a of l.rel.assets) a.name = a.name.replace('.wartet', '.sig');
    const s = l.pc(); await s.abgleichen([l.rel]); assert.strictEqual(s.stand, '2.2.100', JSON.stringify(o)); assert.strictEqual(l.rufe.length, 0);
    l.ende();
  }
});

test('Programmstand hängt nicht von Seiten, Version oder Zeilenenden ab', () => {
  const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transoil-stand-'));
  for (const f of ['config.js', 'main.js', 'preload.js', 'steuerung.json', 'package.json', 'lib', 'ui']) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  const a = programmstand(dir), schreib = (f, fn) => fs.writeFileSync(path.join(dir, f), fn(fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.match(a, /^[0-9a-f]{12}$/);
  schreib('package.json', (t) => t.replace(/"version": "[^"]+"/, '"version": "9.9.9"')); schreib('main.js', (t) => t.replace(/\r?\n/g, '\r\n'));
  assert.strictEqual(programmstand(dir), a);
  schreib('lib/hello.js', (t) => t + '//x'); assert.notStrictEqual(programmstand(dir), a);
  fs.rmSync(dir, { recursive: true, force: true });
});
