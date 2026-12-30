'use strict';
// Holt den Stand des Hauptprogramms: Code, Verlauf der Änderungen, Arbeiten, die gerade laufen, und die Versionen.
// Alles kommt aus dem GitHub-Repo. Liegt TransOil später auf einem Server, wird nur diese Datei ausgetauscht.
const fs = require('fs');
const path = require('path');
const { blasen, noetig, vergleich } = require('./karte');

const KARTE = 'terminal/karte.json';
const WORKFLOW = 'desktop-windows.yml';

class QuelleFehler extends Error { constructor(m, code) { super(m); this.code = code; } }

class Quelle {
  /** @param {object} o  { fetch, owner, repo, branch, apiBase, rawBase, token(), dir } */
  constructor(o) {
    Object.assign(this, { apiBase: 'https://api.github.com', rawBase: 'https://raw.githubusercontent.com', branch: 'main', token: () => '' }, o);
    this.etags = new Map();
    this.staende = new Map(); // Commit -> { pfade, dateien }
    this.texte = new Map(); // Prüfsumme -> Text, damit gleiche Dateien nur einmal im Speicher liegen
    fs.mkdirSync(path.join(this.dir, 'dateien'), { recursive: true });
    fs.mkdirSync(path.join(this.dir, 'baeume'), { recursive: true });
  }

