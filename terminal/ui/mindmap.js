// Mindmap auf einer Zeichenfläche: Blasen an Federn (d3-force), sanftes Schweben, weiche Kamera.
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force';

const FARBE = '#FFFFFF', TAU = Math.PI * 2;
const RADIUS = [78, 54, 25, 19, 15], IDEE = 8;
const klemm = (x, a, b) => Math.max(a, Math.min(b, x));
const weich = (t) => t * t * (3 - 2 * t);
const feder = (t) => { const c = 1.9; return t >= 1 ? 1 : 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };

/** Hält auch die Namen unter den Blasen auseinander: jede Blase belegt ein Rechteck aus Kugel und Schrift. */
function schriftPlatz() {
  let l = [];
  const kraft = (alpha) => {
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const a = l[i], b = l[j], dx = b.x - a.x, ox = a.bw + b.bw - Math.abs(dx); if (ox <= 0) continue;
      const ma = a.y + a.by, mb = b.y + b.by, dy = mb - ma, oy = a.bh + b.bh - Math.abs(dy); if (oy <= 0) continue;
      const s = .4 * Math.min(1, alpha * 3 + .3), q = a.tiefe === 0 ? 0 : b.tiefe === 0 ? 1 : .5;
      if (ox < oy * 1.3) { const f = (dx < 0 ? -1 : 1) * ox * s; a.vx -= f * q; b.vx += f * (1 - q); } else { const f = (dy < 0 ? -1 : 1) * oy * s; a.vy -= f * q; b.vy += f * (1 - q); }
    }
  };
  kraft.initialize = (n) => { l = n; };
  return kraft;
}

/** Leuchtfleck als Bild: viel schneller als Schatten in jedem Bild neu zu rechnen */
function fleck(rgb) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, `rgba(${rgb},.75)`); g.addColorStop(.4, `rgba(${rgb},.26)`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return c;
}

