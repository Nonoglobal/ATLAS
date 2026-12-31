// Lagebild: die Mindmap als 3D-Szene. TransOil steht oben in der Mitte, jede Ebene darunter liegt tiefer über dem Gelände.
// Hier: Anordnung (d3-force), Kamera, Bedienung und alles, was flach darüber liegt (Namen, Kurs, Zielrahmen, Radar). Das Räumliche zeichnet szene.js.
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force';
import { WANDHOCH } from './firewall.js';
import { Szene, boden, BLICK, SIGNAL } from './szene.js';

const TAU = Math.PI * 2, GRAD = Math.PI / 180, F = .5 / Math.tan(BLICK / 2 * GRAD);
const RADIUS = [78, 54, 25, 19, 15], KUGEL = [56, 32, 15, 11.5, 9], HOCH = [250, 158, 76, 44, 26], IDEE = 8;
const START = { az: -.42, ne: .72 };
const klemm = (x, a, b) => Math.max(a, Math.min(b, x));
const feder = (t) => { const c = 1.4; return t >= 1 ? 1 : 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
const naechster = (a, b) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)); // kürzester Weg um den Kreis

/** Hält die Namen auseinander: jede Blase belegt ein Rechteck aus Kugel und Schrift. */
function schriftPlatz() {
  let l = [];
  const kraft = (alpha) => {
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const a = l[i], b = l[j], dx = b.x - a.x, ox = a.bw + b.bw - Math.abs(dx); if (ox <= 0) continue;
      const dy = b.y - a.y, oy = a.bh + b.bh - Math.abs(dy); if (oy <= 0) continue;
      const s = .4 * Math.min(1, alpha * 3 + .3), q = a.tiefe === 0 ? 0 : b.tiefe === 0 ? 1 : .5;
      if (ox < oy * 1.3) { const f = (dx < 0 ? -1 : 1) * ox * s; a.vx -= f * q; b.vx += f * (1 - q); } else { const f = (dy < 0 ? -1 : 1) * oy * s; a.vy -= f * q; b.vy += f * (1 - q); }
    }
  };
  kraft.initialize = (n) => { l = n; };
  return kraft;
}

/** Gibt es eine echte Grafikkarte? Vom Prozessor nachgerechnetes 3D wäre so zäh, dass das ganze Programm hängt. */
function grafikkarte() {
  const g = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: !window.RAUM_IMMER }); if (!g) return false;
  const i = g.getExtension('WEBGL_debug_renderer_info'), name = i ? String(g.getParameter(i.UNMASKED_RENDERER_WEBGL)) : ''; g.getExtension('WEBGL_lose_context')?.loseContext();
  return window.RAUM_IMMER || !/swiftshader|llvmpipe|basic render|software/i.test(name);
}

