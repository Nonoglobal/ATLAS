'use strict';
// Leichter Modus für schwächere PCs: keine Bewegungen, kein Ladevideo, keine Unschärfe, Seiten sind sofort da.
//
// Wahl je PC (Fenster „Konto“): auto, leicht oder voll. Bei „auto“ entscheidet das Programm:
//  - wenige Prozessorkerne, wenig Arbeitsspeicher oder keine Grafikbeschleunigung, oder
//  - die Startseite ruckelt messbar (ui/shim.js misst dort und meldet hierher).
//
// Technisch gilt im leichten Modus auf allen Seiten „Bewegungen reduzieren“, so als wäre es in Windows eingeschaltet.
// Die Seiten kennen diese Einstellung schon. Darum gibt es keine zweite Fassung der Seiten.
const fs = require('fs');
const path = require('path');

const WAHLEN = ['auto', 'leicht', 'voll'];
const KERNE = 4;        // so viele logische Kerne oder weniger gelten als schwach
const RAM_GB = 6;       // weniger als das gilt als schwach
const RUCKELT_MS = 28;  // Bildabstand im Schnitt, ab dem es ruckelt (unter etwa 36 Bilder pro Sekunde)
const SO_OFT = 2;       // so oft hintereinander, damit ein einzelner Hänger nicht zählt

/** Warum gilt dieser PC als schwach? Leerer Text: gilt er nicht. */
function schwach({ kerne, ram, grafik }) {
  if (kerne > 0 && kerne <= KERNE) return kerne + ' Prozessorkerne';
  if (ram > 0 && ram < RAM_GB * 2 ** 30) return 'wenig Arbeitsspeicher';
  if (grafik && !/^enabled/.test(grafik)) return 'keine Grafikbeschleunigung';
  return '';
}

class Leistung {
  /** @param {{file: string, technik: () => ({kerne: number, ram: number, grafik: string})}} o */
  constructor(o) {
    this.file = o.file;
    this.technik = o.technik;
    this.wahl = 'auto';
    this.ruckelt = 0;
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (WAHLEN.includes(d.wahl)) this.wahl = d.wahl;
      if (Number.isInteger(d.ruckelt) && d.ruckelt > 0) this.ruckelt = d.ruckelt;
    } catch (e) { /* noch nichts gemerkt */ }
  }

  get grund() { return schwach(this.technik()) || (this.ruckelt >= SO_OFT ? 'Bewegungen haben geruckelt' : ''); }
  get leicht() { return this.wahl === 'leicht' || (this.wahl === 'auto' && !!this.grund); }
  status() { return { wahl: this.wahl, leicht: this.leicht, grund: this.wahl === 'auto' ? this.grund : '' }; }

  waehlen(wahl) {
    if (!WAHLEN.includes(wahl)) throw new Error('Unbekannte Einstellung.');
    this.wahl = wahl;
    this.ruckelt = 0; // wer neu wählt, bekommt auch eine neue Messung
    this.merken();
  }

  /** Messung der Startseite. true: ab jetzt gilt deswegen der leichte Modus. */
  messung(ms) {
    if (this.leicht || this.wahl !== 'auto' || !Number.isFinite(ms) || ms <= 0) return false;
    const neu = ms > RUCKELT_MS ? this.ruckelt + 1 : 0;
    if (neu !== this.ruckelt) { this.ruckelt = neu; this.merken(); }
    return this.leicht;
  }

  merken() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ wahl: this.wahl, ruckelt: this.ruckelt }));
    } catch (e) { /* gilt dann bis zum Beenden */ }
  }
}

/** Stylesheet: „Bewegungen reduzieren“ gilt immer */
function ruhigCss(css) {
  return css.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g, '@media all')
    .replace(/@media\s*\(prefers-reduced-motion:\s*no-preference\)/g, '@media not all');
}

/** Seite: nur der Kopf mit den Stilen wird geändert, sonst passt die Prüfsumme der Skripte nicht mehr. ui/shim.js liest data-leicht. */
function ruhigHtml(html) {
  const i = html.search(/<body[\s>]/i);
  if (i < 0) return html;
  return ruhigCss(html.slice(0, i)).replace(/<html(?=[\s>])/i, '<html data-leicht') + html.slice(i);
}

module.exports = { Leistung, schwach, ruhigCss, ruhigHtml };