export class Mindmap {
  /** @param {HTMLCanvasElement} canvas  @param {object} auf { klick(id), leer(), hover(id) } */
  constructor(canvas, auf) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.auf = auf;
    this.knoten = new Map(); this.kanten = []; this.ringe = []; this.punkte = [];
    this.kam = { x: 0, y: 0, z: .5 }; this.ziel = { x: 0, y: 0, z: .5 }; this.rand = { l: 0, r: 0, t: 0, b: 0 }; this.randJetzt = { l: 0, r: 0, t: 0, b: 0 };
    this.wahl = null; this.maus = null; this.nur = null; this.an = false; this.ideen = false;
    this.farbe = fleck('236,237,241'); this.weiss = fleck('205,208,218');
    this.ruhig = matchMedia('(prefers-reduced-motion:reduce)').matches;
    this.sim = forceSimulation([]).alphaDecay(.018).velocityDecay(.42).stop()
      .force('feder', forceLink([]).id((d) => d.id).distance((l) => l.source.r + l.target.r + (l.target.idee ? 30 : [0, 120, 84, 56, 36][l.target.tiefe] || 40)).strength((l) => l.target.idee ? .9 : l.target.tiefe > 2 ? .14 : .26))
      .force('abstand', forceManyBody().strength((d) => d.idee ? -30 : -120 - d.r * 11).distanceMax(700))
      .force('platz', forceCollide((d) => d.idee ? d.r + 6 : d.r + (d.tiefe > 1 ? 10 : 24)).strength(.8))
      .force('schrift', schriftPlatz())
      .force('x', forceX((d) => d.hx).strength((d) => d.tiefe === 0 ? .5 : d.idee ? 0 : .085))
      .force('y', forceY((d) => d.hy).strength((d) => d.tiefe === 0 ? .5 : d.idee ? 0 : .085));
    this.schrift = 0; this.neu = 0; document.fonts.addEventListener('loadingdone', () => { gemerkt.clear(); this.schrift++; });
    new ResizeObserver(() => this.messen()).observe(canvas); this.messen();
    this.bedienen();
    let vor = 0;
    const bild = (t) => { requestAnimationFrame(bild); const dt = Math.min(50, t - vor || 16); vor = t; if (this.an && !document.hidden) this.zeichnen(t, dt); };
    requestAnimationFrame(bild);
  }

  messen() {
    const r = this.c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    this.b = r.width; this.h = r.height; this.d = d;
    this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d);
    if (this.uebersicht) this.alles();
  }

  /**
   * @param {Array} liste  { id, in, name, stand, art: ''|'idee'|'geist', glut: 0..1, arbeit: bool, zahl }
   * Neue Blasen wachsen aus ihrer Elternblase heraus, fehlende schrumpfen weg.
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
        const w = (a1 - a0) * Math.max(1, blaetter(k.id)) / summe, m = a + w / 2, weit = [0, 300, 540, 730, 860][tiefe] || 900;
        ort.set(k.id, { x: Math.cos(m) * weit * 1.3, y: Math.sin(m) * weit * .84, w: m, tiefe });
        legen(k.id, a, a + w, tiefe + 1); a += w;
      }
    };
    const wurzel = liste.find((b) => !b.in);
    ort.set(wurzel.id, { x: 0, y: 0, w: 0, tiefe: 0 });
    legen(wurzel.id, -Math.PI * .98, Math.PI * 1.02, 1);

    const reihe = [...liste].sort((a, b) => tiefeVon(a) - tiefeVon(b));
    function tiefeVon(b) { let t = 0; for (let e = b; e && e.in; e = da.get(e.in)) t++; return t; }
    let n = 0;
    for (const b of reihe) {
      const eltern = this.knoten.get(b.in), t = tiefeVon(b), o = ort.get(b.id), alt = this.knoten.get(b.id);
      const idee = b.art === 'idee', aeste = (kinder[b.id] || []).filter((x) => x.art !== 'idee').length, r = idee ? IDEE : (RADIUS[t] || 14) + (t > 1 ? Math.min(14, aeste * 3.4) : 0);
      const px = t === 2 ? 15 : 13, woerter = b.name.split(' ').reduce((l, w) => { if (l.length && (l[l.length - 1] + ' ' + w).length * px * .53 < 124) l[l.length - 1] += ' ' + w; else l.push(w); return l; }, []);
      const box = idee ? { bw: r + 4, bh: r + 4, by: 0 } : t < 2 ? { bw: r + 12, bh: r + 12, by: 0 } : { bw: Math.max(r, Math.max(...woerter.map((w) => w.length)) * px * .36) + 7, bh: r + woerter.length * px * .74 + 5, by: woerter.length * px * .74 };
      const k = alt || { id: b.id, phase: Math.random() * TAU, tempo: .5 + Math.random() * .5, g: 0, a: 1, h: 0, glutJ: 0,
        x: eltern ? eltern.x + (o ? Math.cos(o.w) * 20 : (Math.random() - .5) * 30) : 0, y: eltern ? eltern.y + (o ? Math.sin(o.w) * 20 : (Math.random() - .5) * 30) : 0,
        start: jetzt + (erst ? [0, 420, 900, 1450, 1900][t] + (n++ % 24) * 34 : feiern ? 150 + n++ * 120 : 0) };
      if (!alt && !erst && feiern && !idee) this.ringe.push({ k, start: k.start + 100 });
      if (alt && feiern && b.glut > (alt.glut || 0) + .01 && b.glut > .9) { this.ringe.push({ k, start: jetzt + 80 }); this.ringe.push({ k, start: jetzt + 480 }); }
      Object.assign(k, box, { name: b.name, in: b.in, tiefe: t, idee, r, geist: b.art === 'geist', stand: b.stand || 'aktiv', glut: b.glut || 0, arbeit: !!b.arbeit, eigen: !!b.eigen, weg: 0 });
      if (o) { k.hx = o.x; k.hy = o.y; } else if (eltern) { k.hx = eltern.hx; k.hy = eltern.hy; }
      this.knoten.set(b.id, k);
    }
    for (const [id, k] of this.knoten) if (!da.has(id) && !k.weg) k.weg = jetzt;
    const lebend = [...this.knoten.values()].filter((k) => !k.weg);
    for (const k of this.knoten.values()) k.kinder = lebend.filter((x) => x.in === k.id);
    this.kanten = lebend.filter((k) => k.in && this.knoten.has(k.in)).map((k) => ({ source: k.in, target: k.id, lauf: Math.random() }));
    this.sim.nodes(lebend); this.sim.force('feder').links(this.kanten);
    if (erst) {
      // Den fertigen Platz vorher ausrechnen, dann wachsen alle ruhig dorthin
      const vor = lebend.map((k) => [k, k.x, k.y]);
      lebend.forEach((k) => { k.x = k.hx + (k.idee ? Math.random() * 20 : 0); k.y = k.hy + (k.idee ? Math.random() * 20 : 0); });
      this.sim.alpha(1); for (let i = 0; i < 340; i++) this.sim.tick();
      for (const [k, x, y] of vor) { k.zx = k.x; k.zy = k.y; k.x = x; k.y = y; k.vx = k.vy = 0; k.wx = 0; }
      this.sim.alpha(0); this.wachsen = true;
      this.alles(true);
    } else this.sim.alpha(Math.max(this.sim.alpha(), feiern ? .5 : .25));
  }

  // ---------- Kamera ----------
  mitte() { const r = this.randJetzt; return [r.l + (this.b - r.l - r.r) / 2, r.t + (this.h - r.t - r.b) / 2]; }
  alles(sofort) {
    this.uebersicht = true; this.folge = null;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const k of this.knoten.values()) if (!k.weg) { const x = k.zx ?? k.x, y = k.zy ?? k.y; x0 = Math.min(x0, x - k.r - 46); x1 = Math.max(x1, x + k.r + 46); y0 = Math.min(y0, y - k.r - 20); y1 = Math.max(y1, y + k.r + 34); }
    if (x1 < x0) return;
    const b = this.b - this.rand.l - this.rand.r, h = this.h - this.rand.t - this.rand.b;
    this.ziel = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: klemm(Math.min(b / (x1 - x0), h / (y1 - y0)), .12, 1.3) };
    if (sofort) this.kam = { x: 0, y: 0, z: this.ziel.z * 1.9 };
  }
  hin(id, z) {
    const k = this.knoten.get(id); if (!k) return;
    this.uebersicht = false; this.folge = id;
    this.ziel = { x: k.zx ?? k.x, y: k.zy ?? k.y, z: z || .95 + k.tiefe * .1 };
  }
  zoom(f, px, py) {
    const [mx, my] = this.mitte(), z = klemm(this.ziel.z * f, .1, 4);
    if (px === undefined) { px = mx; py = my; }
    const wx = (px - mx) / this.ziel.z + this.ziel.x, wy = (py - my) / this.ziel.z + this.ziel.y;
    this.ziel = { x: wx - (px - mx) / z, y: wy - (py - my) / z, z }; this.uebersicht = false; this.folge = null;
  }
  welt(px, py) { const [mx, my] = this.mitte(); return [(px - mx) / this.kam.z + this.kam.x, (py - my) / this.kam.z + this.kam.y]; }
  /** Wo steht eine Blase im Fenster? (für Tests und den Übergang vom Schloss) */
  ort(id) { const k = this.knoten.get(id), [mx, my] = this.mitte(); return k && { x: (k.sx - this.kam.x) * this.kam.z + mx, y: (k.sy - this.kam.y) * this.kam.z + my, r: k.r * this.kam.z }; }
  treffer(px, py) {
    const [x, y] = this.welt(px, py); let best = null, nah = 1e9;
    for (const k of this.knoten.values()) { if (k.weg || k.g < .4) continue; const d = Math.hypot(k.sx - x, k.sy - y) - k.r * (k.idee ? 1.5 : 1.06); if (d < 5 / this.kam.z && d < nah) { nah = d; best = k; } }
    return best;
  }

  bedienen() {
    const c = this.c, ort = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let zug = null;
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-klemm(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * .0021), ...ort(e)); }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const [x, y] = ort(e), k = this.treffer(x, y);
      c.setPointerCapture(e.pointerId);
      zug = { k, x, y, x0: x, y0: y, weit: false, vx: 0, vy: 0 };
      this.schwung = null;
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = ort(e);
      if (!zug) { const k = this.treffer(x, y), id = k ? k.id : null; if (id !== this.maus) { this.maus = id; c.style.cursor = k ? 'pointer' : 'grab'; this.auf.hover(id); } return; }
      if (!zug.weit && Math.hypot(x - zug.x0, y - zug.y0) > 5) { zug.weit = true; c.style.cursor = 'grabbing'; }
      if (!zug.weit) return;
      if (zug.k) { const [wx, wy] = this.welt(x, y); zug.k.fx = wx; zug.k.fy = wy; zug.k.zx = zug.k.zy = undefined; this.wachsen = false; this.sim.alphaTarget(.25); if (this.sim.alpha() < .25) this.sim.alpha(.25); } else {
        const dx = (x - zug.x) / this.kam.z, dy = (y - zug.y) / this.kam.z;
        this.ziel.x -= dx; this.ziel.y -= dy; this.kam.x -= dx; this.kam.y -= dy; zug.vx = zug.vx * .6 + dx * .4; zug.vy = zug.vy * .6 + dy * .4; this.uebersicht = false; this.folge = null;
      }
      zug.x = x; zug.y = y; zug.t = e.timeStamp;
    });
    const los = (e) => {
      if (!zug) return;
      const z = zug; zug = null; c.style.cursor = 'grab';
      if (z.k && z.weit) { z.k.hx = z.k.fx; z.k.hy = z.k.fy; z.k.fx = z.k.fy = null; this.sim.alphaTarget(0); return; }
      if (e.type === 'pointercancel') return;
      if (z.weit) { if (e.timeStamp - z.t < 60) this.schwung = { x: z.vx, y: z.vy }; return; }
      if (z.k) this.auf.klick(z.k.id); else this.auf.leer();
    };
    c.addEventListener('pointerup', los); c.addEventListener('pointercancel', los);
    c.addEventListener('pointerleave', () => { if (!zug && this.maus) { this.maus = null; this.auf.hover(null); } });
    c.addEventListener('dblclick', (e) => { if (!this.treffer(...ort(e))) this.alles(); });
  }

  // ---------- Ein Bild ----------
  zeichnen(t, dt) {
    const { x: g, kam, ziel } = this, s = dt / 1000, zu = (v, z, tempo) => v + (z - v) * (1 - Math.exp(-tempo * s));
    if (this.wachsen) {
      let offen = false;
      for (const k of this.knoten.values()) if (k.zx !== undefined) {
        const p = klemm((t - k.start) / 1100, 0, 1), e = this.knoten.get(k.in);
        if (p <= 0) { offen = true; if (e) { k.x = e.x; k.y = e.y; } k.vonX = k.x; k.vonY = k.y; continue; }
        const w = 1 - (1 - p) ** 4; k.x = k.vonX === undefined ? k.zx : k.vonX + (k.zx - k.vonX) * w; k.y = k.vonY === undefined ? k.zy : k.vonY + (k.zy - k.vonY) * w;
        if (p < 1) offen = true; else k.zx = k.zy = undefined;
      }
      if (!offen) { this.wachsen = false; }
    } else if (this.sim.alpha() > .004) this.sim.tick();

    if (this.schwung) { ziel.x -= this.schwung.x; ziel.y -= this.schwung.y; const b = Math.exp(-5 * s); this.schwung.x *= b; this.schwung.y *= b; if (Math.hypot(this.schwung.x, this.schwung.y) < .05) this.schwung = null; }
    if (this.folge && !this.wachsen) { const k = this.knoten.get(this.folge); if (k) { ziel.x = k.x; ziel.y = k.y; } }
    const tempo = this.wachsen ? 1.9 : 5.5;
    kam.x = zu(kam.x, ziel.x, tempo); kam.y = zu(kam.y, ziel.y, tempo); kam.z = Math.exp(zu(Math.log(kam.z), Math.log(ziel.z), tempo));
    for (const r in this.rand) this.randJetzt[r] = zu(this.randJetzt[r], this.rand[r], 7);

    const [mx, my] = this.mitte(), d = this.d;
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, this.b, this.h);
    this.raster(g, mx, my, kam);

    // Hervorheben: Maus oder Auswahl zeigt den Weg zur Mitte, ein Filter dunkelt den Rest ab
    const fokus = this.maus || this.wahl; let hell = this.nur;
    if (this.maus || (!hell && this.wahl)) { hell = new Set(); for (let k = this.knoten.get(fokus); k; k = this.knoten.get(k.in)) hell.add(k.id); const k = this.knoten.get(fokus); if (k) k.kinder.forEach((x) => hell.add(x.id)); }
    const dunkel = this.nur && !this.maus ? .1 : .3;

    g.setTransform(d * kam.z, 0, 0, d * kam.z, d * (mx - kam.x * kam.z), d * (my - kam.y * kam.z));
    for (const [id, k] of this.knoten) {
      if (k.weg) { k.g = 1 - klemm((t - k.weg) / 380, 0, 1); if (k.g <= 0) { this.knoten.delete(id); continue; } } else k.g = this.ruhig ? 1 : Math.max(0, feder(klemm((t - k.start) / 760, 0, 1)));
      if (t < k.start) k.g = 0;
      k.a = zu(k.a, !hell || hell.has(id) ? 1 : dunkel, 9);
      k.h = zu(k.h, id === this.maus ? 1 : id === this.wahl ? .75 : 0, 12);
      k.glutJ = zu(k.glutJ, k.glut, 3);
      const f = this.ruhig || k.fx != null ? 0 : (k.tiefe ? 3.2 + k.tiefe : 1.6), w = t / 1000 * k.tempo;
      k.sx = k.x + Math.sin(w + k.phase) * f; k.sy = k.y + Math.cos(w * .83 + k.phase * 1.7) * f;
    }

    // Verbindungen
    g.lineCap = 'round';
    for (const e of this.kanten) {
      const a = e.source, b = e.target; if (!a.id || b.g <= 0) continue;
      const al = Math.min(a.a, b.a) * klemm(b.g, 0, 1), dx = b.sx - a.sx, dy = b.sy - a.sy, l = Math.hypot(dx, dy) || 1;
      e.cx = (a.sx + b.sx) / 2 - dy * .1; e.cy = (a.sy + b.sy) / 2 + dx * .1; e.l = l;
      const hellK = hell && hell.has(a.id) && hell.has(b.id) && (this.maus || this.wahl);
      g.globalAlpha = al * (b.idee ? .9 : 1); g.lineWidth = b.idee ? 1 : [0, 3.2, 2.2, 1.6, 1.4][b.tiefe] + (hellK ? .8 : 0);
      g.strokeStyle = b.arbeit || hellK ? 'rgba(236,237,241,.62)' : 'rgba(205,208,218,.3)';
      g.setLineDash(b.idee || b.geist || b.stand !== 'aktiv' ? [4, 7] : []);
      if (b.arbeit && !this.ruhig) { g.setLineDash([9, 8]); g.lineDashOffset = -t / 34; }
      g.beginPath(); g.moveTo(a.sx, a.sy); g.quadraticCurveTo(e.cx, e.cy, b.sx, b.sy); g.stroke(); g.lineDashOffset = 0;
      // Lichtpunkte wandern von der Mitte nach außen
      if (!this.ruhig && !b.idee && b.g > .95) {
        e.lauf += s * (b.arbeit ? 95 : 34) / l * (hellK ? 2 : 1); if (e.lauf > 1) e.lauf -= 1 + Math.random() * (b.arbeit || hellK ? 0 : 1.6);
        if (e.lauf > 0) { const u = e.lauf, v = 1 - u, px = v * v * a.sx + 2 * v * u * e.cx + u * u * b.sx, py = v * v * a.sy + 2 * v * u * e.cy + u * u * b.sy, gr = b.arbeit || hellK ? 9 : 6; g.globalAlpha = al * Math.sin(u * Math.PI) * (b.arbeit || hellK ? 1 : .7); g.drawImage(b.arbeit || hellK || b.glut > .3 ? this.farbe : this.weiss, px - gr, py - gr, gr * 2, gr * 2); }
      }
    }
    g.setLineDash([]);

    this.neu = 0; g.imageSmoothingQuality = 'high';
    const oben = [];
    for (const k of this.knoten.values()) { if (k.g <= 0) continue; if (k.h > .3) oben.push(k); else this.blase(g, k, t); }
    for (const k of oben) this.blase(g, k, t);

    // Wellen, wenn etwas neu ist oder sich gerade geändert hat
    this.ringe = this.ringe.filter((r) => t - r.start < 1500 && !r.k.weg);
    for (const { k, start } of this.ringe) { const p = (t - start) / 1500; if (p < 0) continue; g.globalAlpha = (1 - p) ** 2; g.strokeStyle = FARBE; g.lineWidth = 3 * (1 - p) + .4; g.beginPath(); g.arc(k.sx, k.sy, k.r + weich(p) * 130, 0, TAU); g.stroke(); }
    g.globalAlpha = 1;
  }

  raster(g, mx, my, kam) {
    const w = 46 * Math.max(.6, Math.min(1.6, kam.z * 1.4)), ox = ((mx - kam.x * kam.z * .55) % w + w) % w, oy = ((my - kam.y * kam.z * .55) % w + w) % w;
    g.fillStyle = 'rgba(205,208,218,.16)';
    for (let x = ox - w; x < this.b + w; x += w) for (let y = oy - w; y < this.h + w; y += w) g.fillRect(x, y, 1.3, 1.3);
    // Jeder vierte Punkt ist ein feines Kreuz, wie auf einer Lagekarte
    const w4 = w * 4, qx = ((mx - kam.x * kam.z * .55) % w4 + w4) % w4, qy = ((my - kam.y * kam.z * .55) % w4 + w4) % w4;
    g.fillStyle = 'rgba(205,208,218,.34)';
    for (let x = qx - w4; x < this.b + w4; x += w4) for (let y = qy - w4; y < this.h + w4; y += w4) { g.fillRect(x - 3.5, y, 8, 1); g.fillRect(x, y - 3.5, 1, 8); }
  }

  blase(g, k, t) {
    const r = k.r * k.g * (1 + k.h * .12), x = k.sx, y = k.sy, z = this.kam.z, wurzel = k.tiefe === 0;
    if (r < .3) return;
    const puls = this.ruhig ? .5 : .5 + .5 * Math.sin(t / 420 + k.phase);
    const licht = Math.max(k.glutJ * .95, k.arbeit ? .4 + .5 * puls : 0, k.h * .7, wurzel ? .75 : 0);
    if (licht > .02) { const q = r * (2.1 + (k.arbeit ? puls * .3 : 0)) + 8; g.globalAlpha = licht * k.a * .8; g.drawImage(this.farbe, x - q, y - q, q * 2, q * 2); }
    g.globalAlpha = k.a;
    const still = k.stand !== 'aktiv' || k.geist;
    if (k.idee) {
      g.fillStyle = k.h > .3 ? 'rgba(236,237,241,.3)' : '#44464d'; g.strokeStyle = k.eigen ? FARBE : '#bcbfc9'; g.lineWidth = 1.2; g.setLineDash([2.5, 2.8]);
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.stroke(); g.setLineDash([]);
      g.fillStyle = k.eigen ? FARBE : '#bcbfc9'; g.beginPath(); g.arc(x, y, 2, 0, TAU); g.fill();
    } else {
      // Kugel mit Licht von links oben
      const f = g.createRadialGradient(x - r * .35, y - r * .45, r * .08, x, y, r);
      if (wurzel) { f.addColorStop(0, '#ffffff'); f.addColorStop(.45, '#e4e5ea'); f.addColorStop(1, '#a4a7b1'); } else if (still) { f.addColorStop(0, '#55575f'); f.addColorStop(1, '#393b40'); } else { f.addColorStop(0, k.tiefe === 1 ? '#b4b7c1' : '#a0a3ae'); f.addColorStop(.6, k.tiefe === 1 ? '#74777f' : '#686b75'); f.addColorStop(1, '#484a52'); }
      g.fillStyle = f; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      if (!wurzel) {
        const gl = Math.max(k.glutJ, k.h, k.arbeit ? .9 : 0);
        g.lineWidth = 1.4 + gl * 1.4; g.setLineDash(still ? [5, 5] : []);
        g.strokeStyle = 'rgba(205,208,218,' + (still ? .6 : .5) + ')'; g.stroke();
        if (gl > .02) { g.globalAlpha = k.a * gl; g.strokeStyle = FARBE; g.stroke(); g.globalAlpha = k.a; }
        g.setLineDash([]);
        // In Arbeit: ein Bogen läuft um die Blase
        if (k.arbeit && !this.ruhig) { const w = t / 620; g.strokeStyle = FARBE; g.lineWidth = 2.4; g.beginPath(); g.arc(x, y, r + 6, w, w + 1.5); g.stroke(); g.beginPath(); g.arc(x, y, r + 6, w + Math.PI, w + Math.PI + .7); g.stroke(); }
      }
    }
    // Zielrahmen: vier Winkel um die Blase unter der Maus oder die gewählte
    if (k.h > .02 && !k.idee) {
      const q = r + 15 - k.h * 6, l = Math.min(11, r * .5); g.globalAlpha = k.a * k.h; g.strokeStyle = FARBE; g.lineWidth = 1.5; g.beginPath();
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.moveTo(x + u * q, y + v * (q - l)); g.lineTo(x + u * q, y + v * q); g.lineTo(x + u * (q - l), y + v * q); }
      g.stroke(); g.globalAlpha = k.a;
    }
    // Feiner Skalenring um die Mitte
    if (wurzel) {
      const dreh = this.ruhig ? 0 : t / 60000; g.strokeStyle = 'rgba(236,237,241,.5)'; g.lineWidth = 1; g.beginPath();
      for (let i = 0; i < 48; i++) { const w = i / 48 * TAU + dreh, a1 = r + 11, a2 = a1 + (i % 12 ? 4 : 9); g.moveTo(x + Math.cos(w) * a1, y + Math.sin(w) * a1); g.lineTo(x + Math.cos(w) * a2, y + Math.sin(w) * a2); }
      g.stroke();
    }
    // Beschriftung: große Blasen innen, kleine darunter. Kleine Namen erscheinen erst, wenn sie lesbar sind.
    const innen = k.tiefe <= 1 && !k.idee, px = wurzel ? 30 : innen ? 15.5 : k.idee ? 11 : k.tiefe === 2 ? 15 : 13, da = Math.max(klemm((px * z - (k.idee ? 7.5 : 5.2)) / 2, 0, 1), k.h) * klemm(k.g * 2 - 1, 0, 1);
    if (da <= .02) return;
    // m: Vergrößerung der Schrift. Weit weg bleibt sie lesbar, unter der Maus wächst sie weich mit.
    const ruhe = Math.min(px * z < 11.5 ? 11.5 / z : px, px * 1.45), m = innen ? r / k.r : (ruhe + (Math.max(ruhe, 13 / z) - ruhe) * k.h) / px;
    const farbe = wurzel ? '#0a0a0a' : innen ? '#fff' : k.h > .3 || k.glutJ > .5 || k.arbeit ? '#fff' : still || k.idee ? '#bcbfc9' : '#eceef3';
    // Ideen stehen neben ihrem Punkt, vom Mutterknoten weg
    const e = k.idee && this.knoten.get(k.in), seite = e ? (k.sx >= e.sx ? 1 : -1) : 0;
    const b = this.schild(k, px, wurzel ? 700 : 600, innen ? k.r * 1.75 : k.idee ? 190 : 128, innen, farbe, seite, m * z * this.d);
    g.globalAlpha = k.a * da;
    g.drawImage(b.bild, x + seite * (r + 6 * m) - b.ax * m, (innen || seite ? y : y + r + px * .38 * m) - b.ay * m, b.b * m, b.h * m);
    g.globalAlpha = 1;
  }

  /**
   * Der Name als fertiges Bild. Direkt gezeichnete Schrift rastet auf ganzen Bildpunkten ein und ruckelt der schwebenden Blase
   * hinterher, ein Bild gleitet genauso weich mit wie die Kugel. ax/ay: Punkt im Bild, der an der Blase hängt.
   */
  schild(k, px, dicke, breit, innen, farbe, seite, scharf) {
    // Etwas feiner als nötig und in Stufen, damit beim Zoomen nicht jedes Bild neu geschrieben wird
    const stufe = klemm(2 ** (Math.ceil(Math.log2(scharf * 1.6) * 2) / 2), .25, 8), art = [k.name, px, breit, farbe, seite].join('|');
    if (k.schild && k.schild.art === art && k.schild.fassung === this.schrift && (k.schild.stufe === stufe || this.neu >= 12)) return k.schild;
    this.neu++;
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = dicke + ' ' + px + 'px "Inter Tight",sans-serif'; g.font = font;
    const z = zeilen(g, k.name, breit), zh = px * (innen ? 1.12 : seite ? 1.2 : 1.14), rand = px * .4, w = Math.max(...z.map((l) => g.measureText(l).width)) + rand * 2, h = z.length * zh + rand * 2;
    c.width = Math.ceil(w * stufe); c.height = Math.ceil(h * stufe);
    g.scale(stufe, stufe); g.font = font; g.textBaseline = 'middle'; g.textAlign = seite > 0 ? 'left' : seite < 0 ? 'right' : 'center'; g.lineJoin = 'round'; g.lineWidth = px * .34; g.strokeStyle = 'rgba(38,39,43,.88)'; g.fillStyle = farbe;
    const ax = seite > 0 ? rand : seite < 0 ? w - rand : w / 2;
    z.forEach((l, i) => { const y = rand + (i + .5) * zh; if (!innen) g.strokeText(l, ax, y); g.fillText(l, ax, y); });
    return (k.schild = { bild: c, art, stufe, fassung: this.schrift, b: c.width / stufe, h: c.height / stufe, ax, ay: innen ? h / 2 - 1 : seite ? h / 2 : rand });
  }
}

const gemerkt = new Map();
function zeilen(g, text, breit) {
  const key = text + '|' + Math.round(breit) + '|' + g.font.replace(/(\d+)\.\d+px/, '$1px');
  let r = gemerkt.get(key); if (r) return r;
  r = ['']; for (const w of text.split(/ |(?<=-)/)) { const l = r[r.length - 1], p = l ? l + (l.endsWith('-') ? '' : ' ') + w : w; if (r[r.length - 1] && g.measureText(p).width > breit) r.push(w); else r[r.length - 1] = p; }
  if (r.length > 3) r = [...r.slice(0, 2), r[2] + ' …'];
  if (gemerkt.size > 4000) gemerkt.clear();
  gemerkt.set(key, r); return r;
}
