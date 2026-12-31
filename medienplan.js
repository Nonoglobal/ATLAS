// Seite „Medienplan“ (medienplan.html): Anzeigen auf Wochen verteilen und als Excel ausgeben.
// Rechnen, Excel bauen und einlesen macht medienplan-excel.js. Preise und Medien stehen bewusst nirgends im Code,
// weil er öffentlich ist: Sie kommen aus der eigenen Excel oder aus dem, was man einträgt.
(function () {
  'use strict';
  const M = window.MedienplanExcel, KEY = 'transoil-medienplan-v1', $ = (id) => document.getElementById(id);
  const zf = (d) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const Z2 = zf(2), euro = (v) => '€ ' + Z2.format(v), wort = (n, e, m) => n + ' ' + (n === 1 ? e : m);
  const neueId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const leer = () => { const h = new Date(), k = M.kwVon(Date.UTC(h.getFullYear(), h.getMonth(), h.getDate())), v = k.kw > 40 ? 1 : k.kw; const jahr = k.kw > 40 ? k.jahr + 1 : k.jahr; return { v: 1, titel: 'MEDIENPLAN ANZEIGENSCHALTUNG – TRANS-OIL', hinweis: 'Regel: höchstens eine Anzeige pro Woche, danach eine Woche Pause', jahr, von: v, bis: Math.min(M.wochenImJahr(jahr), v + 14), wa: 5, ust: 20, typen: [], gruppen: [], eintraege: [] }; };

  /** Element bauen. Texte gehen immer als Text hinein, nie als HTML. */
  function el(tag, a = {}, ...kinder) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(a)) { if (k === 'klick') e.addEventListener('click', v); else if (k === 'farbe') e.style.setProperty('--f', '#' + v); else if (v !== null && v !== false && v !== undefined) e.setAttribute(k, v === true ? '' : v); }
    e.append(...kinder.filter((k) => k !== null && k !== undefined)); return e;
  }

  // ---------- Speichern ----------
  let stand = { plan: null, medien: [] };
  /** Prüft Gespeichertes, damit eine beschädigte Ablage die Seite nicht lahmlegt */
  function gueltig(d) {
    const p = d && d.plan, ok = !p || (p.v === 1 && [p.typen, p.gruppen, p.eintraege].every(Array.isArray) && Number.isInteger(p.jahr) && p.eintraege.every((e) => p.gruppen.some((g) => g.id === e.gruppe)) && p.gruppen.every((g) => p.typen.some((t) => t.id === g.typ)));
    return d && ok ? { plan: p || null, medien: Array.isArray(d.medien) ? d.medien : [] } : null;
  }
  function holen() { try { return gueltig(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return null; } }
  function sichern() { try { localStorage.setItem(KEY, JSON.stringify(stand)); } catch (e) { toMeldung('Nicht gespeichert', { art: 'fehler', unter: 'Der Plan bleibt nur offen, bis du die Seite schließt. Mach am besten gleich einen Export.' }); } }
  /** Eine Änderung machen, speichern, neu zeichnen. Mit Text gibt es eine Meldung mit „Rückgängig“. */
  let letzte = 0; // zählt Änderungen: rückgängig geht nur die jeweils letzte
  function aendern(f, text, unter) {
    const vorher = JSON.stringify(stand), nr = ++letzte; f(); aufraeumen(); sichern(); zeichnen();
    if (text) toMeldung(text, { art: 'ok', unter, dauer: 7000, knopf: { text: 'Rückgängig', klick: () => { if (nr !== letzte) { toMeldung('Geht nicht mehr', { art: 'info', unter: 'Danach wurde schon etwas anderes geändert.' }); return; } letzte++; stand = JSON.parse(vorher); sichern(); zeichnen(); } } });
  }
  function aufraeumen() {
    const p = stand.plan; if (!p) return;
    p.gruppen = p.gruppen.filter((g) => p.eintraege.some((e) => e.gruppe === g.id)); p.typen = p.typen.filter((t) => p.gruppen.some((g) => g.typ === t.id));
    for (const e of p.eintraege) if (e.kw) { p.von = Math.min(p.von, e.kw); p.bis = Math.max(p.bis, e.kw); }
  }
  /** Medien merken: beim nächsten Mal genügt ein Antippen */
  function merken(plan, e) {
    const g = plan.gruppen.find((x) => x.id === e.gruppe), t = plan.typen.find((x) => x.id === g.typ);
    const m = { medium: e.medium, format: e.format, preis: e.preis, anbieter: g.name, online: g.online, kurz: t.name, farbe: t.farbe };
    const i = stand.medien.findIndex((x) => x.medium === m.medium && x.anbieter === m.anbieter);
    if (i >= 0) stand.medien.splice(i, 1); stand.medien.unshift(m); stand.medien.length = Math.min(stand.medien.length, 60);
  }
  /** Anbieter im Plan finden oder anlegen */
  function gruppeFuer(p, { anbieter, online, kurz, farbe }) {
    let g = p.gruppen.find((x) => x.name.toLowerCase() === anbieter.toLowerCase()); if (g) return g;
    const name = kurz || (anbieter.length > 28 ? anbieter.slice(0, 27).trimEnd() + '…' : anbieter); let t = p.typen.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!t) { t = { id: neueId('t'), name, farbe: farbe && !p.typen.some((x) => x.farbe === farbe) ? farbe : M.naechsteFarbe(p) }; p.typen.push(t); }
    g = { id: neueId('g'), name: anbieter, typ: t.id, online: !!online }; p.gruppen.push(g); return g;
  }
  const farbeVon = (p, e) => { const g = p.gruppen.find((x) => x.id === e.gruppe); return p.typen.find((t) => t.id === g.typ).farbe; };
  const spanne = (p, k) => { const m = M.montag(p.jahr, k); return M.tm(m) + '–' + M.tm(m + 6 * M.TAG); };

  // ---------- Anzeige ----------
  function zeichnen() {
    const p = stand.plan; $('start').hidden = !!p; $('inhalt').hidden = !p;
    for (const b of ['bPlan', 'bNeu', 'bExport', 'bLaden']) $(b).hidden = !p;
    $('titel').textContent = p ? p.titel : 'Medienplan'; $('zeitraum').textContent = p ? `KW ${p.von}–${p.bis} ${p.jahr} · ${M.tm(M.montag(p.jahr, p.von))} bis ${M.tm(M.montag(p.jahr, p.bis) + 6 * M.TAG)}` : 'Anzeigen auf Wochen verteilen und als Excel ausgeben';
    if (!p) return;
    const r = M.rechne(p); $('bExport').disabled = !p.eintraege.length;
    $('zahlen').replaceChildren(...[['Budget netto', euro(r.netto), 'y'], ['Brutto', euro(r.brutto)], ['Schaltungen', r.schaltungen], ['Wochen mit Anzeige', r.wochen]].map(([a, b, k]) => el('div', {}, el('span', {}, a), el('b', { class: k }, String(b)))));
    const w = [];
    for (const k of r.doppelt) w.push(`KW ${k} hat ${r.proKw.get(k)} Anzeigen, die Regel ist höchstens eine.`);
    for (const k of r.ohnePause) w.push(`Zwischen KW ${k - 1} und KW ${k} fehlt die Pause.`);
    if (r.offen) w.push(`${wort(r.offen, 'Preis ist', 'Preise sind')} noch offen und im Budget nicht enthalten.`);
    if (r.ohneKw) w.push(`${wort(r.ohneKw, 'Anzeige hat', 'Anzeigen haben')} noch keinen Termin.`);
    $('achtung').hidden = !w.length; $('achtung').replaceChildren(...w.map((t) => el('p', {}, t)));
    wochen(p, r); liste(p, r);
  }

  function karte(p, e) {
    const a = el('button', { class: 'anz', type: 'button', draggable: 'true', farbe: farbeVon(p, e), title: 'Antippen zum Bearbeiten, ziehen zum Verschieben', klick: () => anzeige(e) },
      el('b', {}, e.medium), el('span', {}, e.preis === null ? 'Preis offen' : (e.menge > 1 ? e.menge + ' × ' : '') + euro(e.preis)));
    a.addEventListener('dragstart', (v) => { v.dataTransfer.setData('text/plain', e.id); v.dataTransfer.effectAllowed = 'move'; a.classList.add('zieht'); });
    a.addEventListener('dragend', () => a.classList.remove('zieht')); return a;
  }
  function ablegen(feld, kw) {
    feld.addEventListener('dragover', (v) => { if (![...v.dataTransfer.types].includes('Files')) { v.preventDefault(); feld.classList.add('ziel'); } });
    feld.addEventListener('dragleave', (v) => { if (!feld.contains(v.relatedTarget)) feld.classList.remove('ziel'); });
    feld.addEventListener('drop', (v) => {
      feld.classList.remove('ziel'); const e = stand.plan.eintraege.find((x) => x.id === v.dataTransfer.getData('text/plain')); if (!e) return; v.preventDefault();
      if (e.kw !== kw) aendern(() => { e.kw = kw; }, kw ? `${e.medium} ist jetzt in KW ${kw}` : `${e.medium} hat keinen festen Termin mehr`);
    });
    return feld;
  }
  function wochen(p, r) {
    const l = [], max = M.wochenImJahr(p.jahr);
    for (let k = p.von; k <= p.bis; k++) {
      const da = p.eintraege.filter((e) => e.kw === k), pause = !da.length && (r.proKw.has(k - 1) || r.proKw.has(k + 1)), warn = da.length > 1 || (da.length && r.proKw.has(k - 1));
      l.push(ablegen(el('div', { class: 'wo' + (da.length ? ' voll' : '') + (pause ? ' pause' : '') + (warn ? ' warn' : ''), 'data-kw': k }, el('header', {}, el('b', {}, 'KW ' + k), el('span', {}, spanne(p, k))), ...da.map((e) => karte(p, e)),
        warn ? el('span', { class: 'tipp' }, da.length > 1 ? 'Mehr als eine Anzeige' : 'Keine Pause davor') : null,
        el('button', { class: 'plus', type: 'button', 'aria-label': `Anzeige in KW ${k} eintragen`, klick: () => anzeige(null, k) }, pause ? 'Pause' : da.length ? '+ noch eine' : '+ Anzeige')), k));
    }
    const ohne = p.eintraege.filter((e) => !e.kw);
    if (ohne.length) l.push(ablegen(el('div', { class: 'wo offen', 'data-kw': 'offen' }, el('header', {}, el('b', {}, 'Termin offen')), ...ohne.map((e) => karte(p, e))), null));
    if (p.bis < max) l.push(el('div', { class: 'wo mehr' }, el('button', { class: 'plus', type: 'button', id: 'mehr', klick: () => aendern(() => { p.bis = Math.min(max, p.bis + 4); }) }, '+ mehr Wochen')));
    $('wochen').replaceChildren(...l);
  }
  function liste(p, r) {
    const td = (t, k) => el('td', { class: k }, t), kopf = el('thead', {}, el('tr', {}, ...[['Medium'], ['KW'], ['Format'], ['Menge', 'r'], ['Netto', 'r'], ['Brutto', 'r']].map(([t, k]) => el('th', { class: k }, t)))), b = el('tbody');
    for (const g of p.gruppen) {
      const l = p.eintraege.filter((e) => e.gruppe === g.id).sort((x, y) => (x.kw || 99) - (y.kw || 99)), f = p.typen.find((t) => t.id === g.typ).farbe; if (!l.length) continue;
      b.append(el('tr', { class: 'g' }, el('td', { colspan: 6 }, el('i', { style: 'background:#' + f }), el('button', { type: 'button', title: 'Name, Farbe und Art ändern', klick: () => anbieter(g) }, g.name))));
      for (const e of l) { const n = M.netto(e), br = M.brutto(p, e), off = () => el('span', { class: 'off' }, 'offen');
        b.append(el('tr', { class: 'e' }, el('td', {}, el('button', { type: 'button', klick: () => anzeige(e) }, e.medium)), td(e.kw ? 'KW ' + e.kw : off()), el('td', {}, el('small', {}, e.format || '')), td(String(e.menge), 'r nurpc'), td(n === null ? off() : euro(n), 'r'), td(br === null ? off() : euro(br), 'r nurpc'))); }
    }
    if (!p.eintraege.length) b.append(el('tr', {}, el('td', { colspan: 6 }, el('small', {}, 'Noch keine Anzeigen. Tippe oben auf eine Woche.'))));
    $('liste').replaceChildren(kopf, b, el('tfoot', {}, el('tr', {}, td('Gesamt'), td('', 'nurpc'), td('', 'nurpc'), td(String(r.schaltungen), 'r nurpc'), td(euro(r.netto), 'r'), td(euro(r.brutto), 'r nurpc'))));
  }

  // ---------- Eingaben ----------
  /** „1.234,50“, „1234.5“ und „99,90 €“ lesen. null = leer, NaN = keine Zahl */
  function lies(t) {
    let s = String(t).replace(/[€\s]/g, ''); if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  const schreib = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
  const art = (id, o) => { for (const b of $(id).children) { b.classList.toggle('on', b.dataset.o === (o ? '1' : '0')); b.setAttribute('aria-pressed', b.classList.contains('on')); } };
  const istOnline = (id) => $(id).querySelector('.on').dataset.o === '1';
  for (const id of ['aArt', 'gArt']) $(id).addEventListener('click', (v) => { const b = v.target.closest('button'); if (b) { art(id, b.dataset.o === '1'); info(); } });
  for (const b of document.querySelectorAll('[data-zu]')) b.addEventListener('click', () => b.closest('dialog').close());

  let offen = null; // Eintrag, der gerade bearbeitet wird
  function anzeige(e, kw) {
    const p = stand.plan; offen = e || null;
    $('aT').textContent = e ? 'Anzeige ändern' : 'Anzeige eintragen'; $('aOk').textContent = e ? 'Speichern' : 'Eintragen'; $('aWeg').hidden = !e;
    $('merk').hidden = !!e || !stand.medien.length;
    $('merkL').replaceChildren(...stand.medien.map((m) => el('button', { type: 'button', class: 'chip', farbe: m.farbe, title: m.anbieter, klick: (v) => { fuellen(m); for (const c of $('merkL').children) c.classList.toggle('on', c === v.currentTarget); } }, el('i'), m.medium + (stand.medien.some((x) => x !== m && x.medium === m.medium) ? ' · ' + m.kurz : ''))));
    const kws = [el('option', { value: '' }, 'Termin noch offen')], r = M.rechne(p);
    for (let k = 1; k <= M.wochenImJahr(p.jahr); k++) kws.push(el('option', { value: k }, `KW ${k} · ${spanne(p, k)}${r.proKw.has(k) && !(e && e.kw === k && r.proKw.get(k) === 1) ? ' · belegt' : ''}`));
    $('aKw').replaceChildren(...kws);
    // Vorschlag: erste Woche, in der die Regel eingehalten wird
    let frei = ''; for (let k = p.von; k <= p.bis && !frei; k++) if (![k - 1, k, k + 1].some((q) => r.proKw.has(q))) frei = k;
    fuellen(e ? { medium: e.medium, format: e.format, preis: e.preis, gruppe: e.gruppe } : { medium: '', format: '', preis: null });
    $('aKw').value = e ? e.kw || '' : kw || frei; $('aMenge').value = e ? e.menge : 1;
    info(); $('dAnz').showModal(); if (!e && !stand.medien.length) $('aMedium').focus();
  }
  function fuellen(m) {
    const p = stand.plan, g = m.gruppe ? p.gruppen.find((x) => x.id === m.gruppe) : p.gruppen.find((x) => m.anbieter && x.name.toLowerCase() === m.anbieter.toLowerCase());
    const namen = new Map(p.gruppen.map((x) => [x.name, x])); for (const x of stand.medien) if (!namen.has(x.anbieter)) namen.set(x.anbieter, x);
    $('aGruppe').replaceChildren(...[...namen.keys()].map((n) => el('option', { value: n }, n)), el('option', { value: '' }, '+ Neuer Anbieter'));
    $('aGruppe').value = g ? g.name : m.anbieter || (m.medium || !namen.size ? '' : [...namen.keys()][0]);
    $('aMedium').value = m.medium; $('aFormat').value = m.format || ''; $('aPreis').value = schreib(m.preis); $('aNeuName').value = ''; art('aArt', false); info();
  }
  function info() {
    const p = stand.plan; if (!p) return; $('aNeu').hidden = $('aGruppe').value !== '';
    const teile = [], preis = lies($('aPreis').value), menge = lies($('aMenge').value), k = Number($('aKw').value) || null, name = $('aGruppe').value;
    const q = p.gruppen.find((g) => g.name === name) || stand.medien.find((m) => m.anbieter === name), online = name ? !!(q && q.online) : istOnline('aArt');
    if (preis !== null && !Number.isNaN(preis) && menge >= 1) teile.push(el('b', {}, euro(M.brutto({ ...p, gruppen: [{ id: 'x', online }] }, { gruppe: 'x', preis, menge }))), online ? ' brutto (Online: ohne Werbeabgabe)' : ` brutto (${schreib(p.wa)} % Werbeabgabe, ${schreib(p.ust)} % USt)`);
    if (k) {
      const andere = p.eintraege.filter((e) => e !== offen && e.kw), hier = andere.filter((e) => e.kw === k), neben = andere.filter((e) => Math.abs(e.kw - k) === 1);
      if (hier.length || neben.length) { if (teile.length) teile.push(el('br')); teile.push(el('span', { class: 'w' }, hier.length ? `In KW ${k} ist schon: ${hier.map((e) => e.medium).join(', ')}` : `Keine Pause: KW ${neben[0].kw} ist ${neben[0].medium}`)); }
    }
    $('aInfo').replaceChildren(...teile);
  }
  for (const id of ['aGruppe', 'aKw', 'aPreis', 'aMenge']) $(id).addEventListener('input', info);

  $('dAnz').querySelector('form').addEventListener('submit', (v) => {
    v.preventDefault(); const p = stand.plan, preis = lies($('aPreis').value), menge = lies($('aMenge').value), medium = $('aMedium').value.trim(), name = ($('aGruppe').value || $('aNeuName').value).trim();
    const fehlt = [!medium && $('aMedium'), !name && $('aNeuName'), (Number.isNaN(preis) || preis > 1e7) && $('aPreis'), !(Number.isInteger(menge) && menge >= 1) && $('aMenge')].filter(Boolean);
    if (fehlt.length) { toWackeln(fehlt, { fokus: true }); return; }
    const bekannt = stand.medien.find((m) => m.anbieter === name), kw = Number($('aKw').value) || null, alt = offen;
    aendern(() => {
      const g = gruppeFuer(p, { anbieter: name, online: bekannt ? bekannt.online : istOnline('aArt'), kurz: bekannt && bekannt.kurz, farbe: bekannt && bekannt.farbe });
      const e = alt || { id: neueId('e') }; Object.assign(e, { gruppe: g.id, medium, kw, format: $('aFormat').value.trim(), menge, preis }); if (!alt) p.eintraege.push(e); merken(p, e);
    }, alt ? 'Gespeichert' : 'Eingetragen', medium + (kw ? ' · KW ' + kw : ' · Termin offen'));
    $('dAnz').close();
  });
  $('aWeg').addEventListener('click', () => { const e = offen; $('dAnz').close(); aendern(() => { stand.plan.eintraege = stand.plan.eintraege.filter((x) => x !== e); }, 'Gelöscht', e.medium); });

  let gOffen = null;
  function anbieter(g) {
    const p = stand.plan, t = p.typen.find((x) => x.id === g.typ); gOffen = g; $('gName').value = g.name; $('gKurz').value = t.name; art('gArt', g.online);
    $('gFarben').replaceChildren(...[...new Set([t.farbe, ...M.FARBEN])].map((f) => el('button', { type: 'button', farbe: f, class: f === t.farbe ? 'on' : null, 'data-f': f, 'aria-label': 'Farbe ' + f, klick: (v) => { for (const b of $('gFarben').children) b.classList.toggle('on', b === v.currentTarget); } })));
    $('dAnb').showModal();
  }
  $('dAnb').querySelector('form').addEventListener('submit', (v) => {
    v.preventDefault(); const p = stand.plan, name = $('gName').value.trim(), kurz = $('gKurz').value.trim(), farbe = $('gFarben').querySelector('.on').dataset.f, g = gOffen;
    const fehlt = [(!name || p.gruppen.some((x) => x !== g && x.name.toLowerCase() === name.toLowerCase())) && $('gName'), !kurz && $('gKurz')].filter(Boolean); if (fehlt.length) { toWackeln(fehlt, { fokus: true }); return; }
    aendern(() => {
      // Gleicher Kurzname heißt: im Diagramm zusammen mit dem anderen Anbieter
      const alt = g.name; let t = p.typen.find((x) => x.name.toLowerCase() === kurz.toLowerCase());
      if (!t) { t = p.typen.find((x) => x.id === g.typ); if (p.gruppen.some((x) => x !== g && x.typ === t.id)) { t = { id: neueId('t') }; p.typen.push(t); } }
      t.name = kurz; t.farbe = farbe; g.typ = t.id; g.name = name; g.online = istOnline('gArt');
      for (const m of stand.medien) if (m.anbieter === alt) Object.assign(m, { anbieter: name, online: g.online, kurz, farbe });
    }, 'Gespeichert', name);
    $('dAnb').close();
  });

  $('bPlan').addEventListener('click', () => { const p = stand.plan; for (const [id, w] of [['pTitel', p.titel], ['pJahr', p.jahr], ['pVon', p.von], ['pBis', p.bis], ['pWa', schreib(p.wa)], ['pUst', schreib(p.ust)], ['pHinweis', p.hinweis]]) $(id).value = w; $('dPlan').showModal(); });
  $('dPlan').querySelector('form').addEventListener('submit', (v) => {
    v.preventDefault(); const p = stand.plan, z = Object.fromEntries(['pJahr', 'pVon', 'pBis', 'pWa', 'pUst'].map((i) => [i, lies($(i).value)])), kws = p.eintraege.map((e) => e.kw).filter(Boolean), ganz = Number.isInteger;
    const jahrOk = ganz(z.pJahr) && z.pJahr >= 2020 && z.pJahr <= 2099, max = jahrOk ? M.wochenImJahr(z.pJahr) : 52;
    const fehlt = [!$('pTitel').value.trim() && $('pTitel'), (!jahrOk || kws.some((k) => k > max)) && $('pJahr'), !(ganz(z.pVon) && z.pVon >= 1 && z.pVon < z.pBis) && $('pVon'), !(ganz(z.pBis) && z.pBis <= max) && $('pBis'), !(z.pWa !== null && z.pWa < 100) && $('pWa'), !(z.pUst !== null && z.pUst < 100) && $('pUst')].filter(Boolean);
    if (fehlt.length) { toWackeln(fehlt, { fokus: true }); return; }
    aendern(() => Object.assign(p, { titel: $('pTitel').value.trim(), hinweis: $('pHinweis').value.replace(/\s+/g, ' ').trim(), jahr: z.pJahr, von: z.pVon, bis: z.pBis, wa: z.pWa, ust: z.pUst }), 'Gespeichert'); $('dPlan').close();
    if (kws.some((k) => k < z.pVon || k > z.pBis)) toMeldung('Zeitraum angepasst', { art: 'info', unter: 'Es gibt Anzeigen außerhalb dieser Wochen. Der Zeitraum reicht deshalb weiter.' });
  });
  $('bAnzeige').addEventListener('click', () => anzeige(null));
  $('gelesenZu').addEventListener('click', () => { $('gelesen').hidden = true; });

  // ---------- Neu, Laden, Export ----------
  const neu = () => aendern(() => { stand.plan = leer(); $('gelesen').hidden = true; }, stand.plan ? 'Neuer Plan' : null, 'Deine Medien und Preise sind weiter zum Antippen da.');
  $('bNeu').addEventListener('click', neu); $('sLeer').addEventListener('click', neu);
  for (const b of ['bLaden', 'sLaden']) $(b).addEventListener('click', () => $('datei').click());
  async function laden(f) {
    try {
      if (/\.xls$/i.test(f.name)) throw new Error('Das ist das alte Excel-Format. Speichere die Datei in Excel als „.xlsx“.');
      if (f.size > 15e6) throw new Error('Die Datei ist zu groß.');
      const { plan, hinweise } = await M.lesen(new Uint8Array(await f.arrayBuffer()));
      aendern(() => { stand.plan = plan; for (const e of [...plan.eintraege].reverse()) merken(plan, e); }, 'Excel geladen', wort(plan.eintraege.length, 'Anzeige', 'Anzeigen') + ' aus ' + f.name);
      $('gelesenT').replaceChildren(...hinweise.map((h) => el('p', {}, h))); $('gelesen').hidden = !hinweise.length;
    } catch (e) { toMeldung('Excel nicht geladen', { art: 'fehler', unter: e.message, dauer: 9000 }); }
  }
  $('datei').addEventListener('change', () => { const f = $('datei').files[0]; $('datei').value = ''; if (f) laden(f); });
  document.addEventListener('dragover', (v) => { if ([...v.dataTransfer.types].includes('Files')) { v.preventDefault(); $('start').classList.add('ziel'); } });
  document.addEventListener('dragleave', (v) => { if (!v.relatedTarget) $('start').classList.remove('ziel'); });
  document.addEventListener('drop', (v) => { $('start').classList.remove('ziel'); if (v.dataTransfer.files.length) { v.preventDefault(); laden(v.dataTransfer.files[0]); } });

  $('bExport').addEventListener('click', () => {
    const p = stand.plan;
    try {
      const url = URL.createObjectURL(new Blob([M.bauen(p)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), a = el('a', { href: url, download: `Medienplan_KW${p.von}-${p.bis}_${p.jahr}.xlsx` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); toHaken($('bExport'));
    } catch (e) { toMeldung('Export hat nicht geklappt', { art: 'fehler', unter: e.message }); }
  });

  // ---------- Start ----------
  window.addEventListener('storage', (v) => { if (v.key === KEY && !document.querySelector('dialog[open]')) { stand = holen() || stand; zeichnen(); } });
  $('wo').textContent = window.transoilDesktop ? 'Der Plan bleibt verschlüsselt auf diesem PC gespeichert.' : 'Der Plan bleibt nur in diesem Browser gespeichert.';
  stand = holen() || stand; zeichnen();
})();