  /** GitHub-API. Mit cache: true zählt eine unveränderte Antwort nicht gegen das Limit. */
  async api(p, { method = 'GET', body, cache = false, repo = this.repo, ok = [] } = {}) {
    const url = this.apiBase + '/repos/' + this.owner + '/' + repo + p, alt = cache ? this.etags.get(url) : null, token = this.token();
    let res;
    try {
      res = await this.fetch(url, { method, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'TransOil-Terminal-Dev',
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(alt ? { 'If-None-Match': alt.etag } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw new QuelleFehler('Keine Verbindung zu GitHub. Bitte Internet prüfen.', 'offline'); }
    if (res.status === 304 && alt) return alt.json;
    if (ok.includes(res.status)) return null;
    if (!res.ok) {
      let j = {};
      try { j = await res.json(); } catch (e) { /* ohne Text */ }
      const limit = res.status === 429 || (res.status === 403 && /rate limit/i.test(j.message || ''));
      if (limit) throw new QuelleFehler(token ? 'GitHub bremst gerade. In ein paar Minuten geht es weiter.' : 'GitHub lässt ohne Verbindung nur wenige Abfragen pro Stunde zu. Unter „Verbindung“ einmal verbinden, dann ist das Limit weg.', 'limit');
      if (res.status === 401) throw new QuelleFehler('Der GitHub-Zugang gilt nicht mehr. Bitte unter „Verbindung“ erneuern.', 'auth');
      if (res.status === 403) throw new QuelleFehler('Dem GitHub-Zugang fehlt dafür das Recht. Unter „Verbindung“ steht, welche er braucht.', 'auth');
      throw new QuelleFehler('GitHub meldet Fehler ' + res.status + (j.message ? ' (' + j.message + ')' : '') + '.', res.status === 404 ? 'fehlt' : res.status === 409 || res.status === 422 ? 'conflict' : 'http');
    }
    const json = res.status === 204 ? {} : await res.json();
    const etag = cache && res.headers && res.headers.get && res.headers.get('etag');
    if (etag) this.etags.set(url, { etag, json });
    return json;
  }

  /** Alle Dateien eines Commits: Pfad -> Prüfsumme. Ändert sich nie, wird darum gemerkt. */
  async baum(sha) {
    const f = path.join(this.dir, 'baeume', sha + '.json');
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* holen */ }
    const t = await this.api('/git/trees/' + sha + '?recursive=1');
    const out = Object.fromEntries(t.tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
    fs.writeFileSync(f, JSON.stringify(out));
    return out;
  }

  async datei(commit, p, blob) {
    if (this.texte.has(blob)) return this.texte.get(blob);
    const f = path.join(this.dir, 'dateien', blob);
    try { const t = fs.readFileSync(f, 'utf8'); this.texte.set(blob, t); return t; } catch (e) { /* holen */ }
    let res;
    try { res = await this.fetch(this.rawBase + '/' + this.owner + '/' + this.repo + '/' + commit + '/' + p.split('/').map(encodeURIComponent).join('/')); } catch (e) { throw new QuelleFehler('Keine Verbindung zu GitHub. Bitte Internet prüfen.', 'offline'); }
    if (!res.ok) throw new QuelleFehler('Datei ' + p + ' lässt sich nicht laden (Fehler ' + res.status + ').', 'http');
    const text = await res.text();
    fs.writeFileSync(f, text);
    this.texte.set(blob, text);
    return text;
  }

  /** Dateien, die für die Landkarte gebraucht werden. */
  async stand(commit) {
    if (this.staende.has(commit)) return this.staende.get(commit);
    const baum = await this.baum(commit), pfade = Object.keys(baum), dateien = {}, offen = noetig(pfade);
    const holen = async () => { while (offen.length) { const p = offen.shift(); dateien[p] = await this.datei(commit, p, baum[p]); } };
    await Promise.all(Array.from({ length: 6 }, holen));
    const s = { commit, pfade, dateien, baum };
    this.staende.set(commit, s);
    return s;
  }

  /** Blasen eines Standes, nur einmal ausgerechnet. */
  blasen(karte, s) {
    if (!s.merk || s.merk.karte !== karte) s.merk = { karte, blasen: blasen(karte, s.dateien, s.pfade) };
    return s.merk.blasen;
  }

  /** Älterer Stand mit der heutigen Karte. Wo ein Textstück damals anders hieß, hilft die Karte von damals. */
  blasenAlt(karte, s) {
    const l = this.blasen(karte, s), eigen = this.karteAus(s, null);
    if (!eigen || eigen === karte || !l.some((b) => b.fehler.length)) return l;
    const damals = new Map(blasen(eigen, s.dateien, s.pfade).map((b) => [b.id, b]));
    return l.map((b) => { const d = b.fehler.length && damals.get(b.id); return d && !d.fehler.length ? d : b; });
  }

  karteAus(s, ersatz) {
    if (s.karte) return s.karte;
    try { const k = JSON.parse(s.dateien[KARTE]); if (k && Array.isArray(k.blasen)) return (s.karte = k); } catch (e) { /* alter Stand ohne Karte */ }
    return ersatz;
  }

  /** Hauptlinie: jede Zusammenführung und jeder direkte Commit, neueste zuerst. */
  linie(commits) {
    const nach = new Map(commits.map((c) => [c.sha, c])), out = [];
    for (let c = commits[0]; c; c = nach.get(c.parents[0] && c.parents[0].sha)) out.push(c);
    return out;
  }

  /** @param {object} ersatzKarte  mitgelieferte Karte, solange im Repo noch keine liegt */
  async laden(ersatzKarte, melde = () => {}) {
    const commits = await this.api('/commits?sha=' + this.branch + '&per_page=100', { cache: true });
    const linie = this.linie(commits).slice(0, this.token() ? 41 : 16);
    melde('Code laden');
    const jetzt = await this.stand(linie[0].sha), karte = this.karteAus(jetzt, ersatzKarte);
    const heute = this.blasen(karte, jetzt);

    melde('Änderungen vergleichen');
    const verlauf = [];
    let danach = heute;
    for (let i = 0; i + 1 < linie.length; i++) {
      const c = linie[i];
      let v;
      try { v = await this.stand(linie[i + 1].sha); } catch (e) { if (i > 2) break; throw e; }
      const vorher = this.blasenAlt(karte, v), d = vergleich(vorher, danach);
      verlauf.push({ sha: c.sha, vor: linie[i + 1].sha, datum: c.commit.committer.date, ...titel(c.commit.message), ...d });
      danach = vorher;
    }
    // Erster Stand ist ein Vergleich über alle Blasen: Was es am Anfang der Liste nicht gab, ist seither neu
    melde('Laufende Arbeiten suchen');
    const [arbeiten, versionen] = await Promise.all([this.arbeiten(karte).catch(() => []), this.versionen().catch(() => ({ alle: [] }))]);
    const basis = /"version":\s*"(\d+\.\d+)\./.exec(jetzt.dateien['desktop/package.json'] || '');
    const name = (n) => (basis ? basis[1] : '2.2') + '.' + n;
    for (const v of verlauf) { const r = versionen.alle.find((x) => x.sha === v.sha); if (r) v.version = name(r.nr); }
    const fertig = versionen.alle.find((r) => r.ok), baut = versionen.alle.find((r) => r.laeuft);
    let steuerung = null;
    try { steuerung = JSON.parse(await this.datei(linie[0].sha, 'desktop/steuerung.json', jetzt.baum['desktop/steuerung.json'])); } catch (e) { /* noch ohne */ }
    return { commit: linie[0].sha, blasen: heute, verlauf, arbeiten, version: fertig ? name(fertig.nr) : '', versionen: versionen.alle.filter((r) => r.ok).map((r) => name(r.nr)), baut: baut ? name(baut.nr) : '', steuerung, geladen: new Date().toISOString() };
  }

  /** Offene Pull Requests: daran wird gerade gearbeitet. */
  async arbeiten(karte) {
    const prs = await this.api('/pulls?state=open&per_page=20', { cache: true }), out = [];
    for (const p of prs) {
      if (!p.head.repo || p.head.repo.full_name.toLowerCase() !== (this.owner + '/' + this.repo).toLowerCase()) continue;
      const a = { pr: p.number, titel: p.title, link: p.html_url, branch: p.head.ref, sha: p.head.sha, von: p.created_at, neu: [], geaendert: [], weg: [], frisch: [] };
      try {
        const cmp = await this.api('/compare/' + this.branch + '...' + p.head.sha + '?per_page=1', { cache: true });
        const [alt, neu] = [await this.stand(cmp.merge_base_commit.sha), await this.stand(p.head.sha)];
        const k = this.karteAus(neu, karte), b = this.blasen(k, neu);
        Object.assign(a, vergleich(this.blasenAlt(k, alt), b));
        // Ganz neue Blasen, die es auf main noch nicht gibt, mit Namen und Platz mitgeben
        const da = new Set(karte.blasen.map((x) => x.id));
        a.frisch = b.filter((x) => a.neu.includes(x.id) && !da.has(x.id)).map(({ id, name, text, in: eltern }) => ({ id, name, text, in: eltern }));
      } catch (e) { if (e.code === 'offline' || e.code === 'limit') throw e; }
      out.push(a);
    }
    return out;
  }

  async versionen() {
    const r = await this.api('/actions/workflows/' + WORKFLOW + '/runs?branch=' + this.branch + '&per_page=60', { cache: true });
    return { alle: r.workflow_runs.filter((x) => x.event !== 'pull_request').map((x) => ({ nr: x.run_number, sha: x.head_sha, ok: x.conclusion === 'success', laeuft: x.status !== 'completed' })) };
  }

  /** Prüfung eines Commits: 'keine', 'laeuft', 'gut' oder 'fehler' */
  async pruefung(sha) {
    const r = await this.api('/actions/runs?head_sha=' + sha + '&per_page=20');
    const l = r.workflow_runs.filter((x) => String(x.path || '').includes('desktop-windows'));
    if (!l.length) return { stand: 'keine', link: '' };
    const x = l[0];
    return { stand: x.status !== 'completed' ? 'laeuft' : x.conclusion === 'success' ? 'gut' : 'fehler', link: x.html_url };
  }

  /** Alter und neuer Code einer Blase bei einer Änderung. */
  async unterschied(id, vor, nach, ersatzKarte) {
    const [a, n] = [await this.stand(vor), await this.stand(nach)], k = this.karteAus(n, ersatzKarte);
    const teile = (s) => { const b = this.blasenAlt(k, s).find((x) => x.id === id); return b ? b.stellen : []; };
    const alt = teile(a), neu = teile(n), out = [], b = k.blasen.find((x) => x.id === id), code = b ? b.code || [] : [[id.replace(/^datei:/, '')]];
    // Stellen gehören über ihre Datei und Reihenfolge zusammen
    const zaehler = {};
    for (const [d] of code) {
      const i = zaehler[d] = (zaehler[d] || 0) + 1, von = (l) => l.filter((x) => x.datei === d)[i - 1];
      const x = von(alt), y = von(neu);
      if ((x ? x.text : '') !== (y ? y.text : '')) out.push({ datei: d, alt: x ? x.text : '', neu: y ? y.text : '' });
    }
    return out;
  }
}

/** Aus „Merge pull request #52 …“ wird der Titel des Pull Requests. */
function titel(msg) {
  const z = String(msg).split('\n'), m = /^Merge pull request #(\d+)/.exec(z[0]);
  return m ? { titel: z.slice(1).find((x) => x.trim()) || z[0], pr: Number(m[1]) } : { titel: z[0], pr: 0 };
}

module.exports = { Quelle, QuelleFehler, titel, KARTE };
