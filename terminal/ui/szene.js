// Die 3D-Szene hinter der Mindmap (WebGL): Gelände mit Höhenlinien, Kugeln, Leitungen, Ringe. Rechnet nichts selbst aus,
// sondern zeichnet, was mindmap.js an Orten und Zuständen vorgibt. Ohne Grafikkarte springt mindmap.js mit einer einfachen Zeichnung ein.
import { WebGLRenderer, Scene, PerspectiveCamera, Vector3, Color, Matrix4, Quaternion, Euler, Object3D, Fog, PMREMGenerator, DirectionalLight, HemisphereLight, Mesh, InstancedMesh,
  SphereGeometry, IcosahedronGeometry, OctahedronGeometry, TorusGeometry, RingGeometry, PlaneGeometry, BufferGeometry, InstancedBufferGeometry, BufferAttribute, InstancedBufferAttribute,
  MeshStandardMaterial, MeshBasicMaterial, ShaderMaterial, LineBasicMaterial, LineSegments, Points, DynamicDrawUsage, AdditiveBlending, DoubleSide } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Firewall } from './firewall.js';

export const BLICK = 32, NEBEL = '#33353a', SIGNAL = '#ff6b3d';
const TAU = Math.PI * 2, MAX = 420;

// ---------- Gelände: fester Zufall, damit die Landschaft bei jedem Start gleich aussieht ----------
const zufall = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
function rauschen(x, z) { const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v); return (zufall(i, j) * (1 - a) + zufall(i + 1, j) * a) * (1 - b) + (zufall(i, j + 1) * (1 - a) + zufall(i + 1, j + 1) * a) * b; }
/** Höhe des Geländes: in der Mitte flach, nach außen hügelig */
export function boden(x, z) {
  const weit = Math.hypot(x * .75, z), rand = Math.min(1, Math.max(0, (weit - 260) / 900));
  const h = rauschen(x / 330 + 7, z / 330 + 3) * 150 + rauschen(x / 140 + 31, z / 140 + 17) * 46 + rauschen(x / 60, z / 60) * 10;
  return -70 + (h - 60) * (.2 + rand * 1.5);
}

const GELAENDE_V = 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const GELAENDE_F = `
uniform float zeit, halt, da; varying vec3 vP;
void main(){
  float weit = length(vP.xz * vec2(.74, 1.)), rand = 1. - smoothstep(760., 1500., weit);
  if (rand < .004) discard;
  vec3 n = normalize(cross(dFdx(vP), dFdy(vP))); if (n.y < 0.) n = -n;
  float licht = clamp(dot(n, normalize(vec3(-.55, .62, -.45))), 0., 1.);
  float c = vP.y / 11., w = fwidth(c), l = 1. - smoothstep(.6, 1.7, abs(fract(c - .5) - .5) / max(w, 1e-4));
  l *= 1. - smoothstep(.35, .9, w);
  float g5 = vP.y / 55., w5 = fwidth(g5), l5 = 1. - smoothstep(.8, 2.2, abs(fract(g5 - .5) - .5) / max(w5, 1e-4));
  vec2 q = vP.xz / 120., wq = fwidth(q), gq = abs(fract(q - .5) - .5) / max(wq, vec2(1e-4)); float netz = 1. - smoothstep(.5, 1.5, min(gq.x, gq.y));
  // Suchstrahl: läuft wie bei einem Radar um die Mitte
  float a = fract(atan(vP.z, vP.x) / 6.2831853 - zeit * .045), strahl = pow(a, 9.) * (1. - smoothstep(.975, 1., a)) * smoothstep(40., 260., weit);
  float welle = exp(-pow((weit - fract(zeit * .09) * 1700.) / 34., 2.)) * .5;
  vec3 f = mix(vec3(.165, .171, .185), vec3(.42, .43, .465), licht * licht);
  f += vec3(.62, .64, .69) * (l * .12 + l5 * .2 + netz * .045) * mix(.55, 1., smoothstep(250., 800., weit)) * (1. + strahl * 1.6);
  vec3 s = mix(vec3(.80, .82, .87), vec3(1., .42, .24), halt);
  f += s * (strahl * .13 + welle * .10 * (1. - halt) + halt * l5 * .35);
  gl_FragColor = vec4(f, rand * .96 * da);
}`;

