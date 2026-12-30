'use strict';
// Überträgt kleine Codeänderungen: nachsehen, ob die Stelle noch so ist wie beim Öffnen, Syntax prüfen, eigener Zweig,
// Pull Request. Erst wenn die Windows-Prüfung grün ist und Luka freigibt, kommt die Änderung in ein Update.
const vm = require('vm');
const crypto = require('crypto');
const { stelle } = require('./karte');

const FEHLT = (m, code = 'input') => Object.assign(new Error(m), { code });
// Bau-Skripte und PowerShell nur zum Ansehen: dafür bräuchte der Zugang mehr Rechte
const NUR_LESEN = [/^\.github\//, /\.ps1$/, /^desktop\/scripts\//];
const nurLesen = (p) => NUR_LESEN.some((r) => r.test(p));

/** Setzt die Änderungen in den aktuellen Dateitext ein. Jede alte Stelle muss genau einmal vorkommen. */
function einsetzen(text, aenderungen, datei) {
  for (const { alt, neu } of aenderungen) {
    const i = text.indexOf(alt);
    if (!alt || i < 0) throw FEHLT('In ' + datei + ' wurde diese Stelle inzwischen woanders geändert. Bitte die Blase neu öffnen und die Änderung noch einmal machen.', 'veraltet');
    if (text.indexOf(alt, i + 1) >= 0) throw FEHLT('Diese Stelle kommt in ' + datei + ' mehrfach vor. Bitte etwas mehr drumherum mit ändern.', 'mehrfach');
    text = text.slice(0, i) + neu + text.slice(i + alt.length);
  }
  return text;
}

/** Eingebaute Skripte dürfen im Browser nur laufen, wenn ihre Prüfsumme oben in der Seite steht. */
function pruefsummen(html) {
  return html.replace(/(Content-Security-Policy" content=")([^"]*)(")/, (m, a, csp, z) => {
    if (!/'sha256-/.test(csp)) return m;
    const neu = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((s) => "'sha256-" + crypto.createHash('sha256').update(s[1], 'utf8').digest('base64') + "'");
    let erste = true;
    return a + csp.replace(/'sha256-[^']+'\s?/g, () => { if (!erste) return ''; erste = false; return [...new Set(neu)].join(' ') + ' '; }).replace(/ ;/g, ';') + z;
  });
}

/** Tippfehler finden, bevor etwas hinausgeht. */
function syntax(datei, text) {
  const js = (code, ab) => {
    try { new vm.Script(code, { filename: 'code.js' }); } catch (e) {
      const z = Number((/code\.js:(\d+)/.exec(e.stack || '') || [])[1]) || 0;
      throw FEHLT('Tippfehler in ' + datei + (z ? ', Zeile ' + (z + ab) : '') + ': ' + e.message, 'syntax');
    }
  };
  if (/\.js$/.test(datei)) js(text, 0);
  else if (/\.json$/.test(datei)) { try { JSON.parse(text); } catch (e) { throw FEHLT('Tippfehler in ' + datei + ': ' + e.message, 'syntax'); } } else if (/\.html$/.test(datei)) {
    for (const m of text.matchAll(/<script>([\s\S]*?)<\/script>/g)) js(m[1], text.slice(0, m.index).split('\n').length - 1);
    if ((text.match(/<script[\s>]/g) || []).length !== (text.match(/<\/script>/g) || []).length) throw FEHLT('In ' + datei + ' ist ein <script> nicht geschlossen.', 'syntax');
  } else if (/\.css$/.test(datei) && (text.match(/\{/g) || []).length !== (text.match(/\}/g) || []).length) throw FEHLT('In ' + datei + ' fehlt eine geschweifte Klammer.', 'syntax');
}

function neuigkeit(json, titel, punkt, datum) {
  const l = JSON.parse(json);
  l.push({ nr: Math.max(0, ...l.map((x) => x.nr || 0)) + 1, datum, titel, punkte: [punkt] });
  return JSON.stringify(l, null, 2) + '\n';
}

/**
 * Die Landkarte findet Codestellen über Textstücke. Wird so ein Textstück selbst geändert, zieht sie hier mit,
 * sonst wüsste die Blase nicht mehr, wo ihr Code steht.
 */
function karteNachziehen(karteText, alt, neu, aenderungen) {
  let karte;
  try { karte = JSON.parse(karteText); } catch (e) { return karteText; }
  for (const c of karte.blasen.flatMap((b) => b.code || [])) {
    const [d, von, bis] = c;
    if (!neu[d] || !stelle(c, neu).fehler || stelle(c, alt).fehler) continue;
    for (const anker of [von, bis].filter((a) => a && !neu[d].includes(a))) {
      const a = aenderungen.find((x) => x.datei === d && x.alt.includes(anker));
      if (!a) continue;
      const l = a.alt.split('\n'), n = a.neu.split('\n'), i = l.findIndex((z) => z.includes(anker));
      const kandidat = [n[i], n[n.length - (l.length - i)]].map((z) => (z || '').trim()).find((z) => z.length > 5 && neu[d].split(z).length === 2);
      if (kandidat) karteText = karteText.split(JSON.stringify(anker)).join(JSON.stringify(kandidat));
    }
  }
  return karteText;
}

const kurz = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'aenderung';

/**
 * Bereitet die neuen Dateitexte vor, ohne etwas zu senden.
 * @param {Quelle} q  @param {Array<{datei, alt, neu}>} aenderungen
 */
async function vorbereiten(q, aenderungen, { titel = '', zeigen = false, jetzt = new Date() } = {}) {
  if (!aenderungen.length) throw FEHLT('Es gibt nichts zu übertragen.');
  for (const a of aenderungen) if (nurLesen(a.datei)) throw FEHLT(a.datei + ' lässt sich hier nur ansehen.');
  const kopf = (await q.api('/git/ref/heads/' + q.branch)).object.sha, baum = await q.baum(kopf), dateien = {}, vorher = {};
  for (const d of new Set(aenderungen.map((a) => a.datei))) {
    if (!baum[d]) throw FEHLT('Die Datei ' + d + ' gibt es nicht mehr.', 'veraltet');
    vorher[d] = await q.datei(kopf, d, baum[d]);
    let t = einsetzen(vorher[d], aenderungen.filter((a) => a.datei === d), d);
    if (/\.html$/.test(d)) t = pruefsummen(t);
    syntax(d, t);
    dateien[d] = t;
  }
  const K = 'terminal/karte.json';
  if (baum[K] && !dateien[K]) {
    const k = await q.datei(kopf, K, baum[K]), n = karteNachziehen(k, vorher, dateien, aenderungen);
    if (n !== k) dateien[K] = n;
  }
  if (zeigen) {
    const d = 'desktop/aenderungen.json';
    dateien[d] = neuigkeit(dateien[d] || await q.datei(kopf, d, baum[d]), titel, titel + '.', jetzt.toLocaleDateString('sv-SE'));
  }
  return { kopf, dateien };
}

function titelPruefen(titel) {
  titel = String(titel || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 120);
  if (titel.length < 4) throw FEHLT('Bitte kurz dazuschreiben, was du geändert hast.');
  return titel;
}

/** Legt Zweig, Commit und Pull Request an. @param {Array<{path, content}|{path, sha}>} eintraege */
async function absenden(q, kopf, eintraege, titel, text) {
  const baum = await q.api('/git/trees', { method: 'POST', body: { base_tree: kopf, tree: eintraege.map((e) => ({ mode: '100644', type: 'blob', ...e })) } });
  const commit = await q.api('/git/commits', { method: 'POST', body: { message: titel, tree: baum.sha, parents: [kopf] } });
  const zweig = 'dev/' + kurz(titel) + '-' + Date.now().toString(36);
  await q.api('/git/refs', { method: 'POST', body: { ref: 'refs/heads/' + zweig, sha: commit.sha } });
  const pr = await q.api('/pulls', { method: 'POST', body: { title: titel, head: zweig, base: q.branch, body: text + '\n\nDateien: ' + eintraege.map((e) => e.path).join(', ') } });
  return { pr: pr.number, link: pr.html_url, sha: commit.sha, zweig, titel };
}

async function uebertragen(q, aenderungen, { titel, zeigen = false, text = '' }) {
  titel = titelPruefen(titel);
  const { kopf, dateien } = await vorbereiten(q, aenderungen, { titel, zeigen });
  return absenden(q, kopf, Object.entries(dateien).map(([p, content]) => ({ path: p, content })), titel, text || 'Kleine Änderung aus dem TransOil Terminal Dev.');
}

/** Führt zusammen, aber nur genau den geprüften Stand und nur mit grüner Prüfung. */
async function freigeben(q, nr) {
  const pr = await q.api('/pulls/' + nr);
  if (pr.merged) return { ok: true };
  if (pr.state !== 'open') throw FEHLT('Diese Änderung wurde schon verworfen.');
  const p = await q.pruefung(pr.head.sha);
  if (p.stand !== 'gut') throw FEHLT(p.stand === 'fehler' ? 'Die Windows-Prüfung ist fehlgeschlagen. So kommt die Änderung nicht auf die PCs.' : 'Die Windows-Prüfung ist noch nicht fertig.');
  await q.api('/pulls/' + nr + '/merge', { method: 'PUT', body: { merge_method: 'merge', sha: pr.head.sha } });
  if (/^dev\//.test(pr.head.ref)) await q.api('/git/refs/heads/' + pr.head.ref, { method: 'DELETE', ok: [404, 422] }).catch(() => {});
  return { ok: true };
}

async function verwerfen(q, nr) {
  const pr = await q.api('/pulls/' + nr);
  if (!/^dev\//.test(pr.head.ref)) throw FEHLT('Das ist keine Änderung aus dem Terminal Dev.');
  await q.api('/pulls/' + nr, { method: 'PATCH', body: { state: 'closed' } });
  await q.api('/git/refs/heads/' + pr.head.ref, { method: 'DELETE', ok: [404, 422] }).catch(() => {});
  return { ok: true };
}

module.exports = { uebertragen, absenden, titelPruefen, vorbereiten, freigeben, verwerfen, einsetzen, pruefsummen, syntax, nurLesen, neuigkeit, karteNachziehen };
