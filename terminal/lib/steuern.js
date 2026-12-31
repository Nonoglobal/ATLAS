'use strict';
// Schickt Befehle an alle PCs (Pause, Update-Pflicht) und liest, welche PCs es gibt.
// Jeder Befehl wird mit dem geheimen Schlüssel dieses PCs unterschrieben (gemeinsam/steuerung.js).
const S = require('../gemeinsam/steuerung');
const { compareVersions } = require('../gemeinsam/updater');
const F = require('../gemeinsam/freigabe');

class Steuern {
  /** @param {object} o { quelle, speicher: Repo-Name, kanal: Release-Name, geheim: () => Schlüssel oder null } */
  constructor(o) { Object.assign(this, o); }
  schluessel() { const g = this.geheim(); if (!g) throw new Error('Auf diesem PC gibt es noch keinen Schlüssel. Bitte unter „Verbindung“ einrichten.'); return g; }
  async holen(p) {
    const j = await this.quelle.api('/contents/' + p, { repo: this.speicher, ok: [404] });
    return j ? { sha: j.sha, json: JSON.parse(Buffer.from(j.content, 'base64').toString('utf8')) } : null;
  }

  async lesen() {
    const f = await this.holen(S.BEFEHLE), b = f && S.pruefen(S.oeffentlich(this.schluessel()).sign, f.json);
    return { sha: f && f.sha, befehle: b || { v: 1, nr: 0, pause: null, pflicht: {} } };
  }

  /** Ändert die Befehle mit fn(befehle). Bei gleichzeitigem Schreiben neu laden. */
  async aendern(fn) {
    for (let i = 0; ; i++) {
      const { sha, befehle } = await this.lesen(), p = befehle.pause, jetzt = Date.now();
      const neu = { v: 1, nr: Math.max(befehle.nr + 1, Math.floor(jetzt / 1000)), am: new Date(jetzt).toISOString(), pflicht: befehle.pflicht, schau: befehle.schau || '', still: !!befehle.still,
        pause: p && p.bis > jetzt ? { ...p, von: new Date(p.von).toISOString(), bis: new Date(p.bis).toISOString() } : null };
      fn(neu);
      const datei = S.unterschreiben(this.schluessel(), neu);
      try {
        await this.quelle.api('/contents/' + S.BEFEHLE, { method: 'PUT', repo: this.speicher, body: { message: 'TransOil: Steuerung', content: Buffer.from(JSON.stringify(datei)).toString('base64'), ...(sha ? { sha } : {}) } });
        return S.pruefen(S.oeffentlich(this.schluessel()).sign, datei);
      } catch (e) {
        if (e.code !== 'conflict' || i >= 4) throw e;
        await new Promise((r) => setTimeout(r, 200 + Math.random() * 500));
      }
    }
  }

  pause({ minuten, text, ausser }) {
    const m = Math.round(Number(minuten));
    if (!(m >= 5 && m <= 1440)) throw new Error('Eine Pause dauert zwischen 5 Minuten und 24 Stunden.');
    return this.aendern((b) => {
      const jetzt = Date.now();
      b.pause = { von: new Date(jetzt).toISOString(), bis: new Date(jetzt + m * 60e3).toISOString(), text: String(text || '').trim().slice(0, 200), ausser: (ausser || []).map(String) };
    });
  }
  pauseEnde({ version = '' } = {}) {
    return this.aendern((b) => { b.pause = null; if (version) b.pflicht = { '*': { mindest: version, am: b.am } }; });
  }
  /** id: ein PC oder '*' für alle. version leer: Pflicht aufheben. */
  pflicht(id, version) {
    return this.aendern((b) => { b.pflicht = { ...b.pflicht }; if (version) b.pflicht[id] = { mindest: version, am: b.am }; else delete b.pflicht[id]; });
  }

  /** Dürfen sich PCs im Hintergrund aktualisieren, solange TransOil dort geschlossen ist? */
  still(an) { return this.aendern((b) => { b.still = !!an; }); }

  /** Allen PCs sagen, dass es etwas Neues gibt: sie sehen dann in unter einer Minute nach. */
  schau() { return this.aendern((b) => { b.schau = b.am; }); }

  // ---------- Warteliste und Veröffentlichen ----------
  async warteliste() { return F.versionen(await this.quelle.api('/releases?per_page=50', { repo: this.speicher, cache: true }), this.kanal); }
  async veroeffentlichen(version, art) {
    const l = F.versionen(await this.quelle.api('/releases?per_page=50', { repo: this.speicher }), this.kanal);
    const um = (id, name) => this.quelle.api('/releases/assets/' + id, { method: 'PATCH', repo: this.speicher, body: { name } });
    // Im Hintergrund: ein normales Update, das sich geschlossene PCs selbst holen. Erst einschalten, sonst käme es bei einem Fehler nur als normales hinaus
    if (art === 'still') { if (!l.some((v) => v.version === version)) throw new Error('Version ' + version + ' liegt nicht bereit.'); await this.still(true); }
    if (art === 'zurueck') await F.zuruecknehmen(l, version, um); else await F.veroeffentlichen(l, version, art === 'klein', um);
    if (this.geheim()) await this.schau().catch(() => {}); // sonst merken es die PCs beim nächsten Nachsehen (alle 30 Minuten)
  }

  async pcs() {
    const g = this.schluessel(), liste = await this.quelle.api('/contents/' + S.PC_ORDNER, { repo: this.speicher, ok: [404] }) || [];
    this.pcCache = this.pcCache || new Map();
    const out = await Promise.all(liste.filter((f) => /\.json$/.test(f.name)).map(async (f) => {
      if (!this.pcCache.has(f.sha)) this.pcCache.set(f.sha, S.pcLesen(g, (await this.holen(f.path)).json));
      return this.pcCache.get(f.sha);
    }));
    return out.filter(Boolean).sort((a, b) => String(b.start).localeCompare(String(a.start)));
  }
}

/** Wie viele Versionen fehlen einem PC? */
function rueckstand(version, versionen) { return versionen.filter((v) => compareVersions(v, version) > 0).length; }

module.exports = { Steuern, rueckstand };
