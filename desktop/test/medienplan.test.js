'use strict';
// Medienplan: Rechnen, Excel bauen und wieder einlesen. Alle Namen und Preise sind erfunden.
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const M = require('../../medienplan-excel.js');

const plan = () => ({ v: 1, titel: 'Test <Plan> & "Co"', hinweis: 'Regel: eine Woche Pause · Test', jahr: 2027, von: 1, bis: 9, wa: 5, ust: 20,
  typen: [{ id: 't1', name: 'Online', farbe: '70AD47' }, { id: 't2', name: 'Zeitung', farbe: 'FFC000' }],
  gruppen: [{ id: 'g1', name: 'Zeitung Nord', typ: 't2', online: false }, { id: 'g2', name: 'Portal', typ: 't1', online: true }, { id: 'g3', name: 'Zeitung Süd', typ: 't2', online: false }],
  eintraege: [{ id: 'a', gruppe: 'g1', medium: 'Blatt A', kw: 3, format: '1/4 Seite', menge: 2, preis: 100.55 }, { id: 'b', gruppe: 'g1', medium: 'Blatt B', kw: null, format: '', menge: 1, preis: 50 },
    { id: 'c', gruppe: 'g2', medium: 'Artikel', kw: 5, format: 'PR', menge: 1, preis: 200 }, { id: 'd', gruppe: 'g3', medium: 'Blatt C', kw: 6, format: '', menge: 1, preis: null }] });
/** Inhalt des ZIPs (ungepackt gespeichert) */
function inhalt(b) {
  const d = Buffer.from(b), out = {}; let i = 0;
  while (d.readUInt32LE(i) === 0x04034b50) { const g = d.readUInt32LE(i + 18), n = d.readUInt16LE(i + 26); out[d.toString('utf8', i + 30, i + 30 + n)] = d.toString('utf8', i + 30 + n, i + 30 + n + g); i += 30 + n + g; }
  return out;
}
/** Gepackt wie von Excel selbst */
function packen(dateien) {
  const l = [], z = []; let o = 0;
  for (const [n, t] of Object.entries(dateien)) {
    const roh = Buffer.from(t), p = zlib.deflateRawSync(roh), k = Buffer.alloc(30), v = Buffer.alloc(46), name = Buffer.from(n);
    k.writeUInt32LE(0x04034b50, 0); k.writeUInt16LE(8, 8); k.writeUInt32LE(p.length, 18); k.writeUInt32LE(roh.length, 22); k.writeUInt16LE(name.length, 26);
    v.writeUInt32LE(0x02014b50, 0); v.writeUInt16LE(8, 10); v.writeUInt32LE(p.length, 20); v.writeUInt32LE(roh.length, 24); v.writeUInt16LE(name.length, 28); v.writeUInt32LE(o, 42);
    l.push(k, name, p); z.push(v, name); o += 30 + name.length + p.length;
  }
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(z.length / 2, 10); e.writeUInt32LE(o, 16);
  return new Uint8Array(Buffer.concat([...l, ...z, e]));
}
const ohneIds = (p) => JSON.stringify(p, (k, v) => (['id', 'typ', 'gruppe'].includes(k) ? undefined : v));

test('Summen: Werbeabgabe nur auf Print, offene Preise zählen nicht', () => {
  const p = plan(), r = M.rechne(p);
  assert.strictEqual(r.netto, 451.1);
  assert.strictEqual(M.brutto(p, p.eintraege[0]), 253.39);
  assert.strictEqual(M.brutto(p, p.eintraege[2]), 240);
  assert.strictEqual(r.brutto, 556.39);
  assert.deepStrictEqual([r.schaltungen, r.offen, r.ohneKw, r.wochen, r.doppelt, r.ohnePause], [5, 1, 1, 3, [], [6]]);
});

