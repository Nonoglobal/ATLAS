'use strict';
(function () {
  const api = window.transoilInvoice;
  const $ = (id) => document.getElementById(id);
  const FIRMA_FIELDS = ['fAdr', 'fTel', 'fMail', 'fUid', 'fIban'];
  const nf = (d) => new Intl.NumberFormat('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d });
  const money = (x) => nf(2).format(x) + ' €';
  const parse = (s) => {
    s = String(s == null ? '' : s).replace(/[^\d,.-]/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  };
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const deDate = (v) => { if (!v) return '–'; const [y, m, d] = v.split('-'); return d + '.' + m + '.' + y; };
  const modus = () => (document.querySelector('input[name=modus]:checked') || {}).value || 'netto';
  const msg = (t, err) => { $('msg').textContent = t || ''; $('msg').className = 'msg' + (err ? ' error' : ''); };

  // Werte aus der Kalkulation übernehmen (nur kundenrelevante Angaben: Produkt, Menge, Preis)
  function fromSnap(snap) {
    if (!snap) return;
    const get = (arr, label) => { const r = (arr || []).find((x) => x && x[0] === label); return r ? r[1] : ''; };
    if (snap.kind === 'diesel') {
      $('produkt').value = 'Diesel ' + (get(snap.inputs, 'Produkt') || '');
      $('menge').value = get(snap.inputs, 'Menge').replace(/[^\d.,]/g, '');
      const p = parse(get(snap.results, 'Angebotspreis'));
      if (isFinite(p)) $('preis').value = nf(4).format(p);
      document.querySelector('input[name=modus][value=netto]').checked = true;
    } else if (snap.kind === 'heizoel') {
      $('produkt').value = 'Heizöl extra leicht';
      $('menge').value = get(snap.inputs, 'Liter').replace(/[^\d.,]/g, '');
      const p = parse(get(snap.results, 'Kundenpreis mit Gewinn'));
      if (isFinite(p)) $('preis').value = nf(4).format(p);
      document.querySelector('input[name=modus][value=brutto]').checked = true;
    } else if (snap.title) {
      $('produkt').value = snap.title;
    }
  }

  let user = { fullName: '' };

  function update() {
    const menge = parse($('menge').value);
    const preis = parse($('preis').value);
    const ust = parse($('ust').value);
    const u = isFinite(ust) ? ust : 0;
    const pNetto = isFinite(preis) ? (modus() === 'brutto' ? preis / (1 + u / 100) : preis) : NaN;
    const netto = isFinite(menge) && isFinite(pNetto) ? Math.round(menge * pNetto * 100) / 100 : NaN;
    const ustB = isFinite(netto) ? Math.round(netto * u) / 100 : NaN;
    const brutto = isFinite(netto) ? netto + ustB : NaN;
    const show = (id, v) => { $(id).textContent = v; };
    show('pPerson', user.fullName || '');
    show('pBearb', user.fullName || '');
    show('pLiefertag', deDate($('liefertag').value));
    show('pNr', $('nr').value || '–');
    show('pDatum', deDate($('datum').value));
    show('pKunde', [$('kName').value, $('kAdr').value, $('kUid').value ? 'UID: ' + $('kUid').value : ''].filter(Boolean).join('\n'));
    show('pProdukt', $('produkt').value || '–');
    show('pMenge', isFinite(menge) ? nf(0).format(menge) + ' l' : '–');
    show('pPreis', isFinite(pNetto) ? nf(4).format(pNetto) + ' €' : '–');
    show('pBetrag', isFinite(netto) ? money(netto) : '–');
    show('pNetto', isFinite(netto) ? money(netto) : '–');
    show('pUstL', 'USt ' + nf(u % 1 ? 1 : 0).format(u) + ' %');
    show('pUst', isFinite(ustB) ? money(ustB) : '–');
    show('pBrutto', isFinite(brutto) ? money(brutto) : '–');
    show('pHinweis', $('hinweis').value);
    const f = (id) => $(id).value.trim();
    show('pFoot', ['TRANS-OIL' + (f('fAdr') ? ' · ' + f('fAdr').replace(/\n+/g, ', ') : ''),
      [f('fTel') && 'Tel. ' + f('fTel'), f('fMail'), f('fUid') && 'UID ' + f('fUid'), f('fIban') && 'IBAN ' + f('fIban')].filter(Boolean).join(' · ')]
      .filter(Boolean).join('\n'));
    return { ok: isFinite(brutto) && !!$('liefertag').value };
  }

  function firma() { const o = {}; FIRMA_FIELDS.forEach((k) => { o[k] = $(k).value; }); return o; }

  async function output(kind) {
    const st = update();
    if (!st.ok) return msg('Bitte Liefertag, Menge und Preis ausfüllen.', true);
    msg('');
    const btns = [$('print'), $('pdf')];
    btns.forEach((b) => { b.disabled = true; });
    try {
      await api.saveFirma(firma());
      const r = await (kind === 'pdf' ? api.pdf($('nr').value, $('kName').value) : api.print($('nr').value));
      if (!r.ok) return msg(r.error || 'Hat nicht geklappt.', true);
      if (r.canceled) return msg('');
      msg(kind === 'pdf' ? 'PDF gespeichert.' : 'An den Drucker geschickt.');
    } finally { btns.forEach((b) => { b.disabled = false; }); }
  }

  async function init() {
    const d = await api.init();
    if (!d || !d.ok) { msg((d && d.error) || 'Nicht angemeldet.', true); return; }
    user = d.user || user;
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 864e5);
    $('liefertag').value = iso(tomorrow);
    $('datum').value = iso(today);
    $('nr').value = d.nextNr || '';
    $('hinweis').value = 'Zahlbar innerhalb von 14 Tagen ohne Abzug.\nVielen Dank für Ihren Auftrag!';
    FIRMA_FIELDS.forEach((k) => { if (d.firma && typeof d.firma[k] === 'string') $(k).value = d.firma[k]; });
    fromSnap(d.snap);
    document.getElementById('f').addEventListener('input', update);
    document.getElementById('f').addEventListener('change', update);
    $('print').addEventListener('click', () => output('print'));
    $('pdf').addEventListener('click', () => output('pdf'));
    update();
    $('kName').focus();
  }
  init();
})();
