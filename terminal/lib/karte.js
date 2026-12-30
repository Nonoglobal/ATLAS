'use strict';
// Landkarte: findet zu jeder Blase aus karte.json die passenden Codestellen und erkennt Neues von selbst.
// Läuft im Programm (Fenster) und in den Tests, darum ohne Node-Funktionen.

/** Kommt der Text in der Datei vor? Gibt alle Zeilennummern (ab 0) zurück. */
function zeilenMit(zeilen, text, ab = 0) {
  const out = [];
  for (let i = ab; i < zeilen.length; i++) if (zeilen[i].includes(text)) out.push(i);
  return out;
}

/** Eine Codestelle [Datei, von, bis] -> { datei, start, ende, text } (Zeilen ab 0, ende gehört nicht mehr dazu) oder { fehler }. */
function stelle([datei, von, bis], dateien) {
  const inhalt = dateien[datei];
  if (typeof inhalt !== 'string') return { datei, fehler: 'Datei fehlt' };
  const zeilen = inhalt.split('\n');
  let start = 0, ende = zeilen.length;
  if (von) {
    const treffer = zeilenMit(zeilen, von);
    if (!treffer.length) return { datei, fehler: 'Anfang nicht gefunden: ' + von };
    if (treffer.length > 1) return { datei, fehler: 'Anfang kommt mehrfach vor: ' + von };
    start = treffer[0];
  }
  if (bis) {
    const treffer = zeilenMit(zeilen, bis, start + 1);
    if (!treffer.length) return { datei, fehler: 'Ende nicht gefunden: ' + bis };
    ende = treffer[0];
  } else while (ende > start + 1 && zeilen[ende - 1] === '') ende--;
  return { datei, start, ende, text: zeilen.slice(start, ende).join('\n') };
}

/** Kurze Prüfzahl eines Textes, um Änderungen zu erkennen. */
function pruefzahl(s) {
  let a = 0x811c9dc5, b = 0x1000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b + c, 2246822519) ^ (b >>> 13); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

// Diese Dateien brauchen keine eigene Blase
const OHNE_BLASE = [/^vendor\//, /^terminal\//, /^desktop\/(test|build)\//, /^desktop\/scripts\//, /\.(png|jpe?g|mp4|ico|woff2|txt|md|gitignore)$/i, /package-lock\.json$/, /^\.gitignore$/];
const NAMEN = { 'erweitert.html': 'Dieselrechner (alt)', 'heizoel-lager.html': 'Heizöl-Lager' };
const EIGEN = /\.(html|js|css|json|ps1|yml)$/i;

function titelAus(html) {
  const m = /<title>([^<]*)<\/title>/i.exec(html || '');
  return m ? m[1].split('–')[0].trim() : '';
}

/**
 * Alle Blasen mit ihren Codestellen.
 * @param {object} karte    Inhalt von karte.json
 * @param {object} dateien  Pfad -> Text (nur die Dateien, die der Aufrufer geladen hat)
 * @param {string[]} pfade  alle Pfade im Repo
 */
function blasen(karte, dateien, pfade) {
  const ids = new Set();
  const out = karte.blasen.map((b) => {
    ids.add(b.id);
    const stellen = (b.code || []).map((c) => stelle(c, dateien));
    const gut = stellen.filter((s) => !s.fehler);
    return { id: b.id, in: b.in || null, name: b.name, text: b.text || '', stand: b.stand || 'aktiv', seite: b.seite || '', offen: b.offen || [], stellen: gut,
      fehler: stellen.filter((s) => s.fehler), hash: pruefzahl(gut.map((s) => s.datei + '\n' + s.text).join('\n\0')), neu: false };
  });
  // Neue Dateien, die noch in keiner Blase vorkommen, bekommen von selbst eine
  const bekannt = new Set(karte.blasen.flatMap((b) => (b.code || []).map((c) => c[0])));
  for (const p of pfade) {
    if (bekannt.has(p) || !EIGEN.test(p) || OHNE_BLASE.some((r) => r.test(p))) continue;
    const text = dateien[p];
    if (typeof text !== 'string') continue;
    const seite = /^[^/]+\.html$/.test(p);
    const eltern = seite ? 'start' : p.startsWith('desktop/') ? 'programm' : 'technik';
    const s = stelle([p], dateien);
    out.push({ id: 'datei:' + p, in: ids.has(eltern) ? eltern : out[0].id, name: NAMEN[p] || (seite && titelAus(text)) || p.split('/').pop(), text: 'Von selbst erkannt, steht noch nicht in der Landkarte.',
      stand: 'aktiv', seite: seite ? p : '', offen: [], stellen: [s], fehler: [], hash: pruefzahl(p + '\n' + s.text), auto: true, neu: false });
  }
  return out;
}

/** Welche Dateien braucht die Karte? (Rest wird nicht geladen) */
function noetig(pfade) {
  return pfade.filter((p) => EIGEN.test(p) && !OHNE_BLASE.some((r) => r.test(p)) || p === 'terminal/karte.json' || p === 'desktop/scripts/publish.js' || p === 'desktop/scripts/write-secrets.js' || p === 'desktop/scripts/copy-web.js');
}

/** Vergleicht zwei Stände: { neu: [], geaendert: [], weg: [] } (Blasen-IDs) */
function vergleich(alt, neu) {
  const a = new Map(alt.map((b) => [b.id, b])), n = new Map(neu.map((b) => [b.id, b]));
  const leer = (b) => !b || !b.stellen.length;
  return {
    neu: neu.filter((b) => !leer(b) && leer(a.get(b.id))).map((b) => b.id),
    geaendert: neu.filter((b) => !leer(b) && !leer(a.get(b.id)) && a.get(b.id).hash !== b.hash).map((b) => b.id),
    weg: alt.filter((b) => !leer(b) && leer(n.get(b.id))).map((b) => b.id),
  };
}

module.exports = { stelle, pruefzahl, blasen, noetig, vergleich };
