// Medienplan: rechnen, als Excel-Datei bauen und eine vorhandene Excel wieder einlesen (Seite: medienplan.html).
// Die Datei ist so aufgebaut wie „Medienplan_KW1-15_2027_neu.xlsx“: Blatt „Medienplan“ mit Formeln und drei Diagrammen,
// dazu das Blatt „Kalender <Jahr>“. Alles entsteht hier im Browser, ohne fremde Bibliothek und ohne Internet.
(function (root, mach) {
  if (typeof module === 'object' && module.exports) module.exports = mach(); else root.MedienplanExcel = mach();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- Kalender ----------
  const TAG = 86400000;
  const MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const TAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const zwei = (n) => String(n).padStart(2, '0');
  const tm = (t) => { const d = new Date(t); return zwei(d.getUTCDate()) + '.' + zwei(d.getUTCMonth() + 1) + '.'; };
  const tmj = (t) => tm(t) + new Date(t).getUTCFullYear();
  /** Montag einer Kalenderwoche nach ISO 8601 (Zeitstempel, UTC) */
  function montag(jahr, kw) { const j4 = Date.UTC(jahr, 0, 4); return j4 - ((new Date(j4).getUTCDay() + 6) % 7) * TAG + (kw - 1) * 7 * TAG; }
  const wochenImJahr = (jahr) => Math.round((montag(jahr + 1, 1) - montag(jahr, 1)) / (7 * TAG));
  function kwVon(t) { const d = new Date(t), j = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - (d.getUTCDay() || 7))).getUTCFullYear(); return { jahr: j, kw: Math.floor((t - montag(j, 1)) / (7 * TAG)) + 1 }; }
  function ostern(j) {
    const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return Date.UTC(j, Math.floor(n / 31) - 1, (n % 31) + 1);
  }
  /** Gesetzliche Feiertage in Österreich: [Zeitstempel, Name] */
  function feiertage(j) {
    const o = ostern(j), f = (m, t) => Date.UTC(j, m - 1, t);
    return [[f(1, 1), 'Neujahr'], [f(1, 6), 'Heilige Drei Könige'], [o + TAG, 'Ostermontag'], [f(5, 1), 'Staatsfeiertag'], [o + 39 * TAG, 'Christi Himmelfahrt'],
      [o + 50 * TAG, 'Pfingstmontag'], [o + 60 * TAG, 'Fronleichnam'], [f(8, 15), 'Mariä Himmelfahrt'], [f(10, 26), 'Nationalfeiertag'], [f(11, 1), 'Allerheiligen'],
      [f(12, 8), 'Mariä Empfängnis'], [f(12, 25), 'Christtag'], [f(12, 26), 'Stefanitag']].sort((a, b) => a[0] - b[0]);
  }

  // ---------- Rechnen (gleich wie die Formeln in der Excel) ----------
  const FARBEN = ['5B9BD5', 'ED7D31', 'FFC000', '4BACC6', '70AD47', '7030A0', 'A5A5A5', 'C00000', '264478', '9E480E'];
  const rund = (x) => Math.round(Number((x * 100).toPrecision(15))) / 100;
  const summe = (l, f) => rund(l.reduce((a, x) => a + (f(x) || 0), 0));
  const zahl = (x) => typeof x === 'number' && Number.isFinite(x);
  const netto = (e) => (zahl(e.preis) ? rund(e.menge * e.preis) : null);
  function brutto(plan, e) { const n = netto(e), g = plan.gruppen.find((x) => x.id === e.gruppe); return n === null ? null : rund(n * (g && g.online ? 1 : 1 + plan.wa / 100) * (1 + plan.ust / 100)); }

  function rechne(plan) {
    const l = plan.eintraege, proKw = new Map();
    for (const e of l) if (e.kw) proKw.set(e.kw, (proKw.get(e.kw) || 0) + 1);
    const kws = [...proKw.keys()].sort((a, b) => a - b);
    return {
      netto: summe(l, netto), brutto: summe(l, (e) => brutto(plan, e)), schaltungen: l.reduce((a, e) => a + e.menge, 0),
      offen: l.filter((e) => !zahl(e.preis)).length, ohneKw: l.filter((e) => !e.kw).length, proKw, wochen: kws.length,
      doppelt: kws.filter((k) => proKw.get(k) > 1), ohnePause: kws.filter((k) => proKw.has(k - 1)),
    };
  }

  // ---------- Excel: Bausteine ----------
  const x = (s) => String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sp = (n) => { let s = ''; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; };
  const serial = (t) => t / TAG + 25569;
  const KOPF = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', NR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const EUR = '\\€\\ #,##0.00;\\-\\€\\ #,##0.00;"-"', KW = '"KW "0';
  const DUNKEL = '1F3864', SPALTE_D = '8DB4E2', SPALTE_J = '95B3D7';
  const hell = (f) => { const n = parseInt(f, 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 170; };
  const auf = (f) => (hell(f) ? '000000' : 'FFFFFF');

  function stile() {
    const liste = (erste) => { const l = [...erste]; return { l, nr: (s) => { let i = l.indexOf(s); if (i < 0) i = l.push(s) - 1; return i; } }; };
    const schrift = liste(['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>']);
    const flaeche = liste(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']);
    const linie = '<color rgb="FFBFBFBF"/>', rahmen = ['<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border>' + ['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="thin">${linie}</${s}>`).join('') + '<diagonal/></border>'];
    const formate = liste([]), xf = liste(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']), dxf = liste([]);
    const NUMMER = { '0': 1, '0%': 9 };
    return {
      /** sz Größe, b fett, i kursiv, c Schriftfarbe, bg Fläche, r Rahmen, h/v Ausrichtung, w Umbruch, nf Zahlenformat */
      s({ sz = 9, b, i, c = '000000', bg, r = 1, h = 'center', v = 'center', w = 1, nf }) {
        const fo = schrift.nr(`<font>${b ? '<b/>' : ''}${i ? '<i/>' : ''}<sz val="${sz}"/><color rgb="FF${c}"/><name val="Arial"/><family val="2"/></font>`);
        const fl = bg ? flaeche.nr(`<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
        const nr = nf ? NUMMER[nf] || 164 + formate.nr(nf) : 0;
        const al = h || v || w ? `<alignment${h ? ` horizontal="${h}"` : ''}${v ? ` vertical="${v}"` : ''}${w ? ' wrapText="1"' : ''}/>` : '';
        return xf.nr(`<xf numFmtId="${nr}" fontId="${fo}" fillId="${fl}" borderId="${r ? 1 : 0}" xfId="0"${nr ? ' applyNumberFormat="1"' : ''} applyFont="1"${fl ? ' applyFill="1"' : ''}${r ? ' applyBorder="1"' : ''}${al ? ` applyAlignment="1">${al}</xf>` : '/>'}`);
      },
      d({ b, c, bg }) { return dxf.nr(`<dxf>${b || c ? `<font>${b ? '<b/>' : ''}${c ? `<color rgb="FF${c}"/>` : ''}</font>` : ''}${bg ? `<fill><patternFill patternType="solid"><bgColor rgb="FF${bg}"/></patternFill></fill>` : ''}</dxf>`); },
      xml() {
        const g = (n, l) => `<${n} count="${l.length}">${l.join('')}</${n}>`;
        return KOPF + `<styleSheet xmlns="${NS}">` + (formate.l.length ? g('numFmts', formate.l.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${x(f)}"/>`)) : '')
          + g('fonts', schrift.l) + g('fills', flaeche.l) + g('borders', rahmen) + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
          + g('cellXfs', xf.l) + '<cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles>' + g('dxfs', dxf.l) + '</styleSheet>';
      },
    };
  }

  /** Ein Tabellenblatt: Zellen setzen, am Ende als XML ausgeben */
  function blatt() {
    const zeilen = new Map(), hoehen = {};
    const setze = (sn, r, xml) => { if (!zeilen.has(r)) zeilen.set(r, new Map()); zeilen.get(r).set(sn, xml); };
    return {
      hoehen,
      text(sn, r, s, t) { setze(sn, r, `<c r="${sp(sn)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(t)}</t></is></c>`); },
      wert(sn, r, s, v) { setze(sn, r, v === null || v === undefined ? `<c r="${sp(sn)}${r}" s="${s}"/>` : `<c r="${sp(sn)}${r}" s="${s}"><v>${v}</v></c>`); },
      /** Formel samt Ergebnis, damit auch Vorschauen ohne Excel die Zahlen zeigen */
      formel(sn, r, s, f, v) { setze(sn, r, `<c r="${sp(sn)}${r}" s="${s}"${typeof v === 'string' ? ' t="str"' : ''}><f>${x(f)}</f><v>${typeof v === 'string' ? x(v) : v}</v></c>`); },
      xml() {
        return '<sheetData>' + [...new Set([...zeilen.keys(), ...Object.keys(hoehen).map(Number)])].sort((a, b) => a - b).map((r) =>
          `<row r="${r}"${hoehen[r] ? ` ht="${hoehen[r]}" customHeight="1"` : ''}>${[...(zeilen.get(r) || [])].sort((a, b) => a[0] - b[0]).map((c) => c[1]).join('')}</row>`).join('') + '</sheetData>';
      },
    };
  }

  // ---------- Excel: Diagramme ----------
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const dText = (t) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="de-DE"/><a:t>${x(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  const dStr = (f, l) => `<c:strRef><c:f>${f}</c:f><c:strCache><c:ptCount val="${l.length}"/>${l.map((v, i) => `<c:pt idx="${i}"><c:v>${x(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
  const dNum = (f, l) => `<c:numRef><c:f>${f}</c:f><c:numCache><c:formatCode>${x(EUR)}</c:formatCode><c:ptCount val="${l.length}"/>${l.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;
  const voll = (f, rand) => `<c:spPr><a:solidFill><a:srgbClr val="${f}"/></a:solidFill>${rand ? `<a:ln><a:solidFill><a:srgbClr val="${rand}"/></a:solidFill></a:ln>` : ''}</c:spPr>`;
  const zeige = (was) => ['LegendKey', 'Val', 'CatName', 'SerName', 'Percent', 'BubbleSize'].map((n) => `<c:show${n} val="${n === was ? 1 : 0}"/>`).join('');
  const reihe = (i, name, farbe, kat, werte, mitte = '') => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${name}</c:tx>${farbe}${mitte}<c:cat>${kat}</c:cat><c:val>${werte}</c:val></c:ser>`;
  const achsen = ({ kat, wert, dreh, titelKat = '', titelWert = '' }) =>
    `<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="${dreh ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${kat}"/>${titelKat}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>`
    + `<c:valAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="${wert}"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>${titelWert}<c:numFmt formatCode="\\€\\ #,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="10"/><c:crosses val="${dreh ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`;
  const diagramm = (titel, inhalt, legende) => KOPF + `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${NR}"><c:date1904 val="0"/><c:lang val="de-DE"/><c:roundedCorners val="0"/><c:chart>${dText(titel)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${inhalt}</c:plotArea><c:legend><c:legendPos val="${legende}"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;

  // ---------- Excel: Blatt „Medienplan“ und „Kalender“ ----------
  /** @returns {Uint8Array} fertige .xlsx-Datei */
  function bauen(plan, heute = Date.now()) {
    const st = stile(), S = st.s, r1 = rechne(plan), kws = [...r1.proKw.keys()];
    const von = Math.min(plan.von, ...kws), bis = Math.max(plan.bis, von + 1, ...kws), nKw = bis - von + 1;
    const SK = 11, SE = SK + nKw - 1, SDIA = SE + 2, K = sp(SK), E = sp(SE); // erste und letzte Wochenspalte, Spalte der Diagramme
    const gruppen = plan.gruppen.map((g) => ({ ...g, zeilen: plan.eintraege.filter((e) => e.gruppe === g.id).map((e) => ({ ...e })) })).filter((g) => g.zeilen.length);
    const typen = plan.typen.map((t) => ({ ...t, gruppen: gruppen.filter((g) => g.typ === t.id) })).filter((t) => t.gruppen.length);
    if (!gruppen.length) throw new Error('Der Medienplan ist noch leer.');

    const w = blatt(), cf = [], notizen = [];
    let vorrang = 0;
    const regel = (bereich, formel, d) => cf.push([bereich, `<cfRule type="expression" dxfId="${st.d(d)}" priority="${++vorrang}"><formula>${x(formel)}</formula></cfRule>`]);
    const ROT = { b: 1, c: 'C00000', bg: 'F8D7DA' };
    const titel = { sz: 18, b: 1, c: DUNKEL, r: 0, h: '', v: '', w: 0 }, klein = { sz: 9, i: 1, c: '595959', r: 0, h: '', v: '', w: 0 }, abschnitt = { sz: 11, b: 1, c: DUNKEL, r: 0, h: '', v: '', w: 0 };
    const kopf = S({ sz: 8, b: 1, c: 'FFFFFF', bg: DUNKEL });

    // Zeilen vorab festlegen: Formeln weiter oben zeigen nach unten
    let z = 8;
    for (const g of gruppen) { g.r = z++; for (const e of g.zeilen) e._r = z++; g.a = g.r + 1; g.b = z - 1; }
    const LETZTE = z - 1, GES = z, PRO = z + 1, B1 = PRO + 2, T0 = B1 + 2, T1 = T0 + typen.length - 1, SUM1 = T1 + 1, KON = SUM1 + 1, B2 = KON + 2, W0 = B2 + 2, W1 = W0 + nKw - 1, OHNE = W1 + 1, SUM2 = OHNE + 1;
    const BC = `$C$8:$C$${LETZTE}`, BF = `$F$8:$F$${LETZTE}`;
    const n = (e) => netto(e), br = (e) => brutto(plan, e);

    // Kopf und Kennzahlen
    w.hoehen[1] = 26.1; w.hoehen[4] = 21.95; w.hoehen[5] = 24; w.hoehen[7] = 33.95;
    w.text(2, 1, S(titel), plan.titel);
    w.text(2, 2, S(klein), `Zeitraum KW ${von}–${bis} ${plan.jahr} (${tm(montag(plan.jahr, von))}–${tmj(montag(plan.jahr, bis) + 6 * TAG)}) · Stand ${tmj(heute)}${plan.hinweis ? ' · ' + plan.hinweis : ''}`);
    w.text(SDIA, 2, S(abschnitt), 'DIAGRAMME (aktualisieren sich automatisch aus der Berechnung links)');
    w.text(2, 3, S({ ...klein, sz: 8 }), 'Legende: gelb = Menge · blau = Preis pro Schaltung (anpassbar) · orange = berechnet · rot = Preis oder Termin noch offen');
    const kk = S({ sz: 7, b: 1, c: 'FFFFFF', bg: '4472C4' });
    ['BUDGET NETTO', 'BRUTTO', 'SCHALTUNGEN', 'DAVON PREIS OFFEN', 'WOCHEN MIT ANZEIGE', 'REGEL-\nVERSTÖSSE', 'WERBEABGABE\n(Print)', 'UMSATZSTEUER'].forEach((t, i) => w.text(2 + i, 4, kk, t));
    const kz = { sz: 12, b: 1, c: DUNKEL, bg: 'FCE4D6' }, kE = S({ ...kz, nf: EUR }), k0 = S({ ...kz, nf: '0' }), kP = S({ ...kz, c: '0000FF', bg: 'FFF2CC', nf: '0.##%' }), kPg = S({ ...kz, c: '0000FF', bg: 'FFF2CC', nf: '0%' });
    w.formel(2, 5, kE, `H${GES}`, r1.netto); w.formel(3, 5, kE, `I${GES}`, r1.brutto); w.formel(4, 5, k0, `F${GES}`, r1.schaltungen);
    w.formel(5, 5, k0, `COUNTIF(H8:H${LETZTE},"offen")`, r1.offen);
    w.formel(6, 5, k0, `COUNTIF(${K}${PRO}:${E}${PRO},">0")`, r1.wochen);
    w.formel(7, 5, k0, `COUNTIF(${K}${PRO}:${E}${PRO},">1")+SUMPRODUCT((${K}${PRO}:${sp(SE - 1)}${PRO}>0)*(${sp(SK + 1)}${PRO}:${E}${PRO}>0))`, r1.doppelt.length + r1.ohnePause.length);
    w.wert(8, 5, Number.isInteger(plan.wa) ? kPg : kP, plan.wa / 100); w.wert(9, 5, Number.isInteger(plan.ust) ? kPg : kP, plan.ust / 100);
    notizen.push(['H5', 5, 8, `Annahme: ${String(plan.wa).replace('.', ',')} % Werbeabgabe auf Print-Inserate. Online-Werbung ist werbeabgabefrei.`]);
    regel('G5', 'G5>0', ROT);

    // Tabelle
    w.text(SK, 6, S({ sz: 8, b: 1, c: DUNKEL, r: 0, h: '', v: '', w: 0 }), 'KALENDERWOCHE ' + plan.jahr);
    [[2, 'MEDIUM / SCHALTUNG'], [3, 'KW'], [5, 'FORMAT'], [6, 'MENGE'], [7, 'KOSTEN PRO\nSCHALTUNG (netto)'], [8, 'ZWISCHEN-\nSUMME (netto)'], [9, 'BRUTTO']].forEach(([c, t]) => w.text(c, 7, kopf, t));
    w.wert(4, 7, S({ sz: 8, b: 1, c: 'FFFFFF', bg: SPALTE_D }), null); w.wert(10, 7, S({ sz: 8, b: 1, c: 'FFFFFF', bg: SPALTE_J }), null);
    for (let k = von; k <= bis; k++) w.wert(SK + k - von, 7, kopf, k);
    const gB = S({ sz: 10, b: 1, bg: 'B4C6E7', h: 'left', w: 0 }), gL = S({ bg: 'B4C6E7' }), dL = S({ bg: SPALTE_D }), jL = S({ bg: SPALTE_J }), gM = S({ sz: 10, b: 1, bg: 'FFE699' }), gE = S({ sz: 10, b: 1, bg: 'F8CBAD', nf: EUR });
    const eB = S({ sz: 10, b: 1, h: 'left' }), eK = S({ nf: KW }), eD = S({ bg: SPALTE_D, h: 'left' }), eF = S({ h: 'left' }), eM = S({ sz: 10, c: '0000FF', bg: 'FFF2CC' }), eP = S({ sz: 10, c: '0000FF', bg: 'DDEBF7', nf: EUR }), eE = S({ sz: 10, bg: 'FCE4D6', nf: EUR }), eJ = S({ bg: SPALTE_J, h: 'left' }), eW = S({ b: 1, c: 'FFFFFF' });
    for (const g of gruppen) {
      const farbe = typen.find((t) => t.id === g.typ).farbe;
      w.hoehen[g.r] = 20.1; w.text(2, g.r, gB, g.name);
      for (const c of [3, 5, 7]) w.wert(c, g.r, gL, null);
      w.wert(4, g.r, dL, null); w.wert(10, g.r, jL, null);
      const su = (c) => `SUM(${c}${g.a}:${c}${g.b})`;
      w.formel(6, g.r, gM, su('F'), g.zeilen.reduce((a, e) => a + e.menge, 0)); w.formel(8, g.r, gE, su('H'), summe(g.zeilen, n)); w.formel(9, g.r, gE, su('I'), summe(g.zeilen, br));
      for (let c = SK; c <= SE; c++) w.wert(c, g.r, gL, null);
      for (const e of g.zeilen) {
        const r = e._r;
        w.hoehen[r] = Math.max(32.1, 12.6 * Math.max(Math.ceil((e.format || '').length / 27), Math.ceil(e.medium.length / 32)));
        w.text(2, r, eB, e.medium); if (e.kw) w.wert(3, r, eK, e.kw); else w.text(3, r, eK, 'offen');
        w.wert(4, r, eD, null); w.text(5, r, eF, e.format || ''); w.wert(6, r, eM, e.menge); if (zahl(e.preis)) w.wert(7, r, eP, e.preis); else w.text(7, r, eP, 'offen');
        w.formel(8, r, eE, `IF(ISNUMBER(G${r}),F${r}*G${r},"offen")`, n(e) === null ? 'offen' : n(e));
        w.formel(9, r, eE, `IF(ISNUMBER(H${r}),ROUND(H${r}${g.online ? '' : '*(1+$H$5)'}*(1+$I$5),2),"offen")`, br(e) === null ? 'offen' : br(e));
        if (g.online) notizen.push(['I' + r, r, 9, `Online: nur ${String(plan.ust).replace('.', ',')} % USt, keine Werbeabgabe.`]);
        w.wert(10, r, eJ, null);
        for (let k = von; k <= bis; k++) { const c = SK + k - von; w.formel(c, r, eW, `IF($C${r}=${sp(c)}$7,"●","")`, e.kw === k ? '●' : ''); }
      }
      regel(`${K}${g.a}:${E}${g.b}`, `${K}$7=$C${g.a}`, { bg: farbe });
    }
    for (const c of ['C', 'G', 'H', 'I']) regel(`${c}8:${c}${LETZTE}`, `ISNUMBER(SEARCH("offen",${c}8))`, ROT);
    const gd = { sz: 10, b: 1, c: 'FFFFFF', bg: DUNKEL }, sB = S({ ...gd, h: 'left' }), sL = S({ sz: 10, bg: DUNKEL }), sE = S({ ...gd, nf: EUR }), leer = S({ sz: 10 });
    const plus = (c) => gruppen.map((g) => c + g.r).join('+');
    w.text(2, GES, sB, 'GESAMT (ohne offene Preise)'); for (const c of [3, 5, 7]) w.wert(c, GES, sL, null);
    w.formel(6, GES, S(gd), plus('F'), r1.schaltungen); w.formel(8, GES, sE, plus('H'), r1.netto); w.formel(9, GES, sE, plus('I'), r1.brutto);
    w.hoehen[PRO] = 24; w.text(2, PRO, S({ b: 1, h: 'left' }), 'Anzeigen pro KW (max. 1, danach Pause)'); for (const c of [3, 5, 6, 7, 8, 9]) w.wert(c, PRO, leer, null);
    for (const r of [GES, PRO]) { w.wert(4, r, dL, null); w.wert(10, r, jL, null); }
    const gW = S({ bg: DUNKEL }), pW = S({ b: 1 });
    for (let k = von; k <= bis; k++) { const c = SK + k - von; w.wert(c, GES, gW, null); w.formel(c, PRO, pW, `COUNTIF(${BC},${sp(c)}$7)`, r1.proKw.get(k) || 0); }
    regel(`${K}${PRO}:${E}${PRO}`, `${K}${PRO}>1`, ROT);
    regel(`${sp(SK + 1)}${PRO}:${E}${PRO}`, `AND(${sp(SK + 1)}${PRO}>0,${K}${PRO}>0)`, ROT);
    regel(`${K}${PRO}:${E}${PRO}`, `${K}${PRO}=1`, { bg: 'E2EFDA' });

    // Berechnung 1: nach Medientyp
    const o = { sz: 10, bg: 'FCE4D6' }, bE = S({ ...o, nf: EUR }), bP = S({ ...o, nf: '0.0%' }), b0 = S({ ...o, nf: '0' });
    w.text(2, B1, S(abschnitt), 'BERECHNUNG 1 – BUDGET NACH MEDIENTYP'); w.hoehen[B1 + 1] = 22.5;
    ['MEDIENTYP', 'NETTO', 'ANTEIL', 'BRUTTO', 'SCHALTUNGEN'].forEach((t, i) => w.text(2 + i, B1 + 1, kopf, t));
    typen.forEach((t, i) => {
      const r = T0 + i, l = t.gruppen.flatMap((g) => g.zeilen), f = (c) => t.gruppen.map((g) => c + g.r).join('+');
      Object.assign(t, { r, netto: summe(l, n), brutto: summe(l, br), menge: l.reduce((a, e) => a + e.menge, 0), l });
      w.text(2, r, S({ b: 1, c: auf(t.farbe), bg: t.farbe, h: 'left' }), t.name);
      w.formel(3, r, bE, f('H'), t.netto); w.formel(4, r, bP, `IF($C$${SUM1}=0,0,C${r}/$C$${SUM1})`, r1.netto ? t.netto / r1.netto : 0); w.formel(5, r, bE, f('I'), t.brutto); w.formel(6, r, b0, f('F'), t.menge);
    });
    w.text(2, SUM1, sB, 'Summe');
    [['C', sE, r1.netto], ['D', S({ ...gd, nf: '0.0%' }), r1.netto ? 1 : 0], ['E', sE, r1.brutto], ['F', S({ ...gd, nf: '0' }), r1.schaltungen]].forEach(([c, s, v], i) => w.formel(3 + i, SUM1, s, `SUM(${c}${T0}:${c}${T1})`, v));
    w.hoehen[KON] = 22.5; w.text(2, KON, S({ ...klein, sz: 8, h: 'left', v: 'center', w: 1 }), 'Kontrolle: Differenz zu GESAMT (muss 0 sein)');
    w.formel(3, KON, S({ ...klein, sz: 8, h: 'center', v: 'center', w: 1, nf: EUR }), `ROUND(C${SUM1}-H${GES},2)+ROUND(E${SUM1}-I${GES},2)`, 0); regel(`C${KON}`, `C${KON}<>0`, ROT);
    const mehrere = typen.filter((t) => t.gruppen.length > 1);
    const verbunden = [];
    if (mehrere.length) { w.text(7, T0, S({ ...klein, sz: 8, v: 'top', w: 1 }), mehrere.map((t) => t.name + ' = ' + t.gruppen.map((g) => g.name).join(' + ')).join('. ')); verbunden.push(`G${T0}:J${T0 + 2}`); }

    // Berechnung 2: pro Woche. Höchstens sechs Medientypen haben Platz, der Rest wird zusammengefasst
    const spalten = typen.length <= 6 ? typen.map((t) => ({ name: t.name, farbe: t.farbe, typen: [t] })) : [...typen.slice(0, 5).map((t) => ({ name: t.name, farbe: t.farbe, typen: [t] })), { name: 'Weitere', farbe: 'A5A5A5', typen: typen.slice(5) }];
    const cG = 3 + spalten.length, cA = cG + 1, LS = sp(cG - 1);
    w.text(2, B2, S(abschnitt), 'BERECHNUNG 2 – NETTO-BUDGET PRO KALENDERWOCHE'); w.hoehen[B2 + 1] = 26.1; w.text(2, B2 + 1, kopf, 'KW');
    spalten.forEach((s, i) => w.text(3 + i, B2 + 1, S({ sz: 8, b: 1, c: auf(s.farbe), bg: s.farbe }), s.name)); w.text(cG, B2 + 1, kopf, 'GESAMT NETTO'); w.text(cA, B2 + 1, kopf, 'SCHALTUNGEN');
    const inKw = (l, k) => l.filter((e) => e.kw === k), menge = (l) => l.reduce((a, e) => a + e.menge, 0);
    for (const s of spalten) { s.l = s.typen.flatMap((t) => t.l); s.werte = []; }
    for (let k = von; k <= bis; k++) {
      const r = W0 + k - von, bg = (k - von) % 2 ? 'F2F2F2' : undefined, l = inKw(plan.eintraege, k);
      w.wert(2, r, S({ b: 1, bg, nf: KW }), k);
      spalten.forEach((s, i) => {
        const v = summe(inKw(s.l, k), n); s.werte.push(v);
        w.formel(3 + i, r, S({ bg, nf: EUR }), s.typen.flatMap((t) => t.gruppen).map((g) => `SUMIFS($H$${g.a}:$H$${g.b},$C$${g.a}:$C$${g.b},$B${r})`).join('+'), v);
      });
      w.formel(cG, r, S({ b: 1, bg: 'FCE4D6', nf: EUR }), `SUM(C${r}:${LS}${r})`, summe(l, n)); w.formel(cA, r, S({ bg, nf: '0' }), `SUMIFS(${BF},${BC},$B${r})`, menge(l));
    }
    const oh = { i: 1, bg: 'FFF2CC' }, ohne = inKw(plan.eintraege, null).concat(plan.eintraege.filter((e) => e.kw === undefined));
    w.text(2, OHNE, S({ ...oh, b: 1, h: 'left' }), 'ohne KW*');
    spalten.forEach((s, i) => { const v = summe(s.l.filter((e) => !e.kw), n), c = sp(3 + i); s.werte.push(v); w.formel(3 + i, OHNE, S({ ...oh, nf: EUR }), `${s.typen.map((t) => 'C' + t.r).join('+')}-SUM(${c}${W0}:${c}${W1})`, v); });
    w.formel(cG, OHNE, S({ ...oh, b: 1, nf: EUR }), `SUM(C${OHNE}:${LS}${OHNE})`, summe(ohne, n)); w.formel(cA, OHNE, S({ ...oh, nf: '0' }), `F${SUM1}-SUM(${sp(cA)}${W0}:${sp(cA)}${W1})`, menge(ohne));
    w.text(2, SUM2, sB, 'Summe');
    for (let c = 3; c <= cA; c++) w.formel(c, SUM2, S({ ...gd, sz: 9, nf: c === cA ? '0' : EUR }), `SUM(${sp(c)}${W0}:${sp(c)}${OHNE})`, c === cA ? r1.schaltungen : c === cG ? r1.netto : summe(spalten[c - 3].l, n));
    w.text(2, SUM2 + 1, S({ ...klein, sz: 8, c: 'C00000' }), ohne.length ? '* Noch ohne festen Termin: ' + ohne.map((e) => e.medium).join(', ') + '.' : '* Einträge, für die noch keine Kalenderwoche feststeht. Derzeit keine.');

    // Diagramme
    const M = 'Medienplan!', kat1 = dStr(`${M}$B$${T0}:$B$${T1}`, typen.map((t) => t.name)), wochen = []; for (let k = von; k <= bis; k++) wochen.push('KW ' + k); wochen.push('ohne KW*');
    const kat2 = dStr(`${M}$B$${W0}:$B$${OHNE}`, wochen), nameN = dStr(`${M}$C$${B1 + 1}`, ['NETTO']), werteN = dNum(`${M}$C$${T0}:$C$${T1}`, typen.map((t) => t.netto));
    const kreis = diagramm('Netto-Budget nach Medientyp', '<c:pieChart><c:varyColors val="1"/>' + reihe(0, nameN, '', kat1, werteN,
      typen.map((t, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/>${voll(t.farbe, 'FFFFFF')}</c:dPt>`).join('') + `<c:dLbls><c:dLblPos val="bestFit"/>${zeige('Percent')}<c:showLeaderLines val="1"/></c:dLbls>`) + '<c:firstSliceAng val="0"/></c:pieChart>', 'r');
    const ohneNeg = '<c:invertIfNegative val="0"/>', marke = `<c:dLbls>${zeige('Val')}</c:dLbls>`;
    const saeulen = diagramm('Netto-Budget pro Kalenderwoche', '<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/><c:varyColors val="0"/>'
      + spalten.map((s, i) => { const c = sp(3 + i); return reihe(i, dStr(`${M}$${c}$${B2 + 1}`, [s.name]), voll(s.farbe), kat2, dNum(`${M}$${c}$${W0}:$${c}$${OHNE}`, s.werte), ohneNeg); }).join('')
      + '<c:gapWidth val="60"/><c:overlap val="100"/><c:axId val="10"/><c:axId val="100"/></c:barChart>' + achsen({ kat: 'b', wert: 'l', titelKat: dText('Kalenderwoche'), titelWert: dText('Netto (€)') }), 'b');
    const balken = diagramm('Netto und Brutto nach Medientyp', '<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>'
      + reihe(0, nameN, voll('1F3864'), kat1, werteN, ohneNeg + marke) + reihe(1, dStr(`${M}$E$${B1 + 1}`, ['BRUTTO']), voll('9DC3E6'), kat1, dNum(`${M}$E$${T0}:$E$${T1}`, typen.map((t) => t.brutto)), ohneNeg + marke)
      + '<c:gapWidth val="50"/><c:axId val="10"/><c:axId val="100"/></c:barChart>' + achsen({ kat: 'l', wert: 'b', dreh: 1 }), 'b');
    // Diagramme untereinander: jedes beginnt in der ersten Zeile, die frei ist
    const charts = [[kreis, 3060000], [saeulen, 3240000], [balken, 3060000]], anker = [];
    let zeile = 4, oben = 0;
    for (const [, hoehe] of charts) {
      anker.push(zeile - 1); const unten = oben + hoehe / 12700 + 14;
      while (oben < unten) { oben += w.hoehen[zeile] || 15; zeile++; }
    }
    const zeichnung = KOPF + `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${A}">` + charts.map(([, h], i) =>
      `<xdr:oneCellAnchor><xdr:from><xdr:col>${SDIA - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${anker[i]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="5760000" cy="${h}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Diagramm ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${NR}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`).join('') + '</xdr:wsDr>';

    const spaltenXml = (l) => '<cols>' + l.map(([a, b, br2]) => `<col min="${a}" max="${b}" width="${br2}" customWidth="1"/>`).join('') + '</cols>';
    const cfXml = (l) => l.map(([b, r]) => `<conditionalFormatting sqref="${b}">${r}</conditionalFormatting>`).join('');
    const mergeXml = (l) => (l.length ? `<mergeCells count="${l.length}">${l.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '');
    const rand = '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>';
    const blatt1 = KOPF + `<worksheet xmlns="${NS}" xmlns:r="${NR}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" tabSelected="1" zoomScale="80" zoomScaleNormal="80" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + spaltenXml([[1, 1, 2], [2, 2, 34], [3, 3, 32.86], [4, 4, 11], [5, 5, 24], [6, 6, 13], [7, 9, 13], [10, 10, 22], [SK, SE, 4.57], [SE + 1, SE + 1, 3]]) + w.xml() + mergeXml(verbunden) + cfXml(cf)
      + `<printOptions horizontalCentered="1"/>${rand}<pageSetup paperSize="9" fitToHeight="0" orientation="landscape"/><drawing r:id="rId1"/><legacyDrawing r:id="rId2"/></worksheet>`;

    // Notizen (kleines rotes Eck an der Zelle)
    const kommentare = KOPF + `<comments xmlns="${NS}"><authors><author>Medienplan</author></authors><commentList>${notizen.map(([c, , , t]) => `<comment ref="${c}" authorId="0"><text><r><rPr><sz val="9"/><rFont val="Arial"/><family val="2"/></rPr><t xml:space="preserve">${x(t)}</t></r></text></comment>`).join('')}</commentList></comments>`;
    const vml = '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>'
      + notizen.map(([, r, c], i) => `<v:shape id="_x0000_s${1025 + i}" type="#_x0000_t202" style="position:absolute;width:180pt;height:48pt;z-index:${i + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${c}, 15, ${r - 1}, 4, ${c + 2}, 15, ${r + 1}, 20</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${r - 1}</x:Row><x:Column>${c - 1}</x:Column></x:ClientData></v:shape>`).join('') + '</xml>';

    const kalenderName = 'Kalender ' + plan.jahr, k2 = kalender(plan, st, { von, bis, LETZTE });
    const rel = (l) => KOPF + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([t, z2], i) => `<Relationship Id="rId${i + 1}" Type="${/^http/.test(t) ? t : NR + '/' + t}" Target="${z2}"/>`).join('')}</Relationships>`;
    const jetzt = new Date(heute).toISOString().slice(0, 19) + 'Z', SM = 'application/vnd.openxmlformats-officedocument.';
    return zip([
      ['[Content_Types].xml', KOPF + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="' + SM + 'vmlDrawing"/>'
        + [['xl/workbook.xml', 'spreadsheetml.sheet.main+xml'], ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet+xml'], ['xl/worksheets/sheet2.xml', 'spreadsheetml.worksheet+xml'], ['xl/styles.xml', 'spreadsheetml.styles+xml'], ['xl/comments1.xml', 'spreadsheetml.comments+xml'], ['xl/drawings/drawing1.xml', 'drawing+xml'], ['xl/charts/chart1.xml', 'drawingml.chart+xml'], ['xl/charts/chart2.xml', 'drawingml.chart+xml'], ['xl/charts/chart3.xml', 'drawingml.chart+xml'], ['docProps/app.xml', 'extended-properties+xml']].map(([p, t]) => `<Override PartName="/${p}" ContentType="${SM}${t}"/>`).join('')
        + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
      ['_rels/.rels', rel([['officeDocument', 'xl/workbook.xml'], ['http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['extended-properties', 'docProps/app.xml']])],
      ['docProps/app.xml', KOPF + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>TransOil</Application></Properties>'],
      ['docProps/core.xml', KOPF + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(plan.titel)}</dc:title><dc:creator>TransOil</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${jetzt}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${jetzt}</dcterms:modified></cp:coreProperties>`],
      ['xl/workbook.xml', KOPF + `<workbook xmlns="${NS}" xmlns:r="${NR}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15600"/></bookViews><sheets><sheet name="Medienplan" sheetId="1" r:id="rId1"/><sheet name="${kalenderName}" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="1">'${kalenderName}'!$4:$4</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
      ['xl/_rels/workbook.xml.rels', rel([['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml'], ['styles', 'styles.xml']])],
      ['xl/worksheets/sheet1.xml', blatt1],
      ['xl/worksheets/_rels/sheet1.xml.rels', rel([['drawing', '../drawings/drawing1.xml'], ['vmlDrawing', '../drawings/vmlDrawing1.vml'], ['comments', '../comments1.xml']])],
      ['xl/worksheets/sheet2.xml', KOPF + `<worksheet xmlns="${NS}"><sheetPr><tabColor rgb="FF${DUNKEL}"/><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${spaltenXml([[1, 1, 2], [2, 2, 8], [3, 3, 18], [4, 10, 8], [11, 11, 9], [12, 12, 44], [13, 13, 40]])}${k2.w.xml()}${mergeXml(['B3:C3', 'D3:F3', 'G3:H3', 'I3:J3', 'K3:L3'])}${cfXml(k2.cf)}${rand}<pageSetup paperSize="9" fitToHeight="0" orientation="portrait"/></worksheet>`],
      ['xl/styles.xml', st.xml()], ['xl/comments1.xml', kommentare], ['xl/drawings/vmlDrawing1.vml', vml], ['xl/drawings/drawing1.xml', zeichnung],
      ['xl/drawings/_rels/drawing1.xml.rels', rel([1, 2, 3].map((i) => ['chart', `../charts/chart${i}.xml`]))],
      ...charts.map(([c], i) => [`xl/charts/chart${i + 1}.xml`, c]),
    ], heute);
  }

  /** Blatt „Kalender“: eine Zeile je Woche, Anzeigen kommen per Formel aus dem Medienplan */
  function kalender(plan, st, { von, bis, LETZTE }) {
    const S = st.s, w = blatt(), cf = [], j = plan.jahr, ohne = { r: 0, h: '', v: '', w: 0 };
    w.hoehen[1] = 23.25; w.hoehen[4] = 24;
    w.text(2, 1, S({ ...ohne, sz: 18, b: 1, c: DUNKEL }), `KALENDER ${j} – KALENDERWOCHEN, TAGE UND ANZEIGENTERMINE`);
    w.text(2, 2, S({ ...ohne, i: 1, c: '595959' }), 'Jede Zeile = eine Kalenderwoche (Mo–So) nach ISO 8601. Anzeigen werden automatisch aus dem Blatt „Medienplan“ (Spalte KW) übernommen. Feiertage: gesetzliche Feiertage Österreich.');
    const leg = { sz: 8, b: 1 };
    [[2, 3, `Kampagne KW ${von}–${bis}`, { bg: 'DDEBF7' }], [4, 6, 'Woche mit Anzeige', { bg: 'FCE4D6' }], [7, 8, 'Wochenende', { bg: 'F2F2F2' }], [9, 10, 'Feiertag', { bg: 'F8D7DA', c: 'C00000' }], [11, 12, `grau = nicht ${j}`, { c: 'A6A6A6' }]]
      .forEach(([a, b, t, s]) => { const i = S({ ...leg, ...s }); w.text(a, 3, i, t); for (let c = a + 1; c <= b; c++) w.wert(c, 3, i, null); });
    const kopf = S({ b: 1, c: 'FFFFFF', bg: DUNKEL });
    ['KW', 'Monat', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So', 'Anzeigen', 'Medium / Schaltung (laut Medienplan)', 'Feiertage (Österreich)'].forEach((t, i) => w.text(2 + i, 4, kopf, t));
    const frei = new Map(feiertage(j)), liste = 'CHOOSE(MONTH(@),' + MONATE.map((m) => `"${m}"`).join(',') + ')';
    const sK = S({ sz: 10, b: 1, c: DUNKEL, nf: KW }), sM = S({}), dat = 'dd\\.mm\\.', sT = S({ sz: 10, nf: dat }), sW = S({ sz: 10, c: '595959', bg: 'F2F2F2', nf: dat }), sF = S({ sz: 10, b: 1, c: 'C00000', bg: 'F8D7DA', nf: dat }), sA = S({ sz: 10, b: 1, nf: '0;\\-0;""' }), sL = S({ h: 'left' }), sX = S({ i: 1, c: 'C00000', h: 'left' });
    const reihenfolge = plan.gruppen.flatMap((g) => plan.eintraege.filter((e) => e.gruppe === g.id));
    const jan1 = Date.UTC(j, 0, 1), start = jan1 - ((new Date(jan1).getUTCDay() + 6) % 7) * TAG;
    let r = 5;
    for (let m = start; m <= Date.UTC(j, 11, 31); m += 7 * TAG, r++) {
      const k = kwVon(m), eigen = k.jahr === j; w.hoehen[r] = 18;
      if (r > 5 && eigen && k.kw > 1) w.formel(2, r, sK, `B${r - 1}+1`, k.kw); else w.wert(2, r, sK, k.kw);
      const m0 = new Date(m).getUTCMonth(), m1 = new Date(m + 6 * TAG).getUTCMonth();
      w.formel(3, r, sM, `${liste.replace('@', 'D' + r)}&IF(MONTH(D${r})<>MONTH(J${r})," / "&${liste.replace('@', 'J' + r)},"")`, MONATE[m0] + (m0 === m1 ? '' : ' / ' + MONATE[m1]));
      const namen = [];
      for (let t = 0; t < 7; t++) {
        const tag = m + t * TAG, s = frei.has(tag) ? sF : t > 4 ? sW : sT; if (frei.has(tag)) namen.push(`${TAGE[new Date(tag).getUTCDay()]} ${tm(tag)} ${frei.get(tag)}`);
        if (t === 0 && r === 5) { const d = new Date(m); w.formel(4, r, s, `DATE(${d.getUTCFullYear()},${d.getUTCMonth() + 1},${d.getUTCDate()})`, serial(m)); } else w.formel(4 + t, r, s, t ? `${sp(3 + t)}${r}+1` : `D${r - 1}+7`, serial(tag));
      }
      // Randwochen, die zum Nachbarjahr zählen, tragen eine Nummer, die es im eigenen Jahr noch einmal geben kann: dort nichts zählen
      const l = eigen ? reihenfolge.filter((e) => e.kw === k.kw) : [], KC = `Medienplan!$C$8:$C$${LETZTE}`;
      if (eigen) {
        w.formel(11, r, sA, `COUNTIF(${KC},B${r})`, l.length);
        w.formel(12, r, sL, `IF(K${r}=0,"",INDEX(Medienplan!$B$8:$B$${LETZTE},MATCH(B${r},${KC},0))&IF(K${r}>1," (+"&(K${r}-1)&" weitere)",""))`, l.length ? l[0].medium + (l.length > 1 ? ` (+${l.length - 1} weitere)` : '') : '');
      } else { w.wert(11, r, sA, 0); w.wert(12, r, sL, null); }
      if (namen.length) w.text(13, r, sX, namen.join(' · ')); else w.wert(13, r, sX, null);
    }
    const E = r - 1, regel = (b, p, f, d) => cf.push([b, `<cfRule type="expression" dxfId="${st.d(d)}" priority="${p}"><formula>${x(f)}</formula></cfRule>`]);
    regel(`B5:C${E}`, 3, `AND($B5>=${von},$B5<=${bis},YEAR($G5)=${j})`, { bg: 'DDEBF7' });
    regel(`D5:J${E}`, 1, `YEAR(D5)<>${j}`, { c: 'A6A6A6' });
    regel(`D5:L${E}`, 2, '$K5>0', { b: 1, bg: 'FCE4D6' });
    return { w, cf };
  }

  // ---------- ZIP (eine .xlsx ist ein ZIP mit XML-Dateien) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
  const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(dateien, zeit) {
    const enc = new TextEncoder(), d = new Date(zeit), teile = [], index = [];
    const datum = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), uhr = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    let ort = 0;
    for (const [name, inhalt] of dateien) {
      const n = enc.encode(name), b = enc.encode(inhalt), c = crc(b), k = new DataView(new ArrayBuffer(30)), v = new DataView(new ArrayBuffer(46));
      const gemeinsam = (o, i) => { o.setUint16(i, 20, true); o.setUint16(i + 2, 0x800, true); o.setUint16(i + 4, 0, true); o.setUint16(i + 6, uhr, true); o.setUint16(i + 8, datum, true); o.setUint32(i + 10, c, true); o.setUint32(i + 14, b.length, true); o.setUint32(i + 18, b.length, true); o.setUint16(i + 22, n.length, true); };
      k.setUint32(0, 0x04034b50, true); gemeinsam(k, 4); v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); gemeinsam(v, 6); v.setUint32(42, ort, true);
      teile.push(new Uint8Array(k.buffer), n, b); index.push(new Uint8Array(v.buffer), n); ort += 30 + n.length + b.length;
    }
    const gr = index.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, dateien.length, true); e.setUint16(10, dateien.length, true); e.setUint32(12, gr, true); e.setUint32(16, ort, true);
    const alles = [...teile, ...index, new Uint8Array(e.buffer)], out = new Uint8Array(alles.reduce((a, b) => a + b.length, 0));
    let i = 0; for (const t of alles) { out.set(t, i); i += t.length; }
    return out;
  }

  /** Liest nur die XML-Dateien, die gebraucht werden. Gibt eine Funktion lies(name) zurück. */
  function entpacken(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Das ist keine Excel-Datei (.xlsx).');
    const dateien = new Map(), n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true);
    for (let i = 0; i < n && v.getUint32(p, true) === 0x02014b50; i++) {
      const nl = v.getUint16(p + 28, true); dateien.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), { art: v.getUint16(p + 10, true), lang: v.getUint32(p + 20, true), ort: v.getUint32(p + 42, true) });
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return async (name) => {
      const d = dateien.get(name); if (!d) return '';
      const a = d.ort + 30 + v.getUint16(d.ort + 26, true) + v.getUint16(d.ort + 28, true), roh = b.subarray(a, a + d.lang);
      if (d.art === 0) return new TextDecoder().decode(roh);
      if (d.art !== 8) throw new Error('Diese Excel-Datei kann ich nicht lesen.');
      const l = new Blob([roh]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), teile = []; let g = 0;
      for (;;) { const { done, value } = await l.read(); if (done) break; g += value.length; if (g > 30e6) { l.cancel(); throw new Error('Die Datei ist zu groß.'); } teile.push(value); }
      return new Blob(teile).text();
    };
  }

  // ---------- Vorhandene Excel einlesen ----------
  const klar = (s) => s.replace(/<[^>]*>/g, '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n] || m));
  const texte = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => klar(m[1])).join('');
  const attr = (s, n) => { const m = new RegExp('(?:^|\\s)' + n + '="([^"]*)"').exec(s); return m ? klar(m[1]) : null; };

  /** @returns {Promise<{plan: object, hinweise: string[]}>} */
  async function lesen(bytes) {
    const lies = entpacken(bytes), buch = await lies('xl/workbook.xml'), rels = await lies('xl/_rels/workbook.xml.rels');
    const ziel = new Map([...rels.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
    const blaetter = [...buch.matchAll(/<sheet\b([^>]*)>/g)].map((m) => ({ name: attr(m[1], 'name') || '', pfad: (ziel.get(attr(m[1], 'r:id')) || '').replace(/^\/?(xl\/)?/, 'xl/') }))
      .sort((a, b) => /medienplan/i.test(b.name) - /medienplan/i.test(a.name));
    const gemein = [...(await lies('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texte(m[1]));
    for (const b of blaetter) {
      const xml = await lies(b.pfad), z = new Map();
      for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = attr(m[1], 't'), i = m[2] || '', roh = /<v>([\s\S]*?)<\/v>/.exec(i), f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(i);
        const v = t === 's' ? gemein[Number(roh && roh[1])] : t === 'inlineStr' ? texte(i) : !roh ? null : t === 'str' || t === 'e' ? klar(roh[1]) : Number(roh[1]);
        z.set(attr(m[1], 'r'), { v: v === undefined ? null : v, f: f ? klar(f[1]) : '', s: Number(attr(m[1], 's') || 0) });
      }
      const kopf = [...z].find(([, c]) => typeof c.v === 'string' && /^MEDIUM\s*\/\s*SCHALTUNG/i.test(c.v));
      if (kopf) return ausZellen(z, kopf[0], await lies('xl/styles.xml'));
    }
    throw new Error('In dieser Datei finde ich keine Medienplan-Tabelle (Zeile „MEDIUM / SCHALTUNG“).');
  }

  function ausZellen(z, kopfzelle, stilXml) {
    const ab = /^([A-Z]+)(\d+)$/.exec(kopfzelle), B = ab[1], kr = Number(ab[2]), hinweise = [];
    const c = (sn, r) => z.get(sn + r) || { v: null, f: '', s: 0 }, t = (sn, r) => { const v = c(sn, r).v; return v === null ? '' : String(v).replace(/\s+/g, ' ').trim(); };
    const nummer = (s) => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
    const imKopf = [...z].map(([a, q]) => [/^([A-Z]+)(\d+)$/.exec(a), q]).filter(([m]) => m && Number(m[2]) === kr).map(([m, q]) => [m[1], q.v]).sort((a, b) => nummer(a[0]) - nummer(b[0]));
    const finde = (re) => { const e = imKopf.find(([, v]) => typeof v === 'string' && re.test(v)); return e ? e[0] : null; };
    const sp2 = { kw: finde(/^KW$/i), format: finde(/^FORMAT/i), menge: finde(/^MENGE/i), preis: finde(/^KOSTEN/i), netto: finde(/^ZWISCHEN/i), brutto: finde(/^BRUTTO/i) };
    if (!sp2.kw || !sp2.preis) throw new Error('In der Tabelle fehlen die Spalten „KW“ oder „KOSTEN PRO SCHALTUNG“.');
    const wochen = imKopf.map(([, v]) => v).filter((v) => Number.isInteger(v) && v >= 1 && v <= 53);

    // Titel, Jahr und Sätze stehen über der Tabelle
    let titel = '', jahr = null, wa = 5, ust = 20, hinweis = '';
    for (const [a, q] of z) {
      const m = /^([A-Z]+)(\d+)$/.exec(a), r = Number(m[2]); if (r >= kr) continue;
      const s = typeof q.v === 'string' ? q.v.replace(/\s+/g, ' ').trim() : ''; let y;
      if (m[1] === B && r === 1) titel = s;
      if ((y = /^KALENDERWOCHE\s+(\d{4})/i.exec(s))) jahr = Number(y[1]);
      if (/^Zeitraum/i.test(s)) { if (!jahr && (y = /\b(20\d\d)\b/.exec(s))) jahr = Number(y[1]); hinweis = s.split(' · ').filter((p) => !/^(Zeitraum|Stand)\b/i.test(p)).join(' · '); }
      const unten = c(m[1], r + 1).v;
      if (/^WERBEABGABE/i.test(s) && zahl(unten)) wa = rund(unten * 100);
      if (/^UMSATZSTEUER/i.test(s) && zahl(unten)) ust = rund(unten * 100);
    }
    const plan = { v: 1, titel: titel || 'MEDIENPLAN', hinweis, jahr: jahr || new Date().getFullYear(), von: 1, bis: 15, wa, ust, typen: [], gruppen: [], eintraege: [] };
    const max = wochenImJahr(plan.jahr); let r = kr + 1, g = null, nr = 0;
    for (const ende = kr + 500; r < ende && !/^GESAMT/i.test(t(B, r)); r++) {
      const name = t(B, r); if (!name) continue;
      const kopfzeile = /^SUM\(/i.test(c(sp2.menge, r).f) || (c(sp2.kw, r).v === null && c(sp2.preis, r).v === null && !t(sp2.format, r));
      if (kopfzeile) { plan.gruppen.push(g = { id: 'g' + (++nr), name, typ: null, online: /^online/i.test(name), _r: r }); continue; }
      if (!g) plan.gruppen.push(g = { id: 'g' + (++nr), name: 'Ohne Anbieter', typ: null, online: false, _r: 0 });
      const k = c(sp2.kw, r).v, m = typeof k === 'number' ? [0, k] : /^\s*KW\s*(\d{1,2})\s*$/i.exec(k || ''); let kw = m ? Number(m[1]) : null;
      if (kw !== null && !(Number.isInteger(kw) && kw >= 1 && kw <= max)) kw = null;
      if (kw === null && k !== null && !/^offen$/i.test(String(k).trim()) && String(k).trim()) hinweise.push(`${name}: „${String(k).trim()}“ ist keine einzelne Woche, der Termin steht jetzt auf „offen“.`);
      else if (kw !== null && typeof k === 'string') hinweise.push(`${name}: „${k.trim()}“ stand als Text in der Excel und wurde dort in keiner Woche mitgezählt. Jetzt zählt es zu KW ${kw}.`);
      const p = c(sp2.preis, r).v, me = sp2.menge ? c(sp2.menge, r).v : 1, bf = sp2.brutto ? c(sp2.brutto, r).f : '';
      if (bf) g.online = !/H\$?5\b/.test(bf);
      plan.eintraege.push({ id: 'e' + (++nr), gruppe: g.id, medium: name, kw, format: sp2.format ? t(sp2.format, r) : '', menge: zahl(me) && me >= 1 ? Math.round(me) : 1, preis: zahl(p) && p >= 0 ? p : null });
    }
    if (!plan.eintraege.length) throw new Error('Die Tabelle in dieser Datei ist leer.');
    const alle = [...wochen, ...plan.eintraege.map((e) => e.kw).filter(Boolean)];
    if (alle.length) { plan.von = Math.min(...alle); plan.bis = Math.min(max, Math.max(...alle)); }

    // Kurznamen und Farben aus „Berechnung 1“
    const flaechen = [...((/<fills\b[\s\S]*?<\/fills>/.exec(stilXml) || [''])[0]).matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((m) => (/<fgColor\b[^>]*rgb="FF([0-9A-F]{6})"/i.exec(m[1]) || [])[1]);
    const xfs = [...((/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(stilXml) || [''])[0]).matchAll(/<xf\b([^>]*)>/g)].map((m) => flaechen[Number(attr(m[1], 'fillId'))]);
    const tk = [...z].find(([, q]) => typeof q.v === 'string' && /^MEDIENTYP$/i.test(q.v.trim()));
    if (tk) {
      const m = /^([A-Z]+)(\d+)$/.exec(tk[0]); const daneben = sp(nummer(m[1]) + 1);
      for (let q = Number(m[2]) + 1; t(m[1], q) && !/^Summe/i.test(t(m[1], q)); q++) {
        const teile = [...c(daneben, q).f.matchAll(/\$?[A-Z]+\$?(\d+)/g)].map((a) => plan.gruppen.find((h) => h._r === Number(a[1]))).filter((h) => h && !h.typ);
        if (teile.length) { const typ = { id: 't' + (++nr), name: t(m[1], q), farbe: (xfs[c(m[1], q).s] || naechsteFarbe(plan)).toUpperCase() }; plan.typen.push(typ); for (const h of teile) h.typ = typ.id; }
      }
    }
    plan.gruppen = plan.gruppen.filter((h) => plan.eintraege.some((e) => e.gruppe === h.id));
    for (const h of plan.gruppen) { if (!h.typ) { const typ = { id: 't' + (++nr), name: h.name, farbe: naechsteFarbe(plan) }; plan.typen.push(typ); h.typ = typ.id; } delete h._r; }
    plan.typen = plan.typen.filter((y) => plan.gruppen.some((h) => h.typ === y.id));
    return { plan, hinweise };
  }
  const naechsteFarbe = (plan) => FARBEN.find((f) => !plan.typen.some((t) => t.farbe === f)) || FARBEN[plan.typen.length % FARBEN.length];

  return { bauen, lesen, rechne, netto, brutto, montag, wochenImJahr, kwVon, feiertage, naechsteFarbe, auf, tm, TAG, FARBEN };
});