export class Mindmap {
  /** @param {HTMLCanvasElement} canvas Schrift und Bedienung  @param {object} auf { klick(id), leer(), hover(id), kamera(werte) }  @param {object} o { szene: canvas für 3D, radar: canvas } */
  constructor(canvas, auf, o = {}) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.auf = auf; this.radar = o.radar; this.rx = o.radar && o.radar.getContext('2d');
    this.knoten = new Map(); this.kanten = []; this.ringe = [];
    this.rand = { l: 0, r: 0, t: 0, b: 0 }; this.randJetzt = { l: 0, r: 0, t: 0, b: 0 };
    // Kamera: schaut auf (x, z) in Höhe h, aus Richtung az (Kurs) und ne (Neigung), aus dem Abstand ab
    this.kam = { x: 0, z: 0, h: 0, az: START.az - 1.1, ne: .3, ab: 2100 }; this.ziel = { x: 0, z: 0, h: 0, az: START.az, ne: .34, ab: 1900 };
    this.wahl = null; this.maus = null; this.nur = null; this.an = false; this.haelt = false; this.halt = 0; this.da = 0; this.ruhe = 0; this.schrift = 0; this.neu = 0; this.sperren = [];
    this.ruhig = matchMedia('(prefers-reduced-motion:reduce)').matches;
    this.sim = forceSimulation([]).alphaDecay(.018).velocityDecay(.42).stop()
      .force('feder', forceLink([]).id((d) => d.id).distance((l) => l.source.r + l.target.r + (l.target.idee ? 26 : [0, 120, 84, 56, 36][l.target.tiefe] || 40)).strength((l) => l.target.idee ? .9 : l.target.tiefe > 2 ? .14 : .26))
      .force('abstand', forceManyBody().strength((d) => d.idee ? -30 : -120 - d.r * 11).distanceMax(700))
      .force('platz', forceCollide((d) => d.idee ? d.r + 6 : d.r + (d.tiefe > 1 ? 10 : 24)).strength(.8))
      .force('schrift', schriftPlatz())
      .force('x', forceX((d) => d.hx).strength((d) => d.tiefe === 0 ? .5 : d.idee ? 0 : .085))
      .force('y', forceY((d) => d.hy).strength((d) => d.tiefe === 0 ? .5 : d.idee ? 0 : .085));
    document.fonts.addEventListener('loadingdone', () => { gemerkt.clear(); this.schrift++; });
    this.fein = 1.5;
    try { this.Szene = Szene; this.gl = o.szene && grafikkarte() ? new Szene(o.szene) : null; } catch (e) { this.gl = null; } // keine 3D-Grafik: einfache Zeichnung in flach()
    if (this.gl) { o.szene.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.verloren = true; }); o.szene.addEventListener('webglcontextrestored', () => { this.verloren = false; }); }
    new ResizeObserver(() => this.messen()).observe(canvas); this.messen();
    this.bedienen();
    let vor = 0;
    const bild = (t) => {
      requestAnimationFrame(bild); if (document.hidden || this.verdeckt) return;
      const dt = t - vor; if (dt < (document.hasFocus() ? 8 : 45)) return; // im Hintergrund langsamer, das schont den Akku
      if ((document.hasFocus() || dt > 200) && dt < 5000) this.tempoPruefen(dt);
      vor = t; this.zeichnen(t, Math.min(50, dt || 16));
    };
    requestAnimationFrame(bild);
  }

  // Schwache Grafik: erst gröber zeichnen, dann ohne Raum. Einzelne Hänger zählen nicht, nur ein dauerhaft zähes Bild.
  tempoPruefen(dt) {
    if (!this.gl) return;
    const p = this.probe ||= []; p.push(dt); if (p.length < 24 && (p.length < 6 || p.reduce((a, b) => a + b) < 2500)) return;
    const mitte = p.sort((a, b) => a - b)[p.length >> 1]; this.probe = null; if (mitte < 42) { this.zaeh = 0; return; }
    if (this.fein > .7 && mitte < 300) { this.fein = this.fein > 1 ? 1 : .7; this.gl.groesse(this.b, this.h, Math.min(this.fein, this.d)); return; }
    this.zaeh = mitte > 90 ? (this.zaeh || 0) + 1 : 0;
    if (this.zaeh > 3 || mitte >= 300) { this.gl.r.domElement.style.display = 'none'; this.gl.r.dispose(); this.gl = null; }
  }

  messen() {
    const r = this.c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width || !r.height) return;
    this.b = r.width; this.h = r.height; this.d = d;
    this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d);
    if (this.gl) this.gl.groesse(this.b, this.h, Math.min(this.fein, d));
    if (this.radar) { this.rb = this.radar.clientWidth || 168; this.radar.width = this.radar.height = Math.round(this.rb * d); }
    if (this.uebersicht) this.alles();
  }

  /**
   * @param {Array} liste  { id, in, name, stand, art: ''|'idee'|'geist', glut: 0..1, arbeit: bool }
   * Neue Blasen steigen aus ihrer Elternblase auf, fehlende schrumpfen weg.
   */
  setzen(liste, { feiern = false } = {}) {
    const jetzt = performance.now(), erst = !this.knoten.size, da = new Map(liste.map((b) => [b.id, b])), kinder = {};
    for (const b of liste) (kinder[b.in || ''] ||= []).push(b);
    // Platz im Kreis: jeder Zweig bekommt so viel Winkel, wie er Blätter hat
    const blaetter = (id) => (kinder[id] || []).filter((k) => k.art !== 'idee').reduce((s, k) => s + Math.max(1, blaetter(k.id)), 0);
    const ort = new Map(), legen = (id, a0, a1, tiefe) => {
      const l = (kinder[id] || []).filter((k) => k.art !== 'idee'), summe = l.reduce((s, k) => s + Math.max(1, blaetter(k.id)), 0) || 1;
      let a = a0;
      for (const k of l) {
        const w = (a1 - a0) * Math.max(1, blaetter(k.id)) / summe, m = a + w / 2, weit = [0, 300, 540, 720, 840][tiefe] || 880;
        ort.set(k.id, { x: Math.cos(m) * weit * 1.18, y: Math.sin(m) * weit * .86, w: m });
        legen(k.id, a, a + w, tiefe + 1); a += w;
      }
    };
    const wurzel = liste.find((b) => !b.in);
    ort.set(wurzel.id, { x: 0, y: 0, w: 0 }); legen(wurzel.id, -Math.PI * .98, Math.PI * 1.02, 1);

    const tiefeVon = (b) => { let t = 0; for (let e = b; e && e.in; e = da.get(e.in)) t++; return t; };
    let n = 0;
    for (const b of [...liste].sort((a, c) => tiefeVon(a) - tiefeVon(c))) {
      const eltern = this.knoten.get(b.in), t = tiefeVon(b), o = ort.get(b.id), alt = this.knoten.get(b.id);
      const idee = b.art === 'idee', aeste = (kinder[b.id] || []).filter((x) => x.art !== 'idee').length, mehr = t > 1 ? Math.min(14, aeste * 3.4) : 0, r = idee ? IDEE : (RADIUS[t] || 14) + mehr, kr = idee ? 4.2 : (KUGEL[t] || 9) + mehr * .5;
      const lang = Math.min(17, b.name.length), box = idee ? { bw: r + 4, bh: r + 4 } : t < 2 ? { bw: r + 12, bh: r + 12 } : { bw: Math.max(r, lang * 4.6) + 6, bh: r + 13 };
      const k = alt || { id: b.id, phase: Math.random() * TAU, g: 0, a: 1, h: 0, glutJ: 0, da: 0, sx: eltern ? eltern.sx + (o ? Math.cos(o.w) * 20 : (Math.random() - .5) * 30) : 0, sy: eltern ? eltern.sy + (o ? Math.sin(o.w) * 20 : (Math.random() - .5) * 30) : 0,
        start: jetzt + (erst ? [0, 380, 820, 1300, 1700][t] + (n++ % 24) * 30 : feiern ? 150 + n++ * 120 : 0) };
      if (!alt && !erst && feiern && !idee) this.ringe.push({ k, start: k.start + 100 });
      if (alt && feiern && b.glut > (alt.glut || 0) + .01 && b.glut > .9) { this.ringe.push({ k, start: jetzt + 80 }); this.ringe.push({ k, start: jetzt + 480 }); }
      Object.assign(k, box, { name: b.name, in: b.in, tiefe: t, idee, r, kr, geist: b.art === 'geist', stand: b.stand || 'aktiv', glut: b.glut || 0, arbeit: !!b.arbeit, eigen: !!b.eigen, weg: 0 });
      if (o) { k.hx = o.x; k.hy = o.y; } else if (eltern) { k.hx = eltern.hx; k.hy = eltern.hy; }
      this.knoten.set(b.id, k);
    }
    for (const [id, k] of this.knoten) if (!da.has(id) && !k.weg) k.weg = jetzt;
    const lebend = [...this.knoten.values()].filter((k) => !k.weg), alteKanten = new Map(this.kanten.map((e) => [e.target.id, e.lauf]));
    for (const k of this.knoten.values()) k.kinder = lebend.filter((x) => x.in === k.id);
    this.kanten = lebend.filter((k) => k.in && this.knoten.has(k.in)).map((k) => ({ source: k.in, target: k.id, lauf: alteKanten.get(k.id) ?? Math.random() }));

    // Den fertigen Platz sofort ausrechnen (flach, von oben gesehen), dann gleitet alles ruhig dorthin
    const vor = new Map(lebend.map((k) => [k, [k.x, k.z]]));
    lebend.forEach((k) => { k.x = erst ? k.hx + (k.idee ? Math.random() * 20 : 0) : k.sx; k.y = erst ? k.hy + (k.idee ? Math.random() * 20 : 0) : k.sy; k.vx = k.vy = 0; });
    this.sim.nodes(lebend); this.sim.force('feder').links(this.kanten);
    this.sim.alpha(erst ? 1 : .22); for (let i = 0; i < (erst ? 340 : 110); i++) this.sim.tick();
    this.sim.alpha(0);
    for (const k of lebend) {
      k.sx = k.x; k.sy = k.y; k.zx = k.x; k.zz = k.y * 1.22;
      const e = this.knoten.get(k.in), unten = Math.max(-40, boden(k.zx, k.zz) + 30);
      k.zy = k.idee ? (e ? e.zy : 0) + 24 + (k.phase / TAU) * 16 : Math.max(HOCH[k.tiefe] ?? 20, unten + (k.tiefe > 1 ? 18 : 60)) + (k.tiefe > 1 ? Math.sin(k.phase) * 13 : 0);
      const v = vor.get(k); k.neu = v[0] === undefined || v[1] === undefined; if (!k.neu) { k.x = v[0]; k.z = v[1]; k.y = k.oy; }
    }
    for (const k of this.knoten.values()) if (k.weg) { k.y = k.oy; }
    for (const k of lebend) if (k.neu) { const e = this.knoten.get(k.in); k.x = e ? e.x : 0; k.z = e ? e.z : 0; k.y = k.oy = e ? e.y : -40; }
    this.wachsen = this.wachsen || lebend.some((k) => k.neu);
    this.mauerRechnen(lebend);
    if (erst) this.alles(true); else if (this.uebersicht) this.alles();
  }

  /** Oval, in das alle Blasen passen: darauf steht die Firewall */
  mauerRechnen(l) {
    if (!l.length) return;
    const xs = l.map((k) => k.zx), zs = l.map((k) => k.zz), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), x = (x0 + x1) / 2, z = (z0 + z1) / 2, a = Math.max(60, (x1 - x0) / 2), b = Math.max(60, (z1 - z0) / 2);
    const f = Math.sqrt(Math.max(...l.map((k) => ((k.zx - x) / a) ** 2 + ((k.zz - z) / b) ** 2))), neu = { x, z, rx: a * f + 62, rz: b * f + 62 }, alt = this.mauer;
    if (!alt || Object.keys(neu).some((w) => Math.abs(neu[w] - alt[w]) > 6)) this.mauer = neu;
  }
  /** Punkte rund um die Firewall, für den Bildausschnitt, die flache Zeichnung und das Radar */
  mauerPunkte(n = 48) { const e = this.mauer; return e ? Array.from({ length: n }, (_, i) => { const w = i / n * TAU, x = e.x + Math.cos(w) * e.rx, z = e.z + Math.sin(w) * e.rz; return [x, boden(x, z), z]; }) : []; }

  // ---------- Kamera ----------
  mitte() { const r = this.randJetzt; return [r.l + (this.b - r.l - r.r) / 2, r.t + (this.h - r.t - r.b) / 2]; }
  /** Achsen der Kamera: Richtung zum Betrachter, rechts, oben */
  achsen(k) { const cn = Math.cos(k.ne), sn = Math.sin(k.ne), ca = Math.cos(k.az), sa = Math.sin(k.az); return { d: [cn * sa, sn, cn * ca], r: [ca, 0, -sa], o: [-sn * sa, cn, -sn * ca] }; }
  /** Punkt der Welt im Fenster: x, y in Bildpunkten, m Bildpunkte je Einheit, t Tiefe */
  punkt(x, y, z, k = this.kam, A = this.A, M = this.M) {
    const px = x - k.x, py = y - k.h, pz = z - k.z, t = k.ab - (px * A.d[0] + py * A.d[1] + pz * A.d[2]), m = F * this.h / Math.max(1, t);
    return { x: M[0] + (px * A.r[0] + pz * A.r[2]) * m, y: M[1] - (px * A.o[0] + py * A.o[1] + pz * A.o[2]) * m, m: t > 1 ? m : 0, t };
  }
  alles(sofort) {
    this.uebersicht = true; this.folge = null;
    const l = [...this.knoten.values()].filter((k) => !k.weg && !k.idee); if (!l.length || !this.b) return;
    const b = Math.max(120, this.b - this.rand.l - this.rand.r), h = Math.max(120, this.h - this.rand.t - this.rand.b), k = { x: 0, z: 0, h: 60, az: naechster(this.kam.az, START.az), ne: START.ne, ab: 2000 }, A = this.achsen(k), ring = this.mauerPunkte(24);
    // Mitte und Abstand so lange nachstellen, bis alles samt Namen gerade hineinpasst
    for (let i = 0; i < 14; i++) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const n of l) { const p = this.punkt(n.zx, n.zy, n.zz, k, A, [0, 0]), r = n.kr * p.m, seite = n.tiefe > 1 ? 70 : 24; x0 = Math.min(x0, p.x - r - seite); x1 = Math.max(x1, p.x + r + seite); y0 = Math.min(y0, p.y - r - 12); y1 = Math.max(y1, p.y + r + 26); }
      for (const [x, y, z] of ring) { const p = this.punkt(x, y + 20, z, k, A, [0, 0]); x0 = Math.min(x0, p.x - 6); x1 = Math.max(x1, p.x + 6); y0 = Math.min(y0, p.y - 40 * p.m); y1 = Math.max(y1, p.y); }
      const m = F * this.h / k.ab, dx = (x0 + x1) / 2 / m, dy = -(y0 + y1) / 2 / m / Math.sin(k.ne);
      k.x += dx * A.r[0] - dy * Math.sin(k.az); k.z += dx * A.r[2] - dy * Math.cos(k.az);
      k.ab = klemm(k.ab * (1 + (Math.max((x1 - x0) / b, (y1 - y0) / h) - 1) * .8), 700, 5200);
    }
    this.ziel = k; this.schwung = null;
    if (sofort && !this.ruhig) this.kam = { ...k, az: k.az - .9, ne: .2, ab: k.ab * .55 };
  }
  hin(id, nah) {
    const k = this.knoten.get(id); if (!k) return;
    this.uebersicht = false; this.folge = id; this.schwung = null;
    // Von außen auf die Blase schauen: dahinter liegt dann die Mitte, nicht der leere Rand
    const aussen = k.tiefe ? Math.atan2(k.zx, k.zz) : this.kam.az, dreh = naechster(this.kam.az, aussen) - this.kam.az;
    this.ziel = { x: k.zx, z: k.zz, h: k.zy, az: this.kam.az + klemm(dreh, -.75, .75), ne: k.tiefe > 1 ? .5 : .56, ab: nah || [1000, 880, 680, 560, 480][k.tiefe] || 560 };
  }
  zoom(f, px, py) {
    this.anfassen(); const z = this.ziel, alt = z.ab, neu = klemm(alt / f, 130, 5200);
    if (px !== undefined) {
      // Der Punkt unter der Maus bleibt stehen
      const [mx, my] = this.mitte(), A = this.achsen(z), v = (alt - neu) / (F * this.h), dx = (px - mx) * v, dy = (my - py) * v / Math.max(.35, Math.sin(z.ne));
      z.x += dx * A.r[0] - dy * Math.sin(z.az); z.z += dx * A.r[2] - dy * Math.cos(z.az);
    }
    z.ab = neu; this.uebersicht = false; this.folge = null;
  }
  drehen(dx, dy) { this.anfassen(); this.ziel.az -= dx * .0052; this.ziel.ne = klemm(this.ziel.ne + dy * .0042, .12, 1.5); this.uebersicht = false; }
  schieben(dx, dy) {
    this.anfassen(); const z = this.ziel, m = F * this.h / z.ab, A = this.achsen(z), u = -dx / m, v = dy / m / Math.max(.35, Math.sin(z.ne));
    for (const k of [z, this.kam]) { k.x += u * A.r[0] - v * Math.sin(z.az); k.z += u * A.r[2] - v * Math.cos(z.az); }
    this.uebersicht = false; this.folge = null;
  }
  /** Zwischen schräg und von oben wechseln */
  kippen() { this.anfassen(); this.ziel.ne = this.ziel.ne > 1.1 ? START.ne : 1.5; this.schwung = null; }
  anfassen() { this.ruhe = performance.now(); }
  /** Wo steht eine Blase im Fenster? */
  ort(id) { const k = this.knoten.get(id); return k && this.A && (() => { const p = this.punkt(k.x, k.y, k.z); return { x: p.x, y: p.y, r: k.kr * p.m }; })(); }
  treffer(px, py) {
    let best = null, vorn = 1e9; if (!this.an) return null;
    for (const k of this.knoten.values()) {
      if (k.weg || k.g < .4 || !k.p || !k.p.m) continue;
      const r = k.kr * k.p.m, auf = Math.hypot(k.p.x - px, k.p.y - py) < Math.max(r * 1.15, 9), s = k.feld && k.da > .5 && px > k.feld[0] && px < k.feld[2] && py > k.feld[1] && py < k.feld[3];
      if ((auf || s) && k.p.t < vorn) { vorn = k.p.t; best = k; }
    }
    return best;
  }

  bedienen() {
    const c = this.c, ort = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let zug = null;
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-klemm(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * .0021), ...ort(e)); }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      const [x, y] = ort(e); c.setPointerCapture(e.pointerId); this.schwung = null; this.anfassen();
      zug = { k: e.button ? null : this.treffer(x, y), x, y, x0: x, y0: y, weit: false, schieb: e.button > 0 || e.shiftKey, vx: 0, vy: 0 };
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = ort(e);
      if (!zug) { const k = this.treffer(x, y), id = k ? k.id : null; if (id !== this.maus) { this.maus = id; c.style.cursor = k ? 'pointer' : 'grab'; this.auf.hover(id); } return; }
      if (!zug.weit && Math.hypot(x - zug.x0, y - zug.y0) > 5) { zug.weit = true; c.style.cursor = zug.schieb ? 'move' : 'grabbing'; }
      if (!zug.weit) return;
      const dx = x - zug.x, dy = y - zug.y; if (zug.schieb) this.schieben(dx, dy); else this.drehen(dx, dy);
      zug.vx = zug.vx * .6 + dx * .4; zug.vy = zug.vy * .6 + dy * .4; zug.x = x; zug.y = y; zug.t = e.timeStamp;
    });
    const los = (e) => {
      if (!zug) return;
      const z = zug; zug = null; c.style.cursor = 'grab'; if (e.type === 'pointercancel') return;
      if (z.weit) { if (e.timeStamp - z.t < 60 && !this.ruhig) this.schwung = { x: z.vx, y: z.vy, schieb: z.schieb }; return; }
      if (z.k) this.auf.klick(z.k.id); else if (!e.button) this.auf.leer();
    };
    c.addEventListener('pointerup', los); c.addEventListener('pointercancel', los);
    c.addEventListener('pointerleave', () => { if (!zug && this.maus) { this.maus = null; this.auf.hover(null); } });
    c.addEventListener('dblclick', (e) => { if (!this.treffer(...ort(e))) this.alles(); });
    if (this.radar) this.radar.addEventListener('pointerdown', (e) => {
      const r = this.radar.getBoundingClientRect(), s = r.width / 2 / this.radarWeite(), u = (e.clientX - r.left - r.width / 2) / s, v = (e.clientY - r.top - r.height / 2) / s, a = this.kam.az;
      this.anfassen(); this.ziel = { ...this.ziel, x: u * Math.cos(a) + v * Math.sin(a), z: v * Math.cos(a) - u * Math.sin(a), h: 60, ab: Math.min(this.ziel.ab, 1100) }; this.uebersicht = false; this.folge = null;
    });
  }

  // ---------- Ein Bild ----------
  zeichnen(t, dt) {
    if (!this.b) return;
    const { x: g, kam, ziel } = this, s = dt / 1000, zu = (v, z, tempo) => v + (z - v) * (1 - Math.exp(-tempo * s)), alle = [...this.knoten.values()];
    this.halt = zu(this.halt, this.haelt ? 1 : 0, 2.5); this.da = zu(this.da, 1, 1.6);
    for (const r in this.rand) this.randJetzt[r] = zu(this.randJetzt[r], this.rand[r], 7);

    if (this.an) {
      let offen = false;
      for (const k of alle) {
        if (k.weg) { k.g = 1 - klemm((t - k.weg) / 380, 0, 1); if (k.g <= 0) this.knoten.delete(k.id); continue; }
        const p = klemm((t - k.start) / 1150, 0, 1), e = this.knoten.get(k.in);
        if (k.neu && !this.ruhig) {
          const v = e || { x: 0, y: -60, z: 0 }, w = 1 - (1 - p) ** 4; k.x = v.x + (k.zx - v.x) * w; k.z = v.z + (k.zz - v.z) * w; k.y = v.y + (k.zy - v.y) * w + Math.sin(w * Math.PI) * 26;
          if (p < 1) offen = true; else k.neu = false;
        } else { k.neu = false; const w = this.ruhig ? 99 : 4.5; k.x = zu(k.x, k.zx, w); k.y = zu(k.y, k.zy, w); k.z = zu(k.z, k.zz, w); }
        k.oy = k.y; k.g = this.ruhig ? 1 : t < k.start ? 0 : Math.max(0, feder(klemm((t - k.start) / 760, 0, 1)));
      }
      this.wachsen = offen;
    }

    if (this.schwung) { const v = this.schwung, b = Math.exp(-5 * s), r = this.ruhe; if (v.schieb) this.schieben(v.x, v.y); else this.drehen(v.x, v.y); this.ruhe = r; v.x *= b; v.y *= b; if (Math.hypot(v.x, v.y) < .05) this.schwung = null; }
    if (this.folge && !this.wachsen) { const k = this.knoten.get(this.folge); if (k) { ziel.x = k.zx; ziel.z = k.zz; ziel.h = k.zy; } }
    if (!this.an) { ziel.az += this.ruhig ? 0 : s * .05; }
    // In Ruhe pendelt die Ansicht ganz leicht, so wirkt der Raum auch ohne Anfassen räumlich
    const pendel = this.uebersicht && this.an && !this.ruhig && !this.wachsen ? Math.sin((t - this.ruhe) / 9000) * .1 * klemm((t - this.ruhe) / 6000 - .5, 0, 1) : 0;
    const tempo = this.wachsen ? 1.7 : 4.6; for (const w of ['x', 'z', 'h', 'ne']) kam[w] = zu(kam[w], ziel[w], tempo);
    kam.az = zu(kam.az, ziel.az + pendel, tempo); kam.ab = Math.exp(zu(Math.log(kam.ab), Math.log(ziel.ab), tempo));
    const A = this.A = this.achsen(kam), M = this.M = this.mitte();

    // Hervorheben: Maus oder Auswahl zeigt den Weg zur Mitte, ein Filter dunkelt den Rest ab
    const fokus = this.maus || this.wahl; let hell = this.nur;
    if (this.maus || (!hell && this.wahl)) { hell = new Set(); for (let k = this.knoten.get(fokus); k; k = this.knoten.get(k.in)) hell.add(k.id); const k = this.knoten.get(fokus); if (k) k.kinder.forEach((x) => hell.add(x.id)); }
    const dunkel = this.nur && !this.maus ? .06 : .3;
    for (const k of alle) {
      k.a = zu(k.a, !hell || hell.has(k.id) ? 1 : dunkel, 9); k.h = zu(k.h, k.id === this.maus ? 1 : k.id === this.wahl ? .8 : 0, 12); k.glutJ = zu(k.glutJ, k.glut, 3);
      k.p = this.punkt(k.x, k.y, k.z);
    }
    for (const e of this.kanten) e.hell = !!(hell && fokus && hell.has(e.source.id) && hell.has(e.target.id));
    this.ringe = this.ringe.filter((r) => t - r.start < 1500 && !r.k.weg);
    const wellen = this.ringe.filter((r) => t >= r.start).map((r) => ({ k: r.k, p: (t - r.start) / 1500 }));

    const knoten = this.an ? alle.filter((k) => k.g > 0) : [], kanten = this.an ? this.kanten : [];
    g.setTransform(this.d, 0, 0, this.d, 0, 0); g.clearRect(0, 0, this.b, this.h);
    if (this.gl && !this.verloren) this.gl.zeichnen({ knoten, kanten, wellen: this.an ? wellen : [], t, halt: this.halt, da: this.da, ruhig: this.ruhig, mitte: M, mauer: this.mauer, gedimmt: this.wandJ = zu(this.wandJ ?? 1, hell ? .45 : 1, 5),
      kam: { pos: [kam.x + A.d[0] * kam.ab, kam.h + A.d[1] * kam.ab, kam.z + A.d[2] * kam.ab], ziel: [kam.x, kam.h, kam.z], abstand: kam.ab } });
    else this.flach(g, knoten, kanten);
    if (!this.an) return;
    this.kurs(g); this.namen(g, knoten, zu, t);
    if (this.rx) this.radarZeichnen(t);
    if (!this.gesagt || t - this.gesagt > 120) { this.gesagt = t; this.auf.kamera && this.auf.kamera({ az: ((-kam.az / GRAD) % 360 + 360) % 360, ne: kam.ne / GRAD, ab: kam.ab }); }
  }

  /** Ersatz ohne 3D-Grafik: gleiche Orte, einfache Kreise */
  flach(g, knoten, kanten) {
    if (this.mauer && !this.wachsen) for (const [h, al] of [[0, .3], [WANDHOCH, .7]]) { // Firewall als zwei Linien
      g.globalAlpha = al; g.strokeStyle = '#dfe2ea'; g.lineWidth = 1; g.beginPath(); let vor = false;
      const l = this.mauerPunkte(); for (const [x, y, z] of [...l, l[0]]) { const p = this.punkt(x, y + h, z); if (p.m) { if (vor) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); } vor = !!p.m; } g.stroke();
    }
    for (const e of kanten) { const a = e.source.p, b = e.target.p; if (!a || !b || !a.m || !b.m) continue; g.globalAlpha = Math.min(e.source.a, e.target.a) * .6; g.strokeStyle = e.target.arbeit ? SIGNAL : '#c8cbd4'; g.lineWidth = e.hell ? 2 : 1; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
    for (const k of [...knoten].sort((a, b) => b.p.t - a.p.t)) {
      const { x, y, m } = k.p, r = k.kr * k.g * m; if (r < .3) continue;
      const f = g.createRadialGradient(x - r * .35, y - r * .45, r * .08, x, y, r); f.addColorStop(0, k.tiefe ? '#c3c6cf' : '#ffffff'); f.addColorStop(1, k.tiefe ? '#50525a' : '#a4a7b1');
      g.globalAlpha = k.a; g.fillStyle = f; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.strokeStyle = k.arbeit ? SIGNAL : 'rgba(236,237,241,.5)'; g.lineWidth = 1; g.stroke();
    }
    g.globalAlpha = 1;
  }

  /** Kursband oben: zeigt, aus welcher Richtung man schaut */
  kurs(g) {
    const l = this.randJetzt.l + 40, r = this.b - this.randJetzt.r - 40, mx = (l + r) / 2, w = Math.min(230, (r - l) / 2); if (w < 90) return;
    const y = this.rand.t + 13, je = 3.1, a = -this.kam.az / GRAD; g.lineWidth = 1; g.font = '500 11px "JetBrains Mono",monospace'; g.textAlign = 'center'; g.textBaseline = 'top';
    for (let q = Math.ceil((a - w / je) / 5) * 5; q <= a + w / je; q += 5) {
      const x = mx + (q - a) * je, al = 1 - Math.abs(x - mx) / w, gr = q % 30 === 0; g.globalAlpha = al * (gr ? .9 : .4); g.fillStyle = '#dfe2ea'; g.fillRect(x, y, 1, gr ? 8 : 4);
      if (gr && Math.abs(x - mx) > 26) g.drawImage(...this.zahl(String(((q % 360) + 360) % 360).padStart(3, '0'), x, y + 11));
    }
    g.globalAlpha = 1; g.fillStyle = '#fff'; g.beginPath(); g.moveTo(mx + .5, y + 10); g.lineTo(mx - 4, y + 16); g.lineTo(mx + 5, y + 16); g.fill();
  }
  /** Kleine Zahl als Bild, damit sie weich mitgleitet */
  zahl(text, x, y) {
    this.zahlen ||= new Map(); const d = this.d * 2, key = text + d + '|' + this.schrift; let c = this.zahlen.get(key);
    if (!c) { c = document.createElement('canvas'); c.width = 30 * d; c.height = 14 * d; const g = c.getContext('2d'); g.scale(d, d); g.font = '500 11px "JetBrains Mono",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#dfe2ea'; g.fillText(text, 15, 7); if (this.zahlen.size > 200) this.zahlen.clear(); this.zahlen.set(key, c); }
    return [c, x - 15, y, 30, 14];
  }

  /** Namen an den Blasen. Wo es eng wird, treten kleinere zurück, bis man näher herangeht. */
  namen(g, knoten, zu, t) {
    this.neu = 0; g.imageSmoothingQuality = 'medium';
    const kx = (this.randJetzt.l + this.b - this.randJetzt.r) / 2, belegt = [[kx - 190, 0, kx + 190, this.rand.t + 28], ...this.sperren], rang = (k) => (k.h > .3 ? 1e6 : 0) + (k.schildDa ? 40 : 0) + [5000, 4000, 900, 500, 300][k.tiefe] + (k.arbeit ? 260 : 0) + k.glutJ * 60 + k.a * 3000 - k.p.t * .05 - (k.idee ? 3000 : 0);
    const frei = (f) => !belegt.some((b) => f[0] < b[2] && f[2] > b[0] && f[1] < b[3] && f[3] > b[1]);
    for (const k of knoten) if (!k.idee && k.p.m && k.tiefe < 2) { const r = k.kr * k.p.m * .8; belegt.push([k.p.x - r, k.p.y - r, k.p.x + r, k.p.y + r, k]); }
    const malen = [];
    for (const k of [...knoten].sort((a, b) => rang(b) - rang(a))) {
      const { x, y, m, t: tief } = k.p, r = k.kr * k.g * m * (1 + k.h * .1); let soll = 0;
      if (m && tief > 60 && x > -200 && x < this.b + 200 && y > -80 && y < this.h + 80 && k.g > .55) {
        // Schrift bleibt immer gut lesbar, nahe Blasen etwas größer
        const px = k.tiefe === 0 ? klemm(24 * m / .55, 17, 34) : k.tiefe === 1 ? klemm(15.5 * m / .55, 14, 20) : k.idee ? 12 : klemm(13 * m / .6, 12, 16.5), gross = k.tiefe < 2;
        const farbe = k.h > .3 || k.glutJ > .5 || k.arbeit || gross ? '#ffffff' : k.stand !== 'aktiv' || k.geist || k.idee ? '#b9bcc6' : '#e3e5eb';
        const s = this.schild(k, 16, gross ? 700 : 600, k.idee ? 230 : gross ? 400 : 190, farbe, px / 16 * this.d), f = px / 16, b = s.b * f, h = s.h * f;
        // Unter der Blase, sonst rechts, links oder darüber
        const w = r + k.h * 13, orte = [[x - b / 2, y + w + 1], [x + w + 3, y - h / 2], [x - w - 3 - b, y - h / 2], [x - b / 2, y - w - h - 1]], reihe = k.idee ? [1, 2] : [0, 1, 2, 3]; if (k.lage !== undefined && reihe.includes(k.lage)) reihe.unshift(k.lage);
        const zeig = !k.idee || k.h > .3 || m > 1.05;
        if (zeig) for (const q of reihe) {
          const [u, v] = orte[q], rnd = 3 * f, feld = [u + rnd, v + rnd, u + b - rnd, v + h - rnd]; if (k.h < .3 && !frei(feld)) continue;
          if (k.lage !== q && k.lage !== undefined) { k.lx = (k.lx || 0) + orte[k.lage][0] - u; k.ly = (k.ly || 0) + orte[k.lage][1] - v; }
          k.lage = q; belegt.push(feld); k.feld = feld; soll = 1; break;
        }
        k.lx = zu(k.lx || 0, 0, 8); k.ly = zu(k.ly || 0, 0, 8);
        const [u, v] = orte[k.lage || 0]; malen.push([k, s.bild, u + k.lx, v + k.ly, b, h]);
      }
      k.schildDa = soll; k.da = zu(k.da, soll, soll ? 7 : 12); if (!soll) k.feld = null;
    }
    for (const [k, bild, x, y, b, h] of malen.reverse()) { const al = k.da * k.a * klemm(k.g * 2 - 1, 0, 1); if (al > .02) { g.globalAlpha = al; g.drawImage(bild, x, y, b, h); } }
    for (const k of knoten) if (k.h > .02 && k.p.m) this.zielrahmen(g, k, t);
    g.globalAlpha = 1;
  }
  zielrahmen(g, k, t) {
    const { x, y, m } = k.p, r = k.kr * k.g * m * 1.1, q = r + 9 + (1 - k.h) * 26, l = Math.min(12, q * .42), f = k.arbeit ? SIGNAL : '#ffffff';
    g.globalAlpha = klemm(k.h * 1.3, 0, 1); g.strokeStyle = f; g.lineWidth = 1.5; g.beginPath();
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.moveTo(x + u * q, y + v * (q - l)); g.lineTo(x + u * q, y + v * q); g.lineTo(x + u * (q - l), y + v * q); }
    g.stroke(); g.lineWidth = 1; g.globalAlpha *= .55; g.beginPath(); for (let i = 0; i < 36; i++) { const w = i / 36 * TAU + (this.ruhig ? 0 : t / 5200), a = q * 1.36, b = a + (i % 9 ? 3 : 7); g.moveTo(x + Math.cos(w) * a, y + Math.sin(w) * a); g.lineTo(x + Math.cos(w) * b, y + Math.sin(w) * b); } g.stroke();
  }

  /** Radar: alles von oben, die Blickrichtung zeigt nach oben */
  /** So weit reicht das Radar: die Firewall passt gerade hinein */
  radarWeite() { const e = this.mauer; return e ? Math.max(e.rx + Math.abs(e.x), e.rz + Math.abs(e.z)) * 1.1 : 1000; }
  radarZeichnen(t) {
    const g = this.rx, w = this.rb, c = w / 2, s = c / this.radarWeite(), a = this.kam.az, ca = Math.cos(a), sa = Math.sin(a), ort = (x, z) => [c + (x * ca - z * sa) * s, c + (x * sa + z * ca) * s];
    g.setTransform(this.d, 0, 0, this.d, 0, 0); g.clearRect(0, 0, w, w); g.save(); g.beginPath(); g.arc(c, c, c - 1, 0, TAU); g.fillStyle = 'rgba(44,46,51,.86)'; g.fill(); g.clip();
    const strahl = this.ruhig ? -1 : t / 1000 * .045 * TAU, k0 = strahl + a; if (!this.ruhig) { const f = g.createConicGradient(k0 - TAU * .18, c, c); f.addColorStop(0, 'rgba(236,237,241,0)'); f.addColorStop(.18, 'rgba(236,237,241,.26)'); f.addColorStop(.1801, 'rgba(236,237,241,0)'); g.fillStyle = f; g.fillRect(0, 0, w, w); }
    g.strokeStyle = 'rgba(205,208,218,.22)'; g.lineWidth = 1; for (const r of [.33, .66]) { g.beginPath(); g.arc(c, c, c * r, 0, TAU); g.stroke(); } g.beginPath(); g.moveTo(c, 0); g.lineTo(c, w); g.moveTo(0, c); g.lineTo(w, c); g.stroke();
    if (this.an) { g.strokeStyle = 'rgba(236,237,241,.75)'; g.beginPath(); for (const [x, , z] of this.mauerPunkte()) g.lineTo(...ort(x, z)); g.closePath(); g.stroke(); }
    // Sichtfeld auf dem Boden
    const k = this.kam, p = [k.x + Math.sin(a) * k.ab * Math.cos(k.ne), k.z + Math.cos(a) * k.ab * Math.cos(k.ne)], [px, py] = ort(...p), b = Math.atan(.5 * (this.b - this.randJetzt.l - this.randJetzt.r) / (F * this.h)), l = w * 1.6;
    g.fillStyle = 'rgba(236,237,241,.09)'; g.strokeStyle = 'rgba(236,237,241,.4)'; g.beginPath(); g.moveTo(px - Math.sin(b) * l, py - Math.cos(b) * l); g.lineTo(px, py); g.lineTo(px + Math.sin(b) * l, py - Math.cos(b) * l); g.fill(); g.stroke();
    for (const n of this.knoten.values()) { if (n.idee || n.g < .1) continue; const [x, y] = ort(n.x, n.z), r = [3.6, 2.7, 1.5, 1.2, 1.1][n.tiefe] * (n.h > .3 ? 1.7 : 1); g.globalAlpha = .25 + .75 * n.a; g.fillStyle = n.arbeit ? SIGNAL : n.glutJ > .4 || n.tiefe < 2 || n.h > .3 ? '#fff' : '#a9adb8'; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
    g.restore(); g.globalAlpha = 1; g.strokeStyle = 'rgba(205,208,218,.5)'; g.beginPath(); g.arc(c, c, c - 1, 0, TAU); g.stroke();
  }

  /**
   * Der Name als fertiges Bild. Direkt gezeichnete Schrift rastet auf ganzen Bildpunkten ein und ruckelt der Blase hinterher,
   * ein Bild gleitet genauso weich mit wie die Kugel.
   */
  schild(k, px, dicke, breit, farbe, scharf) {
    // Etwas feiner als nötig und in Stufen, damit beim Zoomen nicht jedes Bild neu geschrieben wird
    const stufe = klemm(2 ** (Math.ceil(Math.log2(scharf * 1.6) * 2) / 2), .25, 8), art = [k.name, px, breit, farbe].join('|');
    if (k.schild && k.schild.art === art && k.schild.fassung === this.schrift && (k.schild.stufe === stufe || this.neu >= 12)) return k.schild;
    this.neu++;
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = dicke + ' ' + px + 'px "Inter Tight",sans-serif'; g.font = font;
    const z = zeilen(g, k.name, breit), zh = px * 1.14, rand = px * .3, w = Math.max(...z.map((l) => g.measureText(l).width)) + rand * 2, h = z.length * zh + rand * 2;
    c.width = Math.ceil(w * stufe); c.height = Math.ceil(h * stufe);
    g.scale(stufe, stufe); g.font = font; g.textBaseline = 'middle'; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = px * .3; g.strokeStyle = 'rgba(34,35,39,.82)'; g.fillStyle = farbe;
    z.forEach((l, i) => { const y = rand + (i + .5) * zh; g.strokeText(l, w / 2, y); g.fillText(l, w / 2, y); });
    return (k.schild = { bild: c, art, stufe, fassung: this.schrift, b: c.width / stufe, h: c.height / stufe });
  }
}

const gemerkt = new Map();
function zeilen(g, text, breit) {
  const key = text + '|' + Math.round(breit) + '|' + g.font;
  let r = gemerkt.get(key); if (r) return r;
  r = ['']; for (const w of text.split(/ |(?<=-)/)) { const l = r[r.length - 1], p = l ? l + (l.endsWith('-') ? '' : ' ') + w : w; if (r[r.length - 1] && g.measureText(p).width > breit) r.push(w); else r[r.length - 1] = p; }
  if (r.length > 3) r = [...r.slice(0, 2), r[2] + ' …'];
  if (gemerkt.size > 4000) gemerkt.clear();
  gemerkt.set(key, r); return r;
}
