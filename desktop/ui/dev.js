'use strict';
// DEV-Bereich: die Tabellen aus kalk.js wie in Excel bearbeiten.
(function () {
  const K = window.TransoilKalk, api = window.transoilDev;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  // ---------- Anmeldung ----------
  $('lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('lb').disabled = true; $('lm').textContent = '';
    let r = await api.login($('u').value, $('p').value);
    if (r.ok) r = await openEditor();
    if (!r.ok) { $('lm').textContent = r.error; $('p').select(); }
    $('lb').disabled = false;
  });
  $('u').focus();

  // ---------- Zustand ----------
  let over = { v: 1, sheets: {} }; // Änderungen, wie sie gespeichert werden
  let saved = '', rev = 0, meta = {}, base = {};
  const tests = {};                 // Testwerte je Tabelle, werden nicht gespeichert
  let sh = K.SHEETS[0], calc = null, problems = [];
  let cur = { r: 1, c: 0 }, anchor = { r: 1, c: 0 }; // c: -2 = Bezeichnung, -1 = Einheit, ab 0 Werte
  let edit = null;                  // { inp, start } während der Eingabe
  let undo = [], redo = [], clip = null, busy = false;
  const views = {};

  const part = (s) => over.sheets[s.id] || { cells: {}, labels: {} };
  const snap = () => JSON.stringify({ over, tests });
  const norm = () => JSON.stringify(K.clean(over));
  const dirty = () => norm() !== saved;
  const cellId = (r, c) => { const row = sh.rows[r], col = sh.cols[c]; const id = row && col ? row.id + '.' + col.id : null; return id && sh.cells[id] ? id : null; };
  const defOf = (s, id) => (s.id === 'lager' && id in base ? base[id] : s.cells[id].def);
  const isMod = (s, id) => Object.prototype.hasOwnProperty.call(part(s).cells, id);
  const rawOf = (s, id) => (s.cells[id].row.art === 'ein' ? (id in (tests[s.id] || {}) ? tests[s.id][id] : s.cells[id].def) : isMod(s, id) ? part(s).cells[id] : defOf(s, id));
  const editable = (r, c) => { const row = sh.rows[r]; if (!row || row.lock) return false; if (c === -2) return row.art === 'zus'; return !!cellId(r, c); };
  function run(s, o) { // o: Änderungen, mit denen gerechnet wird
    const inputs = { ...(tests[s.id] || {}) }, mine = (o.sheets[s.id] || { cells: {} }).cells;
    if (s.id === 'lager') for (const k of Object.keys(base)) if (!(k in mine)) inputs[k] = base[k];
    return K.calc(s.id, inputs, o);
  }

  // ---------- Zahlen anzeigen ----------
  function show(v, dec, exact) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'WAHR' : 'FALSCH';
    if (typeof v !== 'number') return String(v);
    if (dec === 'jahr') return String(v);
    return v.toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: exact ? Math.max(dec, 10) : dec });
  }
  const asInput = (s, raw) => (typeof raw === 'number' ? String(+raw.toPrecision(15)).replace('.', ',') : raw[0] === '=' ? K.toA1(s, raw) : raw);
  const shown = (s, id, raw) => (typeof raw === 'number' ? show(raw, K.decOf(s, id), true) : asInput(s, raw));

  // ---------- Aufbau ----------
  async function openEditor() {
    const r = await api.load();
    if (!r.ok) return r;
    take(r.doc);
    base = {};
    if (r.lager && Array.isArray(r.lager.margins)) {
      r.lager.margins.slice(0, 4).forEach((v, i) => { if (Number.isFinite(v)) base['auf.s' + i] = v; });
      base['basis.s0'] = r.lager.basis === 'gross' ? 'brutto' : 'netto';
      if (Number.isFinite(r.lager.vat)) base['ust.s0'] = r.lager.vat;
    }
    let note = '';
    if (r.draft) { try { const d = JSON.parse(r.draft); if (d.rev === rev) { over = K.clean(d.over); note = 'Nicht gespeicherte Änderungen wieder geöffnet'; } } catch (e) { /* dann ohne */ } }
    undo = []; redo = [];
    $('p').value = ''; $('login').hidden = true; $('app').hidden = false;
    draw(); $('grid').focus();
    if (note) say(note);
    return { ok: true };
  }
  function take(doc) {
    over = K.clean(doc); saved = norm(); rev = doc.rev || 0; meta = doc;
  }

  let sayT = 0;
  function say(t, err) { $('state').textContent = t; $('state').className = err ? 'err' : ''; clearTimeout(sayT); sayT = setTimeout(status, 5000); }
  function status() {
    clearTimeout(sayT);
    const n = changes().length;
    $('state').className = problems.length ? 'err' : '';
    if (problems.length) $('state').textContent = problems.length === 1 ? '1 Zelle mit Fehler' : problems.length + ' Zellen mit Fehlern';
    else if (n) $('state').textContent = n === 1 ? '1 Änderung noch nicht gespeichert' : n + ' Änderungen noch nicht gespeichert';
    else $('state').textContent = meta.at ? 'Gespeichert am ' + new Date(meta.at).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }) : 'Alles auf Anfangswerten';
  }

  function draw() {
    calc = run(sh, over);
    problems = K.SHEETS.flatMap((s) => K.check(s.id, over).map((p) => ({ ...p, s })));
    drawGrid(); drawTabs(); drawEffect();
    $('undo').disabled = !undo.length; $('redo').disabled = !redo.length;
    const p = part(sh); $('sheetreset').disabled = !Object.keys(p.cells).length && !Object.keys(p.labels).length;
    $('save').disabled = busy || !dirty();
    $('fill').hidden = sh.cols.length < 2;
    $('info').textContent = sh.info;
    status(); select();
  }

  function drawGrid() {
    const g = $('grid'), top = g.scrollTop, left = g.scrollLeft, bad = new Set(problems.filter((p) => p.s === sh).map((p) => p.id));
    const t = el('table', sh.cols.length < 2 ? 'solo' : ''), h = el('tr');
    t.append(el('thead')); t.tHead.append(h);
    h.append(el('th'), el('th', 'a', 'A'), el('th', 'b', 'B'), ...sh.cols.map((c, i) => el('th', 'c', K.colName(i))));
    const b = el('tbody'); t.append(b);
    sh.rows.forEach((row, r) => {
      const tr = el('tr', row.art === 'kopf' ? 'kopf' : sh.main.includes(row.id) ? 'out' : '');
      tr.append(el('th', '', String(r + 1)));
      const name = part(sh).labels[row.id];
      const a = el('td', 'a' + (name ? ' mod' : ''), name || row.label), u = el('td', 'b', row.unit);
      a.title = row.note || (name || row.label);
      tr.append(a, u);
      sh.cols.forEach((col, c) => {
        if (row.art === 'kopf') { tr.append(el('td', 'c', (row.titles || [])[c] || '')); return; }
        const id = cellId(r, c);
        if (!id) { tr.append(el('td', 'c none')); return; }
        const raw = rawOf(sh, id), x = calc.result(id), formula = typeof raw === 'string' && raw[0] === '=';
        const cls = ['c', row.lock ? 'lock' : row.art === 'ein' ? 'ein' : formula ? 'calc' : ''];
        if (isMod(sh, id)) cls.push('mod');
        if (x.err || bad.has(id)) cls.push('err');
        const td = el('td', cls.join(' '), x.err ? x.err : show(x.v, K.decOf(sh, id), !formula));
        tr.append(td);
      });
      b.append(tr);
    });
    g.replaceChildren(t); g.scrollTop = top; g.scrollLeft = left;
  }
  const tdAt = (r, c) => { const tr = $('grid').querySelector('tbody').rows[r]; return tr && tr.cells[c + 3]; };

  function drawTabs() {
    $('tabs').replaceChildren(...K.SHEETS.filter((s) => !s.pause).map((s) => {
      const b = el('button', (s === sh ? 'on' : '') + (over.sheets[s.id] ? ' mod' : ''), s.name);
      b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(s === sh));
      b.addEventListener('click', () => { if (!commit()) return; go(s); $('grid').focus(); });
      return b;
    }));
  }
  function go(s) {
    views[sh.id] = { cur, anchor, top: $('grid').scrollTop };
    sh = s;
    const v = views[s.id] || { cur: { r: 1, c: 0 }, anchor: { r: 1, c: 0 }, top: 0 };
    cur = v.cur; anchor = v.anchor;
    draw(); $('grid').scrollTop = v.top;
  }

  // ---------- Auswahl und rechte Seite ----------
  const rect = () => ({ r0: Math.min(cur.r, anchor.r), r1: Math.max(cur.r, anchor.r), c0: Math.min(cur.c, anchor.c), c1: Math.max(cur.c, anchor.c) });
  function selectedIds() { const q = rect(), out = []; for (let r = q.r0; r <= q.r1; r++) for (let c = q.c0; c <= q.c1; c++) { const id = cellId(r, c); if (id) out.push(id); } return out; }
  const addrOf = (r, c) => (c === -2 ? 'A' : c === -1 ? 'B' : K.colName(c)) + (r + 1);

  function select(scroll) {
    const g = $('grid'); g.querySelectorAll('.cur,.sel,.hit,.r0,.r1,.r2,.r3,.r4').forEach((x) => x.classList.remove('cur', 'sel', 'hit', 'r0', 'r1', 'r2', 'r3', 'r4'));
    const q = rect();
    if (q.r0 !== q.r1 || q.c0 !== q.c1) for (let r = q.r0; r <= q.r1; r++) for (let c = q.c0; c <= q.c1; c++) { const t = tdAt(r, c); if (t) t.classList.add('sel'); }
    const td = tdAt(cur.r, cur.c);
    td.classList.add('cur');
    g.querySelector('thead tr').cells[cur.c + 3].classList.add('hit'); td.parentNode.cells[0].classList.add('hit');
    if (scroll) {
      const pad = { t: 26, l: cur.c >= 0 ? 264 : 0 };
      if (td.offsetTop - pad.t < g.scrollTop) g.scrollTop = td.offsetTop - pad.t;
      else if (td.offsetTop + td.offsetHeight > g.scrollTop + g.clientHeight) g.scrollTop = td.offsetTop + td.offsetHeight - g.clientHeight;
      if (cur.c >= 0) { if (td.offsetLeft - pad.l < g.scrollLeft) g.scrollLeft = td.offsetLeft - pad.l; else if (td.offsetLeft + td.offsetWidth > g.scrollLeft + g.clientWidth) g.scrollLeft = td.offsetLeft + td.offsetWidth - g.clientWidth; }
    }
    $('addr').textContent = addrOf(cur.r, cur.c);
    if (!edit) { $('fin').value = textAt(cur.r, cur.c); $('fin').readOnly = !editable(cur.r, cur.c); markRefs($('fin').value); }
    const row = sh.rows[cur.r], id = cellId(cur.r, cur.c);
    $('cellreset').disabled = !selectedIds().some((x) => isMod(sh, x)) && !(cur.c === -2 && part(sh).labels[row.id]);
    $('fill').disabled = !id || row.lock || row.art === 'ein' || sh.cols.filter((c, i) => cellId(cur.r, i)).length < 2;
    drawInspector(row, id);
  }
  function textAt(r, c) {
    const row = sh.rows[r], id = cellId(r, c);
    if (c === -2) return part(sh).labels[row.id] || row.label;
    if (c === -1) return row.unit;
    return id ? asInput(sh, rawOf(sh, id)) : '';
  }
  function markRefs(text) {
    $('grid').querySelectorAll('.r0,.r1,.r2,.r3,.r4').forEach((x) => x.classList.remove('r0', 'r1', 'r2', 'r3', 'r4'));
    if (text[0] !== '=') return;
    let n = 0;
    for (const m of text.replace(/"[^"]*"?/g, (x) => ' '.repeat(x.length)).matchAll(/\$?([A-Za-z])\$?(\d{1,3})(?:\s*:\s*\$?([A-Za-z])\$?(\d{1,3}))?(?![\w(])/g)) {
      const c = (x) => x.toUpperCase().charCodeAt(0) - 67, c0 = c(m[1]), c1 = m[3] ? c(m[3]) : c0, r0 = m[2] - 1, r1 = m[4] ? m[4] - 1 : r0;
      if (Math.min(c0, c1) < 0 || Math.max(c0, c1) >= sh.cols.length || Math.max(r0, r1) >= sh.rows.length || Math.min(r0, r1) < 0) continue;
      for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) for (let k = Math.min(c0, c1); k <= Math.max(c0, c1); k++) { const t = tdAt(r, k); if (t && !t.classList.contains('cur')) t.classList.add('r' + (n % 5)); }
      n++;
    }
  }

  const nameOf = (s, row) => part(s).labels[row] || s.rows[s.rowIx[row]].label;
  function inWords(s, raw, col) { // {zeile.spalte} -> Name der Zeile, bei anderer Spalte mit deren Namen
    return K.mapRefs(raw.slice(1), (ar, r, ac, c) => {
      const row = s.rows[s.rowIx[r]]; if (!row) return '?';
      const titled = s.cols.length > 1 && c !== col && s.cells[r + '.' + s.cols[1].id];
      const twice = s.rows.some((x) => x !== row && x.art !== 'kopf' && nameOf(s, x.id) === nameOf(s, r)); // gleicher Name zweimal: Zeile dazu
      return '[' + nameOf(s, r) + (twice ? ' Zeile ' + (s.rowIx[r] + 1) : '') + (titled ? ' ' + s.cols[s.colIx[c]].name : '') + ']';
    }).replace(/([-+*/^&=<>]+)/g, ' $1 ').replace(/;/g, '; ').replace(/\*/g, '×').replace(/\//g, '÷').replace(/ +/g, ' ').trim();
  }
  function usedBy(id) {
    const [r, c] = id.split('.'), out = new Set();
    for (const x of Object.keys(sh.cells)) {
      const raw = rawOf(sh, x), m = K.refsIn(raw);
      m.forEach((q, i) => {
        const next = m[i + 1], ranged = q[5] === ':' && next;
        const a = [sh.rowIx[q[2]], sh.colIx[q[4]]], b = ranged ? [sh.rowIx[next[2]], sh.colIx[next[4]]] : a, me = [sh.rowIx[r], sh.colIx[c]];
        if ([0, 1].every((k) => me[k] >= Math.min(a[k], b[k]) && me[k] <= Math.max(a[k], b[k]))) out.add(nameOf(sh, x.split('.')[0]));
      });
    }
    return [...out];
  }
  function drawInspector(row, id) {
    const box = $('insp'); box.replaceChildren();
    const kv = (k, v) => { const d = el('div', 'kv'); d.append(el('span', '', k), el('b', '', v)); return d; };
    box.append(el('h3', '', nameOf(sh, row.id)));
    const wo = [addrOf(cur.r, cur.c)]; if (id && sh.cols.length > 1 && sh.cells[row.id + '.' + sh.cols[1].id]) wo.push(((sh.rows.slice(0, cur.r).reverse().find((x) => x.art === 'kopf' && x.titles) || {}).titles || [])[cur.c] || '');
    box.append(el('div', 'wo', wo.filter(Boolean).join(' · ')));
    if (row.note) box.append(el('p', '', row.note));
    if (cur.c === -2 && row.art === 'zus') box.append(el('p', '', 'Den Namen kannst du hier ändern. Er steht dann auch in der Aufschlüsselung der Kalkulation.'));
    if (!id) return;
    const raw = rawOf(sh, id), x = calc.result(id), p = problems.find((q) => q.s === sh && q.id === id);
    if (x.err || p) box.append(el('p', 'e', x.err ? x.err + ' ' + x.msg : p.text));
    if (typeof raw === 'string' && raw[0] === '=') box.append(el('p', 'words', inWords(sh, raw, id.split('.')[1])));
    if (!x.err) box.append(kv('Ergebnis', show(x.v, K.decOf(sh, id), true) + (typeof x.v === 'number' && row.unit !== 'Jahr' ? ' ' + row.unit : '')));
    if (isMod(sh, id)) box.append(kv('Anfangswert', shown(sh, id, defOf(sh, id))));
    const u = usedBy(id); if (u.length) box.append(kv('Fließt ein in', u.slice(0, 5).join(', ') + (u.length > 5 ? ' und ' + (u.length - 5) + ' weitere' : '')));
  }

  // Ergebnis vorher/nachher: gespeicherter Stand gegen die Änderungen, mit denselben Testwerten
  function drawEffect() {
    const box = $('effect'), g = el('div', 'ef'), before = run(sh, JSON.parse(saved));
    g.append(el('span', 'h', ''), el('span', 'h n', 'gespeichert'), el('span', 'h n', 'neu'));
    for (const r of sh.main) for (const col of sh.cols) {
      const id = r + '.' + col.id; if (!sh.cells[id]) continue;
      const a = before.result(id), b = calc.result(id), d = K.decOf(sh, id);
      const many = sh.cells[r + '.' + (sh.cols[1] || {}).id];
      const name = many && sh.main.length < 2 ? col.name : nameOf(sh, r) + (many ? ' ' + col.name : '');
      const same = a.err === b.err && (a.v === b.v || Math.abs(a.v - b.v) < 1e-9);
      g.append(el('span', '', name), el('span', 'n', a.err || show(a.v, d)), el('span', 'n' + (same ? '' : ' ch'), b.err || show(b.v, d)));
    }
    box.replaceChildren(el('h2', '', 'Ergebnis mit den Testwerten'), g);
  }

  // ---------- Ändern ----------
  function change(fn) {
    const before = snap();
    try { fn(); } catch (e) { restore(before); say(e.message, true); return false; }
    if (snap() !== before) { undo.push({ s: before, sheet: sh.id }); if (undo.length > 200) undo.shift(); redo = []; keepDraft(); }
    draw();
    return true;
  }
  function restore(j) { const o = JSON.parse(j); over = o.over; Object.keys(tests).forEach((k) => delete tests[k]); Object.assign(tests, o.tests); }
  function step(from, to) {
    if (!from.length || edit) return;
    const x = from.pop(); to.push({ s: snap(), sheet: x.sheet }); restore(x.s); keepDraft();
    if (x.sheet !== sh.id) go(K.sheet(x.sheet)); else draw();
  }
  const keepDraft = () => { api.draft(dirty() ? JSON.stringify({ rev, over }) : ''); };
  function setRaw(id, raw) {
    const c = sh.cells[id];
    if (c.row.lock) throw new K.CellError('#FEST', 'Diese Zelle ist fest: gespeicherte Buchungen hängen daran');
    if (c.row.art === 'ein') {
      if (typeof raw !== 'number') throw new K.CellError('#WERT!', 'Testwerte sind Zahlen');
      (tests[sh.id] = tests[sh.id] || {})[id] = raw; return;
    }
    const p = over.sheets[sh.id] = over.sheets[sh.id] || { cells: {}, labels: {} };
    if (raw === undefined || (raw === c.def && !(sh.id === 'lager' && id in base))) delete p.cells[id]; else p.cells[id] = raw;
    tidy();
  }
  function setLabel(row, text) {
    const p = over.sheets[sh.id] = over.sheets[sh.id] || { cells: {}, labels: {} }, t = text.trim().slice(0, 60);
    if (!t || t === row.label) delete p.labels[row.id]; else p.labels[row.id] = t;
    tidy();
  }
  function tidy() { const p = over.sheets[sh.id]; if (p && !Object.keys(p.cells).length && !Object.keys(p.labels).length) delete over.sheets[sh.id]; }
  function resetCells() {
    const q = rect();
    change(() => {
      for (const id of selectedIds()) { const c = sh.cells[id]; if (c.row.art === 'ein') delete (tests[sh.id] || {})[id]; else if (!c.row.lock) setRaw(id, undefined); }
      if (q.c0 === -2) for (let r = q.r0; r <= q.r1; r++) if (sh.rows[r].art === 'zus') setLabel(sh.rows[r], '');
    });
    say('Anfangswert wiederhergestellt');
  }

  // ---------- Eingabe in Zelle oder Formelzeile ----------
  function startEdit(text, where) {
    if (edit || busy) return;
    if (!editable(cur.r, cur.c)) { const row = sh.rows[cur.r]; if (row.lock) say('Diese Zelle ist fest: gespeicherte Buchungen hängen daran', true); return; }
    anchor = { ...cur }; select(true);
    const old = textAt(cur.r, cur.c), val = text === undefined ? old : text;
    edit = { old, ced: null, last: null };
    $('fin').value = val;
    if (where !== 'bar') {
      const i = el('input'); i.id = 'ced'; i.spellcheck = false; i.autocomplete = 'off'; i.value = val; i.setAttribute('aria-label', 'Zelle ' + addrOf(cur.r, cur.c));
      const td = tdAt(cur.r, cur.c); td.append(i); edit.ced = i; i.focus(); i.setSelectionRange(val.length, val.length);
      i.addEventListener('input', () => { $('fin').value = i.value; typed(i); });
    }
    document.querySelector('.fbar').classList.add('on');
    typed(edit.ced || $('fin'));
  }
  function typed(inp) {
    const v = inp.value, box = $('help'); let bad = '';
    edit.last = null;
    if (edit.ced) edit.ced.style.width = Math.max(100, 0) + '%', edit.ced.style.minWidth = Math.min(620, 24 + v.length * 8) + 'px';
    markRefs(v);
    if (cur.c >= 0) { try { K.readInput(sh, cellId(cur.r, cur.c), v); } catch (e) { bad = e.message; } }
    document.querySelector('.fbar').classList.toggle('bad', !!bad && v.length > 1);
    box.replaceChildren();
    if (v[0] === '=') {
      const w = /([A-Za-zÄÖÜäöü]{1,})$/.exec(v.slice(0, inp.selectionStart)), open = /([A-ZÄÖÜa-zäöü]+)\([^()]*$/.exec(v.slice(0, inp.selectionStart));
      const hits = w ? Object.keys(K.FN).filter((f) => f.startsWith(w[1].toUpperCase())) : open && K.FN[open[1].toUpperCase()] ? [open[1].toUpperCase()] : [];
      hits.slice(0, 6).forEach((f) => { const d = el('div'); d.append(el('b', '', f + '  '), K.FN[f].h); box.append(d); });
      if (!hits.length && v.length < 2) box.append(el('div', '', 'Zelle anklicken oder Funktion schreiben, z. B. SUMME, WENN, RUNDEN, MAX. Angaben mit ; trennen.'));
      if (bad && !hits.length && v.length > 1) box.append(el('div', 'e', bad));
    }
    box.hidden = !box.childNodes.length;
  }
  function endEdit() {
    if (edit && edit.ced) edit.ced.remove();
    edit = null; $('help').hidden = true; document.querySelector('.fbar').classList.remove('on', 'bad');
  }
  /** Eingabe übernehmen; false, wenn sie nicht gültig ist (dann bleibt die Eingabe offen) */
  function commit() {
    if (!edit) return true;
    const v = $('fin').value;
    if (v === edit.old) { endEdit(); select(); return true; }
    let raw;
    if (cur.c >= 0) {
      try { raw = K.readInput(sh, cellId(cur.r, cur.c), v); if (sh.rows[cur.r].art === 'ein' && typeof raw !== 'number') throw new Error('Testwerte sind Zahlen'); } catch (e) {
        say(e.message, true); document.querySelector('.fbar').classList.add('bad'); (edit.ced || $('fin')).focus(); return false;
      }
    }
    endEdit();
    return change(() => { if (cur.c === -2) setLabel(sh.rows[cur.r], v); else setRaw(cellId(cur.r, cur.c), raw); });
  }
  function cancel() { if (!edit) return; endEdit(); status(); select(); $('grid').focus(); }

  // Beim Schreiben einer Formel: Klick auf eine Zelle fügt sie ein, ziehen macht einen Bereich
  function pick(r, c, extend) {
    const inp = edit.ced || $('fin'), v = inp.value;
    if (v[0] !== '=' || c < 0 || !cellId(r, c)) return false;
    let from, to;
    if (edit.last) { from = edit.last.from; to = edit.last.to; } else {
      from = inp.selectionStart; to = inp.selectionEnd;
      if (!/[=+\-*/^&<>(;:]\s*$/.test(v.slice(0, from))) return false;
    }
    const first = extend && edit.last ? edit.last.cell : { r, c }, a = addrOf(first.r, first.c), b = addrOf(r, c), t = a === b ? a : a + ':' + b;
    inp.value = v.slice(0, from) + t + v.slice(to); $('fin').value = inp.value;
    inp.focus(); inp.setSelectionRange(from + t.length, from + t.length);
    typed(inp); edit.last = { from, to: from + t.length, cell: first };
    return true;
  }

  const hit = (e) => { const td = e.target.closest && e.target.closest('#grid td'); return td ? { r: td.parentNode.rowIndex - 1, c: td.cellIndex - 3 } : null; };
  let drag = null;
  $('grid').addEventListener('mousedown', (e) => {
    if (e.target.id === 'ced' || e.button !== 0) return;
    const p = hit(e); if (!p) return;
    e.preventDefault();
    if (edit && pick(p.r, p.c)) { drag = 'pick'; return; }
    if (!commit()) return;
    if (e.shiftKey) cur = p; else { cur = p; anchor = { ...p }; }
    drag = 'sel'; select(); $('grid').focus({ preventScroll: true });
  });
  $('grid').addEventListener('mouseover', (e) => {
    if (!drag || !(e.buttons & 1)) return;
    const p = hit(e); if (!p) return;
    if (drag === 'pick') { if (edit) pick(p.r, p.c, true); } else if (p.r !== cur.r || p.c !== cur.c) { cur = p; select(); }
  });
  document.addEventListener('mouseup', () => { drag = null; });
  $('grid').addEventListener('dblclick', (e) => { if (hit(e) && e.target.id !== 'ced') startEdit(); });

  function move(dr, dc, extend) {
    cur = { r: Math.max(0, Math.min(sh.rows.length - 1, cur.r + dr)), c: Math.max(-2, Math.min(sh.cols.length - 1, cur.c + dc)) };
    if (!extend) anchor = { ...cur };
    select(true);
  }
  function editKeys(e) {
    if (!edit) return;
    if (e.key === 'Enter') { e.preventDefault(); if (commit()) { $('grid').focus(); move(e.shiftKey ? -1 : 1, 0); } }
    else if (e.key === 'Tab') { e.preventDefault(); if (commit()) { $('grid').focus(); move(0, e.shiftKey ? -1 : 1); } }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    else if (e.key === 'F4') { // wie in Excel: C5 -> $C$5 -> C$5 -> $C5
      e.preventDefault();
      const i = e.target, p = i.selectionStart;
      for (const m of i.value.matchAll(/(\$?)([A-Za-z])(\$?)(\d{1,3})/g)) if (p >= m.index && p <= m.index + m[0].length) {
        const st = (m[1] ? 2 : 0) + (m[3] ? 1 : 0), nx = { 0: ['$', '$'], 3: ['', '$'], 1: ['$', ''], 2: ['', ''] }[st], t = nx[0] + m[2] + nx[1] + m[4];
        i.value = i.value.slice(0, m.index) + t + i.value.slice(m.index + m[0].length); $('fin').value = i.value;
        i.setSelectionRange(m.index + t.length, m.index + t.length); typed(i); break;
      }
    }
    e.stopPropagation();
  }
  $('fin').addEventListener('focus', () => { if (!edit && editable(cur.r, cur.c)) startEdit(undefined, 'bar'); });
  $('fin').addEventListener('input', () => { if (!edit) return; if (edit.ced) edit.ced.value = $('fin').value; typed($('fin')); });
  $('fin').addEventListener('keydown', editKeys);
  $('fok').addEventListener('mousedown', (e) => { e.preventDefault(); if (commit()) $('grid').focus(); });
  $('fno').addEventListener('mousedown', (e) => { e.preventDefault(); cancel(); });

  $('grid').addEventListener('keydown', (e) => {
    if (e.target.id === 'ced') { editKeys(e); return; }
    const ctrl = e.ctrlKey || e.metaKey, ar = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (ctrl && ar) { e.preventDefault(); move(ar[0] * 999, ar[1] * 999, e.shiftKey); return; }
    if (ctrl) return;
    if (ar) { e.preventDefault(); move(ar[0], ar[1], e.shiftKey); }
    else if (e.key === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); }
    else if (e.key === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); move((e.key === 'PageDown' ? 1 : -1) * 15, 0, e.shiftKey); }
    else if (e.key === 'Home') { e.preventDefault(); move(0, -cur.c - 2, e.shiftKey); }
    else if (e.key === 'F2') { e.preventDefault(); startEdit(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); resetCells(); }
    else if (e.key.length === 1 && !e.altKey) { e.preventDefault(); startEdit(e.key); }
  });
  document.addEventListener('keydown', (e) => {
    if ($('fx') || $('shred')) return;
    if (!$('dlg').hidden) { if (e.key === 'Escape' && !busy) closeDlg(); return; }
    if ($('app').hidden || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); askSave(); } else if (edit) return;
    else if (k === 'z' && !e.shiftKey) { e.preventDefault(); step(undo, redo); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); step(redo, undo); }
  });

  // ---------- Kopieren und Einfügen ----------
  const inGrid = () => !edit && $('dlg').hidden && !$('app').hidden;
  document.addEventListener('copy', (e) => {
    if (!inGrid()) return;
    const q = rect(), text = [], raw = [];
    for (let r = q.r0; r <= q.r1; r++) {
      const t = [], w = [];
      for (let c = q.c0; c <= q.c1; c++) {
        const id = cellId(r, c), x = id && calc.result(id);
        t.push(id ? (x.err || (typeof x.v === 'number' ? String(+x.v.toPrecision(12)).replace('.', ',') : show(x.v))) : c < 0 ? textAt(r, c) : '');
        w.push(id ? rawOf(sh, id) : null);
      }
      text.push(t.join('\t')); raw.push(w);
    }
    clip = { text: text.join('\r\n'), raw, r: q.r0, c: q.c0, sheet: sh.id };
    e.clipboardData.setData('text/plain', clip.text); e.preventDefault(); say('Kopiert');
  });
  document.addEventListener('paste', (e) => {
    if (!inGrid()) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain'), q = rect(), own = clip && clip.sheet === sh.id && text.replace(/\r?\n$/, '') === clip.text;
    if (q.c0 < 0) { say('Hier kann nichts eingefügt werden', true); return; }
    const src = own ? clip.raw : text.replace(/\r?\n$/, '').split(/\r?\n/).map((l) => l.split('\t'));
    // eine Zelle auf eine größere Auswahl: überall einfügen
    const one = src.length === 1 && src[0].length === 1, h = one ? q.r1 - q.r0 + 1 : src.length, w = one ? q.c1 - q.c0 + 1 : Math.max(...src.map((l) => l.length));
    let n = 0;
    change(() => {
      for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
        const v = one ? src[0][0] : src[i][j], r = q.r0 + i, c = q.c0 + j, id = cellId(r, c);
        if (v === null || v === undefined || v === '' || !id) continue;
        const from = one ? { r: 0, c: 0 } : { r: i, c: j };
        setRaw(id, own ? K.shift(sh, v, r - clip.r - from.r, c - clip.c - from.c) : K.readInput(sh, id, v)); n++;
      }
      if (!n) throw new Error('Hier kann nichts eingefügt werden');
    });
  });

  $('undo').addEventListener('click', () => step(undo, redo));
  $('redo').addEventListener('click', () => step(redo, undo));
  $('cellreset').addEventListener('click', () => { if (commit()) { resetCells(); $('grid').focus(); } });
  $('fill').addEventListener('click', () => {
    if (!commit()) return;
    const raw = rawOf(sh, cellId(cur.r, cur.c));
    if (change(() => sh.cols.forEach((_, c) => { const id = cellId(cur.r, c); if (id && c !== cur.c) setRaw(id, K.shift(sh, raw, 0, c - cur.c)); }))) say('Auf alle Spalten übertragen');
    $('grid').focus();
  });

  // ---------- Fenster: Speichern und Zurücksetzen ----------
  function openDlg(title, body, acts) {
    $('dt').textContent = title; $('db').replaceChildren(...body);
    $('da').replaceChildren(...acts.map(([t, cls, fn]) => { const b = el('button', 'btn ' + cls, t); b.type = 'button'; b.addEventListener('click', fn); return b; }));
    $('dlg').hidden = false; $('da').lastChild.focus();
  }
  function closeDlg() { $('dlg').hidden = true; $('grid').focus(); }
  function changes() { // Unterschiede zwischen gespeichert und jetzt
    const a = JSON.parse(saved).sheets, b = K.clean(over).sheets, out = [];
    for (const s of K.SHEETS) {
      const x = a[s.id] || { cells: {}, labels: {} }, y = b[s.id] || { cells: {}, labels: {} };
      for (const id of Object.keys(s.cells)) {
        const has = (o) => Object.prototype.hasOwnProperty.call(o.cells, id);
        if (has(x) === has(y) && x.cells[id] === y.cells[id]) continue;
        const col = s.cells[id].col, many = s.cols.length > 1 && s.cells[id.split('.')[0] + '.' + s.cols[1].id];
        out.push({ where: s.name + ' ' + K.address(s, id), name: nameOf(s, id.split('.')[0]) + (many ? ', ' + col.name : ''), from: shown(s, id, has(x) ? x.cells[id] : defOf(s, id)), to: shown(s, id, has(y) ? y.cells[id] : defOf(s, id)) });
      }
      for (const r of s.rows) if (x.labels[r.id] !== y.labels[r.id]) out.push({ where: s.name + ' A' + (s.rowIx[r.id] + 1), name: 'Name der Zeile', from: x.labels[r.id] || r.label, to: y.labels[r.id] || r.label });
    }
    return out;
  }
  function askSave() {
    if (busy || !commit() || !dirty()) return;
    if (problems.length) {
      const p = problems[0];
      openDlg('Speichern geht noch nicht', [el('p', '', 'In ' + p.s.name + ', Zelle ' + K.address(p.s, p.id) + ' (' + nameOf(p.s, p.id.split('.')[0]) + ') steckt ein Fehler: ' + p.text + '.')],
        [['Zur Zelle', 'main', () => { closeDlg(); if (p.s !== sh) go(p.s); const [r, c] = p.id.split('.'); cur = { r: sh.rowIx[r], c: sh.colIx[c] }; anchor = { ...cur }; select(true); }]]);
      return;
    }
    const t = el('table'), list = changes();
    for (const c of list) { const tr = el('tr'); tr.append(el('td', '', c.where), el('td', '', c.name), el('td', 'v', c.from), el('td', 'n', c.to)); t.append(tr); }
    openDlg(list.length === 1 ? '1 Änderung übernehmen?' : list.length + ' Änderungen übernehmen?', [el('p', '', 'Gilt danach für alle Nutzer auf allen PCs. Offene Programme auf anderen PCs folgen in etwa 30 Sekunden.'), t],
      [['Zurück', '', closeDlg], ['Speichern und übernehmen', 'main', doSave]]);
  }
  async function doSave() {
    if (busy) return;
    const list = changes();
    busy = true; $('da').querySelectorAll('button').forEach((b) => { b.disabled = true; }); $('da').lastChild.textContent = 'Wird gespeichert …';
    const r = await api.save(norm(), rev).catch((e) => ({ ok: false, error: e.message }));
    busy = false;
    if (r.ok) { take(r.doc); undo = []; redo = []; closeDlg(); draw(); say('Gespeichert und übernommen'); await window.transoilSaved(list); $('grid').focus(); return; }
    const acts = [['Zurück', '', closeDlg]];
    if (r.code === 'conflict') acts.push(['Neuen Stand laden', 'main', async () => { await api.draft(''); const x = await openEditor(); closeDlg(); if (!x.ok) say(x.error, true); }]);
    openDlg('Nicht gespeichert', [el('p', '', r.error), el('p', '', r.code === 'conflict' ? 'Beim Laden des neuen Stands gehen deine offenen Änderungen verloren.' : 'Deine Änderungen sind noch da. Bitte versuch es noch einmal.')], acts);
    draw();
  }
  $('save').addEventListener('click', askSave);
  $('sheetreset').addEventListener('click', () => {
    if (!commit()) return;
    const n = Object.keys(part(sh).cells).length + Object.keys(part(sh).labels).length;
    openDlg(sh.name + ' auf Anfangswerte zurücksetzen?', [el('p', '', (n === 1 ? 'Eine Änderung' : n + ' Änderungen') + ' in dieser Rechnung ' + (n === 1 ? 'wird' : 'werden') + ' entfernt. Die anderen Rechnungen bleiben, wie sie sind. Wirksam wird es erst mit „Speichern und übernehmen“.')],
      [['Zurück', '', closeDlg], ['Zurücksetzen', 'main', () => { closeDlg(); if (change(() => { delete over.sheets[sh.id]; })) say(sh.name + ' steht wieder auf Anfangswerten'); }]]);
  });
})();
