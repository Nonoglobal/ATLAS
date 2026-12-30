// Ortsvorschläge beim Tippen (z. B. „arn“ → „Arnoldstein · 9601 · Bezirk Villach-Land“).
// Damit wird der richtige Ort angeklickt statt eines gleichnamigen anderswo (z. B. Latschach).
// Der angeklickte Punkt wird für die Disposition gemerkt (data.dispo.geo), die Karte nimmt dann
// genau diesen Ort und sucht nicht noch einmal.
//
// Vorschläge kommen von Photon (OpenStreetMap-Daten). Gesendet wird nur der getippte Ortstext,
// nie Kundennamen oder Preise. Ohne Internet bleibt das Feld ein normales Textfeld.
(function () {
  'use strict';
  const PHOTON = 'https://photon.komoot.io/api/?';
  // Kärnten (etwas großzügiger), Heizöl wird nur in Kärnten ausgeliefert
  const BBOX = '12.60,46.30,15.10,47.20';
  const STATES = ['kärnten', 'carinthia', 'koroška'];
  const SKIP_TYPES = ['state', 'country', 'county'];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const bezirk = (c) => String(c || '').replace(/^Bezirk\s+/i, '').trim();

  function item(f) {
    const p = (f && f.properties) || {}, c = f && f.geometry && f.geometry.coordinates;
    if (!Array.isArray(c)) return null;
    const lon = +c[0], lat = +c[1];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (String(p.countrycode || '').toUpperCase() !== 'AT') return null;
    if (!STATES.includes(norm(p.state))) return null;
    if (SKIP_TYPES.includes(p.type)) return null;
    // Haltestellen und Bahnhöfe sind keine Lieferorte
    if (['public_transport', 'railway'].includes(p.osm_key) || (p.osm_key === 'highway' && ['bus_stop', 'platform'].includes(p.osm_value))) return null;
    const street = p.street && p.housenumber ? p.street + ' ' + p.housenumber : '';
    const main = street || (p.housenumber && p.name ? p.name + ' ' + p.housenumber : p.name) || '';
    if (!main) return null;
    const gem = p.city || p.town || p.village || '';
    const place = [p.postcode, gem && norm(gem) !== norm(main) ? gem : ''].filter(Boolean).join(' ');
    const text = [main, place].filter(Boolean).join(', ');
    const sub = [place || p.postcode || '', p.district && norm(p.district) !== norm(main) && norm(p.district) !== norm(gem) ? p.district : '', p.county ? 'Bezirk ' + bezirk(p.county) : '']
      .filter(Boolean).join(' · ');
    return { text: text.slice(0, 160), main, sub, lat: +lat.toFixed(6), lon: +lon.toFixed(6) };
  }

  const cache = new Map();
  async function suggest(q, signal) {
    const k = norm(q);
    if (cache.has(k)) return cache.get(k);
    const r = await fetch(PHOTON + new URLSearchParams({ q, lang: 'de', limit: '15', bbox: BBOX, lat: '46.62', lon: '14.00' }), { signal, credentials: 'omit', cache: 'no-store' });
    if (!r.ok) throw new Error('Photon ' + r.status);
    const j = await r.json();
    const seen = new Set(), out = [];
    for (const f of (j && Array.isArray(j.features) ? j.features : [])) {
      const it = item(f);
      if (!it || seen.has(norm(it.text))) continue;
      seen.add(norm(it.text)); out.push(it);
      if (out.length >= 8) break;
    }
    cache.set(k, out);
    return out;
  }

  let uid = 0;
  function attach(input, opt) {
    if (!input || input.dataset.ort) return;
    input.dataset.ort = '1';
    const id = 'ortlist' + (++uid);
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', id);
    const host = input.parentElement;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const list = document.createElement('ul');
    list.id = id; list.className = 'ort-list'; list.setAttribute('role', 'listbox'); list.hidden = true;
    input.insertAdjacentElement('afterend', list);

    let items = [], active = -1, timer = 0, ctrl = null, lastQ = '';
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
    function draw(note) {
      if (!items.length && !note) { close(); return; }
      list.innerHTML = items.map((it, i) => '<li role="option" id="' + id + '-' + i + '" data-i="' + i + '"' + (i === active ? ' class="on" aria-selected="true"' : '') + '><b>' + esc(it.main) + '</b>' + (it.sub ? '<span>' + esc(it.sub) + '</span>' : '') + '</li>').join('')
        + (note ? '<li class="ort-note" aria-disabled="true">' + esc(note) + '</li>' : '');
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
      if (active >= 0) input.setAttribute('aria-activedescendant', id + '-' + active); else input.removeAttribute('aria-activedescendant');
    }
    function pick(i) {
      const it = items[i]; if (!it) return;
      input.value = it.text;
      close();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      if (opt && opt.onPick) try { opt.onPick(it); } catch (e) { /* Merken ist nur eine Hilfe */ }
    }
    const suche = (opt && opt.suche) || suggest; // eigene Suche, z. B. THG-Portal mit mitgelieferten Orten
    async function run() {
      const q = input.value.trim();
      if (q.length < 2) { items = []; close(); return; }
      if (q === lastQ && !list.hidden) return;
      lastQ = q;
      if (ctrl) ctrl.abort();
      ctrl = new AbortController();
      try {
        const res = await suche(q, ctrl.signal);
        if (input.value.trim() !== q || document.activeElement !== input) return;
        items = res; active = -1;
        draw(res.length ? '' : (opt && opt.leer) || 'Kein Ort in Kärnten gefunden – Eingabe bleibt wie getippt.');
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        items = []; close();
      }
    }
    input.addEventListener('input', (e) => {
      if (!e.isTrusted) return; // eigenes Ereignis nach dem Anklicken
      clearTimeout(timer); timer = setTimeout(run, 250);
    });
    input.addEventListener('keydown', (e) => {
      if (list.hidden || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; draw(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    input.addEventListener('blur', () => setTimeout(close, 150));
    list.addEventListener('mousedown', (e) => {
      const li = e.target.closest('li[data-i]'); if (!li) return;
      e.preventDefault(); pick(+li.dataset.i);
    });
  }

  // Den angeklickten Punkt für die Disposition merken (gleicher Schlüssel wie dort: 'p:' + Ortstext)
  function remember(it) {
    if (typeof data !== 'object' || !data) return;
    if (!data.dispo || typeof data.dispo !== 'object' || Array.isArray(data.dispo)) data.dispo = {};
    if (!data.dispo.geo || typeof data.dispo.geo !== 'object' || Array.isArray(data.dispo.geo)) data.dispo.geo = {};
    const k = 'p:' + norm(it.text);
    data.dispo.geo[k] = { lat: it.lat, lon: it.lon, label: [it.main, it.sub].filter(Boolean).join(' · ').slice(0, 200), picked: true };
    try { if (typeof save === 'function') save(); } catch (e) { /* Speicherfehler zeigt die Seite selbst */ }
    if (window.transoilDispo && window.transoilDispo.placePicked) window.transoilDispo.placePicked(k);
  }

  window.transoilOrt = { attach, item };
  // alle Ortsfelder im Programm
  document.querySelectorAll('#sPlace, input[data-ort-feld]').forEach((el) => attach(el, { onPick: remember }));
})();
