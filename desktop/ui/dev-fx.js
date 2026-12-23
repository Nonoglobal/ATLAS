'use strict';
// Animationen im DEV-Bereich: Speichern (Werte laufen durch die Leitung zu den PCs) und Schließen (Schredder).
(function () {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const PC = '<svg viewBox="0 0 64 54" aria-hidden="true"><rect class="scr" x="3" y="3" width="58" height="36" rx="5"/><path class="foot" d="M32 39v9M20 50h24"/><path class="tick" pathLength="1" d="m22 21 7 7 13-14"/></svg>';

  /** Speichern: list = [{where, name, from, to}] */
  window.transoilSaved = async function (list) {
    const root = el('div'); root.id = 'fx'; root.setAttribute('role', 'status');
    const max = list.length > 5 ? 4 : 5, left = el('div', 'fx-l'), right = el('div', 'fx-r'), pipe = el('div', 'fx-pipe'), fill = el('i'); pipe.append(fill);
    const chips = list.slice(0, max).map((c) => {
      const d = el('div', 'fx-c'), v = el('span', 'v'), word = (t) => (t[0] === '=' ? 'Formel' : t),
        a = el('span', 'old', word(c.from)), b = el('span', 'new', c.to[0] === '=' ? 'neue Formel' : c.to);
      v.append(a, b); d.append(el('span', 'n', c.name), v); d.title = c.where; left.append(d);
      return { d, a, b };
    });
    if (list.length > max) left.append(el('div', 'fx-more', 'und ' + (list.length - max) + ' weitere'));
    const pcs = [0, 1, 2].map(() => { const d = el('div', 'fx-pc'); d.innerHTML = PC; right.append(d); return d; });
    const done = el('div', 'fx-t'); done.append(el('b', '', 'Übernommen'), el('span', '', 'Offene Programme auf anderen PCs folgen in etwa 30 Sekunden.'));
    const row = el('div', 'fx-row'); row.append(left, pipe, right);
    root.append(row, done); document.body.append(root);

    let skip; const skipped = new Promise((r) => { skip = r; });
    root.addEventListener('click', skip);
    const key = (e) => { e.preventDefault(); e.stopPropagation(); skip(); };
    document.addEventListener('keydown', key, true);
    const run = async () => {
      root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
      if (calm()) { chips.forEach((c) => c.d.classList.add('on')); pcs.forEach((p) => p.classList.add('on')); done.classList.add('on'); await wait(1600); return; }
      // 1. alter Wert rollt weg, neuer Wert kommt
      chips.forEach((c, i) => c.d.animate([{ opacity: 0, transform: 'translateX(-24px)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: i * 60, easing: 'ease-out', fill: 'backwards' }));
      await wait(420);
      chips.forEach((c, i) => {
        const t = { duration: 340, delay: i * 90, easing: 'cubic-bezier(.3,.8,.3,1)', fill: 'both' };
        c.a.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-110%)', opacity: 0 }], t);
        c.b.animate([{ transform: 'translateY(110%)', opacity: 0 }, { transform: 'none', opacity: 1 }], t);
        setTimeout(() => c.d.classList.add('on'), i * 90 + 150);
      });
      await wait(420 + chips.length * 90);
      // 2. Tropfen laufen durch die Leitung, jeder PC bekommt welche
      const p = pipe.getBoundingClientRect(), y = p.top + p.height / 2, n = Math.max(3, chips.length), last = [];
      fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 520, delay: 200, easing: 'ease-in-out', fill: 'both' });
      for (let i = 0; i < n; i++) {
        const from = chips[i % chips.length].d.getBoundingClientRect(), pc = i % 3, to = pcs[pc].getBoundingClientRect(), drop = el('i', 'fx-drop');
        root.append(drop);
        const at = (x, yy, s) => 'translate(' + (x - 11) + 'px,' + (yy - 11) + 'px) scale(' + s + ')';
        const a = drop.animate([
          { transform: at(from.right - 6, from.top + from.height / 2, 0.2), offset: 0 },
          { transform: at(from.right + 14, from.top + from.height / 2, 1), offset: 0.15 },
          { transform: at(p.left, y, 1), offset: 0.35, easing: 'ease-in' },
          { transform: at(p.right, y, 1), offset: 0.75, easing: 'ease-out' },
          { transform: at(to.left + to.width / 2, to.top + to.height * 0.4, 0.4), offset: 1 },
        ], { duration: 900, delay: i * 110, fill: 'both' });
        last[pc] = a.finished.then(() => { drop.remove(); pcs[pc].classList.add('on'); pcs[pc].animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 260 }); });
      }
      await Promise.all(last);
      // 3. fertig
      done.classList.add('on');
      await wait(1300);
    };
    await Promise.race([run(), skipped]);
    document.removeEventListener('keydown', key, true);
    await root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'both' }).finished;
    root.remove();
  };

  /** Schließen: das Bild des Fensters (url) läuft von oben durch den Schredder. Wird vom Hauptprozess aufgerufen. */
  window.transoilShred = async function (url) {
    if (calm()) return;
    const img = new Image(); img.src = url; await img.decode();
    const W = innerWidth, H = innerHeight, S = 0.5, w = Math.round(W * S), h = Math.round(H * S), x = (W - w) / 2, slot = Math.round(H * 0.6), N = 18, sw = w / N;
    const root = el('div'); root.id = 'shred';
    const over = el('div', 'over'), under = el('div', 'under'), bar = el('div', 'slot');
    over.style.height = slot + 'px'; under.style.top = slot + 'px';
    bar.style.cssText = 'top:' + (slot - 12) + 'px;left:' + (x - 46) + 'px;width:' + (w + 92) + 'px';
    img.className = 'sheet'; img.alt = ''; img.style.width = W + 'px'; img.style.height = H + 'px'; over.append(img);
    root.append(over, under, bar); document.body.append(root);

    // Das Blatt wird klein und stellt sich über den Schlitz
    const start = 'translate(' + x + 'px,' + (slot - h - 14) + 'px) scale(' + S + ')';
    over.style.height = '100%';
    bar.animate([{ opacity: 0, transform: 'translateY(40px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out', fill: 'both' });
    await img.animate([{ transform: 'none' }, { transform: start }], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' }).finished;
    over.style.height = slot + 'px';
    // Oben zieht es das Blatt ein, unten kommen Streifen heraus und fallen
    const pull = 850, fall = 420;
    img.animate([{ transform: start }, { transform: 'translate(' + x + 'px,' + slot + 'px) scale(' + S + ')' }], { duration: pull, easing: 'linear', fill: 'both' });
    bar.animate([{ transform: 'none' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(2px)' }, { transform: 'none' }], { duration: 90, iterations: Math.round(pull / 90) });
    const lead = -h - 14;
    await Promise.all(Array.from({ length: N }, (_, i) => {
      const s = el('i', 'strip'), side = (i - (N - 1) / 2) * 2.2, turn = ((i * 37) % 9 - 4) * 0.9, drop = H - slot + 60 + (i * 53) % 90;
      s.style.cssText = 'left:' + (x + i * sw) + 'px;width:' + (sw - 3) + 'px;height:' + h + 'px;background-size:' + w + 'px ' + h + 'px;background-position:' + (-i * sw) + 'px 0';
      s.style.backgroundImage = 'url("' + url + '")';
      under.append(s);
      return s.animate([
        { transform: 'translate(0,' + lead + 'px)', offset: 0, easing: 'linear' },
        { transform: 'translate(' + side + 'px,0) rotate(' + turn / 3 + 'deg)', offset: pull / (pull + fall), easing: 'ease-in' },
        { transform: 'translate(' + side * 2 + 'px,' + drop + 'px) rotate(' + turn + 'deg)', offset: 1 },
      ], { duration: pull + fall, fill: 'both' }).finished;
    }));
  };
})();