test('Kalender: Wochen nach ISO und Feiertage in Österreich', () => {
  assert.strictEqual(M.montag(2027, 1), Date.UTC(2027, 0, 4));
  assert.deepStrictEqual([2026, 2027, 2028, 2032].map(M.wochenImJahr), [53, 52, 52, 53]);
  assert.deepStrictEqual(M.kwVon(Date.UTC(2027, 0, 3)), { jahr: 2026, kw: 53 });
  const f = Object.fromEntries(M.feiertage(2027).map(([t, n]) => [n, M.tm(t)]));
  assert.deepStrictEqual([f.Ostermontag, f['Christi Himmelfahrt'], f.Pfingstmontag, f.Fronleichnam], ['29.03.', '06.05.', '17.05.', '27.05.']);
});

test('Export und wieder einlesen ergibt denselben Plan', async () => {
  const p = plan(), vorher = JSON.stringify(p), b = M.bauen(p);
  assert.strictEqual(JSON.stringify(p), vorher, 'der Plan selbst bleibt unverändert');
  for (const d of [b, packen(inhalt(b))]) {
    const r = await M.lesen(d);
    assert.strictEqual(ohneIds(r.plan), ohneIds(plan())); assert.deepStrictEqual(r.hinweise, []);
    assert.strictEqual(r.plan.gruppen[0].typ, r.plan.gruppen[2].typ);
  }
});

test('Excel: beide Blätter, drei Diagramme, Formeln mit Ergebnis', () => {
  const d = inhalt(M.bauen(plan())), s = d['xl/worksheets/sheet1.xml'];
  assert.match(d['xl/workbook.xml'], /name="Medienplan".*name="Kalender 2027"/);
  assert.strictEqual(Object.keys(d).filter((n) => n.startsWith('xl/charts/')).length, 3);
  assert.match(s, /<c r="B5" s="\d+"><f>H15<\/f><v>451.1<\/v>/);
  assert.match(s, /Test &lt;Plan&gt; &amp; &quot;Co&quot;/);
  assert.doesNotMatch(Object.values(d).join(''), /undefined|NaN|null/);
});

test('Viele Medientypen und ein Jahr mit doppelten Wochennummern', async () => {
  const p = plan(); p.jahr = 2029; p.eintraege = []; p.gruppen = []; p.typen = [];
  for (let i = 1; i <= 9; i++) { p.typen.push({ id: 't' + i, name: 'Typ ' + i, farbe: M.naechsteFarbe(p) }); p.gruppen.push({ id: 'g' + i, name: 'Anbieter ' + i, typ: 't' + i, online: false }); p.eintraege.push({ id: 'e' + i, gruppe: 'g' + i, medium: 'M' + i, kw: i * 2 - 1, format: '', menge: 1, preis: i }); }
  const b = M.bauen(p), d = inhalt(b);
  assert.match(d['xl/worksheets/sheet1.xml'], />Weitere</);
  // Der 31.12.2029 liegt schon in KW 1/2030: diese Zeile darf die Anzeige aus KW 1/2029 nicht noch einmal zeigen
  assert.strictEqual((d['xl/worksheets/sheet2.xml'].match(/<v>M1<\/v>/g) || []).length, 1);
  assert.strictEqual((await M.lesen(b)).plan.eintraege.length, 9);
});

test('Wochen als Text werden erkannt, Unklares bleibt offen', async () => {
  const d = inhalt(M.bauen(plan())), n = 'xl/worksheets/sheet1.xml', t = (r, x) => { d[n] = d[n].replace(new RegExp(`<c r="${r}" s="(\\d+)"><v>\\d+</v></c>`), `<c r="${r}" s="$1" t="inlineStr"><is><t>${x}</t></is></c>`); };
  t('C9', 'KW7'); t('C12', 'KW 13-14');
  const { plan: p, hinweise } = await M.lesen(packen(d));
  assert.deepStrictEqual(p.eintraege.map((e) => e.kw), [7, null, null, 6]);
  assert.strictEqual(hinweise.length, 2);
});

test('Fremde Dateien werden mit klarer Meldung abgelehnt', async () => {
  await assert.rejects(M.lesen(new Uint8Array(Buffer.from('kein Excel, nur ein Text'))), /keine Excel-Datei/);
  await assert.rejects(M.lesen(packen({ 'xl/workbook.xml': '<workbook/>' })), /keine Medienplan-Tabelle/);
  assert.throws(() => M.bauen({ ...plan(), eintraege: [] }), /noch leer/);
});
