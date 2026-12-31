// Firewall rund um die Mindmap. Reine Optik: sie zeigt nichts Gemessenes, die Einschläge sind erfunden.
import { Mesh, BufferGeometry, BufferAttribute, ShaderMaterial, CanvasTexture, DoubleSide, LineSegments, Vector4, DynamicDrawUsage } from 'three';

const TAU = Math.PI * 2, TEILE = 288, WABE = 15, FUNKEN = 6, TAKT = 4.6, FLUG = .5; // FLUG: Anteil des Takts, bis der Funke an der Wand ist
export const WANDHOCH = 104;

const V = 'attribute float lauf; attribute float hoch; varying float vS, vH; varying vec3 vP; void main(){ vS = lauf; vH = hoch; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const F = `
uniform float zeit, halt, da, stark, umfang; uniform vec4 treffer[${FUNKEN}]; uniform sampler2D schrift; varying float vS, vH; varying vec3 vP;
float wuerfel(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  // Wabenmuster: Abstand zum Rand der Wabe und ihre Nummer
  vec2 r = vec2(1.7320508, 3.), p = vec2(vS, vH) / ${WABE}. , a = mod(p, r) - r * .5, b = mod(p - r * .5, r) - r * .5, q = dot(a, a) < dot(b, b) ? a : b, nr = p - q;
  vec2 e = abs(q); float rand = .8660254 - max(e.x, dot(e, vec2(.5, .8660254))), w = max(fwidth(p.x), fwidth(p.y));
  nr.x = mod(nr.x + .01, umfang / ${WABE}.); float z = wuerfel(floor(nr * 4.)), linie = 1. - smoothstep(w * .5, w * 1.7 + .03, rand);
  float h = vH / ${WANDHOCH}., auf = smoothstep(h - .02, h + .02, da * 1.05), oben = 1. - smoothstep(0., .035 + w * .12, 1. - h), unten = exp(-h * 7.);
  float zelle = pow(.5 + .5 * sin(zeit * (.35 + z * .7) + z * 40.), 10.) * .16;
  // Lichtband, das langsam um die Mauer läuft
  float lauf = fract(vS / umfang * 2. - zeit * .05), band = pow(lauf, 8.) * (1. - smoothstep(.93, 1., lauf));
  float al = .05 + linie * (.25 + .34 * band) + zelle + oben * .75 + unten * .30 + band * .05;
  vec3 f = mix(vec3(.80, .82, .87), vec3(1., .42, .24), halt * .8);
  // Einschlag: Waben leuchten auf, ein Ring läuft hinaus
  float glut = 0.;
  for (int i = 0; i < ${FUNKEN}; i++) { float t = treffer[i].w; if (t < 0.) continue; float d = distance(vP, treffer[i].xyz);
    glut += (1. - t) * (1. - t) * (exp(-d * d / 900.) * (.35 + .65 * linie) + exp(-pow((d - t * 150.) / 9., 2.)) * (.25 + linie) * .8); }
  glut = min(glut, 1.); f = mix(f, vec3(1., .42, .24), glut); al += glut * .85;
  // Viermal steht das Wort in der Mauer, eines davon genau vor der Startansicht
  vec2 u = vec2(fract(vS / umfang * 4. - .3), (h - .24) / .56); if (!gl_FrontFacing) u.x = 1. - u.x; u.x = (u.x - .5) * umfang / 4. / (${WANDHOCH}. * .56 * 8.) + .5;
  bool feld = u.x > 0. && u.x < 1. && u.y > 0. && u.y < 1.; float wort = feld ? texture2D(schrift, u).r : 0.;
  float ruhe = smoothstep(-.03, .04, u.x) * smoothstep(1.03, .96, u.x) * smoothstep(-.1, .1, u.y) * smoothstep(1.1, .9, u.y); al = mix(al, max(.05, al * .3), ruhe * (1. - glut)); al = mix(al, 1.1, wort * .9); f = mix(f, vec3(1.), wort);
  gl_FragColor = vec4(f, clamp(al * (gl_FrontFacing ? .8 : 1.) * stark, 0., 1.) * auf);
}`;
const FV = 'attribute float hell; varying float vA; void main(){ vA = hell; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const FF = 'uniform float stark; varying float vA; void main(){ gl_FragColor = vec4(1., .47, .29, vA * stark); }';

const zufall = (n) => { const s = Math.sin(n * 91.7 + 4.1) * 43758.5453; return s - Math.floor(s); };

export class Firewall {
  constructor(szene, uhr, boden) {
    this.boden = boden; this.form = null; this.da = 0;
    const g = this.g = new BufferGeometry(), n = (TEILE + 1) * 2, ix = [];
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('lauf', new BufferAttribute(new Float32Array(n), 1)); g.setAttribute('hoch', new BufferAttribute(new Float32Array(n), 1));
    for (let i = 0; i < TEILE; i++) { const a = i * 2; ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } g.setIndex(ix);
    const c = document.createElement('canvas'), tafel = new CanvasTexture(c); c.width = 1024; c.height = 128;
    const malen = () => { const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 128); x.fillStyle = '#fff'; x.font = '500 104px "JetBrains Mono",monospace'; x.letterSpacing = '34px'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('FIREWALL', 529, 68); tafel.needsUpdate = true; };
    malen(); document.fonts.load('500 104px "JetBrains Mono"').then(malen, () => {}); tafel.generateMipmaps = true;
    this.u = { zeit: uhr.zeit, halt: uhr.halt, da: { value: 0 }, stark: { value: 1 }, umfang: { value: 1 }, schrift: { value: tafel }, treffer: { value: Array.from({ length: FUNKEN }, () => new Vector4(0, 0, 0, -1)) } };
    const m = this.wand = new Mesh(g, new ShaderMaterial({ uniforms: this.u, vertexShader: V, fragmentShader: F, transparent: true, depthWrite: false, side: DoubleSide })); m.frustumCulled = false; m.renderOrder = 2; m.visible = false; szene.add(m);
    const f = this.f = new BufferGeometry(); f.setAttribute('position', new BufferAttribute(new Float32Array(FUNKEN * 6), 3).setUsage(DynamicDrawUsage)); f.setAttribute('hell', new BufferAttribute(new Float32Array(FUNKEN * 2), 1).setUsage(DynamicDrawUsage));
    this.funken = new LineSegments(f, new ShaderMaterial({ uniforms: { stark: this.u.stark }, vertexShader: FV, fragmentShader: FF, transparent: true, depthWrite: false })); this.funken.frustumCulled = false; this.funken.renderOrder = 3; szene.add(this.funken);
  }

  /** Punkt auf der Mauer, h über dem Fuß */
  ort(w, h) { const e = this.form, x = e.x + Math.cos(w) * e.rx, z = e.z + Math.sin(w) * e.rz; return [x, this.fuss(w) + h, z]; }
  // Der Fuß folgt dem Gelände nur grob, damit die Oberkante ruhig läuft
  fuss(w) { let s = 0; const e = this.form; for (let i = -3; i <= 3; i++) s += this.boden(e.x + Math.cos(w + i * .05) * e.rx, e.z + Math.sin(w + i * .05) * e.rz); return s / 7 - 4; }

  stellen(form) {
    this.form = form; const p = this.g.attributes; let s = 0, vor = null; const l = [];
    for (let i = 0; i <= TEILE; i++) { const o = this.ort(i / TEILE * TAU, 0); if (vor) s += Math.hypot(o[0] - vor[0], o[2] - vor[2]); vor = o; l.push([o, s]); }
    // Ganze Zahl von Waben, sonst sieht man eine Naht
    const ganz = Math.round(s / (WABE * 1.7320508)) * WABE * 1.7320508; this.u.umfang.value = ganz;
    l.forEach(([o, q], i) => { for (const h of [0, 1]) { const j = i * 2 + h; p.position.setXYZ(j, o[0], o[1] + h * WANDHOCH, o[2]); p.lauf.setX(j, q / s * ganz); p.hoch.setX(j, h * WANDHOCH); } });
    for (const a of Object.values(p)) a.needsUpdate = true;
  }

  zeichnen(form, sek, an, stark, ruhig) {
    if (!form) return; if (form !== this.form) this.stellen(form);
    this.wand.visible = this.funken.visible = an; if (!an) { this.da = 0; this.ab = null; return; }
    this.ab ??= sek; this.da = ruhig ? 1 : Math.min(1, Math.max(0, (sek - this.ab - 1.4) / 1.8)); this.u.da.value = 1 - (1 - this.da) ** 3; this.u.stark.value = stark;
    const p = this.f.attributes.position, h = this.f.attributes.hell;
    for (let i = 0; i < FUNKEN; i++) {
      const q = sek / TAKT + i / FUNKEN, runde = Math.floor(q), t = q - runde, v = this.u.treffer.value[i], n = runde * FUNKEN + i, w = zufall(n) * TAU;
      if (ruhig || this.da < 1) { v.w = -1; h.setX(i * 2, 0); h.setX(i * 2 + 1, 0); continue; }
      const o = this.ort(w, 22 + zufall(n + .5) * 44), aus = [Math.cos(w) * this.form.rz, Math.sin(w) * this.form.rx], l = Math.hypot(...aus); v.set(...o, t < FLUG ? -1 : (t - FLUG) / (1 - FLUG));
      const weg = (1 - t / FLUG) * 420, lang = Math.min(70, 420 - weg);
      [weg, weg + lang].forEach((d, j) => { p.setXYZ(i * 2 + j, o[0] + aus[0] / l * d, o[1] + d * .22, o[2] + aus[1] / l * d); h.setX(i * 2 + j, t < FLUG ? (j ? 0 : Math.min(1, t * 6)) : 0); });
    }
    p.needsUpdate = h.needsUpdate = true;
  }
}
