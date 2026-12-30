'use strict';
(function () {
  const api = window.transoilNote;
  const $ = (id) => document.getElementById(id);
  const nf = (d) => new Intl.NumberFormat('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
  const deDate = (v) => { if (!v) return '–'; const [y, m, d] = v.split('-'); return d + '.' + m + '.' + y; };
  const weekday = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('de-AT', { weekday: 'long' }); };
  const msg = (t, err) => { $('msg').textContent = t || ''; $('msg').className = 'msg' + (err ? ' error' : ''); };
  let info = { user: {}, days: [] };
  // Druckstil: Standard oder Anduril (gilt auch für den Vorbestellungs-Druck im Heizöl-Lager)
  const stil = () => { const r = document.querySelector('input[name=stil]:checked'); return r && r.value === 'anduril' ? 'anduril' : 'standard'; };

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function update() {
    const day = info.days.find((d) => d.day === $('tag').value);
    const showDone = $('geliefert').checked;
    const orders = day ? day.orders.filter((o) => showDone || !o.delivered) : [];
    const an = stil() === 'anduril';
    $('page').classList.toggle('an', an);
    $('pKopf').innerHTML = TransoilDruck.ecke() + TransoilDruck.kopf('Liefernotiz Heizöl', day ? weekday(day.day) + ', ' + deDate(day.day) : '–');
    $('pAnzahl').textContent = day ? orders.length + (orders.length === 1 ? ' Bestellung' : ' Bestellungen') : '';
    const body = $('pRows');
    body.replaceChildren();
    if (!orders.length) {
      const tr = el('tr', 'empty'); const td = el('td', '', 'Keine Vorbestellungen für diesen Tag.'); td.colSpan = 4; tr.append(td); body.append(tr);
    }
    let sum = 0;
    orders.forEach((o, i) => {
      sum += o.qty;
      const tr = el('tr', o.delivered ? 'done' : '');
      const who = el('td', 'ref', o.ref);
      const info = [o.custNo ? 'Kd.-Nr. ' + o.custNo : '', o.place].filter(Boolean).join(' · ');
      if (info) who.append(el('div', 'sub', info));
      if (o.delivered) who.append(el('div', 'sub', '✓ geliefert'));
      if (o.note) who.append(el('div', 'onote', 'Notiz: ' + o.note));
      const pr = el('td', 'r', nf(2).format(o.price) + ' €');
      if (o.net != null) pr.append(el('div', 'sub', 'netto ' + nf(2).format(o.net) + ' €'));
      tr.append(el('td', '', an ? String(i + 1).padStart(2, '0') : String(i + 1)), who, el('td', 'r', nf(0).format(o.qty) + ' l'), pr);
      body.append(tr);
    });
    $('pGesamt').textContent = an ? nf(0).format(sum) + ' l' : nf(0).format(sum) + ' Liter';
    $('aTag').textContent = day ? weekday(day.day).slice(0, 2) + ' ' + deDate(day.day) : '–';
    $('aAnzahl').textContent = String(orders.length).padStart(2, '0');
    $('aGesamt').textContent = nf(0).format(sum) + ' l';
    $('aPerson').textContent = info.user.fullName || '–';
    $('pNotiz').textContent = $('notiz').value;
    const now = new Date();
    $('pFoot').innerHTML = TransoilDruck.fuss('Liefernotiz – keine Rechnung', 'Erstellt ' + now.toLocaleDateString('de-AT') + ' ' +
      now.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) + (info.user.fullName ? ' von ' + info.user.fullName : ''));
    fit();
    return { ok: !!day && orders.length > 0, day: day ? day.day : '' };
  }

  // Beim Drucken alles auf eine A4-Seite bringen (bei vielen Bestellungen etwas verkleinern)
  // Bei wenigen Bestellungen werden die Zeilen höher, damit die Seite gut lesbar gefüllt ist.
  function fit() {
    const box = $('pInhalt'), root = document.documentElement.style, mm = 96 / 25.4, max = 219 * mm - 6;
    root.setProperty('--rowpad', '3mm');
    box.style.zoom = ''; box.style.width = '';
    let h = box.getBoundingClientRect().height;
    const rows = box.querySelectorAll('.pos tbody tr:not(.empty)').length;
    if (rows && h < max) {
      const extra = Math.min(14 * mm, (max - h - 4) / rows);
      if (extra > 0) root.setProperty('--rowpad', (3 * mm + extra / 2).toFixed(1) + 'px');
    }
    let z = 1;
    for (let i = 0; i < 3; i++) {
      h = box.getBoundingClientRect().height;
      if (h * z <= max) break;
      z = Math.max(0.3, max / h);
      box.style.width = 182 / z + 'mm';
    }
    if (z < 1) box.style.zoom = String(z);
  }

  async function output(kind) {
    const st = update();
    if (!st.ok) return msg('Für diesen Tag gibt es keine Vorbestellungen.', true);
    msg('');
    const btns = [$('print'), $('pdf')];
    btns.forEach((b) => { b.disabled = true; });
    try {
      const r = await (kind === 'pdf' ? api.pdf(st.day) : api.print());
      if (!r.ok) return msg(r.error || 'Hat nicht geklappt.', true);
      if (r.canceled) return msg('');
      msg(kind === 'pdf' ? 'PDF gespeichert.' : 'An den Drucker geschickt.');
    } finally { btns.forEach((b) => { b.disabled = false; }); }
  }

  async function init() {
    const d = await api.init();
    if (!d || !d.ok) { msg((d && d.error) || 'Nicht angemeldet.', true); return; }
    info = d;
    if (d.druckstil === 'anduril') document.querySelector('input[name=stil][value=anduril]').checked = true;
    document.querySelectorAll('input[name=stil]').forEach((r) => r.addEventListener('change', () => {
      if (api.setStil) api.setStil(stil()).catch(() => {});
    }));
    const sel = $('tag');
    if (!info.days.length) {
      sel.append(new Option('Keine Vorbestellungen vorhanden', ''));
      sel.disabled = true;
    }
    info.days.forEach((x) => {
      const n = x.orders.length;
      const liters = x.orders.reduce((a, o) => a + o.qty, 0);
      sel.append(new Option(deDate(x.day) + ' (' + weekday(x.day).slice(0, 2) + ') · ' + n + (n === 1 ? ' Bestellung' : ' Bestellungen') + ' · ' + nf(0).format(liters) + ' l', x.day));
    });
    // Vorauswahl: nächster Liefertag ab heute, sonst der letzte
    const t = new Date();
    const today = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    const next = info.days.find((x) => x.day >= today) || info.days[info.days.length - 1];
    if (next) sel.value = next.day;
    $('f').addEventListener('input', update);
    $('f').addEventListener('change', update);
    $('print').addEventListener('click', () => output('print'));
    $('pdf').addEventListener('click', () => output('pdf'));
    update();
    // Erst wenn die Schriften geladen sind, stimmt das Einpassen auf eine A4-Seite
    if (document.fonts) {
      ['500 10px "TO Grotesk"', '600 10px "TO Grotesk"', '500 10px "TO Mono"'].forEach((x) => { try { document.fonts.load(x); } catch (e) { /* egal */ } });
      document.fonts.ready.then(update);
    }
  }
  init();
})();
