// Wird im Desktopprogramm vor jedem Seitenskript eingefügt:
// localStorage wird durch einen verschlüsselten Speicher des Programms ersetzt.
(function () {
  var b = window.transoilDesktop;
  if (!b || !b.storage) return;
  // Leichter Modus (lib/leistung.js): für die Skripte der Seite gilt „Bewegungen reduzieren“, die Stile hat main.js schon umgestellt
  var leicht = document.documentElement.hasAttribute('data-leicht');
  if (leicht && window.matchMedia) {
    var echt = window.matchMedia.bind(window), nichts = function () {};
    window.matchMedia = function (q) {
      if (!/prefers-reduced-motion/.test(q)) return echt(q);
      return { matches: !/no-preference/.test(q), media: String(q), onchange: null, addEventListener: nichts, removeEventListener: nichts, addListener: nichts, removeListener: nichts };
    };
  }
  var data = Object.create(null);
  try { var init = b.storage.load(); if (init) Object.keys(init).forEach(function (k) { data[k] = String(init[k]); }); } catch (e) {}
  var has = function (k) { return Object.prototype.hasOwnProperty.call(data, k); };
  // Lager-Daten können in mehreren Fenstern offen sein: hier immer den neuesten Stand lesen
  var LIVE = 'transoil-heizoel-v1';
  var store = {
    getItem: function (k) {
      k = String(k);
      if (k === LIVE) { var r = b.storage.get(k); if (r) { if (r.v === null) delete data[k]; else data[k] = r.v; } }
      return has(k) ? data[k] : null;
    },
    // Speichert nur, wenn noch „before“ gespeichert ist. false: ein anderes Fenster war schneller.
    swapItem: function (k, before, v) {
      var r = b.storage.swap(k, before, v);
      if (r === 'ok') { data[String(k)] = String(v); return true; }
      if (r === 'veraltet') return false;
      throw new Error('Speichern nicht möglich.');
    },
    setItem: function (k, v) { k = String(k); v = String(v); data[k] = v; b.storage.set(k, v); },
    removeItem: function (k) { k = String(k); if (has(k)) { delete data[k]; b.storage.remove(k); } },
    clear: function () { data = Object.create(null); b.storage.clear(); },
    key: function (i) { var a = Object.keys(data); return i >= 0 && i < a.length ? a[i] : null; },
    get length() { return Object.keys(data).length; }
  };
  try { Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: function () { return store; } }); } catch (e) {}
  // In einem anderen Fenster geänderte Werte übernehmen. Die Seite erfährt es wie im Browser über „storage“.
  try {
    if (b.storage.onChange) b.storage.onChange(function (k, v) {
      data[k] = v;
      if (k === 'transoil-druckstil') { var sel = document.getElementById('printStyle'); if (sel) sel.value = v; }
      window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v }));
    });
  } catch (e) {}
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
  var isStart = /\/(index\.html)?$/.test(location.pathname);
  var isLager = /\/heizoel-lager\.html$/.test(location.pathname);
  var isExtra = isLager && /[?&]fenster\b/.test(location.search); // herausgezogener Reiter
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
    // Kleines Hinweisfenster oben: neues Update verfügbar
    + '#to-upd{position:fixed;top:' + (BAR + 8) + 'px;left:50%;z-index:2147483601;width:min(440px,calc(100vw - 24px));box-sizing:border-box;'
    + 'display:flex;align-items:center;gap:12px;padding:12px 12px 12px 14px;background:#0e0e0e;color:#fff;border:1px solid rgba(255,255,255,.14);border-left:4px solid #F7F635;'
    + 'border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.35);font:500 13px/1.35 "Segoe UI",system-ui,sans-serif;'
    + 'opacity:0;transform:translate(-50%,-10px);transition:opacity .25s ease,transform .3s cubic-bezier(.2,.85,.25,1.1)}'
    + '#to-upd.on{opacity:1;transform:translate(-50%,0)}'
    + '#to-upd svg{flex:0 0 auto;width:22px;height:22px;fill:none;stroke:#F7F635;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}'
    + '#to-upd .t{flex:1 1 auto;min-width:0}#to-upd b{display:block;font-weight:800;font-size:14px}#to-upd span{color:rgba(255,255,255,.72)}'
    + '#to-upd button{all:unset;box-sizing:border-box;cursor:default;font-weight:800;font-size:12.5px;padding:8px 12px;border-radius:9px;white-space:nowrap}'
    + '#to-upd button.go{background:#F7F635;color:#000}#to-upd button.go:hover{background:#fff}'
    + '#to-upd button.x{color:rgba(255,255,255,.75)}#to-upd button.x:hover{background:rgba(255,255,255,.12);color:#fff}'
    + '#to-upd button:focus-visible{outline:2px solid #F7F635;outline-offset:2px}'
    + '@media print{#to-bar,#to-tip,#to-upd{display:none!important}}'
    // Hinweise der Webseite, die im Programm nicht stimmen, ausblenden
    + '.nodata{display:none!important}'
    // Ablage: schwarzer Kopf wird um die Leiste höher, damit die Fensterknöpfe nichts verdecken
    + (isExtra ? '.top .back{display:none!important}' : '')
    + (isLager ? 'nav button.to-zieh{opacity:.45;border-style:dashed}html.to-zieht,html.to-zieht *{cursor:grabbing!important;user-select:none!important}' : '')
    + (isAblage ? '.top{padding-top:' + (BAR + 10) + 'px!important}' : '')
    // Leichter Modus: auch in dieser Leiste und in effekte.js keine Bewegung, dazu nichts Unscharfes
    + (leicht ? '*,*::before,*::after{animation:none!important;transition:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}#to-bar.scrolled{background:rgba(14,14,14,.92)}.panel,.panel>.inner{filter:none!important}' : '');
  try {
    var st = document.createElement('style'); st.id = 'to-style'; st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  var ICONS = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.8V20h13V9.8"/><path d="M10 20v-5.5h4V20"/>',
    ablage: '<rect x="2.5" y="5" width="11" height="13" rx="2"/><rect x="10.5" y="3" width="11" height="13" rx="2"/>',
    konto: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.3-3.6 4.2-5.5 7.5-5.5s6.2 1.9 7.5 5.5"/>',
    sicherheit: '<path d="M12 3l7.5 2.8v5.4c0 4.6-3.1 8.2-7.5 9.8-4.4-1.6-7.5-5.2-7.5-9.8V5.8z"/><path d="m8.8 11.8 2.3 2.3 4.2-4.4"/>',
    liefernotiz: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
    update: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.5h-4.5"/><path d="M12 8v5l3 2"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>'
  };
  function build() {
    if (document.getElementById('to-bar') || !document.body) return;
    var bar = document.createElement('div'); bar.id = 'to-bar';
    var hole = document.createElement('div'); hole.className = 'hole'; bar.appendChild(hole);
    var tools = document.createElement('div'); tools.id = 'to-tools';
    var items = isAblage ? [] : (isLager ? [['liefernotiz', 'Liefernotiz drucken: Vorbestellungen eines Liefertags'], ['sep']] : []).concat([
      ['home', 'Startseite  (Strg+Umschalt+H)'],
      ['ablage', 'Ablage öffnen  (Strg+Umschalt+A)'],
      ['konto', 'Konto: Passwort und Windows Hello'],
      ['sicherheit', 'Sicherheit: Notfall- und Genehmigungspasswort'],
      ['update', 'Nach Updates suchen'],
      ['sep'],
      ['lock', 'Sperren  (Strg+L)']
    ]).filter(function (it) { return !(isExtra && it[0] === 'home'); });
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
    // Hinweisfenster „Update verfügbar“ (pro neuer Version, bis es weggeklickt wird). Geladen wird erst,
    // wenn im Update-Fenster „Jetzt aktualisieren“ bestätigt wird.
    function showNotice(v) {
      if (!v || isAblage || isExtra || document.getElementById('to-upd')) return;
      var n = document.createElement('div'); n.id = 'to-upd'; n.setAttribute('role', 'alert');
      n.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS.update + '</svg>'
        + '<div class="t"><b>Update verfügbar</b><span></span></div>'
        + '<button type="button" class="go">Ansehen</button><button type="button" class="x" aria-label="Später">Später</button>';
      n.querySelector('span').textContent = 'Version ' + v + ' steht bereit.';
      // bleibt auf jeder Seite stehen, bis „Ansehen“ oder „Später“ gedrückt wird
      var close = function () { try { b.update.noticeSeen(v); } catch (e) {} n.classList.remove('on'); setTimeout(function () { n.remove(); }, 300); };
      n.querySelector('.go').addEventListener('click', function () { close(); if (b.ui) b.ui.action('update'); });
      n.querySelector('.x').addEventListener('click', close);
      document.body.appendChild(n);
      requestAnimationFrame(function () { requestAnimationFrame(function () { n.classList.add('on'); }); });
    }
    if (b.update && b.update.pendingNotice) {
      try { showNotice(b.update.pendingNotice()); b.update.onNotice(showNotice); } catch (e) {}
    }
    // Meldung des Programms, z. B. „THG-Backup gespeichert“. Angezeigt wird sie von effekte.js.
    function showMsg() {
      if (typeof window.toMeldung !== 'function') return; // bleibt liegen, bis eine Seite sie zeigen kann
      var m = null;
      try { m = b.meldung.holen(); } catch (e) {}
      if (m) window.toMeldung(m.titel, m.pause ? { art: 'info', unter: m.text, dauer: 50000 } : { art: m.ok ? 'ok' : 'fehler', unter: m.text, dauer: m.knopf ? 12000 : 7000, knopf: m.knopf === 'konto' ? { text: 'Konto öffnen', klick: function () { if (b.ui) b.ui.action('konto'); } } : { text: 'Ordner öffnen', klick: function () { if (b.ui) b.ui.action('thg-backup'); } } });
    }
    if (b.meldung && !isAblage && !isExtra) { showMsg(); b.meldung.onNeu(showMsg); }
    // Kleines Update während der Arbeit: Eine Seite, in der noch niemand etwas gemacht hat, wechselt sofort weich.
    // Sonst bleibt sie genau so stehen, und die neue Fassung kommt beim nächsten Öffnen.
    if (b.seiten && !isAblage && window.top === window) {
      var benutzt = false, wartet = false;
      ['pointerdown', 'keydown', 'input'].forEach(function (n) { window.addEventListener(n, function (e) { if (e.isTrusted && !(e.target && e.target.closest && e.target.closest('#to-bar,#to-meldungen,#to-upd'))) benutzt = true; }, true); });
      var wechseln = function () {
        var fertig = function () { location.reload(); };
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches || !document.body.animate) return fertig();
        document.body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease', fill: 'forwards' }).onfinish = fertig;
      };
      var zeigen = function (x, offen) {
        if (isExtra || typeof window.toMeldung !== 'function') return;
        window.toMeldung(x.zurueck ? 'Kleines Update zurückgenommen' : 'Kleines Update ist da', { art: 'ok', unter: (x.titel ? x.titel + '. ' : '') + (offen ? 'Hier zu sehen, sobald du die Seite neu öffnest.' : ''), dauer: offen ? 9000 : 5000, knopf: offen ? { text: 'Jetzt zeigen', klick: wechseln } : null });
      };
      b.seiten.onNeu(function (x) {
        if (benutzt) { if (!wartet) zeigen(x, true); wartet = true; try { b.seiten.holen(); } catch (e) {} return; }
        wechseln(); // die Meldung zeigt dann die neue Seite
      });
      if (!isExtra) setTimeout(function () { var x = null; if (benutzt && wartet) return; try { x = b.seiten.holen(); } catch (e) {} if (x) zeigen(x, false); }, 900);
    }
    var upd = function () {
      var se = document.scrollingElement || document.documentElement;
      bar.classList.toggle('scrolled', !isAblage && se.scrollTop > 6);
    };
    window.addEventListener('scroll', upd, { passive: true });
    upd();
  }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();

  // ---------- Startseite: läuft es auf diesem PC flüssig? ----------
  // Misst nach dem Aufbau zwei Sekunden lang den Abstand der Bilder. Ruckelt es wiederholt, schaltet das Programm
  // auf den leichten Modus. Ist das Fenster nicht vorne, zählt die Messung nicht (Windows bremst dann absichtlich).
  function messen() {
    var vorne = function () { return !document.hidden && document.hasFocus(); };
    if (!vorne()) return;
    var t0 = 0, n = 0;
    requestAnimationFrame(function bild(t) {
      if (!vorne()) return;
      if (!t0) t0 = t; else n++;
      if (t - t0 < 2000) { requestAnimationFrame(bild); return; }
      b.messung((t - t0) / n);
    });
  }
  if (isStart && !leicht && b.messung) window.addEventListener('load', function () { setTimeout(messen, 7500); });

  // ---------- Heizöl-Lager: Reiter aus dem Fenster ziehen ----------
  // Klicken bleibt Klicken. Erst ab ein paar Pixeln Bewegung wird gezogen; wohin, entscheidet das Programm (main.js).
  function dragTabs() {
    var nav = document.getElementById('nav');
    if (!nav || !b.reiter) return;
    var cur = null, swallow = false; // cur: { btn, id, x, y, on }
    var stop = function (ok) {
      var c = cur; cur = null;
      if (!c || !c.on) return;
      c.btn.classList.remove('to-zieh'); document.documentElement.classList.remove('to-zieht');
      b.reiter.ende(ok);
    };
    nav.querySelectorAll('button[data-page]').forEach(function (btn) {
      btn.title = 'Aus dem Fenster ziehen: öffnet ein eigenes Fenster, z. B. auf einem anderen Bildschirm';
    });
    window.addEventListener('pointerdown', function () { swallow = false; }, true);
    nav.addEventListener('pointerdown', function (e) {
      var btn = e.target.closest('button[data-page]');
      if (!btn || e.button !== 0 || e.pointerType === 'touch') return;
      cur = { btn: btn, id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    });
    window.addEventListener('pointermove', function (e) {
      if (!cur || e.pointerId !== cur.id) return;
      if (!(e.buttons & 1)) { stop(false); return; }
      if (cur.on || Math.abs(e.clientX - cur.x) + Math.abs(e.clientY - cur.y) < 8) return;
      cur.on = swallow = true;
      try { cur.btn.setPointerCapture(cur.id); } catch (err) {}
      cur.btn.classList.add('to-zieh'); document.documentElement.classList.add('to-zieht');
      b.reiter.start(cur.btn.dataset.page);
    });
    window.addEventListener('pointerup', function (e) {
      if (cur && e.pointerId === cur.id) stop(true);
      if (swallow) setTimeout(function () { swallow = false; }, 60);
    });
    window.addEventListener('pointercancel', function (e) { if (cur && e.pointerId === cur.id) stop(false); });
    window.addEventListener('keydown', function (e) { if (cur && cur.on && e.key === 'Escape') { e.preventDefault(); stop(false); } }, true);
    window.addEventListener('blur', function () { stop(false); });
    // Nach dem Ziehen (auch nach Esc) kein Klick auf den Reiter
    window.addEventListener('click', function (e) { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  }
  if (isLager) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', dragTabs); else dragTabs(); }

  // ---------- Aufbau-Animation: Mauszeiger setzen die Seite zusammen ----------
  // Läuft nur beim Wechsel von der Startseite in einen Bereich, je Bereich einmal pro Programmstart.
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var willAnimate = false;
  try { willAnimate = !reduced && !!b.anim && /\/(dieselkalkulation|benzin|bitumen|heizoel|heizoel-lager|thg)\.html$/.test(location.pathname) && b.anim(); } catch (e) {}
  if (willAnimate) {
    var acss = ''
      + '.to-pre{opacity:0!important;translate:0 18px;scale:.97}'
      + '.to-go{transition:opacity .5s ease,translate .6s cubic-bezier(.2,.85,.25,1.15),scale .6s cubic-bezier(.2,.85,.25,1.15)!important}'
      + '#to-cur{position:fixed;inset:0;z-index:2147483602;pointer-events:none}'
      + '#to-cur .c{position:absolute;left:0;top:0;width:26px;height:26px;transition:transform .55s cubic-bezier(.45,.05,.2,1),opacity .35s;will-change:transform;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))}'
      + '#to-cur .c svg{width:26px;height:26px;display:block;transition:transform .12s}'
      + '#to-cur .c.click svg{transform:scale(.82)}'
      + '#to-cur .r{position:absolute;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;border:3px solid #F7F635;opacity:.9;animation:toRip .5s ease-out forwards}'
      + '@keyframes toRip{from{transform:scale(.2)}to{transform:scale(1.4);opacity:0}}'
      + '#to-cur .tag{position:absolute;left:22px;top:20px;font:700 11px/1 "Segoe UI",system-ui,sans-serif;padding:3px 6px;border-radius:5px;background:#000;color:#F7F635;white-space:nowrap}';
    try { var ast = document.createElement('style'); ast.textContent = acss; (document.head || document.documentElement).appendChild(ast); } catch (e) {}
    var pieces = [];
    var collect = function () {
      var vh = window.innerHeight, out = [];
      var skip = function (el) {
        return /^(SCRIPT|STYLE|LINK|VIDEO|TEMPLATE|NOSCRIPT)$/.test(el.tagName) || /^(to-bar|to-tip|to-cur|load|toast|printOrders)$/.test(el.id);
      };
      var vis = function (el) {
        var r = el.getBoundingClientRect(), cs = getComputedStyle(el);
        return r.width > 40 && r.height > 14 && r.bottom > 0 && r.top < vh && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.position !== 'fixed';
      };
      (function walk(el, depth) {
        for (var i = 0; i < el.children.length; i++) {
          var c = el.children[i];
          if (skip(c) || !vis(c)) continue;
          var r = c.getBoundingClientRect();
          if (depth < 4 && r.height > vh * 0.42 && c.children.length > 1) walk(c, depth + 1); else out.push(c);
        }
      })(document.body, 0);
      out.sort(function (a, z) { var p = a.getBoundingClientRect(), q = z.getBoundingClientRect(); return (p.top - q.top) || (p.left - q.left); });
      return out.slice(0, 16);
    };
    var hideAll = function () {
      pieces = collect();
      pieces.forEach(function (el) { el.classList.add('to-pre'); });
    };
    var revealAll = function () {
      pieces.forEach(function (el) { el.classList.add('to-go'); el.classList.remove('to-pre'); });
      setTimeout(function () { pieces.forEach(function (el) { el.classList.remove('to-go'); }); }, 900);
    };
    var loaderGone = function () {
      var L = document.getElementById('load');
      if (!L) return true;
      var cs = getComputedStyle(L);
      return L.classList.contains('hide') || cs.display === 'none' || Number(cs.opacity) < 0.05;
    };
    var arrow = function (fill) {
      return '<svg viewBox="0 0 24 24"><path d="M4 2.5v17.2l4.6-4.4 3 6.6 2.9-1.3-3-6.5h6.4z" fill="' + fill + '" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    };
    var run = function () {
      var layer = document.createElement('div'); layer.id = 'to-cur';
      var names = ['', '', ''];
      try { var u = b.user && b.user(); if (u && u.fullName) names[0] = u.fullName.split(' ')[0]; } catch (e) {}
      var colors = ['#F7F635', '#ffffff', '#ffffff'];
      var W = window.innerWidth, H = window.innerHeight;
      var starts = [[W * 0.5, H + 40], [-40, H * 0.35], [W + 40, H * 0.25]];
      var curs = colors.map(function (col, i) {
        var c = document.createElement('div'); c.className = 'c';
        c.innerHTML = arrow(col) + (names[i] ? '<span class="tag">' + names[i].replace(/[<>&"]/g, '') + '</span>' : '');
        c.style.transform = 'translate(' + starts[i][0] + 'px,' + starts[i][1] + 'px)';
        layer.appendChild(c);
        return c;
      });
      document.body.appendChild(layer);
      var done = false, timers = [];
      var finish = function () {
        if (done) return; done = true;
        timers.forEach(clearTimeout);
        revealAll();
        curs.forEach(function (c, i) { c.style.opacity = '0'; c.style.transform = 'translate(' + starts[i][0] + 'px,' + starts[i][1] + 'px)'; });
        setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 700);
        window.removeEventListener('pointerdown', finish, true);
        window.removeEventListener('keydown', finish, true);
      };
      window.addEventListener('pointerdown', finish, true);
      window.addEventListener('keydown', finish, true);
      var STEP = 230;
      pieces.forEach(function (el, i) {
        var c = curs[i % curs.length];
        var t0 = 120 + i * STEP;
        timers.push(setTimeout(function () {
          var r = el.getBoundingClientRect();
          var x = Math.max(8, Math.min(W - 30, r.left + Math.min(r.width * 0.5, 160) + ((i * 37) % 60)));
          var y = Math.max(8, Math.min(H - 30, r.top + Math.min(r.height * 0.5, 40)));
          c.style.transform = 'translate(' + x + 'px,' + y + 'px)';
          timers.push(setTimeout(function () {
            c.classList.add('click');
            var rip = document.createElement('div'); rip.className = 'r'; rip.style.left = (x + 4) + 'px'; rip.style.top = (y + 3) + 'px';
            layer.appendChild(rip);
            setTimeout(function () { if (rip.parentNode) rip.parentNode.removeChild(rip); }, 520);
            el.classList.add('to-go'); el.classList.remove('to-pre');
            setTimeout(function () { c.classList.remove('click'); el.classList.remove('to-go'); }, 650);
          }, 560));
        }, t0));
      });
      timers.push(setTimeout(finish, 120 + pieces.length * STEP + 900));
    };
    var startAnim = function () {
      hideAll();
      if (!pieces.length) return;
      var waited = 0;
      (function poll() {
        if (loaderGone() || waited > 7000) { setTimeout(run, 150); return; }
        waited += 100; setTimeout(poll, 100);
      })();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAnim); else startAnim();
  }
})();
