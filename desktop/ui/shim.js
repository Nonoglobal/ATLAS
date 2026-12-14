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
})();
