'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeGithub, git, HAUPT } = require('./fake-github');
const { Quelle, titel } = require('../lib/quelle');
const U = require('../lib/uebertragen');

const karte = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'karte.json'), 'utf8'));
const lies = (p) => fs.readFileSync(path.join(HAUPT, p), 'utf8').replace(/\r\n/g, '\n');
const jetzt = () => Object.fromEntries(git('ls-files', '-mo', '--exclude-standard').trim().split('\n').filter((p) => /\.(js|json|html|css|ps1|yml|md)$/.test(p) && fs.existsSync(path.join(HAUPT, p))).map((p) => [p, lies(p)]));

async function neu(o) {
  const g = await fakeGithub({ extra: jetzt(), ...o }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-'));
  const q = new Quelle({ fetch, owner: 'Nonoglobal', repo: 'ATLAS', branch: 'main', apiBase: g.url, rawBase: g.url + '/raw', dir, token: () => g.token });
  return { g, q, ende: () => { g.zu(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const blase = (s, id) => s.blasen.find((b) => b.id === id);

test('Stand laden: Blasen, Verlauf, laufende Arbeiten und Versionen', async () => {
  const { g, q, ende } = await neu();
  g.pull('Schnellere Ortssuche', 'claude/ort', { 'ort.js': lies('ort.js') + '\n// neu\n', 'neu-seite.html': '<title>Neue Seite</title>' });
  const s = await q.laden(karte);
  assert.ok(s.blasen.length > 55);
  assert.ok(s.verlauf.length > 5);
  assert.match(s.version, /^2\.2\.\d+$/);
  assert.deepStrictEqual(s.arbeiten.map((a) => [a.titel, a.geaendert, a.frisch.map((f) => f.name)]), [['Schnellere Ortssuche', ['dispo-ort'], ['Neue Seite']]]);
  const vorher = g.anfragen.length;
  await q.laden(karte);
  assert.ok(g.anfragen.length - vorher < 8, 'Zweites Laden braucht nur wenige Abfragen');
  ende();
});

test('Kleine Änderung: Zweig, Pull Request, erst nach grüner Prüfung freigeben', async () => {
  const { g, q, ende } = await neu();
  const s = await q.laden(karte), st = blase(s, 'start-kacheln').stellen[0], alt = st.text, geaendert = alt.replace('Kalkulatoren</p>', 'Rechner</p>');
  assert.notStrictEqual(alt, geaendert);
  await assert.rejects(U.uebertragen(q, [{ datei: st.datei, alt, neu: geaendert }], { titel: ' ' }), /dazuschreiben/);
  const r = await U.uebertragen(q, [{ datei: st.datei, alt, neu: geaendert }], { titel: 'Überschrift „Rechner“.', zeigen: true });
  assert.match(r.zweig, /^dev\/ueberschrift-rechner-/);
  assert.strictEqual(g.dateiVon(r.sha, 'index.html'), lies('index.html').replace('Kalkulatoren</p>', 'Rechner</p>'), 'nur diese Stelle, Prüfsummen passen');
  const news = JSON.parse(g.dateiVon(r.sha, 'desktop/aenderungen.json')), davor = JSON.parse(lies('desktop/aenderungen.json'));
  assert.strictEqual(news.length, davor.length + 1); assert.strictEqual(news.at(-1).titel, 'Überschrift „Rechner“');
  await assert.rejects(U.freigeben(q, r.pr), /noch nicht fertig/);
  g.laeufe.find((l) => l.head_sha === r.sha).status = 'completed'; g.laeufe.find((l) => l.head_sha === r.sha).conclusion = 'failure';
  await assert.rejects(U.freigeben(q, r.pr), /fehlgeschlagen/);
  g.laeufe.find((l) => l.head_sha === r.sha).conclusion = 'success';
  await U.freigeben(q, r.pr);
  const n = await q.laden(karte);
  assert.match(blase(n, 'start-kacheln').stellen[0].text, /Rechner<\/p>/);
  assert.ok(n.verlauf[0].geaendert.includes('start-kacheln')); assert.ok(n.baut);
  assert.ok(!Object.keys(g.refs).some((k) => k.startsWith('dev/')), 'Zweig ist weg');
  const d = await q.unterschied('start-kacheln', n.verlauf[0].vor, n.verlauf[0].sha, karte);
  assert.strictEqual(d.length, 1);
  ende();
});

test('Skript in einer Seite ändern: Prüfsumme wird mitgezogen, Tippfehler halten auf', async () => {
  const { g, q, ende } = await neu();
  const st = blase(await q.laden(karte), 'diesel-eingabe').stellen.find((x) => /function render/.test(x.text));
  await assert.rejects(U.uebertragen(q, [{ datei: st.datei, alt: st.text, neu: st.text.replace('function render(){', 'function render({') }], { titel: 'Kaputt' }), /Tippfehler in dieselkalkulation\.html, Zeile \d+/);
  const r = await U.uebertragen(q, [{ datei: st.datei, alt: st.text, neu: st.text + '\n// Test' }], { titel: 'Kommentar' });
  const html = g.dateiVon(r.sha, st.datei);
  assert.strictEqual(U.pruefsummen(html), html); assert.notStrictEqual(/sha256-[^']+/.exec(html)[0], /sha256-[^']+/.exec(lies(st.datei))[0]);
  assert.strictEqual(g.pulls.length, 1, 'Der Tippfehler hat nichts angelegt');
  await U.verwerfen(q, r.pr); assert.strictEqual(g.pulls[0].state, 'closed');
  ende();
});

test('Stelle wurde inzwischen woanders geändert: nichts überschreiben', async () => {
  const { g, q, ende } = await neu();
  const st = blase(await q.laden(karte), 'dispo-ort').stellen[0];
  g.refs.main = g.neuerCommit(g.refs.main, { 'ort.js': '// anders\n' + lies('ort.js').replace('function', 'function ') }, 'Anderes');
  await assert.rejects(U.uebertragen(q, [{ datei: st.datei, alt: st.text, neu: st.text + '\n//x' }], { titel: 'Test Test' }), (e) => e.code === 'veraltet');
  assert.throws(() => U.einsetzen('a b a', [{ alt: 'a', neu: 'c' }], 'x'), /mehrfach/);
  await assert.rejects(U.uebertragen(q, [{ datei: '.github/workflows/desktop-windows.yml', alt: 'a', neu: 'b' }], { titel: 'Test Test' }), /nur ansehen/);
  ende();
});

test('Alle Seiten: Prüfsummen neu rechnen ändert nichts am jetzigen Stand', () => {
  for (const f of fs.readdirSync(HAUPT).filter((x) => x.endsWith('.html'))) { const t = lies(f); assert.strictEqual(U.pruefsummen(t), t, f); assert.doesNotThrow(() => U.syntax(f, t), f); }
  assert.deepStrictEqual(titel('Merge pull request #52 from a/b\n\nNeuer Titel'), { titel: 'Neuer Titel', pr: 52 });
});

test('Eigene Dateien hochladen: zuordnen, prüfen, Bilder mitnehmen', async () => {
  const { g, q, ende } = await neu(), H = require('../lib/hochladen'), b64 = (t) => Buffer.from(t).toString('base64');
  assert.deepStrictEqual(H.zuordnen('ort (1).js', ['ort.js', 'x/a.js']), { pfad: 'ort.js', neu: false, mehrere: null });
  assert.strictEqual(H.zuordnen('INDEX - Kopie.html', ['index.html']).pfad, 'index.html');
  assert.strictEqual(H.zuordnen('ATLAS/desktop/package.json', ['desktop/package.json', 'package.json']).pfad, 'desktop/package.json');
  assert.deepStrictEqual(H.zuordnen('a.js', ['x/a.js', 'y/a.js']).mehrere, ['x/a.js', 'y/a.js']);
  assert.deepStrictEqual(H.zuordnen('../../böse.png', []), { pfad: 'bilder/böse.png', neu: true, mehrere: null });

  const alt = lies('ort.js'), bild = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 254, 13]);
  const plan = async (...d) => H.fuerAnzeige(await H.ansehen(q, d.map(([name, t]) => ({ name, daten: b64(t) }))));
  let p = await plan(['ort.js', '\ufeff' + alt.replace(/\n/g, '\r\n')]);
  assert.ok(p.liste[0].gleich && !p.bereit, 'nur Windows-Zeilenenden sind keine Änderung');
  p = await plan(['ort.js', alt + '\n// neu\n'], ['neu.png', bild]);
  assert.ok(p.bereit); assert.strictEqual(p.art, 'klein'); assert.strictEqual(p.liste[0].plus, 2); assert.strictEqual(p.liste[0].minus, 0); assert.ok(!('text' in p.liste[0]) && !('blob' in p.liste[1]));
  assert.strictEqual((await plan(['config.js', lies('desktop/config.js') + '\n// x\n'])).art, 'gross');
  assert.ok((await plan(['ort.js', alt.split('\n').slice(0, 5).join('\n')])).liste[0].fehler || (await plan(['ort.js', '// leer\n'])).liste[0].viel, 'alte oder abgeschnittene Fassung fällt auf');
  for (const [name, t, re] of [['TransOil-Setup.exe', 'MZ', /Fertige Programme/], ['ort.js', 'const = 1;', /Tippfehler/], ['publish.js', 'x()', /steuert den Bau/], ['notiz.xyz', 'x', /Dateiart/], ['ort.js', Buffer.from([0xfc, 0x31]), /UTF-8/]]) { const r = await plan([name, t]); assert.match(r.liste[0].fehler, re); assert.ok(!r.bereit); }

  const r = await H.hochladen(q, [{ name: 'ort.js', daten: b64(alt + '\n// neu\n') }, { name: 'neu.png', daten: bild.toString('base64') }], { titel: 'Ortssuche mit Bild' });
  assert.match(r.zweig, /^dev\/ortssuche-mit-bild-/);
  assert.strictEqual(g.dateiVon(r.sha, 'ort.js'), alt + '\n// neu\n');
  assert.ok(Buffer.from(g.dateiVon(r.sha, 'bilder/neu.png')).equals(bild), 'Bild kommt unverändert an');
  await assert.rejects(H.hochladen(q, [{ name: 'ort.js', daten: b64(alt) }], { titel: 'Ohne Änderung' }), /nichts geändert/);
  ende();
});