// Leitungen: ein Rohr für alle, gebogen wird erst auf der Grafikkarte
const LEITUNG_V = `
attribute vec2 uw; attribute vec3 iA, iB, iF; attribute vec4 iS; attribute vec3 iP;
varying float vU, vL; varying vec3 vF; varying vec4 vS; varying float vP, vK;
vec3 ort(float u){ vec3 m = (iA + iB) * .5 + vec3(0., iP.z, 0.); return mix(mix(iA, m, u), mix(m, iB, u), u); }
void main(){
  float u = uw.x; vec3 p = ort(u), t = normalize(ort(min(1., u + .02)) - ort(max(0., u - .02)));
  vec3 n = normalize(cross(t, abs(t.y) > .95 ? vec3(1., 0., 0.) : vec3(0., 1., 0.))), b = cross(n, t);
  float fern = -(modelViewMatrix * vec4(p, 1.)).z, r = clamp(iP.y, fern * .00062, fern * .0017);
  vec3 o = n * cos(uw.y) + b * sin(uw.y);
  vU = u; vL = length(iB - iA); vF = iF; vS = iS; vP = iP.x; vK = dot(o, normalize(cameraPosition - p));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p + o * r, 1.);
}`;
const LEITUNG_F = `
uniform float zeit, halt; varying float vU, vL; varying vec3 vF; varying vec4 vS; varying float vP, vK;
void main(){
  if (vU > vS.w) discard;
  float s = vU * vL; if (vS.y > .5 && fract((s - zeit * vS.z * 14.) / 13.) > .55) discard;
  float x = fract(vU * vL / 260. - zeit * vS.z * .16 * (1. - halt) - vP), puls = pow(x, 14.) * step(.01, vS.z);
  vec3 f = vF * (.62 + .5 * clamp(vK, 0., 1.)) + vec3(1.) * puls * .75;
  gl_FragColor = vec4(f, clamp(vS.x + puls * .6 * vS.x, 0., 1.));
}`;
const LICHT_V = 'attribute float gr; attribute vec4 farbe; uniform float mass; varying vec4 vF; void main(){ vF = farbe; vec4 p = modelViewMatrix * vec4(position, 1.); gl_PointSize = min(900., gr * mass / -p.z); gl_Position = projectionMatrix * p; }';
const LICHT_F = 'varying vec4 vF; void main(){ float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard; gl_FragColor = vec4(vF.rgb, vF.a * pow(1. - d, 2.4)); }';

