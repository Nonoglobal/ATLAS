// Heizöl-Lager › Disposition
// Liefertag wählen, Reihenfolge der Bestellungen festlegen (ziehen oder ▲ ▼), Fahrtroute des LKW
// auf der Karte (Start und Ziel: Lager Velden) und A4-Druck (oben die Liste, unten die Route).
//
// Nutzt die Daten der Lager-Seite (data, save aus heizoel-lager.html). Gespeichert wird nur
// data.dispo: die Reihenfolge je Liefertag und die gefundenen Kartenpunkte der Lieferorte.
// Buchungen, Vorbestellungen und Preise werden nicht verändert.
//
// Internet wird gebraucht für: Kartenbilder (basemap.at), Adresssuche (OpenStreetMap Nominatim,
// ersatzweise Photon) und Straßenroute (OSRM). Gesendet wird nur der Lieferort bzw. Koordinaten,
// nie Kundennamen oder Preise.
(function () {
  'use strict';
  if (!document.getElementById('dispo') || typeof L === 'undefined') return;

  // ---------- Einstellungen ----------
  const LAGER = { lat: 46.60496, lon: 13.99645, name: 'Lager Velden' };
  // Karte zeigt nur Kärnten (Heizöl wird nur in Kärnten ausgeliefert), der Rest wird hell abgedeckt.
  // Landesgrenze: vendor/kaernten-grenze.js
  const TILES = 'https://mapsneu.wien.gv.at/basemap/geolandbasemap/normal/google3857/{z}/{y}/{x}.png';
  const TILES_PRINT = 'https://mapsneu.wien.gv.at/basemap/bmapgrau/normal/google3857/{z}/{y}/{x}.png';
  const ATTR = 'Karte: <a href="https://basemap.at" target="_blank" rel="noopener">basemap.at</a> · Grenze: Statistik Austria · Adressen und Route: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende';
  const MASK = '#e9e9e5';
  const ROUTERS = ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'];
  // Route ohne Autobahn: die OSRM-Server können Autobahnen nicht ausschließen, dafür Valhalla (FOSSGIS)
  const VALHALLA = 'https://valhalla1.openstreetmap.de/route?json=';
  const NOMINATIM = 'https://nominatim.openstreetmap.org/search?';
  const PHOTON = 'https://photon.komoot.io/api/?';
  const GMAPS_MAX = 10; // Google Maps nimmt höchstens 10 Punkte pro Link (Start + 8 Zwischenstopps + Ziel)

  // ---------- Hilfen ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (v, d = 0) => new Intl.NumberFormat('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
  const lit = (v) => nf(v) + ' l';
  const km = (m) => nf(m / 1000, m < 10000 ? 1 : 0) + ' km';
  const dur = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
  const pdate = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
  const dayLong = (d) => pdate(d).toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dayShort = (d) => pdate(d).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const delivered = (o) => { try { return typeof actualFor === 'function' && !!actualFor(o); } catch (e) { return false; } };
  function fetchT(url, ms, opts) {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
    return fetch(url, { ...(opts || {}), signal: c.signal, credentials: 'omit', cache: 'no-store' }).finally(() => clearTimeout(t));
  }
  function hav(a, b) {
    const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  // ---------- Gespeicherte Disposition ----------
  function store() {
    if (!data.dispo || typeof data.dispo !== 'object' || Array.isArray(data.dispo)) data.dispo = {};
    const s = data.dispo;
    if (!s.seq || typeof s.seq !== 'object' || Array.isArray(s.seq)) s.seq = {};
    if (!s.geo || typeof s.geo !== 'object' || Array.isArray(s.geo)) s.geo = {};
    if (!s.via || typeof s.via !== 'object' || Array.isArray(s.via)) s.via = {};
    return s;
  }
  // Vor jeder Änderung den neuesten Stand holen: das Lager kann in mehreren Fenstern offen sein
  function latest() { try { pull(); } catch (e) { /* offene Bearbeitung meldet die Seite selbst */ } }
  function persist() { try { save(); } catch (e) { /* Speicherfehler zeigt die Seite selbst */ } }
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const hasPlace = (o) => typeof o.place === 'string' && o.place.trim() !== '';
  const geoKey = (o) => (hasPlace(o) ? 'p:' + norm(o.place) : 'o:' + o.id);
  function geoOf(o) {
    const g = store().geo[geoKey(o)];
    return g && isNum(g.lat) && isNum(g.lon) && Math.abs(g.lat) <= 90 && Math.abs(g.lon) <= 180 ? g : null;
  }

  function daysWithOrders() {
    return [...new Set(data.orders.map((o) => o.day))].filter((d) => data.days.includes(d)).sort();
  }
  function ordered(day) {
    const os = data.orders.filter((o) => o.day === day);
    const seq = Array.isArray(store().seq[day]) ? store().seq[day] : [];
    const out = [], seen = new Set();
    for (const id of seq) { const o = os.find((x) => x.id === id); if (o && !seen.has(o.id)) { out.push(o); seen.add(o.id); } }
    for (const o of os.slice().sort((a, b) => a.id - b.id)) if (!seen.has(o.id)) out.push(o);
    return out;
  }
  function setOrder(day, ids) {
    latest();
    const s = store();
    s.seq[day] = ids;
    for (const d of Object.keys(s.seq)) if (!data.days.includes(d)) delete s.seq[d];
    persist();
  }
  // Routenart je Liefertag: 'mit' Autobahn (Standard) oder 'ohne' Autobahn
  const VIA = { mit: 'Mit Autobahn', ohne: 'Ohne Autobahn' };
  const viaOf = (day) => (store().via[day] === 'ohne' ? 'ohne' : 'mit');
  function setVia(day, v) {
    latest();
    const s = store();
    if (v === 'ohne') s.via[day] = 'ohne'; else delete s.via[day];
    for (const d of Object.keys(s.via)) if (!data.days.includes(d)) delete s.via[d];
    persist();
  }

  // ---------- Adresssuche (gemerkt, damit jede Adresse nur einmal gesucht wird) ----------
  const pending = new Set(), failed = new Map(), queue = [];
  let busy = false, lastNom = 0;
  function requestGeo(o) {
    if (!hasPlace(o)) return;
    const k = geoKey(o);
    if (geoOf(o) || pending.has(k) || failed.has(k)) return;
    pending.add(k); queue.push({ k, q: o.place.trim() }); pump();
  }
  async function pump() {
    if (busy) return; busy = true;
    while (queue.length) {
      const { k, q } = queue.shift();
      let res = null, err = false;
      try { res = await geocode(q); } catch (e) { err = true; }
      pending.delete(k);
      if (res) { latest(); store().geo[k] = res; persist(); } else failed.set(k, err ? 'net' : 'miss');
      schedule();
    }
    busy = false;
  }
  async function geocode(q) {
    let netErr = false;
    const wait = lastNom + 1100 - Date.now(); if (wait > 0) await sleep(wait); // höchstens 1 Anfrage pro Sekunde
    lastNom = Date.now();
    try {
      const r = await fetchT(NOMINATIM + new URLSearchParams({ q, format: 'jsonv2', limit: '1', countrycodes: 'at', 'accept-language': 'de', viewbox: '12.60,47.20,15.10,46.30' }), 10000, { referrerPolicy: 'strict-origin-when-cross-origin' });
      if (r.ok) {
        const j = await r.json(), h = Array.isArray(j) && j[0];
        if (h && isNum(+h.lat) && isNum(+h.lon)) return { lat: +h.lat, lon: +h.lon, label: String(h.display_name || '').slice(0, 200) };
      } else netErr = true;
    } catch (e) { netErr = true; }
    try {
      const r = await fetchT(PHOTON + new URLSearchParams({ q, limit: '1', lang: 'de', lat: '46.62', lon: '14.00' }), 10000);
      if (!r.ok) throw new Error('Photon ' + r.status);
      const j = await r.json(), f = j && Array.isArray(j.features) && j.features[0];
      if (f && f.geometry && Array.isArray(f.geometry.coordinates) && String((f.properties || {}).countrycode || '').toUpperCase() === 'AT') {
        const [lon, lat] = f.geometry.coordinates.map(Number), p = f.properties || {};
        if (isNum(lat) && isNum(lon)) {
          const street = [p.street || p.name, p.housenumber].filter(Boolean).join(' ');
          return { lat, lon, label: [street, [p.postcode, p.city || p.town || p.village].filter(Boolean).join(' ')].filter(Boolean).join(', ').slice(0, 200) };
        }
      }
      return null;
    } catch (e) { if (netErr) throw e; return null; }
  }
  function setGeo(o, lat, lon) {
    const k = geoKey(o);
    latest();
    store().geo[k] = { lat: +lat.toFixed(6), lon: +lon.toFixed(6), label: 'Von Hand gesetzt', manual: true };
    failed.delete(k); persist(); schedule();
  }
  function researchGeo(o) {
    const k = geoKey(o);
    latest(); delete store().geo[k]; failed.delete(k); persist(); requestGeo(o); schedule();
  }

  // ---------- Straßenroute ----------
  const routeCache = new Map();
  let route = { key: '', res: null }, routeBusy = '';
  const ptsKey = (pts) => pts.map((p) => p.lat.toFixed(5) + ',' + p.lon.toFixed(5)).join(';');
  async function fetchRoute(pts, via) {
    const key = ptsKey(pts) + '|' + via;
    if (routeCache.has(key)) return routeCache.get(key);
    if (via === 'ohne') {
      const res = await fetchValhalla(pts);
      if (res) { routeCache.set(key, res); return res; }
      return straight(pts);
    }
    const coords = pts.map((p) => p.lon.toFixed(6) + ',' + p.lat.toFixed(6)).join(';');
    for (const base of ROUTERS) {
      try {
        const r = await fetchT(base + coords + '?overview=full&geometries=geojson&steps=false', 15000);
        if (!r.ok) continue;
        const j = await r.json(), rt = j && j.code === 'Ok' && j.routes && j.routes[0];
        if (!rt || !rt.geometry || !Array.isArray(rt.legs) || rt.legs.length !== pts.length - 1) continue;
        const res = { road: true, line: rt.geometry.coordinates.map((c) => [c[1], c[0]]), legs: rt.legs.map((l) => ({ d: l.distance, t: l.duration })), d: rt.distance, t: rt.duration };
        routeCache.set(key, res);
        return res;
      } catch (e) { /* nächsten Routendienst versuchen */ }
    }
    return straight(pts);
  }
  // Ohne Internet / Dienst nicht erreichbar: Luftlinie
  function straight(pts) {
    const legs = []; for (let i = 1; i < pts.length; i++) legs.push({ d: hav(pts[i - 1], pts[i]), t: null });
    return { road: false, line: pts.map((p) => [p.lat, p.lon]), legs, d: legs.reduce((a, l) => a + l.d, 0), t: null };
  }
  // Valhalla-Linie (Polyline, 6 Nachkommastellen) in [lat, lon]-Punkte umwandeln
  function decode6(str) {
    const out = []; let i = 0, lat = 0, lon = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let b, sh = 0, v = 0;
        do { b = str.charCodeAt(i++) - 63; v |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20 && i < str.length);
        const d = v & 1 ? ~(v >> 1) : v >> 1;
        if (k === 0) lat += d; else lon += d;
      }
      out.push([lat / 1e6, lon / 1e6]);
    }
    return out;
  }
  async function fetchValhalla(pts) {
    const body = { locations: pts.map((p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), type: 'break' })), costing: 'auto', costing_options: { auto: { use_highways: 0 } }, units: 'kilometers', directions_type: 'none' };
    for (let a = 0; a < 2; a++) {
      try {
        const r = await fetchT(VALHALLA + encodeURIComponent(JSON.stringify(body)), 20000);
        if (r.status === 429) { await sleep(1500); continue; }
        if (!r.ok) return null;
        const j = await r.json(), tr = j && j.trip;
        if (!tr || !Array.isArray(tr.legs) || tr.legs.length !== pts.length - 1) return null;
        const line = [];
        tr.legs.forEach((l) => { const seg = decode6(String(l.shape || '')); line.push(...(line.length ? seg.slice(1) : seg)); });
        const legs = tr.legs.map((l) => ({ d: (+l.summary.length || 0) * 1000, t: +l.summary.time || 0 }));
        if (line.length < 2) return null;
        return { road: true, line, legs, d: legs.reduce((x, l) => x + l.d, 0), t: legs.reduce((x, l) => x + l.t, 0) };
      } catch (e) { return null; }
    }
    return null;
  }
  function plan(day) {
    const stops = ordered(day);
    const routed = stops.filter((o) => geoOf(o));
    const pts = routed.length ? [LAGER, ...routed.map((o) => geoOf(o)), LAGER] : [];
    const via = viaOf(day);
    return { stops, routed, pts, via, key: pts.length ? ptsKey(pts) + '|' + via : '' };
  }
  async function ensureRoute(p) {
    if (!p.key) { route = { key: '', res: null }; return null; }
    if (route.key === p.key && route.res) return route.res;
    if (routeBusy === p.key) { while (routeBusy === p.key) await sleep(100); return route.key === p.key ? route.res : null; }
    routeBusy = p.key;
    try { const res = await fetchRoute(p.pts, p.via); route = { key: p.key, res }; return res; } finally { routeBusy = ''; }
  }
  function legFor(p, res, o) {
    if (!res || route.key !== p.key) return null;
    const j = p.routed.indexOf(o);
    return j >= 0 ? res.legs[j] : null;
  }

  // ---------- Kärnten (nur dieses Gebiet wird auf der Karte gezeigt) ----------
  const KAERNTEN = Array.isArray(window.TRANSOIL_KAERNTEN) ? window.TRANSOIL_KAERNTEN : [];
  function drawMask(target, opt) {
    if (!KAERNTEN.length) return;
    const world = [[85, -180], [85, 180], [-85, 180], [-85, -180]];
    L.polygon([world, ...KAERNTEN], { pane: 'dpMask', stroke: false, fillColor: MASK, fillOpacity: 1, interactive: false, smoothFactor: 0.5 }).addTo(target);
    L.polygon(KAERNTEN, { pane: 'dpMask', color: '#000', weight: opt.print ? 1 : 1.4, opacity: .55, fill: false, interactive: false, smoothFactor: 0.5 }).addTo(target);
  }
  function maskPane(m) { if (!m.getPane('dpMask')) { const pn = m.createPane('dpMask'); pn.style.zIndex = 350; pn.style.pointerEvents = 'none'; } }

  // ---------- Karte ----------
  function drawRoute(group, p, res, opt) {
    group.clearLayers();
    if (res && route.key === p.key) {
      if (res.road) {
        L.polyline(res.line, { color: '#000', weight: opt.print ? 4 : 5, opacity: .85, interactive: false }).addTo(group);
        L.polyline(res.line, { color: '#F7F635', weight: opt.print ? 2 : 2.5, opacity: 1, interactive: false }).addTo(group);
      } else {
        L.polyline(res.line, { color: '#000', weight: 2, opacity: .8, dashArray: '6 7', interactive: false }).addTo(group);
      }
    }
    L.marker([LAGER.lat, LAGER.lon], { icon: L.divIcon({ className: 'dp-mk home', html: '<span>L</span>', iconSize: [34, 34], iconAnchor: [17, 17] }), keyboard: false, zIndexOffset: 1000 })
      .bindTooltip(LAGER.name + ' · Start und Ziel', { direction: 'top', offset: [0, -14] }).addTo(group);
    drawStops(group, p, opt);
  }
  // Stationen, die auf der Karte übereinander lägen (gleiche oder sehr nahe Adresse),
  // werden zu einem Punkt mit allen Nummern zusammengefasst („2 · 6“), damit keine verdeckt ist.
  const NEAR_PX = 20;
  function stopGroups(m, p) {
    const z = m.getZoom(), out = [];
    p.stops.forEach((o, i) => {
      const g = geoOf(o); if (!g) return;
      const px = m.project([g.lat, g.lon], z);
      const hit = out.find((c) => c.px.distanceTo(px) < NEAR_PX);
      if (hit) hit.items.push({ o, i, g }); else out.push({ px, items: [{ o, i, g }] });
    });
    return out;
  }
  function drawStops(group, p, opt) {
    const m = opt.map; if (!m) return;
    stopGroups(m, p).forEach((c) => {
      const first = c.items[0], one = c.items.length === 1;
      const label = c.items.map((x) => x.i + 1).join(' · ');
      const w = one ? 30 : Math.max(30, 14 + label.length * 7.2);
      const cls = c.items.every((x) => delivered(x.o)) ? 'done' : '';
      const ic = L.divIcon({ className: 'dp-mk' + (one ? '' : ' multi') + (cls ? ' ' + cls : ''), html: '<span style="width:' + Math.round(w) + 'px">' + esc(label) + '</span>', iconSize: [Math.round(w), 30], iconAnchor: [Math.round(w / 2), 15] });
      const tip = c.items.map((x) => esc((x.i + 1) + '. ' + x.o.ref) + (hasPlace(x.o) ? ' · ' + esc(x.o.place) : '')).join('<br>');
      const mk = L.marker([first.g.lat, first.g.lon], { icon: ic, draggable: !opt.print && one, keyboard: false, zIndexOffset: 2000 - first.i })
        .bindTooltip(tip, { direction: 'top', offset: [0, -14] });
      if (!opt.print && one) mk.on('dragend', () => { const ll = mk.getLatLng(); setGeo(first.o, ll.lat, ll.lng); });
      mk.addTo(group);
    });
  }
  function fit(map, p, pad) {
    const pts = p.pts.length ? p.pts : [LAGER];
    if (pts.length < 2) { if (KAERNTEN.length) map.fitBounds(L.latLngBounds(KAERNTEN.flat()), { padding: [pad, pad] }); else map.setView([LAGER.lat, LAGER.lon], 9); return; }
    map.fitBounds(L.latLngBounds(pts.map((x) => [x.lat, x.lon])), { padding: [pad, pad], maxZoom: 15 });
  }

  let map = null, group = null, fitKey = '', placing = null, lastDraw = null;
  function ensureMap() {
    if (map) return map;
    const weich = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    map = L.map('dpMap', { zoomControl: true, attributionControl: true, zoomSnap: 0.25, zoomAnimation: weich, fadeAnimation: weich, markerZoomAnimation: weich, inertia: weich });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTR }).addTo(map);
    maskPane(map);
    drawMask(L.layerGroup().addTo(map), { print: false });
    group = L.layerGroup().addTo(map);
    map.setView([LAGER.lat, LAGER.lon], 11);
    // beim Zoomen neu zusammenfassen: nahe Stationen trennen sich beim Hineinzoomen
    map.on('zoomend', () => { if (lastDraw) drawRoute(group, lastDraw.p, lastDraw.res, { print: false, map }); });
    map.on('click', (e) => {
      if (!placing) return;
      const o = data.orders.find((x) => x.id === placing);
      setPlacing(null);
      if (o) setGeo(o, e.latlng.lat, e.latlng.lng);
    });
    return map;
  }
  function setPlacing(id) {
    placing = id;
    $('dpMap').classList.toggle('placing', !!id);
    const o = id && data.orders.find((x) => x.id === id);
    $('dpPlaceHint').hidden = !o;
    if (o) $('dpPlaceHint').innerHTML = 'Klicke auf der Karte auf den Lieferort von <b>' + esc(o.ref) + '</b>. <button type="button" class="btn light mini" data-dp-cancel>Abbrechen</button>';
  }

  // ---------- Anzeige ----------
  let sel = null, queued = false;
  const active = () => $('dispo').classList.contains('active');
  function schedule() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; render(); }); }

  function pickDay(days) {
    if (sel && days.includes(sel)) return sel;
    const t = todayIso();
    const open = days.filter((d) => d >= t && data.orders.some((o) => o.day === d && !delivered(o)));
    return open[0] || days.filter((d) => d >= t)[0] || days[days.length - 1] || null;
  }

  function geoLine(o) {
    const k = geoKey(o), g = geoOf(o);
    if (placing === o.id) return '<span class="dp-hint">Ort auf der Karte anklicken …</span>';
    if (g) return '<span class="dp-ok">' + (g.manual ? 'Position von Hand gesetzt' : (g.picked ? 'Ausgewählt: ' : 'Gefunden: ') + esc(g.label || (g.lat.toFixed(5) + ', ' + g.lon.toFixed(5)))) + '</span>'
      + (hasPlace(o) && g.manual ? ' <button type="button" class="dp-link" data-dp-research="' + o.id + '">Adresse neu suchen</button>' : '');
    if (!hasPlace(o)) return '<span class="dp-warn">Kein Lieferort eingetragen – nicht in der Route.</span> <button type="button" class="dp-link" data-dp-set="' + o.id + '">Auf Karte setzen</button>';
    if (pending.has(k)) return '<span class="dp-hint">Adresse wird gesucht …</span>';
    if (failed.get(k) === 'net') return '<span class="dp-warn">Adresssuche nicht erreichbar (Internet?) – nicht in der Route.</span> <button type="button" class="dp-link" data-dp-research="' + o.id + '">Nochmal suchen</button> <button type="button" class="dp-link" data-dp-set="' + o.id + '">Auf Karte setzen</button>';
    if (failed.get(k) === 'miss') return '<span class="dp-warn">Adresse nicht gefunden – nicht in der Route.</span> <button type="button" class="dp-link" data-dp-set="' + o.id + '">Auf Karte setzen</button>';
    return '<span class="dp-hint">Adresse wird gesucht …</span>';
  }

  function render() {
    if (!active()) return;
    const days = daysWithOrders();
    sel = pickDay(days);
    const selEl = $('dpDay');
    const opts = days.map((d) => {
      const os = data.orders.filter((o) => o.day === d);
      return '<option value="' + d + '">' + esc(dayShort(d)) + ' · ' + os.length + (os.length === 1 ? ' Bestellung' : ' Bestellungen') + ' · ' + lit(os.reduce((a, o) => a + o.qty, 0)) + '</option>';
    }).join('');
    if (selEl.dataset.opts !== opts) { selEl.innerHTML = opts || '<option value="">Keine Liefertage mit Bestellungen</option>'; selEl.dataset.opts = opts; }
    selEl.value = sel || '';
    selEl.disabled = !days.length;
    $('dpEmpty').hidden = !!days.length;
    $('dpBody').hidden = !days.length;
    $('dpPrint').disabled = !sel;
    if (!sel) { $('dpCards').innerHTML = ''; $('dpList').innerHTML = ''; return; }

    const p = plan(sel);
    p.stops.forEach(requestGeo);
    const res = route.key === p.key ? route.res : null;
    const total = p.stops.reduce((a, o) => a + o.qty, 0);
    const missing = p.stops.length - p.routed.length;
    // Solange Adressen oder Route online geladen werden: graue Platzhalter (effekte.js), danach blendet der Wert ein
    const laedt = !res && (!!p.key || p.stops.some((o) => pending.has(geoKey(o))));
    const sk = (ch) => '<span class="to-sk" style="width:' + ch + 'ch" role="img" aria-label="wird geladen">…</span>';
    const da = (html) => (warLeer && res ? '<span class="to-da">' + html + '</span>' : html);

    // Kennzahlen
    const card = (label, value, small, hi) => '<div class="card' + (hi ? ' highlight' : '') + '"><div class="label">' + label + '</div><div class="value">' + value + '</div><div class="small">' + small + '</div></div>';
    $('dpCards').innerHTML = card('Stopps', String(p.stops.length), missing ? missing + ' ohne Kartenpunkt' : 'alle auf der Karte', false)
      + card('Liter gesamt', lit(total), 'aus dem Lager', true)
      + card('Strecke', res ? da(km(res.d)) : (laedt ? sk(5) : '—'), res ? (res.road ? 'Lager → alle Stopps → Lager' : 'Luftlinie, Route nicht erreichbar') : 'Lager → alle Stopps → Lager', false)
      + card('Fahrzeit', res && res.t != null ? da('ca. ' + dur(res.t)) : (laedt ? sk(6) : '—'), 'reine Fahrzeit, ohne Abladen', false);

    // Liste
    const leg = (l) => (l ? km(l.d) + (l.t != null ? ' · ' + dur(l.t) : '') : '');
    const back = res && route.key === p.key ? res.legs[res.legs.length - 1] : null;
    let html = '<li class="dp-stop dp-fixed"><span></span><span class="dp-pin dp-home">L</span><div class="dp-main"><b>' + LAGER.name + '</b><div class="small">Abfahrt · Start der Tour</div></div></li>';
    p.stops.forEach((o, i) => {
      const done = delivered(o);
      html += '<li class="dp-stop' + (done ? ' dp-done' : '') + '" draggable="true" data-id="' + o.id + '">'
        + '<span class="dp-grip" title="Ziehen zum Verschieben" aria-hidden="true">⋮⋮</span>'
        + '<span class="dp-pin">' + (i + 1) + '</span>'
        + '<div class="dp-main"><div class="dp-name"><b>' + esc(o.ref) + '</b>' + (o.custNo ? ' <span class="small">Kd.-Nr. ' + esc(o.custNo) + '</span>' : '') + (done ? ' <span class="tag sale">Ausgeliefert</span>' : '') + '</div>'
        + '<div class="dp-place">' + (hasPlace(o) ? esc(o.place) : '<span class="small">kein Lieferort</span>') + '</div>'
        + (o.note ? '<div class="dp-note">' + esc(o.note) + '</div>' : '')
        + '<div class="dp-geo small">' + geoLine(o) + '</div></div>'
        + '<div class="dp-leg" title="Anfahrt vom vorherigen Stopp">' + (laedt ? sk(9) : da(esc(leg(legFor(p, res, o))))) + '</div>'
        + '<div class="dp-qty">' + lit(o.qty) + '</div>'
        + '<div class="dp-tools"><button type="button" class="btn light mini" data-dp-up="' + o.id + '" aria-label="Nach oben"' + (i === 0 ? ' disabled' : '') + '>▲</button>'
        + '<button type="button" class="btn light mini" data-dp-down="' + o.id + '" aria-label="Nach unten"' + (i === p.stops.length - 1 ? ' disabled' : '') + '>▼</button></div></li>';
    });
    html += '<li class="dp-stop dp-fixed"><span></span><span class="dp-pin dp-home">L</span><div class="dp-main"><b>' + LAGER.name + '</b><div class="small">Rückkehr · Ende der Tour</div></div><div class="dp-leg">' + (laedt ? sk(9) : da(esc(leg(back)))) + '</div></li>';
    $('dpList').innerHTML = html;
    warLeer = laedt;

    // Karte
    ensureMap();
    const fk = sel + '|' + p.key.replace(/\|(mit|ohne)$/, '');
    if (fk !== fitKey) { fitKey = fk; fit(map, p, 40); }
    lastDraw = { p, res };
    drawRoute(group, p, res, { print: false, map });
    $('dpRouteInfo').textContent = 'Karte: Kärnten · ' + (!p.key ? 'Noch keine Stopps auf der Karte'
      : !res ? 'Route wird berechnet …'
      : res.road ? 'Straßenroute in der eingestellten Reihenfolge' : 'Route nicht erreichbar – Luftlinie (gestrichelt)');
    $('dpVia').innerHTML = viaButtons(p, res);
    $('dpGmaps').innerHTML = gmapsLinks(p);
    $('dpMsg').textContent = missing ? missing + (missing === 1 ? ' Bestellung hat' : ' Bestellungen haben') + ' noch keinen Kartenpunkt und ' + (missing === 1 ? 'ist' : 'sind') + ' nicht in der Route.' : '';

    // Route erst berechnen, wenn alle Adressen dieses Tages gesucht sind (spart Anfragen)
    const searching = p.stops.some((o) => pending.has(geoKey(o)));
    if (p.key && !res && !searching && routeBusy !== p.key) ensureRoute(p).then(schedule, schedule);
    // die andere Routenart im Hintergrund mitrechnen, damit beide Knöpfe km und Fahrzeit zeigen
    const other = p.via === 'mit' ? 'ohne' : 'mit', ok = ptsKey(p.pts) + '|' + other;
    if (p.key && res && !routeCache.has(ok) && !otherBusy.has(ok) && !otherFailed.has(ok)) {
      otherBusy.add(ok);
      fetchRoute(p.pts, other).then((r) => { if (!r.road) otherFailed.add(ok); }, () => otherFailed.add(ok)).finally(() => { otherBusy.delete(ok); schedule(); });
    }
  }
  let warLeer = false; // zuletzt standen Platzhalter da
  const otherBusy = new Set(), otherFailed = new Set();
  function viaButtons(p, res) {
    const info = (v) => {
      if (!p.key) return '';
      const k = ptsKey(p.pts) + '|' + v, r = v === p.via ? res : routeCache.get(k);
      if (!r) return v !== p.via && otherFailed.has(k) ? 'nicht erreichbar' : '…';
      if (!r.road) return 'nicht erreichbar';
      return km(r.d) + ' · ' + dur(r.t);
    };
    return Object.keys(VIA).map((v) => '<button type="button" class="dp-viab' + (v === p.via ? ' on' : '') + '" data-dp-via="' + v + '" aria-pressed="' + (v === p.via) + '"><b>' + VIA[v] + '</b><span>' + (info(v) === '…' ? '<i class="to-sk" style="width:14ch">…</i>' : esc(info(v))) + '</span></button>').join('');
  }

  // Ein Knopf für die ganze Tour. Google Maps nimmt pro Route höchstens 10 Punkte:
  // passt die Tour mit Rückfahrt nicht hinein, entfällt zuerst die Rückfahrt zum Lager;
  // ist sie dann noch zu lang, öffnet derselbe Klick die Fortsetzung in einem weiteren Fenster.
  function gmapsUrls(p) {
    if (!p.key) return [];
    let pts = p.pts.map((x) => x.lat.toFixed(6) + ',' + x.lon.toFixed(6));
    if (pts.length > GMAPS_MAX && pts.length - 1 <= GMAPS_MAX) pts = pts.slice(0, -1);
    const parts = [];
    for (let i = 0; i < pts.length - 1; i += GMAPS_MAX - 1) parts.push(pts.slice(i, i + GMAPS_MAX));
    return parts.map((seg) => {
      const q = new URLSearchParams({ api: '1', origin: seg[0], destination: seg[seg.length - 1], travelmode: 'driving' });
      if (seg.length > 2) q.set('waypoints', seg.slice(1, -1).join('|'));
      return 'https://www.google.com/maps/dir/?' + q.toString();
    });
  }
  function gmapsLinks(p) {
    const urls = gmapsUrls(p);
    if (!urls.length) return '';
    return '<a class="btn light" id="dpGmapsBtn" target="_blank" rel="noopener noreferrer" href="' + esc(urls[0]) + '">In Google Maps öffnen</a>' +
      (urls.length > 1 ? '<span class="small dp-gnote">Google Maps erlaubt nur 10 Punkte – die Fahrt öffnet sich in ' + urls.length + ' Fenstern.</span>' : '');
  }
  $('dpGmaps').addEventListener('click', (e) => {
    if (!e.target.closest('#dpGmapsBtn') || !sel) return;
    const urls = gmapsUrls(plan(sel));
    if (urls.length < 2) return; // ein Fenster: normaler Link
    e.preventDefault();
    urls.forEach((u) => window.open(u, '_blank', 'noopener'));
  });

  // ---------- Bedienung ----------
  function move(id, delta) {
    const ids = ordered(sel).map((o) => o.id), i = ids.indexOf(id), j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setOrder(sel, ids); schedule();
  }
  $('dpVia').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dp-via]'); if (!b || !sel) return;
    if (viaOf(sel) === b.dataset.dpVia) return;
    setVia(sel, b.dataset.dpVia); schedule();
  });
  $('dpDay').addEventListener('change', (e) => { sel = e.target.value || null; setPlacing(null); schedule(); });
  $('dispo').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const ds = b.dataset, find = (v) => data.orders.find((o) => o.id === Number(v));
    if (ds.dpUp) move(Number(ds.dpUp), -1);
    else if (ds.dpDown) move(Number(ds.dpDown), 1);
    else if (ds.dpSet) { setPlacing(Number(ds.dpSet)); schedule(); $('dpMap').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    else if (ds.dpResearch) { const o = find(ds.dpResearch); if (o) researchGeo(o); }
    else if (ds.dpCancel !== undefined) { setPlacing(null); schedule(); }
  });
  // Ziehen und Ablegen
  let dragId = null;
  const list = $('dpList');
  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest && e.target.closest('li[data-id]'); if (!li) return;
    dragId = Number(li.dataset.id); li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', String(dragId)); } catch (err) {}
  });
  list.addEventListener('dragover', (e) => {
    if (dragId === null) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const li = e.target.closest('li[data-id]');
    list.querySelectorAll('.over-top,.over-bottom').forEach((x) => x.classList.remove('over-top', 'over-bottom'));
    if (!li || Number(li.dataset.id) === dragId) return;
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY < r.top + r.height / 2 ? 'over-top' : 'over-bottom');
  });
  list.addEventListener('drop', (e) => {
    if (dragId === null) return;
    e.preventDefault();
    const li = e.target.closest('li[data-id]');
    const ids = ordered(sel).map((o) => o.id).filter((id) => id !== dragId);
    if (li && Number(li.dataset.id) !== dragId) {
      const r = li.getBoundingClientRect(), at = ids.indexOf(Number(li.dataset.id));
      ids.splice(e.clientY < r.top + r.height / 2 ? at : at + 1, 0, dragId);
    } else if (li) return;
    else ids.splice(e.clientY < list.getBoundingClientRect().top + 60 ? 0 : ids.length, 0, dragId);
    setOrder(sel, ids); schedule();
  });
  list.addEventListener('dragend', () => { dragId = null; list.querySelectorAll('.dragging,.over-top,.over-bottom').forEach((x) => x.classList.remove('dragging', 'over-top', 'over-bottom')); });

  function onShow() {
    syncStyle();
    requestAnimationFrame(() => {
      render();
      if (map) { map.invalidateSize(); setTimeout(() => map && map.invalidateSize(), 900); }
    });
  }
  document.querySelectorAll('nav button[data-page="dispo"],[data-goto="dispo"]').forEach((b) => b.addEventListener('click', onShow));
  if (active()) onShow();

  // ---------- Druckstil (gleiche Wahl wie bei Vorbestellungen und Liefernotiz) ----------
  const STYLE_KEY = 'transoil-druckstil';
  function druckstil() { try { return localStorage.getItem(STYLE_KEY) === 'anduril' ? 'anduril' : 'standard'; } catch (e) { return 'standard'; } }
  function syncStyle() { const el = $('dpPrintStyle'); if (el) el.value = druckstil(); }
  if ($('dpPrintStyle')) {
    syncStyle();
    $('dpPrintStyle').addEventListener('change', (e) => {
      try { localStorage.setItem(STYLE_KEY, e.target.value === 'anduril' ? 'anduril' : 'standard'); } catch (err) {}
      const other = $('printStyle'); if (other) other.value = druckstil();
      try { if (typeof warmPrintFonts === 'function') warmPrintFonts(); } catch (err) {}
    });
  }

  // ---------- Druck (A4: oben die Reihenfolge, unten die Route) ----------
  let printMap = null;
  function cleanupPrint() {
    document.body.classList.remove('dp-printing');
    if (printMap) { try { printMap.remove(); } catch (e) {} printMap = null; }
    const box = $('printDispo'); box.innerHTML = ''; box.style.cssText = '';
  }
  window.addEventListener('afterprint', () => { if (document.body.classList.contains('dp-printing')) setTimeout(cleanupPrint, 0); });

  async function printDispo() {
    if (!sel) return;
    cleanupPrint();
    const btn = $('dpPrint'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Druck wird vorbereitet …';
    try {
      const p = plan(sel);
      const res = p.key ? await ensureRoute(p) : null;
      const now = new Date(), total = p.stops.reduce((a, o) => a + o.qty, 0);
      const leg = (l) => (l ? km(l.d) + (l.t != null ? '<span>' + dur(l.t) + '</span>' : '') : '—');
      const back = res ? res.legs[res.legs.length - 1] : null;
      const missing = p.stops.length - p.routed.length;
      let rows = '<tr class="dp-lager"><td><i class="dp-sq">L</i></td><td colspan="3"><b>' + LAGER.name + '</b> · Abfahrt</td><td></td><td class="r">—</td></tr>';
      p.stops.forEach((o, i) => {
        const g = geoOf(o);
        rows += '<tr><td><i>' + (i + 1) + '</i></td><td><b>' + esc(o.ref) + '</b>' + (o.custNo ? '<div class="dp-sub">Kd.-Nr. ' + esc(o.custNo) + '</div>' : '') + '</td>'
          + '<td>' + (hasPlace(o) ? esc(o.place) : '—') + (g ? '' : '<div class="dp-sub dp-miss">nicht in der Karte</div>') + '</td>'
          + '<td class="r q">' + lit(o.qty) + '</td><td class="dp-notecell">' + esc(o.note || '') + '</td><td class="r dp-legcell">' + (g ? leg(legFor(p, res, o)) : '—') + '</td></tr>';
      });
      rows += '<tr class="dp-lager"><td><i class="dp-sq">L</i></td><td colspan="3"><b>' + LAGER.name + '</b> · Rückkehr</td><td></td><td class="r dp-legcell">' + (back ? leg(back) : '—') + '</td></tr>';
      const anduril = druckstil() === 'anduril';
      if (anduril && document.fonts) { try { await Promise.race([Promise.all(['500 10px "TO Grotesk"', '600 10px "TO Grotesk"', '500 10px "TO Mono"'].map((f) => document.fonts.load(f))), sleep(2500)]); } catch (e) {} }
      const two = (n) => String(n).padStart(2, '0');
      const meta = (k, v, cls) => '<div><i>' + k + '</i><b' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</b></div>';
      const headAn = '<div class="meta m">'
        + meta('Liefertag', esc(dayShort(sel)), 'y') + meta('Stopps', two(p.stops.length)) + meta('Gesamt', lit(total))
        + meta('Strecke', res ? km(res.d) + (res.road ? '' : '*') : '—') + meta('Route', VIA[p.via]) + meta('Fahrzeit ca.', res && res.t != null ? dur(res.t) : '—') + '</div>';
      const spec = (n, k, v, cls) => '<div' + (cls ? ' class="' + cls + '"' : '') + '><span class="dp-k">[' + n + '] ' + k + '</span><b>' + v + '</b></div>';
      const compact = p.stops.length > 8;
      const html = '<div class="to-blatt dp-sheet' + (compact ? ' dp-compact' : '') + (anduril ? ' an' : '') + '">'
        + TransoilDruck.ecke() + TransoilDruck.kopf('Tourenplan Heizöl', dayLong(sel)) + '<div class="to-inhalt">'
        + (anduril ? headAn : '<div class="dp-specs">' + spec('01', 'Stopps', String(p.stops.length), 'y') + spec('02', 'Liter gesamt', lit(total))
        + spec('03', 'Strecke', res ? km(res.d) + (res.road ? '' : '*') : '—') + spec('04', 'Fahrzeit ca.', res && res.t != null ? dur(res.t) : '—')
        + spec('05', 'Route', VIA[p.via]) + '</div>')
        + '<div class="dp-tw"><table><colgroup><col style="width:7%"><col style="width:24%"><col style="width:27%"><col style="width:11%"><col><col style="width:12%"></colgroup>'
        + '<thead><tr><th>Nr.</th><th>Kunde</th><th>Lieferort</th><th class="r">Liter</th><th>Notiz</th><th class="r">Anfahrt</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        + '<div class="dp-mapwrap"><div class="dp-k dp-maplabel">[Route] Reihenfolge wie oben · ' + VIA[p.via] + ' · Start und Ziel ' + LAGER.name + (missing ? ' · ' + missing + ' Stopp' + (missing === 1 ? '' : 's') + ' ohne Kartenpunkt' : '') + '</div><div id="dpPrintMap"></div></div></div>'
        + TransoilDruck.fuss('Stand ' + now.toLocaleDateString('de-AT') + ' ' + now.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }),
          (res && !res.road ? '* Luftlinie, Straßenroute war nicht erreichbar · ' : 'Fahrzeit geschätzt, ohne Abladen · ') + 'Karte: basemap.at · Grenze: Statistik Austria · Adressen und Route: © OpenStreetMap-Mitwirkende') + '</div>';
      const box = $('printDispo');
      box.innerHTML = html;
      box.style.cssText = 'display:block;position:absolute;left:-10000px;top:0';
      // Liste bei vielen Stopps verkleinern, damit die Karte hoch genug bleibt (ca. 95 mm, bei vielen Stopps 75 mm)
      const mm = 96 / 25.4, sheet = box.firstChild, tw = sheet.querySelector('.dp-tw'), mapEl = $('dpPrintMap');
      const minMap = (compact ? 75 : 95) * mm;
      let z = 1;
      for (let i = 0; i < 5; i++) {
        tw.style.zoom = z < 1 ? String(z) : '';
        const h = mapEl.getBoundingClientRect().height;
        if (h >= minMap - 1) break;
        const th = tw.getBoundingClientRect().height;
        z = Math.max(0.5, z * (th - (minMap - h)) / th);
      }
      printMap = L.map(mapEl, { trackResize: false, zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, zoomSnap: 0.25, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false, inertia: false });
      const tl = L.tileLayer(TILES_PRINT, { maxZoom: 19 });
      const loaded = new Promise((r) => { tl.once('load', r); setTimeout(r, 9000); });
      tl.addTo(printMap);
      maskPane(printMap);
      drawMask(L.layerGroup().addTo(printMap), { print: true });
      const g = L.layerGroup().addTo(printMap);
      fit(printMap, p, 28);
      drawRoute(g, p, res, { print: true, map: printMap });
      await loaded;
      await sleep(150);
      box.style.cssText = '';
      document.body.classList.add('dp-printing');
      window.print();
    } catch (err) {
      cleanupPrint();
      $('dpMsg').textContent = 'Drucken hat nicht geklappt: ' + (err && err.message ? err.message : err);
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  }
  $('dpPrint').addEventListener('click', printDispo);

  // für Tests
  window.transoilDispo = { render, ordered: (d) => ordered(d || sel).map((o) => o.id), day: () => sel, via: () => viaOf(sel), placePicked: (k) => { failed.delete(k); schedule(); } };
})();
