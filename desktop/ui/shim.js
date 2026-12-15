// Wird im Desktopprogramm vor jedem Seitenskript eingefügt:
// localStorage wird durch einen verschlüsselten Speicher des Programms ersetzt.
(function () {
  var b = window.transoilDesktop;
  if (!b || !b.storage) return;
  var data = Object.create(null);
  try { var init = b.storage.load(); if (init) Object.keys(init).forEach(function (k) { data[k] = String(init[k]); }); } catch (e) {}
  var has = function (k) { return Object.prototype.hasOwnProperty.call(data, k); };
  var store = {
    getItem: function (k) { k = String(k); return has(k) ? data[k] : null; },
    setItem: function (k, v) { k = String(k); v = String(v); data[k] = v; b.storage.set(k, v); },
    removeItem: function (k) { k = String(k); if (has(k)) { delete data[k]; b.storage.remove(k); } },
    clear: function () { data = Object.create(null); b.storage.clear(); },
    key: function (i) { var a = Object.keys(data); return i >= 0 && i < a.length ? a[i] : null; },
    get length() { return Object.keys(data).length; }
  };
  try { Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: function () { return store; } }); } catch (e) {}
  // Sicherheitshinweis auf dem Ladebildschirm: im Programm gilt "verschlüsselt auf diesem PC"
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('.sec').forEach(function (e) {
      var s = e.querySelector('span'); if (s) s.textContent = 'TransOil Desktop · verschlüsselt auf diesem PC';
      e.classList.add('ok'); var v = e.querySelector('svg'); if (v) v.style.display = '';
      e.title = 'Programm läuft lokal. Gespeicherte Daten liegen verschlüsselt (AES-256-GCM) auf diesem PC.';
    });
  });

  // ---------- Programmleiste: unsichtbar über der Seite ----------
  // Oben liegt ein schmaler, durchsichtiger Streifen zum Verschieben des Fensters. Rechts daneben
  // die Windows-Knöpfe (vom System) und davor unsere Symbole. Beim Scrollen wird der Streifen
  // zu einer leicht getönten, unscharfen Leiste.
  var BAR = 36;
  var isAblage = /\/ablage\.html$/.test(location.pathname);
  var calcKind = /\/dieselkalkulation\.html$/.test(location.pathname) ? 'diesel' : /\/heizoel\.html$/.test(location.pathname) ? 'heizoel' : '';
  var css = ''
    + '#to-bar{position:fixed;top:0;left:0;right:0;height:' + BAR + 'px;z-index:2147483600;pointer-events:none;'
    + '-webkit-app-region:drag;transition:background-color .25s ease,box-shadow .25s ease,backdrop-filter .25s ease}'
    + '#to-bar.scrolled{background:rgba(14,14,14,.62);-webkit-backdrop-filter:blur(16px) saturate(1.5);backdrop-filter:blur(16px) saturate(1.5);box-shadow:0 1px 0 rgba(255,255,255,.06)}'
    + '#to-bar .hole{position:absolute;left:0;top:0;bottom:0;width:150px;-webkit-app-region:no-drag}'
    + '#to-tools{position:absolute;top:0;height:' + BAR + 'px;right:calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, calc(100vw - 138px)) + 6px);'
    + 'display:flex;align-items:center;gap:2px;pointer-events:auto;-webkit-app-region:no-drag}'
    + '#to-tools button{all:unset;box-sizing:border-box;width:34px;height:28px;display:flex;align-items:center;justify-content:center;border-radius:7px;color:rgba(255,255,255,.82);cursor:default;transition:background-color .15s,color .15s}'
    + '#to-tools button:hover{background:rgba(255,255,255,.14);color:#fff}'
    + '#to-tools button:active{background:rgba(255,255,255,.22)}'
    + '#to-tools button:focus-visible{outline:2px solid #F7F635;outline-offset:-2px}'
    + '#to-tools button.lock:hover{color:#F7F635}'
    + '#to-tools button.update{position:relative}'
    + '#to-tools button.update i{display:none;position:absolute;top:4px;right:6px;width:8px;height:8px;border-radius:50%;background:#F7F635;box-shadow:0 0 0 2px rgba(0,0,0,.55)}'
    + '#to-tools button.update.has i{display:block}'
    + '#to-tools button.update.has{color:#F7F635}'
    + '#to-tools .sep{width:1px;height:16px;background:rgba(255,255,255,.18);margin:0 4px}'
    + '#to-tools svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}'
    + '#to-tip{position:fixed;top:' + (BAR + 4) + 'px;z-index:2147483601;pointer-events:none;background:rgba(20,20,20,.92);color:#fff;font:600 12px/1 "Segoe UI",system-ui,sans-serif;padding:7px 9px;border-radius:6px;opacity:0;transform:translateY(-3px);transition:opacity .12s,transform .12s;white-space:nowrap}'
    + '#to-tip.on{opacity:1;transform:none}'
    + '@media print{#to-bar,#to-tip{display:none!important}}'
    // Hinweise der Webseite, die im Programm nicht stimmen, ausblenden
    + '.nodata{display:none!important}'
    // Ablage: schwarzer Kopf wird um die Leiste höher, damit die Fensterknöpfe nichts verdecken
    + (isAblage ? '.top{padding-top:' + (BAR + 10) + 'px!important}' : '');
  try {
    var st = document.createElement('style'); st.id = 'to-style'; st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  var ICONS = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.8V20h13V9.8"/><path d="M10 20v-5.5h4V20"/>',
    ablage: '<rect x="2.5" y="5" width="11" height="13" rx="2"/><rect x="10.5" y="3" width="11" height="13" rx="2"/>',
    konto: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.3-3.6 4.2-5.5 7.5-5.5s6.2 1.9 7.5 5.5"/>',
    backup: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 16v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V16"/>',
    print: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
    update: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.5h-4.5"/><path d="M12 8v5l3 2"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>'
  };
  function build() {
    if (document.getElementById('to-bar') || !document.body) return;
    var bar = document.createElement('div'); bar.id = 'to-bar';
    var hole = document.createElement('div'); hole.className = 'hole'; bar.appendChild(hole);
    var tools = document.createElement('div'); tools.id = 'to-tools';
    var items = isAblage ? [] : (calcKind ? [['print', 'Rechnung drucken (A4)'], ['sep']] : []).concat([
      ['home', 'Startseite  (Strg+Umschalt+H)'],
      ['ablage', 'Ablage öffnen  (Strg+Umschalt+A)'],
      ['konto', 'Konto: Passwort und Windows Hello'],
      ['backup', 'Verschlüsselte Sicherung speichern'],
      ['update', 'Nach Updates suchen'],
      ['sep'],
      ['lock', 'Sperren  (Strg+L)']
    ]);
    var tip = document.createElement('div'); tip.id = 'to-tip';
    var tipTimer = null;
    var updBtn = null, updLabel = '';
    function showTip(btn, text, ms) {
      clearTimeout(tipTimer);
      tip.textContent = text; tip.classList.add('on');
      var r = btn.getBoundingClientRect();
      var w = tip.offsetWidth;
      tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
      if (ms) tipTimer = setTimeout(function () { tip.classList.remove('on'); }, ms);
    }
    items.forEach(function (it) {
      if (it[0] === 'sep') { var s = document.createElement('span'); s.className = 'sep'; tools.appendChild(s); return; }
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = it[0]; btn.setAttribute('aria-label', it[1]);
      btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[it[0]] + '</svg>' + (it[0] === 'update' ? '<i></i>' : '');
      if (it[0] === 'update') updBtn = btn;
      btn.addEventListener('click', function () {
        tip.classList.remove('on');
        if (it[0] === 'print') {
          var snap = window.cmpSnap;
          if (!snap) { showTip(btn, 'Zuerst „Berechnen“ drücken, dann drucken.', 2600); return; }
          b.invoice({ kind: calcKind, title: snap.title, inputs: snap.inputs, results: snap.results });
          return;
        }
        if (b.ui) b.ui.action(it[0]);
      });
      btn.addEventListener('mouseenter', function () { showTip(btn, btn === updBtn && updLabel ? updLabel : it[1]); });
      btn.addEventListener('mouseleave', function () { tip.classList.remove('on'); });
      tools.appendChild(btn);
    });
    bar.appendChild(tools);
    document.body.appendChild(bar);
    // Punkt am Update-Symbol, wenn eine neue Version bereitliegt
    function showUpdate(st) {
      if (!updBtn) return;
      var on = !!(st && st.available);
      updBtn.classList.toggle('has', on);
      updLabel = on ? 'Update auf Version ' + st.version + ' installieren' : '';
    }
    if (b.update) { try { showUpdate(b.update.state()); b.update.onState(showUpdate); } catch (e) {} }
    document.body.appendChild(tip);
    var upd = function () {
      var se = document.scrollingElement || document.documentElement;
      bar.classList.toggle('scrolled', !isAblage && se.scrollTop > 6);
    };
    window.addEventListener('scroll', upd, { passive: true });
    upd();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