export class Szene {
  constructor(canvas) {
    const r = this.r = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setClearColor(0, 0);
    this.s = new Scene(); this.s.fog = new Fog(NEBEL, 800, 3000); this.k = new PerspectiveCamera(BLICK, 1, 8, 9000);
    this.uhr = { zeit: { value: 0 }, halt: { value: 0 }, da: { value: 0 } };
    const p = new PMREMGenerator(r), raum = new RoomEnvironment(); this.s.environment = p.fromScene(raum, .04).texture; this.s.environmentIntensity = .4; p.dispose(); raum.dispose();
    const sonne = new DirectionalLight('#ffffff', 1.5); sonne.position.set(-600, 900, 380); this.s.add(sonne, new HemisphereLight('#dfe2ea', '#1d1e21', .35));

    const g = new PlaneGeometry(3300, 3000, 210, 190); g.rotateX(-Math.PI / 2);
    const o = g.attributes.position; for (let i = 0; i < o.count; i++) o.setY(i, boden(o.getX(i), o.getZ(i)));
    const land = new Mesh(g, new ShaderMaterial({ uniforms: this.uhr, vertexShader: GELAENDE_V, fragmentShader: GELAENDE_F, transparent: true, side: DoubleSide })); land.renderOrder = -2; this.s.add(land);

    const viele = (geo, mat) => { const m = new InstancedMesh(geo, mat, MAX); m.instanceMatrix.setUsage(DynamicDrawUsage); m.setColorAt(0, new Color()); m.instanceColor.setUsage(DynamicDrawUsage); m.frustumCulled = false; m.count = 0; this.s.add(m); return m; };
    const metall = new MeshStandardMaterial({ color: '#ffffff', metalness: .5, roughness: .38 });
    // Heller Rand gegen den Hintergrund, wie Licht von hinten
    metall.onBeforeCompile = (x) => { x.fragmentShader = x.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * .8 * pow(1. - abs(dot(normal, normalize(vViewPosition))), 3.2);\n#include <opaque_fragment>'); };
    this.kugeln = viele(new SphereGeometry(1, 48, 32), metall);
    this.gitter = viele(new IcosahedronGeometry(1, 1), new MeshBasicMaterial({ wireframe: true }));
    this.ideen = viele(new OctahedronGeometry(1), new MeshStandardMaterial({ metalness: .3, roughness: .4, flatShading: true }));
    // Ringe sind überall gleich fein: aus der Ferne wird das Rohr dicker, sonst zerfiele die Linie in Striche
    const fein = (px) => { const m = new MeshBasicMaterial(); m.onBeforeCompile = (x) => { x.vertexShader = x.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normal * -(modelViewMatrix * instanceMatrix * vec4(position, 1.)).z * ${px} / length(instanceMatrix[0].xyz);`); }; m.customProgramCacheKey = () => 'fein' + px; return m; };
    this.ringe = viele(new TorusGeometry(1, .0001, 6, 96), fein('.0005')); this.bogen = viele(new TorusGeometry(1, .0001, 6, 60, TAU * .3), fein('.0009'));

    const rohr = new InstancedBufferGeometry(), uw = [], ix = [], N = 30, M = 6;
    for (let i = 0; i <= N; i++) for (let j = 0; j < M; j++) { uw.push(i / N, j / M * TAU); if (i < N) { const a = i * M + j, b = i * M + (j + 1) % M; ix.push(a, a + M, b, b, a + M, b + M); } }
    rohr.setAttribute('position', new BufferAttribute(new Float32Array(uw.length / 2 * 3), 3)); rohr.setAttribute('uw', new BufferAttribute(new Float32Array(uw), 2)); rohr.setIndex(ix);
    for (const [n, w] of [['iA', 3], ['iB', 3], ['iF', 3], ['iS', 4], ['iP', 3]]) rohr.setAttribute(n, new InstancedBufferAttribute(new Float32Array(MAX * w), w).setUsage(DynamicDrawUsage));
    this.leitungen = new Mesh(rohr, new ShaderMaterial({ uniforms: this.uhr, vertexShader: LEITUNG_V, fragmentShader: LEITUNG_F, transparent: true, depthWrite: false })); this.leitungen.frustumCulled = false; this.s.add(this.leitungen);

    const lot = new BufferGeometry(); lot.setAttribute('position', new BufferAttribute(new Float32Array(MAX * 6), 3).setUsage(DynamicDrawUsage)); lot.setAttribute('color', new BufferAttribute(new Float32Array(MAX * 8), 4).setUsage(DynamicDrawUsage));
    this.lote = new LineSegments(lot, new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false })); this.lote.frustumCulled = false; this.s.add(this.lote);

    const licht = new BufferGeometry(); licht.setAttribute('position', new BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(DynamicDrawUsage)); licht.setAttribute('gr', new BufferAttribute(new Float32Array(MAX), 1).setUsage(DynamicDrawUsage)); licht.setAttribute('farbe', new BufferAttribute(new Float32Array(MAX * 4), 4).setUsage(DynamicDrawUsage));
    this.mass = { value: 1 }; this.lichter = new Points(licht, new ShaderMaterial({ uniforms: { mass: this.mass }, vertexShader: LICHT_V, fragmentShader: LICHT_F, transparent: true, depthWrite: false, blending: AdditiveBlending })); this.lichter.frustumCulled = false; this.lichter.renderOrder = -1; this.s.add(this.lichter);

    this.wellen = Array.from({ length: 14 }, () => { const m = new Mesh(new RingGeometry(.965, 1, 96), new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false })); m.rotation.x = -Math.PI / 2; m.visible = false; this.s.add(m); return m; });
    this.mauer = new Firewall(this.s, this.uhr, boden);
    this.t = { m: new Matrix4(), q: new Quaternion(), p: new Vector3(), g: new Vector3(), e: new Euler(), c: new Color(), n: new Color(NEBEL), signal: new Color(SIGNAL), weiss: new Color('#ffffff') };
  }

  groesse(b, h, d) { this.r.setPixelRatio(d); this.r.setSize(b, h, false); this.b = b; this.h = h; this.mass.value = h * d / Math.tan(BLICK / 360 * Math.PI); }

  setzen(m, i, x, y, z, g, farbe, dreh) {
    const t = this.t; t.q.identity(); if (dreh) t.q.setFromEuler(t.e.set(dreh[0], dreh[1], dreh[2]));
    m.setMatrixAt(i, t.m.compose(t.p.set(x, y, z), t.q, t.g.set(g, g, g))); m.setColorAt(i, farbe);
  }

  /** @param {object} o { knoten, kanten, wellen, kam: {pos, ziel, abstand}, mitte: [x,y], t, halt, an, ruhig } */
  zeichnen(o) {
    const { t: zt, kam } = o, T = this.t, c = T.c, sek = zt / 1000, n = { kugeln: 0, gitter: 0, ideen: 0, ringe: 0, bogen: 0 }, laeuft = o.ruhig ? 0 : sek;
    this.uhr.zeit.value = laeuft; this.uhr.halt.value = o.halt; this.uhr.da.value = o.da;
    const lp = this.lote.geometry.attributes, gp = this.lichter.geometry.attributes; let l = 0, g = 0;
    const ding = (was, k, y, gr, farbe, dreh) => { if (n[was] < MAX) this.setzen(this[was], n[was]++, k.x, y, k.z, gr, farbe, dreh); };
    // Abdunkeln heißt: zur Farbe des Nebels hin, dann bleibt alles fest und nichts scheint durch
    const ton = (hex, a) => c.set(hex).lerp(T.n, 1 - (.16 + .84 * a));
    for (const k of o.knoten) {
      if (k.g <= .01) continue;
      const r = k.kr * k.g * (1 + k.h * .1), a = k.a, still = k.stand !== 'aktiv' || k.geist;
      if (k.idee) { ding('ideen', k, k.y, r, ton(k.eigen ? '#ffffff' : k.h > .3 ? '#ffffff' : '#a9adb8', a), [0, laeuft * .5 + k.phase, 0]); } else {
        if (still) { ding('gitter', k, k.y, r, ton('#9a9ea9', a * .8), [0, laeuft * .12 + k.phase, 0]); ding('kugeln', k, k.y, r * .52, ton('#5b5e67', a)); } else ding('kugeln', k, k.y, r, ton(k.tiefe === 0 ? '#e9ebf0' : k.arbeit ? '#d08a72' : k.glutJ > .5 ? '#c9ccd5' : ['', '#a7abb6', '#8f939f', '#858995', '#858995'][k.tiefe] || '#858995', a));
        if (k.tiefe === 0) { ding('ringe', k, k.y, r * 1.42, ton('#eceef3', .7 * a), [Math.PI / 2 + Math.sin(laeuft * .3) * .22, Math.cos(laeuft * .23) * .22, 0]); ding('ringe', k, k.y, r * 1.62, ton('#c8cbd4', .5 * a), [Math.PI / 2 - .5, laeuft * .16, 0]); ding('bogen', k, k.y, r * 1.8, ton('#ffffff', .9 * a), [Math.PI / 2, 0, laeuft * .35]); }
        if (k.tiefe === 1) { ding('ringe', k, k.y, r * 1.36, ton('#c8cbd4', .55 * a), [Math.PI / 2, 0, 0]); ding('bogen', k, k.y, r * 1.5, ton('#eceef3', .6 * a), [Math.PI / 2, 0, k.phase - laeuft * .22]); }
        if (k.glutJ > .3 && !k.arbeit) ding('ringe', k, k.y, r * (k.tiefe > 1 ? 1.55 : 1.62), ton('#ffffff', a * k.glutJ), [Math.PI / 2, 0, 0]);
        if (k.arbeit) for (const v of [0, Math.PI]) ding('bogen', k, k.y, r * 1.62, ton(SIGNAL, a), [Math.PI / 2 - .35, 0, laeuft * 1.7 + v]);
        // Lot zum Boden mit Fußring: zeigt, wo die Blase über dem Gelände steht
        if (l < MAX && k.tiefe < 3) {
          const u = boden(k.x, k.z), al = (k.arbeit ? .75 : .34) * a * Math.min(1, k.g) + k.h * .5, f = k.arbeit ? T.signal : T.weiss;
          lp.position.setXYZ(l * 2, k.x, k.y - r, k.z); lp.position.setXYZ(l * 2 + 1, k.x, u, k.z); lp.color.setXYZW(l * 2, f.r, f.g, f.b, al * .25); lp.color.setXYZW(l * 2 + 1, f.r, f.g, f.b, al); l++;
          ding('ringe', k, u + 1.5, Math.max(5, r * .62), ton(k.arbeit ? SIGNAL : '#dfe2ea', a * (.45 + k.h * .5)), [Math.PI / 2, 0, 0]);
        }
      }
      const s = Math.max(k.glutJ * .5, k.arbeit ? .62 + .3 * Math.sin(sek * 2.4 + k.phase) : 0, k.h * .8, k.tiefe === 0 ? .55 : 0) * a * Math.min(1, k.g);
      if (s > .02 && g < MAX) { const f = k.arbeit ? T.signal : T.weiss; gp.position.setXYZ(g, k.x, k.y, k.z); gp.gr.setX(g, r * 5.4); gp.farbe.setXYZW(g, f.r, k.arbeit ? .38 : f.g, k.arbeit ? .2 : f.b, s * .42); g++; }
    }
    for (const was in n) { const m = this[was]; m.count = n[was]; m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    lp.position.needsUpdate = lp.color.needsUpdate = true; this.lote.geometry.setDrawRange(0, l * 2);
    gp.position.needsUpdate = gp.gr.needsUpdate = gp.farbe.needsUpdate = true; this.lichter.geometry.setDrawRange(0, g);

    const a = this.leitungen.geometry.attributes; let i = 0;
    for (const e of o.kanten) {
      const v = e.source, b = e.target; if (b.g <= .01 || i >= MAX) continue;
      const hell = e.hell, al = Math.min(v.a, b.a), f = b.arbeit ? [1, .42, .24] : hell ? [1, 1, 1] : [.74, .76, .81];
      a.iA.setXYZ(i, v.x, v.y, v.z); a.iB.setXYZ(i, b.x, b.y, b.z); a.iF.setXYZ(i, ...f);
      a.iS.setXYZW(i, al * (b.arbeit || hell ? .95 : b.idee ? .4 : .55), b.idee || b.geist || b.stand !== 'aktiv' ? 1 : 0, b.idee || o.ruhig ? 0 : b.arbeit ? 2.4 : hell ? 2 : 1, Math.min(1, b.g));
      a.iP.setXYZ(i, e.lauf, b.idee ? .35 : [0, 2.1, 1.25, .85, .7][b.tiefe] + (hell ? .5 : 0), b.idee ? 4 : Math.hypot(b.x - v.x, b.z - v.z) * .13); i++;
    }
    this.leitungen.geometry.instanceCount = i; for (const q of ['iA', 'iB', 'iF', 'iS', 'iP']) a[q].needsUpdate = true;

    this.wellen.forEach((m, j) => { const w = o.wellen[j]; m.visible = !!w; if (w) { m.position.set(w.k.x, w.k.y, w.k.z); m.scale.setScalar(w.k.kr + 170 * (1 - (1 - w.p) ** 2)); m.material.opacity = (1 - w.p) ** 2 * .9; } });

    this.mauer.zeichnen(o.mauer, sek, o.knoten.length > 0, o.gedimmt, o.ruhig);

    const K = this.k, [mx, my] = o.mitte; K.aspect = this.b / this.h; K.position.set(...kam.pos); K.up.set(0, 1, 0); K.lookAt(...kam.ziel);
    K.setViewOffset(this.b, this.h, this.b / 2 - mx, this.h / 2 - my, this.b, this.h);
    this.s.fog.near = kam.abstand * 1.02; this.s.fog.far = kam.abstand * 2.7;
    this.r.render(this.s, K);
  }
}
