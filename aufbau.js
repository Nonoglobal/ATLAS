// Website: Aufbau-Animation und ausgeblendete Scrollleiste wie im Windows-Programm.
// Im Programm macht das schon desktop/ui/shim.js, darum schaltet sich diese Datei dort ab.
// Speichert nur zwei Merker in sessionStorage (gilt bis der Tab geschlossen wird),
// gespeicherte Buchungen und Vorbestellungen (localStorage) werden nicht angefasst.
(function () {
  'use strict';
  if (window.transoilDesktop) return;

  // ---------- Scrollleiste ausblenden (Mausrad, Touchpad und Tastatur scrollen weiter) ----------
  try {
    var sb = document.createElement('style');
    sb.textContent = 'html,body{scrollbar-width:none}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none}';
    (document.head || document.documentElement).appendChild(sb);
  } catch (e) {}

  var AREAS = /\/(dieselkalkulation|benzin|bitumen|heizoel|heizoel-lager|thg)\.html$/;
  var FROM = 'transoil-aufbau-von';
  var DONE = 'transoil-aufbau-fertig:';
  var ss = null;
  try { ss = window.sessionStorage; ss.getItem(FROM); } catch (e) { ss = null; }
  if (!ss) return;
  var page = location.pathname.replace(/^.*\//, '/');

  // ---------- Startseite: merken, in welchen Bereich man geht ----------
  if (!AREAS.test(page)) {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      try {
        var u = new URL(a.href, location.href);
        if (u.origin === location.origin && AREAS.test(u.pathname)) ss.setItem(FROM, u.pathname.replace(/^.*\//, '/'));
      } catch (err) {}
    }, true);
    return;
  }

  // ---------- Bereich: nur wenn man von der Startseite kommt, je Bereich einmal pro Tab ----------
  var from = ss.getItem(FROM);
  ss.removeItem(FROM);
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || from !== page || ss.getItem(DONE + page)) return;
  ss.setItem(DONE + page, '1');

  var acss = ''
    + '.to-pre{opacity:0!important;translate:0 18px;scale:.97}'
    + '.to-go{transition:opacity .5s ease,translate .6s cubic-bezier(.2,.85,.25,1.15),scale .6s cubic-bezier(.2,.85,.25,1.15)!important}'
    + '#to-cur{position:fixed;inset:0;z-index:2147483602;pointer-events:none}'
    + '#to-cur .c{position:absolute;left:0;top:0;width:26px;height:26px;transition:transform .55s cubic-bezier(.45,.05,.2,1),opacity .35s;will-change:transform;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))}'
    + '#to-cur .c svg{width:26px;height:26px;display:block;transition:transform .12s}'
    + '#to-cur .c.click svg{transform:scale(.82)}'
    + '#to-cur .r{position:absolute;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;border:3px solid #F7F635;opacity:.9;animation:toRip .5s ease-out forwards}'
    + '@keyframes toRip{from{transform:scale(.2)}to{transform:scale(1.4);opacity:0}}'
    + '@media print{#to-cur{display:none!important}.to-pre{opacity:1!important;translate:none;scale:none}}';
  try { var ast = document.createElement('style'); ast.textContent = acss; (document.head || document.documentElement).appendChild(ast); } catch (e) {}

  var pieces = [];
  function collect() {
    var vh = window.innerHeight, out = [];
    var skip = function (el) {
      return /^(SCRIPT|STYLE|LINK|VIDEO|TEMPLATE|NOSCRIPT)$/.test(el.tagName) || /^(to-cur|load|toast|printOrders)$/.test(el.id);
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
  }
  function hideAll() {
    pieces = collect();
    pieces.forEach(function (el) { el.classList.add('to-pre'); });
  }
  function revealAll() {
    pieces.forEach(function (el) { el.classList.add('to-go'); el.classList.remove('to-pre'); });
    setTimeout(function () { pieces.forEach(function (el) { el.classList.remove('to-go'); }); }, 900);
  }
  function loaderGone() {
    var L = document.getElementById('load');
    if (!L) return true;
    var cs = getComputedStyle(L);
    return L.classList.contains('hide') || cs.display === 'none' || Number(cs.opacity) < 0.05;
  }
  function arrow(fill) {
    return '<svg viewBox="0 0 24 24"><path d="M4 2.5v17.2l4.6-4.4 3 6.6 2.9-1.3-3-6.5h6.4z" fill="' + fill + '" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  }
  function run() {
    var layer = document.createElement('div'); layer.id = 'to-cur';
    var colors = ['#F7F635', '#ffffff', '#ffffff'];
    var W = window.innerWidth, H = window.innerHeight;
    var starts = [[W * 0.5, H + 40], [-40, H * 0.35], [W + 40, H * 0.25]];
    var curs = colors.map(function (col, i) {
      var c = document.createElement('div'); c.className = 'c';
      c.innerHTML = arrow(col);
      c.style.transform = 'translate(' + starts[i][0] + 'px,' + starts[i][1] + 'px)';
      layer.appendChild(c);
      return c;
    });
    document.body.appendChild(layer);
    var done = false, timers = [];
    function finish() {
      if (done) return; done = true;
      timers.forEach(clearTimeout);
      revealAll();
      curs.forEach(function (c, i) { c.style.opacity = '0'; c.style.transform = 'translate(' + starts[i][0] + 'px,' + starts[i][1] + 'px)'; });
      setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 700);
      window.removeEventListener('pointerdown', finish, true);
      window.removeEventListener('keydown', finish, true);
    }
    // Ein Klick oder eine Taste überspringt die Animation
    window.addEventListener('pointerdown', finish, true);
    window.addEventListener('keydown', finish, true);
    window.addEventListener('beforeprint', finish);
    var STEP = 230;
    pieces.forEach(function (el, i) {
      var c = curs[i % curs.length];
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
      }, 120 + i * STEP));
    });
    timers.push(setTimeout(finish, 120 + pieces.length * STEP + 900));
  }
  function startAnim() {
    hideAll();
    if (!pieces.length) return;
    var waited = 0;
    (function poll() {
      if (loaderGone() || waited > 7000) { setTimeout(run, 150); return; }
      waited += 100; setTimeout(poll, 100);
    })();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAnim); else startAnim();
})();
