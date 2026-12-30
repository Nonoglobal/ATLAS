'use strict';
// Eigene Dateien als Update hochladen: zuordnen, prüfen, zeigen, was sich ändert, und als Pull Request hinausschicken.
// Danach geht es denselben Weg wie jede andere Änderung: Windows-Prüfung, übernehmen, Warteliste, veröffentlichen.
const path = require('path');
const U = require('./uebertragen');

const TEXT = /\.(html|js|css|json|svg|txt|md|nsh)$/i, BILD = /\.(png|jpe?g|webp|ico|woff2|mp4)$/i;
const MAX = 15 * 1024 * 1024, MAX_DATEIEN = 40;
const FEHLT = (m) => Object.assign(new Error(m), { code: 'input' });
// „index (1).html“ und „index - Kopie.html“ entstehen beim Herunterladen und Kopieren unter Windows
const sauber = (n) => n.replace(/( \(\d+\)| - Kopie( \(\d+\))?)+(?=\.[^.]+$)/, '');

/** Findet die Datei im Programm. Mitgezogene Ordner helfen, wenn ein Name mehrfach vorkommt. */
function zuordnen(name, pfade) {
  const teile = name.replace(/\\/g, '/').split('/').filter((t) => t && t !== '.' && t !== '..'), datei = sauber(teile.pop() || '');
  const kandidaten = pfade.filter((p) => path.posix.basename(p).toLowerCase() === datei.toLowerCase()); // Windows unterscheidet nicht groß und klein
  if (kandidaten.length) {
    const passt = (p) => { const o = p.split('/').slice(0, -1).reverse(), g = [...teile].reverse(); let n = 0; while (n < o.length && n < g.length && o[n].toLowerCase() === g[n].toLowerCase()) n++; return n; };
    const l = kandidaten.map((p) => ({ p, n: passt(p), t: p.split('/').length })).sort((a, b) => b.n - a.n || a.t - b.t);
    return { pfad: l[0].p, neu: false, mehrere: l.length > 1 && l[0].n === l[1].n ? l.map((x) => x.p) : null };
  }
  return { pfad: BILD.test(datei) && !/\.(woff2|ico)$/i.test(datei) ? 'bilder/' + datei : datei, neu: true, mehrere: null };
}

/** Wie viele Zeilen kommen dazu, wie viele fallen weg? */
function zeilen(alt, neu) {
  const m = new Map();
  for (const z of alt.split('\n')) m.set(z, (m.get(z) || 0) + 1);
  let plus = 0, gleich = 0;
  for (const z of neu.split('\n')) { const n = m.get(z) || 0; if (n) { m.set(z, n - 1); gleich++; } else plus++; }
  return { plus, minus: alt.split('\n').length - gleich };
}

