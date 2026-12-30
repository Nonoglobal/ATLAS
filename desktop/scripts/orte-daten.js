'use strict';
// Baut vendor/orte.js: Orte mit Koordinaten und Ländergrenzen für die Karte im THG-Portal.
// So muss kein Kundenort an einen Kartendienst gesendet werden. Nur nötig, wenn die Daten erneuert werden:
//   node scripts/orte-daten.js <Ordner>
// Im Ordner: AT.txt, DE.txt, … (https://github.com/symerio/postal-codes-data, data/geonames, von GeoNames, CC BY 4.0)
// und countries-10m.json aus dem npm-Paket world-atlas 2 (Natural Earth, gemeinfrei).
const fs = require('fs');
const path = require('path');

const LAND = {
  AT: ['Österreich', '040'], DE: ['Deutschland', '276'], IT: ['Italien', '380'], SI: ['Slowenien', '705'], CH: ['Schweiz', '756'],
  LI: ['Liechtenstein', '438'], CZ: ['Tschechien', '203'], SK: ['Slowakei', '703'], HU: ['Ungarn', '348'], HR: ['Kroatien', '191'],
};
const dir = process.argv[2];
const topo = JSON.parse(fs.readFileSync(path.join(dir, 'countries-10m.json'), 'utf8'));

// ---------- Grenzen ----------
const { scale, translate } = topo.transform;
const arcs = topo.arcs.map((a) => { let x = 0, y = 0; return a.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; }); });
const ring = (ids) => ids.reduce((o, i) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return o.concat(o.length ? a.slice(1) : a); }, []);
const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
/** Douglas-Peucker */
function einfach(p, tol) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let m = 0, at = -1;
    const dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], l = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const d = l ? Math.abs(dy * (p[i][0] - p[a][0]) - dx * (p[i][1] - p[a][1])) / l : Math.hypot(p[i][0] - p[a][0], p[i][1] - p[a][1]);
      if (d > m) { m = d; at = i; }
    }
    if (m > tol) { keep[at] = 1; st.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
function grenze(id) {
  const g = topo.objects.countries.geometries.find((x) => x.id === id);
  const rings = (g.type === 'Polygon' ? [g.arcs] : g.arcs).flat().map(ring);
  const max = Math.max(...rings.map(area));
  return rings.filter((r) => area(r) > max * 0.0004).map((r) => einfach(r, max > 1 ? 0.008 : 0.001).map((p) => p.map((v) => +v.toFixed(3)).join(' ')).join(','));
}

// ---------- Orte: je Land und Region eine Zeile „Name;PLZ;Breite;Länge“ ----------
function orte(cc) {
  const out = {}, seen = new Set(), gem = {};
  const dazu = (reg, name, plz, lat, lon) => { (out[reg] = out[reg] || []).push([name, plz, +lat.toFixed(3), +lon.toFixed(3)].join(';')); };
  for (const line of fs.readFileSync(path.join(dir, cc + '.txt'), 'utf8').split('\n')) {
    const c = line.split('\t'), plz = c[1], name = (c[2] || '').replace(/[;\n`\\$]/g, ' ').trim(), lat = +c[9], lon = +c[10];
    if (c[0] !== cc || !name || !lat || !lon || seen.has(plz + name)) continue;
    seen.add(plz + name);
    dazu(c[3] || '', name, plz, lat, lon);
    const gn = c[3] === 'Wien' ? 'Wien' : c[7];
    if (cc === 'AT' && gn) { const g = (gem[c[3] + '|' + gn] = gem[c[3] + '|' + gn] || { reg: c[3], name: gn, da: false, l: [] }); g.l.push([plz, lat, lon]); if (name === gn) g.da = true; }
  }
  // Städte wie Graz oder Wien stehen nur mit ihren Stadtteilen in der Liste: die Gemeinde selbst ergänzen
  for (const g of Object.values(gem)) if (!g.da) dazu(g.reg, g.name.replace(/[;\n`\\$]/g, ' ').trim(), g.l.map((x) => x[0]).sort()[0], g.l.reduce((s, x) => s + x[1], 0) / g.l.length, g.l.reduce((s, x) => s + x[2], 0) / g.l.length);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.sort().join('\n')]));
}

const data = {};
for (const [cc, [n, id]] of Object.entries(LAND)) data[cc] = { n, g: grenze(id), o: orte(cc) };
const file = path.join(__dirname, '..', '..', 'vendor', 'orte.js');
fs.writeFileSync(file, '// Erzeugt mit desktop/scripts/orte-daten.js. Orte: GeoNames (CC BY 4.0). Grenzen: Natural Earth (gemeinfrei).\nwindow.THG_ORTE=' + JSON.stringify(data) + ';\n');
for (const cc of Object.keys(data)) console.log(cc, data[cc].g.length + ' Flächen', data[cc].g.join('').length + ' B', Object.values(data[cc].o).join('\n').split('\n').length + ' Orte', Object.keys(data[cc].o).slice(0, 3).join(', '));
console.log(Math.round(fs.statSync(file).size / 1024) + ' KB');
