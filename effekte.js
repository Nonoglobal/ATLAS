// Kleine Rückmeldungen für alle Seiten, überall gleich:
//  - toMeldung(text, { art, unter, dauer, knopf })  kleine Meldung unten rechts. art: 'ok' (Haken), 'info', 'fehler';
//    unter: zweite Zeile; dauer: ms; knopf: { text, klick }
//  - toHaken(knopf)                          kurzer Haken im Knopf, wenn etwas gespeichert wurde
//  - toWackeln(felder, { fokus })            Feld wackelt kurz und bekommt einen roten Rand, bis etwas geändert wird
//  - Klasse „to-sk“                          grauer Platzhalter, solange Online-Daten laden; „to-da“ blendet den Wert ein
// Bei „Bewegungen reduzieren“ in Windows erscheint alles ohne Bewegung.
(function () {
  'use strict';
  var mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var HAKEN = '<svg class="to-ck" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" pathLength="1"/></svg>';
  var ZEICHEN = {
    ok: HAKEN,
    info: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 7.2v4.3M8 4.4v.1"/></svg>',
    fehler: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.8v5M8 11.8v.1"/></svg>'
  };

  var css = ''
    + '#to-meldungen{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom));z-index:2147483500;display:flex;flex-direction:column;align-items:flex-end;gap:10px;width:min(360px,calc(100vw - 24px));pointer-events:none}'
    + '@media(max-width:600px){#to-meldungen{right:12px}}'
    + '.to-meldung{pointer-events:auto;box-sizing:border-box;max-width:100%;display:flex;align-items:flex-start;gap:12px;padding:12px 16px 12px 12px;background:#0e0e0e;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.28);font:500 13.5px/1.4 "Segoe UI",system-ui,sans-serif;text-align:left;cursor:default;opacity:0;transform:translateY(12px);transition:opacity .28s ease,transform .36s cubic-bezier(.2,.8,.2,1)}'
    + '.to-meldung.on{opacity:1;transform:none}'
    + '.to-meldung .z{flex:0 0 auto;width:26px;height:26px;border-radius:50%;background:#F7F635;color:#000;display:flex;align-items:center;justify-content:center}'
    + '.to-meldung.fehler .z{background:#b3261e;color:#fff}'
    + '.to-meldung .z svg{width:16px;height:16px}'
    + '.to-meldung svg path,.to-haken svg path{fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}'
    + '.to-meldung .t{min-width:0;padding-top:3px;overflow-wrap:anywhere}'
    + '.to-meldung b{display:block;font-weight:800;font-size:14.5px;line-height:1.35}'
    + '.to-meldung .u{color:rgba(255,255,255,.74)}'
    + '.to-meldung button{all:unset;box-sizing:border-box;margin-top:8px;padding:6px 12px;border-radius:9px;background:#F7F635;color:#000;font-weight:800;font-size:12.5px;cursor:pointer}'
    + '.to-meldung button:hover{background:#fff}.to-meldung button:focus-visible{outline:2px solid #fff;outline-offset:2px}'
    // Haken wird einmal gezeichnet
    + '.to-ck path{stroke-dasharray:1;stroke-dashoffset:0}'
    + '.to-mal .to-ck path{animation:toMalen .38s ease-out .14s both}'
    + '@keyframes toMalen{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}'
    // Haken im Knopf: liegt über der Beschriftung, der Knopf bleibt gleich groß
    + '.to-hat-haken{position:relative}'
    + '.to-haken{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:inherit;background:inherit;color:inherit;pointer-events:none;opacity:0;transition:opacity .2s ease}'
    + '.to-haken.on{opacity:1}'
    + '.to-haken svg{width:22px;height:22px}'
    // Fehlende Angabe
    + '.to-fehlt{border-color:#b3261e!important;box-shadow:0 0 0 3px rgba(179,38,30,.14)!important}'
    // Platzhalter
    + '.to-sk{display:inline-block;max-width:100%;height:.78em;line-height:.78em;overflow:hidden;color:transparent;border-radius:6px;background:#e3e5eb;vertical-align:-.04em;animation:toPuls 1.6s ease-in-out infinite}'
    + '@keyframes toPuls{50%{opacity:.5}}'
    + '.to-da{animation:toDa .45s ease both}'
    + '@keyframes toDa{from{opacity:0}to{opacity:1}}'
    + '@media (prefers-reduced-motion:reduce){.to-meldung,.to-haken,.to-ck path,.to-sk,.to-da{animation:none!important;transition:none!important}}'
    + '@media print{#to-meldungen,.to-haken{display:none!important}}';
  var st = document.createElement('style'); st.id = 'to-effekte'; st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  // ---------- Meldung unten rechts ----------
  var box = null, MAX = 3;
  function behaelter() {
    if (box && box.isConnected) return box;
    box = document.createElement('div'); box.id = 'to-meldungen';
    box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    return box;
  }
  function weg(m) {
    if (m.dataset.weg) return;
    m.dataset.weg = '1'; clearInterval(m._t); m.classList.remove('on');
    setTimeout(function () { m.remove(); }, mq.matches ? 0 : 300);
  }
  window.toMeldung = function (text, o) {
    text = String(text === undefined || text === null ? '' : text).trim();
    if (!text || !document.body) return null;
    o = o || {};
    var art = ZEICHEN[o.art] ? o.art : 'ok', b = behaelter();
    // Dieselbe Meldung steht nie doppelt da
    [].forEach.call(b.children, function (x) { if (x._text === text) weg(x); });
    var da = [].filter.call(b.children, function (x) { return !x.dataset.weg; });
    while (da.length >= MAX) weg(da.shift());
    var m = document.createElement('div'); m.className = 'to-meldung to-mal ' + art; m._text = text;
    m.innerHTML = '<span class="z">' + ZEICHEN[art] + '</span><div class="t"><b></b></div>';
    m.querySelector('b').textContent = text;
    if (o.unter) { var u = document.createElement('div'); u.className = 'u'; u.textContent = String(o.unter); m.querySelector('.t').appendChild(u); }
    if (o.knopf && typeof o.knopf.klick === 'function') {
      var k = document.createElement('button'); k.type = 'button'; k.textContent = String(o.knopf.text || 'Öffnen');
      k.addEventListener('click', function () { o.knopf.klick(); });
      m.querySelector('.t').appendChild(k);
    }
    b.appendChild(m);
    void m.offsetWidth; m.classList.add('on');
    // Längere Texte bleiben länger stehen. Die Zeit läuft nur, solange das Fenster vorne ist und weder Maus noch
    // Tastatur auf der Meldung sind. Ein Klick schließt sie.
    var rest = Number(o.dauer) > 0 ? Number(o.dauer) : Math.min(9000, (art === 'fehler' ? 6000 : 3600) + (o.unter ? String(o.unter).length * 35 : 0));
    m._t = setInterval(function () {
      if (!document.hasFocus() || m.matches(':hover') || m.contains(document.activeElement)) return;
      rest -= 200; if (rest <= 0) weg(m);
    }, 200);
    m.addEventListener('click', function () { weg(m); });
    return m;
  };

  // ---------- Haken im Knopf ----------
  window.toHaken = function (k) {
    if (!k) return;
    var alt = k.querySelector('.to-haken'); if (alt) alt.remove();
    var h = document.createElement('span'); h.className = 'to-haken to-mal'; h.setAttribute('aria-hidden', 'true'); h.innerHTML = HAKEN;
    k.classList.add('to-hat-haken'); k.appendChild(h);
    void h.offsetWidth; h.classList.add('on');
    setTimeout(function () {
      h.classList.remove('on');
      setTimeout(function () { h.remove(); if (!k.querySelector('.to-haken')) k.classList.remove('to-hat-haken'); }, 220);
    }, 1200);
  };

  // ---------- Fehlende Angabe ----------
  function ok(el) { el.classList.remove('to-fehlt'); el.removeAttribute('aria-invalid'); }
  window.toWackeln = function (felder, o) {
    var l = (felder && felder.nodeType ? [felder] : [].slice.call(felder || [])).filter(Boolean);
    l.forEach(function (el) {
      el.classList.add('to-fehlt'); el.setAttribute('aria-invalid', 'true');
      if (!mq.matches && el.animate) {
        el.animate([0, -5, 5, -3, 3, 0].map(function (x) { return { translate: x + 'px' }; }), { duration: 420, easing: 'ease-out' });
      }
    });
    if (l[0] && !(o && o.fokus === false)) l[0].focus();
  };
  // Pflichtfelder, die der Browser selbst prüft (er setzt dann auch den Cursor ins Feld)
  document.addEventListener('invalid', function (e) { window.toWackeln(e.target, { fokus: false }); }, true);
  ['input', 'change'].forEach(function (t) {
    document.addEventListener(t, function (e) { if (e.target.classList && e.target.classList.contains('to-fehlt')) ok(e.target); }, true);
  });
  // Jeder Knopfdruck prüft neu, alte Markierungen verschwinden vorher
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('button')) document.querySelectorAll('.to-fehlt').forEach(ok);
  }, true);
})();