/** Sieht sich die Dateien an, ohne etwas zu senden. @param {Array<{name, daten: base64}>} dateien */
async function ansehen(q, dateien) {
  if (!Array.isArray(dateien) || !dateien.length) throw FEHLT('Keine Dateien ausgewählt.');
  if (dateien.length > MAX_DATEIEN) throw FEHLT('Bitte höchstens ' + MAX_DATEIEN + ' Dateien auf einmal.');
  const kopf = (await q.api('/git/ref/heads/' + q.branch)).object.sha, baum = await q.baum(kopf), pfade = Object.keys(baum).filter((p) => !/^(terminal|\.github)\//.test(p));
  const liste = [], schon = new Set();
  for (const d of dateien) {
    const name = String(d.name), roh = Buffer.from(String(d.daten || ''), 'base64'), z = zuordnen(name, pfade), e = { name, pfad: z.pfad, neu: z.neu, mehrere: z.mehrere, fehler: '' };
    liste.push(e);
    try {
      if (!TEXT.test(z.pfad) && !BILD.test(z.pfad)) throw FEHLT(/\.(exe|msi|zip)$/i.test(name) ? 'Fertige Programme gehen nicht, nur einzelne Dateien von TransOil.' : 'Diese Dateiart gehört nicht zu TransOil.');
      if (U.nurLesen(z.pfad)) throw FEHLT('Diese Datei steuert den Bau und lässt sich hier nicht ändern.');
      if (roh.length > MAX) throw FEHLT('Die Datei ist größer als 15 MB.');
      if (!roh.length) throw FEHLT('Die Datei ist leer.');
      if (schon.has(z.pfad)) throw FEHLT('Diese Datei ist doppelt dabei.');
      if (z.neu && (z.pfad.includes('/') ? !z.pfad.startsWith('bilder/') : !/^[\wäöüÄÖÜß .-]+$/.test(z.pfad))) throw FEHLT('Dieser Dateiname geht nicht.');
      schon.add(z.pfad);
      if (TEXT.test(z.pfad)) {
        let t = roh.toString('utf8');
        if (t.includes('\ufffd')) throw FEHLT('Die Datei ist nicht als UTF-8 gespeichert, Umlaute gingen kaputt.');
        t = t.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
        const alt = z.neu ? '' : (await q.datei(kopf, z.pfad, baum[z.pfad])).replace(/\r\n/g, '\n');
        if (/\.html$/i.test(z.pfad)) t = U.pruefsummen(t);
        U.syntax(z.pfad, t);
        Object.assign(e, { text: t, gleich: t === alt }, zeilen(alt, t));
        // Eine alte Fassung hochzuladen würde neuere Änderungen löschen
        e.viel = !z.neu && e.minus > 30 && e.minus > alt.split('\n').length * 0.2;
      } else {
        e.blob = roh.toString('base64');
        e.gleich = !z.neu && require('crypto').createHash('sha1').update(Buffer.concat([Buffer.from('blob ' + roh.length + '\0'), roh])).digest('hex') === baum[z.pfad];
        e.kb = Math.max(1, Math.round(roh.length / 1024));
      }
    } catch (err) { e.fehler = err.message; }
  }
  const dran = liste.filter((e) => !e.fehler && !e.gleich);
  // Alles unter desktop/ steckt im Windows-Programm selbst und braucht eine Installation
  return { kopf, liste, art: dran.some((e) => /^desktop\//.test(e.pfad) && e.pfad !== 'desktop/aenderungen.json') ? 'gross' : 'klein', bereit: dran.length > 0 && !liste.some((e) => e.fehler) };
}
const fuerAnzeige = (r) => ({ art: r.art, bereit: r.bereit, liste: r.liste.map(({ text, blob, ...e }) => e) });

async function hochladen(q, dateien, { titel, zeigen = false } = {}) {
  titel = U.titelPruefen(titel);
  const r = await ansehen(q, dateien);
  if (!r.bereit) throw FEHLT((r.liste.find((e) => e.fehler) || { fehler: 'An diesen Dateien hat sich nichts geändert.' }).fehler);
  const dran = r.liste.filter((e) => !e.gleich), eintraege = [];
  for (const e of dran) {
    if (e.text !== undefined) eintraege.push({ path: e.pfad, content: e.text });
    else eintraege.push({ path: e.pfad, sha: (await q.api('/git/blobs', { method: 'POST', body: { content: e.blob, encoding: 'base64' } })).sha });
  }
  const A = 'desktop/aenderungen.json';
  if (zeigen && !eintraege.some((e) => e.path === A)) {
    const baum = await q.baum(r.kopf);
    eintraege.push({ path: A, content: U.neuigkeit(await q.datei(r.kopf, A, baum[A]), titel, titel + '.', new Date().toLocaleDateString('sv-SE')) });
  }
  return U.absenden(q, r.kopf, eintraege, titel, 'Hochgeladen aus dem TransOil Terminal Dev.');
}

module.exports = { ansehen, fuerAnzeige, hochladen, zuordnen, zeilen };
