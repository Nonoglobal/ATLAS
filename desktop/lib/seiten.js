'use strict';
// Kleine Updates ohne Neustart: nur die Seiten (HTML, CSS, JS, Bilder), nicht das Windows-Programm selbst.
// Neben dem Setup liegt im Release ein Paket TransOil-Seiten-<Version>-<Programmstand>.gz mit eigener Unterschrift (.sig).
// Es gilt nur für Programme mit genau demselben Programmstand. Freigegeben wird es im Terminal Dev. Wird es dort
// zurückgenommen, kehren die PCs von selbst zum Stand davor zurück.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { verify, SEITEN } = require('./signing');
const { compareVersions } = require('./updater');

const PAKET_RE = /^TransOil-Seiten-(\d+\.\d+\.\d+)-([0-9a-f]{12})\.gz$/;
const MAX = 60 * 1024 * 1024;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Kennzahl von allem, was nicht zu den Seiten gehört. Gleich heißt: neue Seiten passen zu diesem Programm. */
function programmstand(ordner) {
  const h = crypto.createHash('sha256'), dazu = (n, t) => h.update(n + '\0' + String(t).replace(/\r\n/g, '\n') + '\0');
  const gehe = (d) => { for (const e of fs.readdirSync(path.join(ordner, d), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const p = d + '/' + e.name; if (e.isDirectory()) gehe(p); else dazu(p, fs.readFileSync(path.join(ordner, p), /\.(js|html|css|json|ps1)$/.test(p) ? 'utf8' : 'latin1')); } };
  for (const f of ['config.js', 'main.js', 'preload.js', 'steuerung.json']) dazu(f, fs.readFileSync(path.join(ordner, f), 'utf8'));
  gehe('lib'); gehe('ui');
  const p = JSON.parse(fs.readFileSync(path.join(ordner, 'package.json'), 'utf8'));
  dazu('package.json', JSON.stringify([p.dependencies, p.devDependencies.electron, p.build]));
  return h.digest('hex').slice(0, 12);
}

/** Baut ein Paket aus dem fertigen Ordner web/. */
function packen({ web, version, programm, titel, aenderungen }) {
  const dateien = {};
  const gehe = (d) => { for (const e of fs.readdirSync(path.join(web, d), { withFileTypes: true })) { const p = d ? d + '/' + e.name : e.name; if (e.isDirectory()) gehe(p); else dateien[p] = fs.readFileSync(path.join(web, p)).toString('base64'); } };
  gehe('');
  return zlib.gzipSync(Buffer.from(JSON.stringify({ v: 1, version, programm, titel, aenderungen, dateien })), { level: 9 });
}

class Seiten {
  /**
   * @param {object} o { dir, web, version, programm, publicKey, updater, neu(info) }
   * neu({ version, titel, zurueck }) wird gerufen, wenn andere Seiten gelten
   */
  constructor(o) {
    Object.assign(this, o);
    this.akt = null; // { version, titel, aenderungen, dateien: Map }
    this.module = new Map();
    this.an = !!(o.programm && o.publicKey);
    if (this.an) this.gemerktes();
  }

  get stand() { return this.akt ? this.akt.version : this.version; }
  lesen(p) { return this.akt ? this.akt.dateien.get(p.replace(/^\//, '')) || null : null; }
  /** kalk.js wird auch vom Programm selbst gebraucht: immer die Fassung, die gerade gilt. */
  modul(p) {
    if (!this.module.has(p)) {
      const b = this.lesen(p);
      if (!b) this.module.set(p, require(path.join(this.web, p)));
      else { const m = { exports: {} }; require('vm').runInThisContext('(function(module,exports){' + b.toString('utf8') + '\n})', { filename: p })(m, m.exports); this.module.set(p, m.exports); }
    }
    return this.module.get(p);
  }

  pruefen(paket, sig, version) {
    if (!sig || sig.version !== version || sig.size !== paket.length || !verify(this.publicKey, sig, SEITEN) || sha(paket) !== sig.sha256) throw new Error('Unterschrift passt nicht.');
    const d = JSON.parse(zlib.gunzipSync(paket, { maxOutputLength: MAX * 2 }).toString('utf8'));
    if (d.v !== 1 || d.version !== version || d.programm !== this.programm || !d.dateien['index.html']) throw new Error('Paket passt nicht zu diesem Programm.');
    return { version, titel: String(d.titel || '').slice(0, 200), aenderungen: Array.isArray(d.aenderungen) ? d.aenderungen : null, dateien: new Map(Object.entries(d.dateien).map(([k, v]) => [k, Buffer.from(v, 'base64')])) };
  }

  dateien() { return { paket: path.join(this.dir, 'seiten.gz'), sig: path.join(this.dir, 'seiten.sig') }; }
  gemerktes() {
    const f = this.dateien();
    try {
      const sig = JSON.parse(fs.readFileSync(f.sig, 'utf8'));
      if (compareVersions(sig.version, this.version) > 0) { this.akt = this.pruefen(fs.readFileSync(f.paket), sig, sig.version); return; }
    } catch (e) { /* keins da oder beschädigt: eingebaute Seiten */ }
    this.vergessen();
  }
  vergessen() { for (const f of Object.values(this.dateien())) { try { fs.unlinkSync(f); } catch (e) { /* gab es nicht */ } } }

  /** Vergleicht mit den freigegebenen Paketen. Gibt die Version zurück, die auf diesem PC gelten soll. */
  async abgleichen(releases) {
    if (!this.an) return this.version;
    const da = [];
    for (const r of releases) {
      if (!r || !this.updater.channels.includes(r.tag_name)) continue;
      for (const a of r.assets || []) {
        const m = PAKET_RE.exec(a.name), s = m && r.assets.find((x) => x.name === a.name + '.sig');
        if (s && m[2] === this.programm && a.size > 0 && a.size < MAX && s.size < 4096 && compareVersions(m[1], this.version) > 0) da.push({ version: m[1], id: a.id, sigId: s.id });
      }
    }
    da.sort((a, b) => compareVersions(b.version, a.version));
    const soll = da[0];
    if ((soll ? soll.version : this.version) === this.stand) return this.stand;
    if (!soll) { const alt = this.akt; this.akt = null; this.vergessen(); this.wechsel(true, alt); return this.stand; }
    const zurueck = compareVersions(soll.version, this.stand) < 0;
    try {
      const sig = JSON.parse(await (await this.updater.asset(soll.sigId)).text());
      const paket = Buffer.from(await (await this.updater.asset(soll.id)).arrayBuffer());
      const neu = this.pruefen(paket, sig, soll.version);
      try {
        const f = this.dateien();
        fs.mkdirSync(this.dir, { recursive: true });
        fs.writeFileSync(f.paket + '.neu', paket); this.vergessen();
        fs.renameSync(f.paket + '.neu', f.paket); fs.writeFileSync(f.sig, JSON.stringify(sig));
      } catch (e) { /* gilt trotzdem bis zum Beenden */ }
      this.akt = neu;
      this.wechsel(zurueck);
    } catch (e) { /* kein Internet oder kaputt: es bleibt, wie es ist */ return zurueck ? this.stand : soll.version; }
    return this.stand;
  }
  wechsel(zurueck) { this.module.clear(); this.neu({ version: this.stand, titel: this.akt && !zurueck ? this.akt.titel : '', zurueck }); }
}

module.exports = { Seiten, programmstand, packen, PAKET_RE };
