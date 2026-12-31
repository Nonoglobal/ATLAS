// TransOil-Rechenkern: alle Kalkulationen (Diesel, Benzin, Bitumen, Heizöl, Lager, THG) als Tabellen mit Zellen und Formeln wie in Excel.
// Hier stehen die Anfangswerte. Gespeicherte Abweichungen davon liegen getrennt (nur im Programm).
//
// Zellen haben feste Namen „zeile.spalte“. In Formeln steht intern {zeile.spalte}; $ davor heißt fest wie in Excel
// ({$zeile.$spalte} = $C$5). In der Anzeige wird daraus C5. So bleiben Änderungen gültig, wenn Zeilen dazukommen.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TransoilKalk = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STORE_KEY = 'transoil-kalkulation';

  // ---------- Fehler wie in Excel ----------
  class CellError extends Error {
    constructor(code, text) { super(text || code); this.code = code; }
  }
  const ERR = {
    div: () => new CellError('#DIV/0!', 'Teilung durch 0'),
    wert: (t) => new CellError('#WERT!', t || 'Text statt Zahl'),
    name: (n) => new CellError('#NAME?', 'Unbekannt: ' + n),
    bezug: () => new CellError('#BEZUG!', 'Diese Zelle gibt es nicht'),
    zahl: () => new CellError('#ZAHL!', 'Keine gültige Zahl'),
    nv: () => new CellError('#NV', 'Wert nicht gefunden'),
    zirkel: () => new CellError('#ZIRKEL!', 'Formel bezieht sich auf sich selbst'),
  };

  // ---------- Formel zerlegen ----------
  const REF = /^\{(\$?)([a-z][a-z0-9_]*)\.(\$?)([a-z][a-z0-9_]*)\}/;
  function tokenize(src) {
    const out = [];
    let s = src, m;
    const add = (t, v, len) => { out.push({ t, v }); s = s.slice(len); };
    while (s) {
      if ((m = /^\s+/.exec(s))) { s = s.slice(m[0].length); continue; }
      if ((m = REF.exec(s))) { add('ref', { row: m[2], col: m[4], ar: !!m[1], ac: !!m[3] }, m[0].length); continue; }
      if ((m = /^"((?:[^"]|"")*)"/.exec(s))) { add('str', m[1].replace(/""/g, '"'), m[0].length); continue; }
      if (/^\d+\.\d/.test(s)) throw new CellError('#NAME?', 'Bitte Komma statt Punkt schreiben, z. B. 0,05');
      if ((m = /^(\d+(,\d+)?|,\d+)([eE][+-]?\d+)?/.exec(s))) { add('num', Number(m[0].replace(',', '.')), m[0].length); continue; }
      if ((m = /^(<=|>=|<>|[-+*/^&=<>();:%])/.exec(s))) { add('op', m[0], m[0].length); continue; }
      if ((m = /^[A-Za-zÄÖÜäöüß_][A-Za-zÄÖÜäöüß0-9_.]*/.exec(s))) { add('id', m[0].toUpperCase(), m[0].length); continue; }
      throw new CellError('#NAME?', 'Zeichen „' + s[0] + '“ passt hier nicht');
    }
    return out;
  }

  // Rangfolge wie in Excel: Vergleich < & < +- < */ < ^ < Vorzeichen < %
  function parse(src) {
    const tk = tokenize(src);
    let i = 0;
    const isOp = (...v) => i < tk.length && tk[i].t === 'op' && v.includes(tk[i].v);
    const need = (v) => { if (!isOp(v)) throw new CellError('#NAME?', v === ')' ? 'Klammer „)“ fehlt' : '„' + v + '“ fehlt'); i++; };
    const left = (next, ...ops) => () => {
      let a = next();
      while (isOp(...ops)) { const op = tk[i++].v; a = { k: 'bin', op, a, b: next() }; }
      return a;
    };
    function primary() {
      const x = tk[i++];
      if (!x) throw new CellError('#NAME?', 'Die Formel ist nicht fertig');
      if (x.t === 'num' || x.t === 'str') return { k: 'val', v: x.v };
      if (x.t === 'ref') {
        if (isOp(':')) {
          i++;
          const y = tk[i++];
          if (!y || y.t !== 'ref') throw new CellError('#NAME?', 'Nach „:“ fehlt eine Zelle');
          return { k: 'range', a: x.v, b: y.v };
        }
        return { k: 'ref', r: x.v };
      }
      if (x.t === 'id') {
        if (x.v === 'WAHR' || x.v === 'TRUE') return { k: 'val', v: true };
        if (x.v === 'FALSCH' || x.v === 'FALSE') return { k: 'val', v: false };
        const fn = ALIAS[x.v] || x.v;
        if (!isOp('(')) throw new CellError('#NAME?', '„' + x.v + '“ kenne ich nicht. Text gehört in Anführungszeichen.');
        if (!Object.prototype.hasOwnProperty.call(FN, fn)) throw new CellError('#NAME?', 'Funktion ' + x.v + ' gibt es hier nicht');
        i++;
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            args.push(isOp(';', ')') ? { k: 'val', v: null } : expr());
            if (isOp(';')) { i++; continue; }
            break;
          }
        }
        need(')');
        const [min, max] = FN[fn].n;
        if (args.length < min || args.length > max) throw new CellError('#NAME?', fn + ' braucht ' + (min === max ? min : min + ' bis ' + (max === Infinity ? 'mehrere' : max)) + ' Angaben, getrennt mit ;');
        return { k: 'fn', fn, args };
      }
      if (x.t === 'op' && x.v === '(') { const e = expr(); need(')'); return e; }
      throw new CellError('#NAME?', '„' + x.v + '“ steht an der falschen Stelle');
    }
    const percent = () => { let a = primary(); while (isOp('%')) { i++; a = { k: 'pct', a }; } return a; };
    const unary = () => {
      if (isOp('-')) { i++; return { k: 'neg', a: unary() }; }
      if (isOp('+')) { i++; return unary(); }
      return percent();
    };
    const pow = left(unary, '^'), mul = left(pow, '*', '/'), addi = left(mul, '+', '-'), cat = left(addi, '&');
    const expr = left(cat, '=', '<>', '<', '>', '<=', '>=');
    const e = expr();
    if (i < tk.length) throw new CellError('#NAME?', '„' + (tk[i].t === 'ref' ? 'Zelle' : tk[i].v) + '“ steht an der falschen Stelle');
    return e;
  }
  const cache = new Map();
  function parseCached(src) {
    let r = cache.get(src);
    if (!r) {
      try { r = { ast: parse(src) }; } catch (e) { r = { err: e instanceof CellError ? e : ERR.name(e.message) }; }
      if (cache.size > 5000) cache.clear();
      cache.set(src, r);
    }
    if (r.err) throw r.err;
    return r.ast;
  }

  // ---------- Funktionen ----------
  const empty = (v) => v === null || v === undefined || v === '';
  function toNum(v) {
    if (typeof v === 'number') return v;
    if (empty(v)) return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    throw ERR.wert('„' + v + '“ ist Text, hier wird eine Zahl gebraucht');
  }
  const toText = (v) => (empty(v) ? '' : typeof v === 'boolean' ? (v ? 'WAHR' : 'FALSCH') : typeof v === 'number' ? String(v).replace('.', ',') : String(v));
  const toBool = (v) => { if (typeof v === 'string' && v !== '') throw ERR.wert(); return !!v; };
  const digits = (v) => { const n = Math.trunc(toNum(v)); if (Math.abs(n) > 15) throw ERR.zahl(); return n; };
  const roundWith = (f) => (x, n) => { const p = 10 ** n, c = Math.abs(x) * p; return Math.sign(x) * f(c) / p; };
  const noise = (c) => Number.EPSILON * Math.max(1, c) * 4; // Rechenrauschen: 1,20000000000000018 ist 1,20
  const RUND = roundWith((c) => Math.round(c));
  const AUF = roundWith((c) => Math.ceil(c - noise(c)));
  const AB = roundWith((c) => Math.floor(c + noise(c)));
  function compare(a, b) { // wie Excel: Zahl < Text < Wahrheitswert, Text ohne Groß/Klein
    if (empty(a)) a = typeof b === 'string' ? '' : 0;
    if (empty(b)) b = typeof a === 'string' ? '' : 0;
    const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (typeof a === 'string') { a = a.toLowerCase(); b = b.toLowerCase(); }
    return a < b ? -1 : a > b ? 1 : 0;
  }
  // Jede Funktion bekommt ihre Angaben noch nicht ausgerechnet: ev = Wert, list = alle Zahlen, grid = Bereich
  const FN = {
    SUMME: { n: [1, Infinity], h: 'Zählt zusammen: SUMME(C5:C9)', f: (a, x) => x.list(a).reduce((s, v) => s + v, 0) },
    WENN: { n: [2, 3], h: 'WENN(Bedingung; dann; sonst)', f: (a, x) => (toBool(x.ev(a[0])) ? x.ev(a[1]) : a[2] ? x.ev(a[2]) : false) },
    RUNDEN: { n: [2, 2], h: 'RUNDEN(Zahl; Stellen)', f: (a, x) => RUND(toNum(x.ev(a[0])), digits(x.ev(a[1]))) },
    AUFRUNDEN: { n: [2, 2], h: 'AUFRUNDEN(Zahl; Stellen)', f: (a, x) => AUF(toNum(x.ev(a[0])), digits(x.ev(a[1]))) },
    ABRUNDEN: { n: [2, 2], h: 'ABRUNDEN(Zahl; Stellen)', f: (a, x) => AB(toNum(x.ev(a[0])), digits(x.ev(a[1]))) },
    MAX: { n: [1, Infinity], h: 'Größter Wert: MAX(0; C5)', f: (a, x) => { const l = x.list(a); return l.length ? Math.max(...l) : 0; } },
    MIN: { n: [1, Infinity], h: 'Kleinster Wert: MIN(C5:C9)', f: (a, x) => { const l = x.list(a); return l.length ? Math.min(...l) : 0; } },
    MITTELWERT: { n: [1, Infinity], h: 'Durchschnitt: MITTELWERT(C5:C9)', f: (a, x) => { const l = x.list(a); if (!l.length) throw ERR.div(); return l.reduce((s, v) => s + v, 0) / l.length; } },
    ABS: { n: [1, 1], h: 'Zahl ohne Vorzeichen', f: (a, x) => Math.abs(toNum(x.ev(a[0]))) },
    WURZEL: { n: [1, 1], h: 'Quadratwurzel', f: (a, x) => { const v = toNum(x.ev(a[0])); if (v < 0) throw ERR.zahl(); return Math.sqrt(v); } },
    POTENZ: { n: [2, 2], h: 'POTENZ(Zahl; Hochzahl)', f: (a, x) => toNum(x.ev(a[0])) ** toNum(x.ev(a[1])) },
    GANZZAHL: { n: [1, 1], h: 'Ganze Zahl (abgerundet)', f: (a, x) => Math.floor(toNum(x.ev(a[0]))) },
    REST: { n: [2, 2], h: 'Rest einer Teilung', f: (a, x) => { const p = toNum(x.ev(a[0])), q = toNum(x.ev(a[1])); if (!q) throw ERR.div(); return p - q * Math.floor(p / q); } },
    UND: { n: [1, Infinity], h: 'Alle Bedingungen erfüllt', f: (a, x) => a.every((e) => toBool(x.ev(e))) },
    ODER: { n: [1, Infinity], h: 'Eine Bedingung erfüllt', f: (a, x) => a.some((e) => toBool(x.ev(e))) },
    NICHT: { n: [1, 1], h: 'Dreht WAHR und FALSCH um', f: (a, x) => !toBool(x.ev(a[0])) },
    WENNFEHLER: { n: [2, 2], h: 'WENNFEHLER(Formel; Ersatzwert)', f: (a, x) => { try { return x.ev(a[0]); } catch (e) { if (e.code === '#ZIRKEL!') throw e; return x.ev(a[1]); } } },
    SVERWEIS: { n: [3, 4], h: 'Sucht in der ersten Spalte: SVERWEIS(Wert; Bereich; Spalte; FALSCH)', f: (a, x) => {
      const want = x.ev(a[0]), g = x.grid(a[1]), c = Math.trunc(toNum(x.ev(a[2]))), near = a[3] ? toBool(x.ev(a[3])) : true;
      if (c < 1 || c > g[0].length) throw ERR.bezug();
      let hit = null;
      for (const row of g) {
        const v = row[0](); if (empty(v)) continue;
        const d = compare(v, want);
        if (near ? d <= 0 : d === 0) { hit = row; if (!near) break; }
      }
      if (!hit) throw ERR.nv();
      return hit[c - 1]();
    } },
  };
  const ALIAS = { SUM: 'SUMME', IF: 'WENN', ROUND: 'RUNDEN', ROUNDUP: 'AUFRUNDEN', ROUNDDOWN: 'ABRUNDEN', AVERAGE: 'MITTELWERT', SQRT: 'WURZEL',
    POWER: 'POTENZ', INT: 'GANZZAHL', MOD: 'REST', AND: 'UND', OR: 'ODER', NOT: 'NICHT', IFERROR: 'WENNFEHLER', VLOOKUP: 'SVERWEIS' };

  // ---------- Tabellen ----------
  // art: ein = Testwert (kommt in der Seite vom Nutzer), fix = Fixwert, calc = Rechnung, zus = eigene Zeile
  const SHEETS = [];
  function sheet(def) {
    const s = { id: def.id, name: def.name, page: def.page, info: def.info, cols: def.cols, rows: [], cells: {}, out: def.out, main: def.main, pause: !!def.pause };
    for (const r of def.rows) {
      const row = { id: r.id, label: r.label, unit: r.unit || '', art: r.art, note: r.note || '', dec: r.dec === undefined ? 4 : r.dec, titles: r.titles || null, lock: !!r.lock, pick: r.pick || null };
      if (r.art !== 'kopf') {
        s.cols.forEach((c, i) => {
          let v = Array.isArray(r.v) ? r.v[i] : r.one && i ? undefined : r.v;
          if (v === undefined) return;
          if (typeof v === 'string') v = v.replace(/@/g, c.id);
          s.cells[r.id + '.' + c.id] = { row, col: c, def: v };
        });
      }
      s.rows.push(row);
    }
    s.rowIx = Object.fromEntries(s.rows.map((r, i) => [r.id, i]));
    s.colIx = Object.fromEntries(s.cols.map((c, i) => [c.id, i]));
    SHEETS.push(s);
    return s;
  }
  const kopf = (id, label, titles) => ({ id, label, art: 'kopf', titles });
  const ZUS_NOTE = 'Freie Zeile: Namen und Wert eintragen, der Wert wird mitgerechnet. 0 = aus.';
  const zusatz = (n, unit) => ({ id: 'z' + n, label: 'Eigener Zuschlag ' + n, unit, art: 'zus', v: 0, note: ZUS_NOTE });

  const JAHR = new Date().getFullYear(); // MÖSt und THG-Ziel wechseln mit dem Kalenderjahr

  sheet({
    id: 'diesel', name: 'Diesel', page: 'dieselkalkulation.html',
    info: 'Jede Spalte ist ein Angebot (Lieferant und Produkt). Allgemeine Fixwerte stehen weiter unten.',
    cols: [
      { id: 'gunvor_b7adv', name: 'Gunvor B7 ADV', lief: 'Gunvor', prod: 'B7 ADV' },
      { id: 'petrol_b7', name: 'Petrol B7', lief: 'Petrol', prod: 'B7' },
      { id: 'petrol_b0', name: 'Petrol B0', lief: 'Petrol', prod: 'B0' },
      { id: 'sanmarco_b7', name: 'San Marco B7', lief: 'San Marco', prod: 'B7' },
      { id: 'ludoil_b7', name: 'Ludoil B7', lief: 'Ludoil', prod: 'B7' },
      { id: 'ludoil_b0', name: 'Ludoil B0', lief: 'Ludoil', prod: 'B0' },
    ],
    main: ['preis'],
    out: ['spot', 'a5', 'a6', 'a7', 'einkauf', 'fracht', 'co2', 'pnr', 'moest', 'marge', 'z1', 'z2', 'z3', 'preis', 'gesamt', 'gewinn'],
    rows: [
      kopf('k_test', 'Testwerte', ['Gunvor B7 ADV', 'Petrol B7', 'Petrol B0', 'San Marco B7', 'Ludoil B7', 'Ludoil B0']),
      { id: 'spot', label: 'Einkaufspreis', unit: '€/l', art: 'ein', v: 0.5, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'menge', label: 'Menge', unit: 'l', art: 'ein', v: 30000, dec: 0, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'p_heute', label: 'Aktuelles Jahr', unit: 'Jahr', art: 'ein', one: 1, v: JAHR, dec: 'jahr', note: 'Kommt vom heutigen Datum. Bestimmt MÖSt, THG-Ziel und Quote §6.' },
      kopf('k_fix', 'Fixwerte je Angebot'),
      { id: 'fame', label: 'FAME-Anteil', unit: 'Anteil', art: 'fix', v: [0.066, 0.0671, 0, 0.069, 0.069, 0], note: 'Biodiesel im Produkt, 0,066 = 6,6 %' },
      { id: 'hvo', label: 'HVO-Anteil', unit: 'Anteil', art: 'fix', v: 0, note: 'Hydriertes Pflanzenöl im Produkt' },
      { id: 'adv', label: 'davon Advanced', unit: 'Anteil', art: 'fix', v: [0.066, 0, 0, 0, 0, 0], note: 'Fortschrittlicher Biokraftstoff (§6)' },
      { id: 'thgart', label: 'THG-Angabe', unit: 'Text', art: 'fix', v: ['THG %', 'gCO2/MJ', 'gCO2/MJ', 'gCO2/MJ', 'gCO2/MJ', 'gCO2/MJ'], pick: ['THG %', 'gCO2/MJ'], note: 'THG % rechnet mit der THG-Minderung, gCO2/MJ mit den Bio-Emissionen' },
      { id: 'thgmind', label: 'THG-Minderung', unit: 'Anteil', art: 'fix', v: [0.043, 0.0327, 0, 0.032, 0.032, 0], note: 'Gilt nur bei Angabe „THG %“' },
      { id: 'bioem', label: 'Bio-Emissionen', unit: 'gCO2/MJ', art: 'fix', v: [12.15, 29.2, 0, 33.285, 29, 29], dec: 3, note: 'Gilt nur bei Angabe „gCO2/MJ“' },
      { id: 'moest', label: 'MÖSt', unit: '€/l', art: 'fix', v: ['={$p_moest7a.$gunvor_b7adv}', '={$p_moest7a.$gunvor_b7adv}', '={$p_moest0.$gunvor_b7adv}', '={$p_moest7a.$gunvor_b7adv}', '={$p_moest7a.$gunvor_b7adv}', '={$p_moest0.$gunvor_b7adv}'], note: 'Vorgabe im Feld MÖSt. Der Nutzer kann sie in der Kalkulation überschreiben.' },
      { id: 'marge', label: 'Marge', unit: '€/l', art: 'fix', v: ['={$p_marge7.$gunvor_b7adv}', '={$p_marge7.$gunvor_b7adv}', '={$p_marge0.$gunvor_b7adv}', '={$p_marge7.$gunvor_b7adv}', '={$p_marge7.$gunvor_b7adv}', '={$p_marge0.$gunvor_b7adv}'], note: 'Vorgabe im Feld Marge. Der Nutzer kann sie in der Kalkulation überschreiben.' },
      { id: 'fracht', label: 'Fracht', unit: '€/l', art: 'fix', v: '={$p_fracht.$gunvor_b7adv}', note: 'Aus den allgemeinen Fixwerten' },
      { id: 'pnr', label: 'PNR', unit: '€/l', art: 'fix', v: '={$p_pnr.$gunvor_b7adv}', note: 'Aus den allgemeinen Fixwerten' },
      kopf('k_kern', 'Rechenkern: Energie und THG'),
      { id: 'voldk', label: 'Anteil fossiler Diesel', unit: 'Anteil', art: 'calc', v: '=1-{fame.@}-{hvo.@}', note: 'Rest nach FAME und HVO' },
      { id: 'efame', label: 'Energie FAME', unit: 'MJ/l', art: 'calc', v: '={fame.@}*{$e_fame.$gunvor_b7adv}' },
      { id: 'ehvo', label: 'Energie HVO', unit: 'MJ/l', art: 'calc', v: '={hvo.@}*{$e_hvo.$gunvor_b7adv}' },
      { id: 'edk', label: 'Energie Diesel fossil', unit: 'MJ/l', art: 'calc', v: '={voldk.@}*{$e_dk.$gunvor_b7adv}' },
      { id: 'ebio', label: 'Energie Bio gesamt', unit: 'MJ/l', art: 'calc', v: '={efame.@}+{ehvo.@}' },
      { id: 'eges', label: 'Energie gesamt', unit: 'MJ/l', art: 'calc', v: '={ebio.@}+{edk.@}' },
      { id: 'sgf', label: 'Emissionen fossil', unit: 'gCO2/l', art: 'calc', v: '={edk.@}*{$g_dk.$gunvor_b7adv}' },
      { id: 'bioang', label: 'Bio-Emissionen angesetzt', unit: 'gCO2/MJ', art: 'calc', v: '=WENN({thgart.@}="THG %";WENN({ebio.@}>0;((1-{thgmind.@})*{$p_ref.$gunvor_b7adv}*{eges.@}-{sgf.@})/{ebio.@};0);{bioem.@})', note: 'Je nach THG-Angabe aus der Minderung zurückgerechnet oder direkt übernommen' },
      { id: 'thgdelta', label: 'THG-Differenz zum Ziel', unit: 'kg/l', art: 'calc', v: '=({sgf.@}+{bioang.@}*{ebio.@}-{eges.@}*{$p_ref.$gunvor_b7adv}*(1-{$p_ziel.$gunvor_b7adv}))/1000', dec: 6 },
      { id: 'u5', label: 'Unterdeckung §5', unit: 'MJ/l', art: 'calc', v: '={$p_q5.$gunvor_b7adv}*{edk.@}-{efame.@}-{ehvo.@}' },
      { id: 's6', label: 'Saldo §6', unit: 'MJ/l', art: 'calc', v: '={$p_q6.$gunvor_b7adv}*{edk.@}-{adv.@}*{$e_fame.$gunvor_b7adv}' },
      { id: 'k5', label: 'Aufschlag §5 gerechnet', unit: '€/l', art: 'calc', v: '={$p_5.$gunvor_b7adv}*MAX(0;{u5.@})/1000' },
      { id: 'k6', label: 'Aufschlag §6 gerechnet', unit: '€/l', art: 'calc', v: '={$p_6.$gunvor_b7adv}*WENN({$p_gut.$gunvor_b7adv}="ja";{s6.@};MAX(0;{s6.@}))/1000' },
      { id: 'k7', label: 'Aufschlag §7 gerechnet', unit: '€/l', art: 'calc', v: '={$p_7.$gunvor_b7adv}*WENN({$p_gut.$gunvor_b7adv}="ja";{thgdelta.@};MAX(0;{thgdelta.@}))/1000' },
      kopf('k_ets', 'Rechenkern: CO2 (ETS2)'),
      { id: 'etsfos', label: 'CO2 fossil', unit: 'kg/m³', art: 'calc', v: '={voldk.@}*1000*{$ef_dk.$gunvor_b7adv}+WENN({$p_hvored.$gunvor_b7adv}="Nein";{hvo.@}*1000*{$ef_hvo.$gunvor_b7adv};0)' },
      { id: 'etsbio', label: 'CO2 Bio', unit: 'kg/m³', art: 'calc', v: '={fame.@}*1000*{$ef_fame.$gunvor_b7adv}+WENN({$p_hvored.$gunvor_b7adv}="Nein";0;{hvo.@}*1000*{$ef_hvo.$gunvor_b7adv})' },
      { id: 'etsges', label: 'CO2 gesamt', unit: 'kg/m³', art: 'calc', v: '={etsfos.@}+{etsbio.@}' },
      { id: 'spezef', label: 'Emissionsfaktor gerundet', unit: 't/l', art: 'calc', v: '=RUNDEN({etsges.@}/1000;7)', dec: 7 },
      { id: 'fosant', label: 'Fossiler Anteil', unit: '%', art: 'calc', v: '=WENN({etsges.@}>0;RUNDEN({etsfos.@}/{etsges.@}*100;4);0)' },
      { id: 'fosem', label: 'Fossile Emissionen', unit: 't/m³', art: 'calc', v: '=1000*{spezef.@}*{fosant.@}/100', dec: 6 },
      kopf('k_preis', 'Angebotspreis', ['Gunvor B7 ADV', 'Petrol B7', 'Petrol B0', 'San Marco B7', 'Ludoil B7', 'Ludoil B0']),
      { id: 'a5', label: 'Aufschlag §5 Bioquote', unit: '€/l', art: 'calc', v: ['={k5.@}', 0, 0, 0, 0, 0], note: 'Gunvor wird gerechnet, die anderen haben feste Aufschläge' },
      { id: 'a6', label: 'Aufschlag §6 Advanced', unit: '€/l', art: 'calc', v: ['={k6.@}', 0, 0, 0, 0, 0], note: 'Gunvor wird gerechnet, die anderen haben feste Aufschläge' },
      { id: 'a7', label: 'Aufschlag §7 THG', unit: '€/l', art: 'calc', v: ['={k7.@}', 0.005, 0.01, 0.005, 0.005, 0.01], note: 'Gunvor wird gerechnet, die anderen haben feste Aufschläge' },
      { id: 'einkauf', label: 'Einstandspreis (inkl. KVO)', unit: '€/l', art: 'calc', v: '={spot.@}+{a5.@}+{a6.@}+{a7.@}' },
      { id: 'co2', label: 'CO2 (ETS2)', unit: '€/l', art: 'calc', v: '={$p_co2.$gunvor_b7adv}*{fosem.@}/1000' },
      zusatz(1, '€/l'), zusatz(2, '€/l'), zusatz(3, '€/l'),
      { id: 'preis', label: 'Angebotspreis', unit: '€/l', art: 'calc', v: '={einkauf.@}+{fracht.@}+{co2.@}+{pnr.@}+{moest.@}+{marge.@}+{z1.@}+{z2.@}+{z3.@}', note: 'Das große Ergebnis in der Diesel Kalkulation' },
      { id: 'gesamt', label: 'Gesamtpreis', unit: '€', art: 'calc', v: '={preis.@}*{menge.@}', dec: 2 },
      { id: 'gewinn', label: 'Gewinn', unit: '€', art: 'calc', v: '={marge.@}*{menge.@}', dec: 2 },
      kopf('k_allg', 'Allgemeine Fixwerte', ['für alle Angebote']),
      { id: 'p_moest7', label: 'MÖSt B7 und B7 ADV bis 31.12.2026', unit: '€/l', art: 'fix', one: 1, v: 0.382, note: '39,7 Cent minus 1,5 Cent Spritpreisbremse im Dezember 2026' },
      { id: 'p_moest727', label: 'MÖSt B7 und B7 ADV ab 1.1.2027', unit: '€/l', art: 'fix', one: 1, v: 0.397, note: '§ 3 Abs 1 Z 4 lit a MinStG: 397 € je 1.000 l, gilt ab 6,6 % Bioanteil' },
      { id: 'p_moest7a', label: 'MÖSt B7 und B7 ADV aktuell', unit: '€/l', art: 'calc', one: 1, v: '=WENN({p_heute.gunvor_b7adv}<2027;{p_moest7.gunvor_b7adv};{p_moest727.gunvor_b7adv})' },
      { id: 'p_moest0', label: 'MÖSt B0', unit: '€/l', art: 'fix', one: 1, v: 0.425 },
      { id: 'p_marge7', label: 'Marge B7 und B7 ADV', unit: '€/l', art: 'fix', one: 1, v: 0.0174 },
      { id: 'p_marge0', label: 'Marge B0', unit: '€/l', art: 'fix', one: 1, v: 0.0221 },
      { id: 'p_fracht', label: 'Fracht', unit: '€/l', art: 'fix', one: 1, v: 0 },
      { id: 'p_pnr', label: 'PNR', unit: '€/l', art: 'fix', one: 1, v: 0.01 },
      { id: 'p_co2', label: 'CO2-Preis (ETS2)', unit: '€/t', art: 'fix', one: 1, v: 55, dec: 2 },
      { id: 'p_5', label: 'Bewertung §5', unit: '€/GJ', art: 'fix', one: 1, v: 2, dec: 2 },
      { id: 'p_6', label: 'Bewertung §6', unit: '€/GJ', art: 'fix', one: 1, v: 15, dec: 2 },
      { id: 'p_7', label: 'Bewertung §7', unit: '€/t', art: 'fix', one: 1, v: 120, dec: 2 },
      { id: 'p_gut', label: 'Gutschrift erlaubt', unit: 'ja/nein', art: 'fix', one: 1, v: 'ja', pick: ['ja', 'nein'], note: 'ja: Übererfüllung bei §6 und §7 senkt den Preis' },
      { id: 'p_hvored', label: 'HVO von CO2 befreit', unit: 'Ja/Nein', art: 'fix', one: 1, v: 'Ja', pick: ['Ja', 'Nein'] },
      { id: 'p_jahr', label: 'Rechenjahr', unit: 'Jahr', art: 'calc', one: 1, v: '=MIN(2030;MAX(2023;{p_heute.gunvor_b7adv}))', dec: 'jahr', note: 'Holt THG-Ziel und Quote §6 aus der Jahrestabelle ganz unten' },
      { id: 'p_ziel', label: 'THG-Ziel im Rechenjahr', unit: 'Anteil', art: 'calc', one: 1, v: '=SVERWEIS({p_jahr.gunvor_b7adv};{j2023.gunvor_b7adv}:{j2030.petrol_b0};2;FALSCH)' },
      { id: 'p_q6', label: 'Quote §6 im Rechenjahr', unit: 'Anteil', art: 'calc', one: 1, v: '=SVERWEIS({p_jahr.gunvor_b7adv};{j2023.gunvor_b7adv}:{j2030.petrol_b0};3;WAHR)' },
      { id: 'p_q5', label: 'Quote §5 Diesel', unit: 'Anteil', art: 'fix', one: 1, v: 0.063 },
      { id: 'p_ref', label: 'THG-Referenzwert', unit: 'gCO2/MJ', art: 'fix', one: 1, v: 94.1, dec: 2 },
      { id: 'e_fame', label: 'Energiegehalt FAME', unit: 'MJ/l', art: 'fix', one: 1, v: 33, dec: 2 },
      { id: 'e_hvo', label: 'Energiegehalt HVO', unit: 'MJ/l', art: 'fix', one: 1, v: 34, dec: 2 },
      { id: 'e_dk', label: 'Energiegehalt Diesel', unit: 'MJ/l', art: 'fix', one: 1, v: 36, dec: 2 },
      { id: 'g_dk', label: 'Emissionen Diesel', unit: 'gCO2/MJ', art: 'fix', one: 1, v: 95.1, dec: 2 },
      { id: 'ef_dk', label: 'ETS2-Faktor Diesel', unit: 't/l', art: 'fix', one: 1, v: 0.0026395, dec: 7 },
      { id: 'ef_fame', label: 'ETS2-Faktor FAME', unit: 't/l', art: 'fix', one: 1, v: 0.0024368, dec: 7 },
      { id: 'ef_hvo', label: 'ETS2-Faktor HVO', unit: 't/l', art: 'fix', one: 1, v: 0.0026729, dec: 7 },
      kopf('k_jahr', 'Jahrestabelle', ['Jahr', 'THG-Ziel', 'Quote §6']),
      ...[[2023, 0.06, 0.002], [2024, 0.07, 0.002], [2025, 0.075, 0.01], [2026, 0.08, 0.01], [2027, 0.09, 0.01], [2028, 0.10, 0.01], [2029, 0.11, 0.01], [2030, 0.13, 0.035]]
        .map((z) => ({ id: 'j' + z[0], label: 'Vorgaben ' + z[0], unit: 'Anteil', art: 'fix', v: z, dec: ['jahr', 4, 4] })),
    ],
  });

  const B_TITEL = ['Gunvor', 'Petrol', 'San Marco', 'Ludoil'].flatMap((l) => [l + ' E10', l + ' E5']);
  const E10E5 = (a, b) => [a, b, a, b, a, b, a, b];
  sheet({
    id: 'benzin', name: 'Benzin', page: 'benzin.html',
    pause: true, // vorerst ausgeblendet, siehe desktop/README.md
    info: 'Jede Spalte ist ein Angebot (Lieferant und Sorte). Allgemeine Fixwerte stehen weiter unten. Marge, Ethanol-Anteil und Bio-Emissionen sind vorläufig.',
    cols: [['gunvor', 'Gunvor'], ['petrol', 'Petrol'], ['sanmarco', 'San Marco'], ['ludoil', 'Ludoil']]
      .flatMap(([id, lief]) => ['E10', 'E5'].map((prod) => ({ id: id + '_' + prod.toLowerCase(), name: lief + ' ' + prod, lief, prod }))),
    main: ['preis'],
    out: ['spot', 'a5', 'a6', 'a7', 'einkauf', 'fracht', 'co2', 'pnr', 'moest', 'marge', 'z1', 'z2', 'z3', 'preis', 'gesamt', 'gewinn'],
    rows: [
      kopf('k_test', 'Testwerte', B_TITEL),
      { id: 'spot', label: 'Einkaufspreis', unit: '€/l', art: 'ein', v: 0.55, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'menge', label: 'Menge', unit: 'l', art: 'ein', v: 30000, dec: 0, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'p_heute', label: 'Aktuelles Jahr', unit: 'Jahr', art: 'ein', one: 1, v: JAHR, dec: 'jahr', note: 'Kommt in der Kalkulation vom heutigen Datum. Bestimmt MÖSt, THG-Ziel und Quote §6.' },
      kopf('k_fix', 'Fixwerte je Angebot'),
      { id: 'eth', label: 'Ethanol-Anteil', unit: 'Anteil', art: 'fix', v: E10E5(0.10, 0.05), note: 'Vorläufig: Höchstanteil der Sorte, 0,10 = 10 %' },
      { id: 'adv', label: 'davon Advanced', unit: 'Anteil', art: 'fix', v: 0, note: 'Fortschrittlicher Biokraftstoff (§6)' },
      { id: 'thgart', label: 'THG-Angabe', unit: 'Text', art: 'fix', v: 'gCO2/MJ', pick: ['THG %', 'gCO2/MJ'], note: 'THG % rechnet mit der THG-Minderung, gCO2/MJ mit den Bio-Emissionen' },
      { id: 'thgmind', label: 'THG-Minderung', unit: 'Anteil', art: 'fix', v: 0, note: 'Gilt nur bei Angabe „THG %“' },
      { id: 'bioem', label: 'Bio-Emissionen', unit: 'gCO2/MJ', art: 'fix', v: 29, dec: 3, note: 'Vorläufig: Standardwert aus dem Excel. Gilt nur bei Angabe „gCO2/MJ“' },
      { id: 'moest', label: 'MÖSt', unit: '€/l', art: 'fix', v: '={$p_moest.$gunvor_e10}', note: 'Aus den allgemeinen Fixwerten' },
      { id: 'marge', label: 'Marge', unit: '€/l', art: 'fix', v: '={$p_marge.$gunvor_e10}', note: 'Aus den allgemeinen Fixwerten' },
      { id: 'fracht', label: 'Fracht', unit: '€/l', art: 'fix', v: '={$p_fracht.$gunvor_e10}', note: 'Aus den allgemeinen Fixwerten' },
      { id: 'pnr', label: 'PNR', unit: '€/l', art: 'fix', v: '={$p_pnr.$gunvor_e10}', note: 'Aus den allgemeinen Fixwerten' },
      kopf('k_kern', 'Rechenkern: Energie und THG'),
      { id: 'volok', label: 'Anteil fossiles Benzin', unit: 'Anteil', art: 'calc', v: '=1-{eth.@}', note: 'Rest nach Ethanol' },
      { id: 'ebio', label: 'Energie Ethanol', unit: 'MJ/l', art: 'calc', v: '={eth.@}*{$e_eth.$gunvor_e10}' },
      { id: 'eok', label: 'Energie Benzin fossil', unit: 'MJ/l', art: 'calc', v: '={volok.@}*{$e_ok.$gunvor_e10}' },
      { id: 'eges', label: 'Energie gesamt', unit: 'MJ/l', art: 'calc', v: '={ebio.@}+{eok.@}' },
      { id: 'sgf', label: 'Emissionen fossil', unit: 'gCO2/l', art: 'calc', v: '={eok.@}*{$g_ok.$gunvor_e10}' },
      { id: 'bioang', label: 'Bio-Emissionen angesetzt', unit: 'gCO2/MJ', art: 'calc', v: '=WENN({thgart.@}="THG %";WENN({ebio.@}>0;((1-{thgmind.@})*{$p_ref.$gunvor_e10}*{eges.@}-{sgf.@})/{ebio.@};0);{bioem.@})', note: 'Je nach THG-Angabe' },
      { id: 'thgdelta', label: 'THG-Differenz zum Ziel', unit: 'kg/l', art: 'calc', v: '=({sgf.@}+{bioang.@}*{ebio.@}-{eges.@}*{$p_ref.$gunvor_e10}*(1-{$p_ziel.$gunvor_e10}))/1000', dec: 6 },
      { id: 'u5', label: 'Unterdeckung §5', unit: 'MJ/l', art: 'calc', v: '={$p_q5.$gunvor_e10}*{eok.@}-{ebio.@}' },
      { id: 's6', label: 'Saldo §6', unit: 'MJ/l', art: 'calc', v: '={$p_q6.$gunvor_e10}*{eok.@}-{adv.@}*{$e_eth.$gunvor_e10}' },
      kopf('k_ets', 'Rechenkern: CO2 (ETS2)'),
      { id: 'etsfos', label: 'CO2 fossil', unit: 't/m³', art: 'calc', v: '={volok.@}*1000*{$ef_ok.$gunvor_e10}' },
      { id: 'etsbio', label: 'CO2 Bio', unit: 't/m³', art: 'calc', v: '={eth.@}*1000*{$ef_eth.$gunvor_e10}' },
      { id: 'etsges', label: 'CO2 gesamt', unit: 't/m³', art: 'calc', v: '={etsfos.@}+{etsbio.@}' },
      { id: 'spezef', label: 'Emissionsfaktor gerundet', unit: 't/l', art: 'calc', v: '=RUNDEN({etsges.@}/1000;7)', dec: 7 },
      { id: 'fosant', label: 'Fossiler Anteil', unit: '%', art: 'calc', v: '=WENN({etsges.@}>0;RUNDEN({etsfos.@}/{etsges.@}*100;4);0)' },
      { id: 'fosem', label: 'Fossile Emissionen', unit: 't/m³', art: 'calc', v: '=1000*{spezef.@}*{fosant.@}/100', dec: 6 },
      kopf('k_preis', 'Angebotspreis', B_TITEL),
      { id: 'a5', label: 'Aufschlag §5 Bioquote', unit: '€/l', art: 'calc', v: '={$p_5.$gunvor_e10}*MAX(0;{u5.@})/1000' },
      { id: 'a6', label: 'Aufschlag §6 Advanced', unit: '€/l', art: 'calc', v: '={$p_6.$gunvor_e10}*WENN({$p_gut.$gunvor_e10}="ja";{s6.@};MAX(0;{s6.@}))/1000' },
      { id: 'a7', label: 'Aufschlag §7 THG', unit: '€/l', art: 'calc', v: '={$p_7.$gunvor_e10}*WENN({$p_gut.$gunvor_e10}="ja";{thgdelta.@};MAX(0;{thgdelta.@}))/1000' },
      { id: 'einkauf', label: 'Einstandspreis (inkl. KVO)', unit: '€/l', art: 'calc', v: '={spot.@}+{a5.@}+{a6.@}+{a7.@}' },
      { id: 'co2', label: 'CO2 (ETS2)', unit: '€/l', art: 'calc', v: '={$p_co2.$gunvor_e10}*{fosem.@}/1000' },
      zusatz(1, '€/l'), zusatz(2, '€/l'), zusatz(3, '€/l'),
      { id: 'preis', label: 'Angebotspreis', unit: '€/l', art: 'calc', v: '={einkauf.@}+{fracht.@}+{co2.@}+{pnr.@}+{moest.@}+{marge.@}+{z1.@}+{z2.@}+{z3.@}', note: 'Das große Ergebnis in der Benzin Kalkulation' },
      { id: 'gesamt', label: 'Gesamtpreis', unit: '€', art: 'calc', v: '={preis.@}*{menge.@}', dec: 2 },
      { id: 'gewinn', label: 'Gewinn', unit: '€', art: 'calc', v: '={marge.@}*{menge.@}', dec: 2 },
      kopf('k_allg', 'Allgemeine Fixwerte', ['für alle Angebote']),
      { id: 'p_moest26', label: 'MÖSt bis 31.12.2026', unit: '€/l', art: 'fix', one: 1, v: 0.467, note: '48,2 Cent minus 1,5 Cent Spritpreisbremse im Dezember 2026' },
      { id: 'p_moest27', label: 'MÖSt ab 1.1.2027', unit: '€/l', art: 'fix', one: 1, v: 0.482, note: '§ 3 Abs 1 Z 1 lit a MinStG: 482 € je 1.000 l, gilt ab 4,6 % Bioanteil' },
      { id: 'p_moest', label: 'MÖSt aktuell', unit: '€/l', art: 'calc', one: 1, v: '=WENN({p_heute.gunvor_e10}<2027;{p_moest26.gunvor_e10};{p_moest27.gunvor_e10})' },
      { id: 'p_marge', label: 'Marge', unit: '€/l', art: 'fix', one: 1, v: 0.0174, note: 'Vorläufig: gleich wie Diesel B7' },
      { id: 'p_fracht', label: 'Fracht', unit: '€/l', art: 'fix', one: 1, v: 0 },
      { id: 'p_pnr', label: 'PNR', unit: '€/l', art: 'fix', one: 1, v: 0.01 },
      { id: 'p_co2', label: 'CO2-Preis (ETS2)', unit: '€/t', art: 'fix', one: 1, v: 55, dec: 2 },
      { id: 'p_5', label: 'Bewertung §5', unit: '€/GJ', art: 'fix', one: 1, v: 2, dec: 2 },
      { id: 'p_6', label: 'Bewertung §6', unit: '€/GJ', art: 'fix', one: 1, v: 15, dec: 2 },
      { id: 'p_7', label: 'Bewertung §7', unit: '€/t', art: 'fix', one: 1, v: 120, dec: 2 },
      { id: 'p_gut', label: 'Gutschrift erlaubt', unit: 'ja/nein', art: 'fix', one: 1, v: 'ja', pick: ['ja', 'nein'], note: 'ja: Übererfüllung bei §6 und §7 senkt den Preis' },
      { id: 'p_jahr', label: 'Rechenjahr', unit: 'Jahr', art: 'calc', one: 1, v: '=MIN(2030;MAX(2023;{p_heute.gunvor_e10}))', dec: 'jahr', note: 'Holt THG-Ziel und Quote §6 aus der Jahrestabelle ganz unten' },
      { id: 'p_ziel', label: 'THG-Ziel im Rechenjahr', unit: 'Anteil', art: 'calc', one: 1, v: '=SVERWEIS({p_jahr.gunvor_e10};{j2023.gunvor_e10}:{j2030.petrol_e10};2;FALSCH)' },
      { id: 'p_q6', label: 'Quote §6 im Rechenjahr', unit: 'Anteil', art: 'calc', one: 1, v: '=SVERWEIS({p_jahr.gunvor_e10};{j2023.gunvor_e10}:{j2030.petrol_e10};3;WAHR)' },
      { id: 'p_q5', label: 'Quote §5 Benzin', unit: 'Anteil', art: 'fix', one: 1, v: 0.034 },
      { id: 'p_ref', label: 'THG-Referenzwert', unit: 'gCO2/MJ', art: 'fix', one: 1, v: 94.1, dec: 2 },
      { id: 'e_eth', label: 'Energiegehalt Ethanol', unit: 'MJ/l', art: 'fix', one: 1, v: 21, dec: 2 },
      { id: 'e_ok', label: 'Energiegehalt Benzin', unit: 'MJ/l', art: 'fix', one: 1, v: 32, dec: 2 },
      { id: 'g_ok', label: 'Emissionen Benzin', unit: 'gCO2/MJ', art: 'fix', one: 1, v: 93.3, dec: 2 },
      { id: 'ef_ok', label: 'ETS2-Faktor Benzin', unit: 't/l', art: 'fix', one: 1, v: 0.002346, dec: 7 },
      { id: 'ef_eth', label: 'ETS2-Faktor Ethanol', unit: 't/l', art: 'fix', one: 1, v: 0.0015353, dec: 7 },
      kopf('k_jahr', 'Jahrestabelle', ['Jahr', 'THG-Ziel', 'Quote §6']),
      ...[[2023, 0.06, 0.002], [2024, 0.07, 0.002], [2025, 0.075, 0.01], [2026, 0.08, 0.01], [2027, 0.09, 0.01], [2028, 0.10, 0.01], [2029, 0.11, 0.01], [2030, 0.13, 0.035]]
        .map((z) => ({ id: 'j' + z[0], label: 'Vorgaben ' + z[0], unit: 'Anteil', art: 'fix', v: z, dec: ['jahr', 4, 4] })),
    ],
  });

  sheet({
    id: 'bitumen', name: 'Bitumen', page: 'bitumen.html',
    info: 'Jede Spalte ist eine Strecke (Lieferant und Lieferort). Alle Preise in € je Tonne, ohne Steuern und Kraftstoff-Abgaben.',
    cols: [
      { id: 'alma_villach', name: 'ALMA Villach', lief: 'ALMA Ravenna', region: 'Kärnten', ort: 'Villach' },
      { id: 'alma_priebelsdorf', name: 'ALMA Priebelsdorf', lief: 'ALMA Ravenna', region: 'Kärnten', ort: 'Priebelsdorf' },
      { id: 'alma_mlaka', name: 'ALMA Cista Mlaka', lief: 'ALMA Ravenna', region: 'Zagreb', ort: 'Cista Mlaka' },
      { id: 'ip_villach', name: 'IP Villach', lief: 'IP Falconara', region: 'Kärnten', ort: 'Villach' },
      { id: 'ip_priebelsdorf', name: 'IP Priebelsdorf', lief: 'IP Falconara', region: 'Kärnten', ort: 'Priebelsdorf' },
      { id: 'ip_lavamuend', name: 'IP Lavamünd', lief: 'IP Falconara', region: 'Kärnten', ort: 'Lavamünd' },
      { id: 'ip_mlaka', name: 'IP Cista Mlaka', lief: 'IP Falconara', region: 'Zagreb', ort: 'Cista Mlaka' },
    ],
    main: ['preis'],
    out: ['spot', 'transport', 'einstand', 'marge', 'z1', 'z2', 'z3', 'preis', 'gesamt', 'gewinn'],
    rows: [
      kopf('k_test', 'Testwerte', ['ALMA Villach', 'ALMA Priebelsdorf', 'ALMA Cista Mlaka', 'IP Villach', 'IP Priebelsdorf', 'IP Lavamünd', 'IP Cista Mlaka']),
      { id: 'spot', label: 'Einkaufspreis', unit: '€/t', art: 'ein', v: 450, dec: 2, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'menge', label: 'Menge', unit: 't', art: 'ein', v: 25, dec: 2, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      kopf('k_fix', 'Fixwerte je Strecke'),
      { id: 'transport', label: 'Transport', unit: '€/t', art: 'fix', v: [65, 75, 85, 90, 95, 98, 110], dec: 2, note: 'Vorgabe im Feld Transport. Der Nutzer kann sie in der Kalkulation überschreiben.' },
      { id: 'marge', label: 'Marge', unit: '€/t', art: 'fix', v: '={$p_marge.$alma_villach}', dec: 2, note: 'Vorgabe im Feld Marge. Der Nutzer kann sie in der Kalkulation überschreiben.' },
      kopf('k_preis', 'Angebotspreis'),
      { id: 'einstand', label: 'Einstandspreis', unit: '€/t', art: 'calc', v: '={spot.@}+{transport.@}', dec: 2, note: 'Einkaufspreis und Transport' },
      zusatz(1, '€/t'), zusatz(2, '€/t'), zusatz(3, '€/t'),
      { id: 'preis', label: 'Angebotspreis', unit: '€/t', art: 'calc', v: '={einstand.@}+{marge.@}+{z1.@}+{z2.@}+{z3.@}', dec: 2, note: 'Das große Ergebnis in der Bitumen Kalkulation' },
      { id: 'gesamt', label: 'Gesamtpreis', unit: '€', art: 'calc', v: '={preis.@}*{menge.@}', dec: 2 },
      { id: 'gewinn', label: 'Gewinn', unit: '€', art: 'calc', v: '={marge.@}*{menge.@}', dec: 2 },
      kopf('k_allg', 'Allgemeine Fixwerte', ['für alle Strecken']),
      { id: 'p_marge', label: 'Marge', unit: '€/t', art: 'fix', one: 1, v: 0, dec: 2, note: 'Noch keine Standard-Marge festgelegt' },
    ],
  });

  sheet({
    id: 'heizoel', name: 'Heizöl', page: 'heizoel.html',
    info: 'Einstandspreis und Kundenpreis der Heizöl Kalkulation.',
    cols: [{ id: 'w', name: 'Wert' }],
    main: ['ep', 'epb', 'kpg', 'lkg'],
    out: ['ek', 'lager', 'pnr', 'moest', 'lag2', 'zs', 'fracht', 'co2', 'z1', 'z2', 'z3', 'ep', 'ust', 'mwst', 'epb', 'gew', 'kpg', 'epb100', 'kpg100', 'lepn', 'lep', 'lkg', 'lek'],
    rows: [
      kopf('k_test', 'Testwerte', ['Wert']),
      { id: 'ek', label: 'EK (Einkaufspreis)', unit: '€/l', art: 'ein', v: 0.9599, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      { id: 'liter', label: 'Liter', unit: 'l', art: 'ein', v: 18657, dec: 0, note: 'Kommt in der Kalkulation vom Nutzer. Hier nur zum Ausprobieren.' },
      kopf('k_fix', 'Fixwerte (Vorgaben in den Feldern)'),
      { id: 'lager', label: 'Lageraufschlag', unit: '€/l', art: 'fix', v: 0.0349 },
      { id: 'pnr', label: 'PNR', unit: '€/l', art: 'fix', v: 0.01 },
      { id: 'moest', label: 'MÖSt', unit: '€/l', art: 'fix', v: 0.098 },
      { id: 'lag2', label: 'Lager', unit: '€/l', art: 'fix', v: 0.006 },
      { id: 'fracht', label: 'Fracht', unit: '€/l', art: 'fix', v: 0.0386 },
      { id: 'co2', label: 'CO2', unit: '€/l', art: 'fix', v: 0.1452 },
      { id: 'gew', label: 'Gewinn', unit: '€/l', art: 'fix', v: 0.11, note: 'Wird auf den Kundenpreis inkl. MwSt aufgeschlagen' },
      { id: 'ust', label: 'MwSt', unit: '%', art: 'fix', v: 20, dec: 2 },
      zusatz(1, '€/l'), zusatz(2, '€/l'), zusatz(3, '€/l'),
      kopf('k_calc', 'Rechnung je Liter'),
      { id: 'zs', label: 'Zwischensumme', unit: '€/l', art: 'calc', v: '={ek.w}+{lager.w}+{pnr.w}+{moest.w}+{lag2.w}' },
      { id: 'ep', label: 'Einstandspreis (EP) netto', unit: '€/l', art: 'calc', v: '={zs.w}+{fracht.w}+{co2.w}+{z1.w}+{z2.w}+{z3.w}', note: 'Das große Ergebnis in der Heizöl Kalkulation' },
      { id: 'mwst', label: 'MwSt-Betrag', unit: '€/l', art: 'calc', v: '={ep.w}*{ust.w}/100' },
      { id: 'epb', label: 'Kundenpreis ohne Gewinn', unit: '€/l', art: 'calc', v: '={ep.w}*(1+{ust.w}/100)', note: 'EP inkl. MwSt' },
      { id: 'kpg', label: 'Kundenpreis mit Gewinn', unit: '€/l', art: 'calc', v: '={epb.w}+{gew.w}' },
      { id: 'epb100', label: 'ohne Gewinn pro 100 l', unit: '€', art: 'calc', v: '={epb.w}*100', dec: 2 },
      { id: 'kpg100', label: 'mit Gewinn pro 100 l', unit: '€', art: 'calc', v: '={kpg.w}*100', dec: 2 },
      kopf('k_menge', 'Rechnung für die ganze Menge'),
      { id: 'lepn', label: 'Liter × EP netto', unit: '€', art: 'calc', v: '={liter.w}*{ep.w}', dec: 2 },
      { id: 'lep', label: 'Liter × EP inkl. MwSt', unit: '€', art: 'calc', v: '={liter.w}*{epb.w}', dec: 2 },
      { id: 'lkg', label: 'Liter × Kundenpreis mit Gewinn', unit: '€', art: 'calc', v: '={liter.w}*{kpg.w}', dec: 2 },
      { id: 'lek', label: 'Liter × EK', unit: '€', art: 'calc', v: '={liter.w}*{ek.w}', dec: 2 },
    ],
  });

  const FEST = 'Fest: gespeicherte Buchungen werden damit geprüft.';
  sheet({
    id: 'lager', name: 'Heizöl-Lager', page: 'heizoel-lager.html',
    info: 'Vorgaben für den Einkauf und die Mengenstaffeln im Lager. Die Verkaufspreise brutto trägt man im Lager unter „Einstellungen & Daten“ ein.',
    cols: [{ id: 's0', name: 'Staffel 1' }, { id: 's1', name: 'Staffel 2' }, { id: 's2', name: 'Staffel 3' }, { id: 's3', name: 'Staffel 4' }],
    main: ['ep', 'netto'],
    out: ['netto'],
    rows: [
      kopf('k_test', 'Testwerte', ['Wert']),
      { id: 'ek', label: 'EK (Einkaufspreis)', unit: '€/l', art: 'ein', one: 1, v: 0.8367, note: 'Kommt beim Einkauf vom Nutzer. Hier nur zum Ausprobieren.' },
      kopf('k_ek', 'Einkauf: Vorgaben in den Feldern', ['Wert']),
      { id: 'freight1', label: 'Fracht (1)', unit: '€/l', art: 'fix', one: 1, v: 0.0349 },
      { id: 'pnr', label: 'PNR', unit: '€/l', art: 'fix', one: 1, v: 0.01 },
      { id: 'moest', label: 'MÖSt', unit: '€/l', art: 'fix', one: 1, v: 0.098 },
      { id: 'storage', label: 'Lager', unit: '€/l', art: 'fix', one: 1, v: 0.006 },
      { id: 'freight2', label: 'Fracht (2)', unit: '€/l', art: 'fix', one: 1, v: 0.0386 },
      { id: 'co2', label: 'CO2', unit: '€/l', art: 'fix', one: 1, v: 0.1452 },
      { id: 'ep', label: 'Einstandspreis netto', unit: '€/l', art: 'calc', one: 1, lock: 1, v: '={ek.s0}+SUMME({freight1.s0}:{co2.s0})', note: FEST },
      kopf('k_vk', 'Verkauf: Preisstaffeln', ['Staffel 1', 'Staffel 2', 'Staffel 3', 'Staffel 4']),
      { id: 'ab', label: 'ab Menge', unit: 'l', art: 'fix', v: [500, 1000, 1500, 3000], dec: 0, note: 'Von links nach rechts aufsteigend. Unter der ersten Menge gibt es keinen Staffelpreis.' },
      { id: 'vk', label: 'Verkaufspreis brutto', unit: '€/l', art: 'ein', v: [1.78, 1.65, 1.61, 1.59], dec: 2, note: 'Kommt aus „Einstellungen & Daten“ im Lager. Hier nur zum Ausprobieren.' },
      { id: 'netto', label: 'Verkaufspreis netto', unit: '€/l', art: 'calc', lock: 1, v: '={vk.@}/(1+{$ust.$s0}/100)', note: FEST },
      kopf('k_allg', 'Allgemeine Fixwerte', ['Wert']),
      { id: 'ust', label: 'USt', unit: '%', art: 'fix', one: 1, v: 20, dec: 2, note: 'Ein Wert hier gilt vor den Einstellungen im Lager' },
      { id: 'kap', label: 'Tankkapazität', unit: 'l', art: 'fix', one: 1, v: 105000, dec: 0 },
    ],
  });

  sheet({
    id: 'thg', name: 'THG-Prämie', page: 'thg.html',
    info: 'Vergütung und Ziel im THG-Prämie Portal.',
    cols: [{ id: 'w', name: 'Wert' }],
    main: ['praemie', 'autokwh'],
    out: ['praemie'],
    rows: [
      kopf('k_test', 'Testwerte', ['Wert']),
      { id: 'kwh', label: 'Geladene kWh', unit: 'kWh', art: 'ein', v: 10000, dec: 0, note: 'Kommt im Portal aus der Liste. Hier nur zum Ausprobieren.' },
      { id: 'autos', label: 'E-Autos (Pauschale)', unit: 'Stück', art: 'ein', v: 10, dec: 0, note: 'Kommt im Portal aus der Liste. Hier nur zum Ausprobieren.' },
      { id: 'satz', label: 'Nettovergütung', unit: 'ct/kWh', art: 'ein', v: 10, dec: 2, note: 'Kommt im Portal vom Jahr des Eintrags. Hier nur zum Ausprobieren.' },
      kopf('k_fix', 'Fixwerte'),
      // Je Jahr eine Zeile netto26, netto27, … Das Portal bietet genau diese Jahre zur Auswahl an.
      { id: 'netto26', label: 'Nettovergütung 2026', unit: 'ct/kWh', art: 'fix', v: 10, dec: 2, note: 'Gilt für Einträge aus dem Jahr 2026' },
      { id: 'netto27', label: 'Nettovergütung 2027', unit: 'ct/kWh', art: 'fix', v: 12, dec: 2, note: 'Gilt für Einträge aus dem Jahr 2027' },
      { id: 'pausch', label: 'Pauschale je E-Auto', unit: 'kWh', art: 'fix', v: 1500, dec: 0 },
      { id: 'ziel', label: 'Ziel', unit: 'kWh', art: 'fix', v: 250000, dec: 0, note: 'Gilt, bis im Portal ein gemeinsames Ziel gespeichert wird' },
      { id: 'jehalb', label: 'Annahme je halböffentlicher Ladestelle', unit: 'kWh', art: 'fix', v: 5000, dec: 0, note: 'Für „Bis zum Ziel fehlen“. Im Portal unter Ziel änderbar' },
      { id: 'jeoeff', label: 'Annahme je öffentlicher Ladestelle', unit: 'kWh', art: 'fix', v: 10000, dec: 0, note: 'Für „Bis zum Ziel fehlen“. Im Portal unter Ziel änderbar' },
      kopf('k_calc', 'Rechnung'),
      { id: 'autokwh', label: 'kWh aus E-Autos', unit: 'kWh', art: 'calc', v: '={autos.w}*{pausch.w}', dec: 0 },
      { id: 'praemie', label: 'Prämie', unit: '€', art: 'calc', v: '={kwh.w}*{satz.w}/100', dec: 2 },
    ],
  });

  const byId = (id) => SHEETS.find((s) => s.id === id);

  // ---------- Rechnen ----------
  /** Rechnet eine Tabelle. raw(id) liefert den Inhalt einer Zelle (Zahl, Text oder „=Formel“). */
  function calculator(s, raw) {
    const memo = new Map();
    const cellAt = (r, c) => { const row = s.rows[r], col = s.cols[c]; return row && col ? row.id + '.' + col.id : null; };
    function get(id) {
      const m = memo.get(id);
      if (m) { if (m.busy) throw ERR.zirkel(); if (m.err) throw m.err; return m.v; }
      if (!s.cells[id]) { memo.set(id, { v: null }); return null; }
      memo.set(id, { busy: true });
      try {
        let v = raw(id);
        if (typeof v === 'string' && v[0] === '=') v = ev(parseCached(v.slice(1)));
        if (typeof v === 'number' && !Number.isFinite(v)) throw ERR.zahl();
        memo.set(id, { v });
        return v;
      } catch (e) {
        const err = e instanceof CellError ? e : e instanceof RangeError ? ERR.zirkel() : ERR.wert(e.message);
        memo.set(id, { err });
        throw err;
      }
    }
    const refId = (r) => { if (!(r.row in s.rowIx) || !(r.col in s.colIx)) throw ERR.bezug(); return r.row + '.' + r.col; };
    function grid(n) {
      if (n.k === 'ref') return [[() => get(refId(n.r))]];
      if (n.k !== 'range') throw ERR.wert('Hier wird ein Bereich gebraucht, z. B. C5:C9');
      refId(n.a); refId(n.b);
      const r0 = Math.min(s.rowIx[n.a.row], s.rowIx[n.b.row]), r1 = Math.max(s.rowIx[n.a.row], s.rowIx[n.b.row]);
      const c0 = Math.min(s.colIx[n.a.col], s.colIx[n.b.col]), c1 = Math.max(s.colIx[n.a.col], s.colIx[n.b.col]);
      const out = [];
      for (let r = r0; r <= r1; r++) { const line = []; for (let c = c0; c <= c1; c++) { const id = cellAt(r, c); line.push(() => get(id)); } out.push(line); }
      return out;
    }
    const x = {
      ev, grid,
      list: (args) => {
        const out = [];
        for (const a of args) {
          if (a.k === 'range') { for (const l of grid(a)) for (const f of l) { const v = f(); if (typeof v === 'number') out.push(v); } } else out.push(toNum(ev(a)));
        }
        return out;
      },
    };
    function ev(n) {
      switch (n.k) {
        case 'val': return n.v;
        case 'ref': return get(refId(n.r));
        case 'range': throw ERR.wert('Ein Bereich geht nur in Funktionen wie SUMME');
        case 'neg': return -toNum(ev(n.a));
        case 'pct': return toNum(ev(n.a)) / 100;
        case 'fn': return FN[n.fn].f(n.args, x);
        default: {
          const a = ev(n.a), b = ev(n.b);
          switch (n.op) {
            case '+': return toNum(a) + toNum(b);
            case '-': return toNum(a) - toNum(b);
            case '*': return toNum(a) * toNum(b);
            case '/': { const d = toNum(b); if (d === 0) throw ERR.div(); return toNum(a) / d; }
            case '^': { const v = toNum(a) ** toNum(b); if (!Number.isFinite(v)) throw ERR.zahl(); return v; }
            case '&': return toText(a) + toText(b);
            case '=': return compare(a, b) === 0;
            case '<>': return compare(a, b) !== 0;
            case '<': return compare(a, b) < 0;
            case '>': return compare(a, b) > 0;
            case '<=': return compare(a, b) <= 0;
            default: return compare(a, b) >= 0;
          }
        }
      }
    }
    return {
      get,
      num: (id) => toNum(get(id)),
      result: (id) => { try { return { v: get(id) }; } catch (e) { return { err: e.code, msg: e.message }; } },
    };
  }

  // ---------- Gespeicherte Abweichungen ----------
  const isRaw = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 2000);
  /** Lässt nur bekannte, änderbare Zellen mit gültigem Inhalt durch. */
  function clean(o) {
    const out = { v: 1, sheets: {} };
    if (!o || o.v !== 1 || !o.sheets || typeof o.sheets !== 'object') return out;
    for (const s of SHEETS) {
      const src = o.sheets[s.id];
      if (!src || typeof src !== 'object') continue;
      const cells = {}, labels = {};
      for (const [id, v] of Object.entries(src.cells || {})) {
        const c = Object.prototype.hasOwnProperty.call(s.cells, id) ? s.cells[id] : null;
        if (!c || c.row.lock || c.row.art === 'ein' || !isRaw(v)) continue;
        if (typeof v === 'string' && v[0] === '=') { try { parseCached(v.slice(1)); } catch (e) { continue; } }
        cells[id] = v;
      }
      for (const [id, v] of Object.entries(src.labels || {})) {
        const r = s.rows[s.rowIx[id]];
        if (r && r.art === 'zus' && typeof v === 'string' && v.trim()) labels[id] = v.trim().slice(0, 60);
      }
      if (Object.keys(cells).length || Object.keys(labels).length) out.sheets[s.id] = { cells, labels };
    }
    return out;
  }

  let current = null; // gespeicherte Änderungen; auf der Website immer leer
  function overrides() {
    if (current) return current;
    let o = null;
    try { if (typeof window !== 'undefined' && window.transoilDesktop) o = JSON.parse(window.localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { /* dann Anfangswerte */ }
    current = clean(o);
    return current;
  }

  /** Rechnung für eine Seite: inputs = Eingaben des Nutzers je Zelle. */
  function calc(sheetId, inputs, over) {
    const s = byId(sheetId), o = (over || overrides()).sheets[sheetId] || {}, cells = o.cells || {}, labels = o.labels || {};
    const own = (obj, id) => obj && Object.prototype.hasOwnProperty.call(obj, id) && obj[id] !== undefined;
    const c = calculator(s, (id) => (own(inputs, id) ? inputs[id] : own(cells, id) ? cells[id] : s.cells[id].def));
    return {
      ...c,
      changed: (id) => own(cells, id),
      label: (row) => labels[row] || s.rows[s.rowIx[row]].label,
      /** eigene Zuschläge, die nicht 0 sind */
      extras: (col) => ['z1', 'z2', 'z3'].filter((z) => s.cells[z + '.' + col]).map((z) => ({ label: labels[z] || s.rows[s.rowIx[z]].label, v: c.num(z + '.' + col) })).filter((e) => e.v !== 0),
    };
  }

  // ---------- Anzeige als C5 und zurück ----------
  const FIRST = 2; // Spalten A (Bezeichnung) und B (Einheit) stehen davor
  const colName = (i) => String.fromCharCode(65 + FIRST + i);
  const address = (s, id) => { const [r, c] = id.split('.'); return colName(s.colIx[c]) + (s.rowIx[r] + 1); };
  function refsIn(raw) { return typeof raw === 'string' && raw[0] === '=' ? [...raw.matchAll(/\{(\$?)([a-z0-9_]+)\.(\$?)([a-z0-9_]+)\}(:?)|"(?:[^"]|"")*"/g)].filter((m) => m[2]) : []; }
  const mapRefs = (raw, f) => raw.replace(/"(?:[^"]|"")*"|\{(\$?)([a-z0-9_]+)\.(\$?)([a-z0-9_]+)\}/g, (m, ar, r, ac, c) => (r ? f(!!ar, r, !!ac, c) : m));
  /** intern -> Anzeige (C5) */
  function toA1(s, raw) {
    return mapRefs(raw, (ar, r, ac, c) => (r in s.rowIx && c in s.colIx ? (ac ? '$' : '') + colName(s.colIx[c]) + (ar ? '$' : '') + (s.rowIx[r] + 1) : '#BEZUG!'));
  }
  /** Anzeige -> intern; wirft bei unbekannten Zellen */
  function fromA1(s, text) {
    return text.replace(/"(?:[^"]|"")*"|(\$?)\b([A-Za-z]{1,2})(\$?)(\d{1,3})\b(?!\s*\()/g, (m, ac, col, ar, row) => {
      if (!col) return m;
      const ci = col.length === 1 ? col.toUpperCase().charCodeAt(0) - 65 - FIRST : -1, ri = Number(row) - 1;
      if (ci < 0 || !s.cols[ci] || !s.rows[ri]) throw new CellError('#BEZUG!', 'Die Zelle ' + m.toUpperCase() + ' gibt es nicht oder sie enthält nur Text');
      return '{' + (ar ? '$' : '') + s.rows[ri].id + '.' + (ac ? '$' : '') + s.cols[ci].id + '}';
    });
  }
  /** Formel um Zeilen/Spalten verschieben wie beim Kopieren in Excel */
  function shift(s, raw, dr, dc) {
    if (typeof raw !== 'string' || raw[0] !== '=') return raw;
    return mapRefs(raw, (ar, r, ac, c) => {
      const row = s.rows[s.rowIx[r] + (ar ? 0 : dr)], col = s.cols[s.colIx[c] + (ac ? 0 : dc)];
      if (!row || !col) throw new CellError('#BEZUG!', 'Die Formel würde auf eine Zelle außerhalb der Tabelle zeigen');
      return '{' + (ar ? '$' : '') + row.id + '.' + (ac ? '$' : '') + col.id + '}';
    });
  }
  const decOf = (s, id) => { const c = s.cells[id]; const d = c.row.dec; return Array.isArray(d) ? d[s.colIx[c.col.id]] : d; };

  /** Eingabe wie in Excel lesen: Zahl, Prozent, Text oder Formel. Gibt den internen Inhalt zurück. */
  function readInput(s, id, text) {
    let t = String(text).trim();
    if (t[0] === '=') { const raw = '=' + fromA1(s, t.slice(1)); parseCached(raw.slice(1)); return raw; }
    const pct = /%$/.test(t);
    if (pct) t = t.slice(0, -1).trim();
    let n = t.replace(/\s|€/g, '');
    const whole = decOf(s, id) === 0;
    if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(n) && (whole || n.includes(',') || (n.match(/\./g) || []).length > 1)) n = n.replace(/\./g, '');
    n = n.replace(',', '.');
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(n) && Number.isFinite(Number(n))) return pct ? Number((Number(n) / 100).toPrecision(15)) : Number(n);
    const c = s.cells[id];
    if (typeof c.def === 'string' && c.def[0] !== '=') {
      if (c.row.pick) { const hit = c.row.pick.find((p) => p.toLowerCase() === String(text).trim().toLowerCase()); if (!hit) throw ERR.wert('Hier geht nur: ' + c.row.pick.join(' oder ')); return hit; }
      return String(text).trim();
    }
    throw ERR.wert('„' + String(text).trim() + '“ ist keine Zahl. Formeln beginnen mit =');
  }

  // ---------- Prüfung vor dem Speichern ----------
  /** Gibt eine Liste {id, text} mit Problemen zurück; leer = in Ordnung. */
  function check(sheetId, over) {
    const s = byId(sheetId), out = [], seen = new Set();
    const add = (id, text) => { if (!seen.has(id)) { seen.add(id); out.push({ id, text }); } };
    // mit den Testwerten und mit Grenzfällen rechnen (kein Preis, keine Menge)
    const cases = [{}, {}, {}];
    for (const id of Object.keys(s.cells)) if (s.cells[id].row.art === 'ein') { cases[1][id] = 0; cases[2][id] = Number(s.cells[id].def) * 3 + 1; }
    cases.forEach((inputs, n) => {
      const r = calc(sheetId, inputs, over);
      for (const id of Object.keys(s.cells)) {
        const x = r.result(id), c = s.cells[id];
        if (x.err) add(id, x.err + ' ' + x.msg + (n === 1 ? ' (wenn Testwerte 0 sind)' : ''));
        else if (typeof c.def !== 'string' || c.def[0] === '=') { if (typeof x.v !== 'number') add(id, 'Hier muss eine Zahl herauskommen'); }
        else if (c.row.pick && !c.row.pick.includes(x.v)) add(id, 'Hier geht nur: ' + c.row.pick.join(' oder '));
      }
    });
    const r = calc(sheetId, {}, over), n = (id) => { const x = r.result(id); return typeof x.v === 'number' ? x.v : NaN; };
    const rule = (id, ok, text) => { if (!ok) add(id, text); };
    if (sheetId === 'heizoel') rule('ust.w', n('ust.w') >= 0 && n('ust.w') <= 100, 'MwSt muss zwischen 0 und 100 liegen');
    if (sheetId === 'lager') {
      rule('ust.s0', n('ust.s0') >= 0 && n('ust.s0') <= 100, 'USt muss zwischen 0 und 100 liegen');
      rule('kap.s0', Number.isInteger(n('kap.s0')) && n('kap.s0') >= 1, 'Die Tankkapazität muss eine ganze Zahl über 0 sein');
      for (const k of ['freight1', 'pnr', 'moest', 'storage', 'freight2', 'co2']) rule(k + '.s0', n(k + '.s0') >= 0, 'Darf nicht unter 0 sein');
      for (let i = 0; i < 4; i++) {
        rule('ab.s' + i, Number.isInteger(n('ab.s' + i)) && n('ab.s' + i) >= 1 && (!i || n('ab.s' + i) > n('ab.s' + (i - 1))), 'Die Mengen müssen ganze Zahlen sein und von links nach rechts steigen');
      }
    }
    if (sheetId === 'thg') { rule('pausch.w', n('pausch.w') > 0, 'Muss über 0 sein'); rule('ziel.w', n('ziel.w') > 0, 'Muss über 0 sein'); }
    return out;
  }

  // Offene Seite im Programm: neue gespeicherte Werte gelten sofort.
  //  - Seiten mit onUpdate zeichnen sich neu, Eingaben bleiben stehen.
  //  - Andere Seiten laden neu. Hat der Nutzer dort schon etwas eingetippt, fragt erst ein Knopf.
  let onNew = null;
  const onUpdate = (fn) => { onNew = fn; };
  try {
    const d = typeof window !== 'undefined' && window.transoilDesktop;
    if (d && d.storage && d.storage.onChange && !/\/__app\//.test(location.pathname)) {
      const mine = SHEETS.filter((s) => location.pathname.endsWith('/' + s.page)).map((s) => s.id);
      const pick = () => JSON.stringify(mine.map((id) => overrides().sheets[id] || null));
      const DONE = 'transoil-kalk-neu';
      let typed = false;
      for (const ev of ['input', 'change']) document.addEventListener(ev, () => { typed = true; }, true);
      const note = (text, click) => {
        const old = document.getElementById('kalk-neu'); if (old) old.remove();
        const b = document.createElement(click ? 'button' : 'div');
        b.id = 'kalk-neu'; b.textContent = text; b.setAttribute('role', 'status');
        b.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483000;background:#F7F635;color:#000;border:2px solid #000;border-radius:14px;padding:12px 18px;font:700 15px system-ui,"Segoe UI",Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)';
        if (click) { b.type = 'button'; b.style.cursor = 'pointer'; b.addEventListener('click', click); } else setTimeout(() => b.remove(), 5000);
        document.body.appendChild(b);
      };
      const reload = () => { try { sessionStorage.setItem(DONE, '1'); } catch (e) { /* dann ohne Hinweis */ } location.reload(); };
      d.storage.onChange((k) => {
        if (k !== STORE_KEY) return;
        const before = pick();
        current = null;
        if (pick() === before) return;
        if (onNew) { onNew(); note('Neue Kalkulationswerte übernommen'); }
        else if (!typed) reload();
        else note('Neue Kalkulationswerte verfügbar. Hier klicken zum Laden.', reload);
      });
      document.addEventListener('DOMContentLoaded', () => {
        try { if (sessionStorage.getItem(DONE)) { sessionStorage.removeItem(DONE); note('Neue Kalkulationswerte übernommen'); } } catch (e) { /* nur ein Hinweis */ }
      });
    }
  } catch (e) { /* ohne Programm nicht nötig */ }

  return { STORE_KEY, SHEETS, FN, sheet: byId, calc, onUpdate, calculator, check, clean, overrides, parse: parseCached, refsIn, mapRefs, toA1, fromA1, shift, address, colName, decOf, readInput, CellError };
});
