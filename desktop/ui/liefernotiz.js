'use strict';
(function () {
  const api = window.transoilNote;
  const $ = (id) => document.getElementById(id);
  const nf = (d) => new Intl.NumberFormat('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
  const deDate = (v) => { if (!v) return '–'; const [y, m, d] = v.split('-'); return d + '.' + m + '.' + y; };
  const weekday = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('de-AT', { weekday: 'long' }); };
  const msg = (t, err) => { $('msg').textContent = t || ''; $('msg').className = 'msg' + (err ? ' error' : ''); };
  let info = { user: {}, days: [] };

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function update() {
    const day = info.days.find((d) => d.day === $('tag').value);
    const showDone = $('geliefert').checked;
    const orders = day ? day.orders.filter((o) => showDone || !o.delivered) : [];
    $('pPerson').textContent = info.user.fullName || '';
    $('pTag').textContent = day ? deDate(day.day) : '–';
    $('pAnzahl').textContent = day ? '· ' + weekday(day.day) + ' · ' + orders.length + (orders.length === 1 ? ' Bestellung' : ' Bestellungen') : '';
    const body = $('pRows');
    body.replaceChildren();
    if (!orders.length) {
      const tr = el('tr', 'empty'); const td = el('td', '', 'Keine Vorbestellungen für diesen Tag.'); td.colSpan = 5; tr.append(td); body.append(tr);
    }
    let sum = 0;
    orders.forEach((o, i) => {
      sum += o.qty;
      const tr = el('tr', o.delivered ? 'done' : '');
      tr.append(el('td', '', String(i + 1)), el('td', 'ref', o.ref), el('td', 'r', nf(0).format(o.qty) + ' l'),
        el('td', 'r', nf(2).format(o.price) + ' €'));
      const c = el('td', 'c');
      if (o.delivered) c.textContent = '✓ geliefert'; else c.append(el('span', 'box'));
      tr.append(c);
      body.append(tr);
    });
    $('pGesamt').textContent = nf(0).format(sum) + ' Liter';
    $('pNotiz').textContent = $('notiz').value;
    const now = new Date();
    $('pFoot').textContent = 'TRANS-OIL · Liefernotiz – keine Rechnung · erstellt ' + now.toLocaleDateString('de-AT') + ' ' +
      now.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) + (info.user.fullName ? ' von ' + info.user.fullName : '');
    return { ok: !!day && orders.length > 0, day: day ? day.day : '' };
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
  }
  init();
})();
