'use strict';
// Merkt sich je Fensterart (Programm, Anmeldung, Ablage …), wo das Fenster zuletzt war, und öffnet es dort wieder.
// Gespeichert werden nur Bildschirm-Koordinaten, darum liegt die Datei unverschlüsselt neben den Daten.
// Fehlt der Bildschirm (z. B. abgesteckt), erscheint das Fenster sichtbar auf einem vorhandenen.
const fs = require('fs');

const TITLE = 36; // Höhe des Streifens, an dem man ein Fenster greifen kann
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const isRect = (r) => !!r && num(r.x) && num(r.y) && num(r.width) && num(r.height) && r.width > 0 && r.height > 0;
const pick = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { w: Math.max(0, w), h: Math.max(0, h) };
}

/** Bildschirm, auf dem der obere Rand des Fensters greifbar ist, sonst null */
function displayOf(rect, displays) {
  const top = { ...rect, height: Math.min(TITLE, rect.height) };
  let best = null, most = 0;
  for (const d of displays) {
    const o = overlap(top, d.workArea);
    if (o.w >= Math.min(120, rect.width) && o.h >= 16 && o.w * o.h > most) { best = d; most = o.w * o.h; }
  }
  return best;
}

/** Bildschirm, der dort steht, wo früher der gemerkte stand, sonst null */
function sameDisplay(old, displays) {
  if (!isRect(old)) return null;
  const x = old.x + old.width / 2, y = old.y + old.height / 2;
  return displays.find((d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height) || null;
}

/** Größe w × h in die Mitte eines Bildschirms, höchstens so groß wie dieser */
function center(display, w, h) {
  const a = display.workArea, width = Math.min(w, a.width), height = Math.min(h, a.height);
  return { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2), width, height };
}

/** Größe w × h so auf den Bildschirm, dass die Leiste unter dem Mauszeiger liegt */
function atPoint(display, point, w, h) {
  const a = display.workArea, width = Math.min(w, a.width), height = Math.min(h, a.height);
  return {
    x: Math.round(clamp(point.x - width / 3, a.x, a.x + a.width - width)),
    y: Math.round(clamp(point.y - TITLE / 2, a.y, a.y + a.height - height)), width, height,
  };
}

/**
 * Wo soll das Fenster aufgehen?
 * @param {object|null} saved  gemerkter Stand { x, y, width, height, max, display }
 * @param {Array<{bounds, workArea}>} displays
 * @param {{width, height, fixed?: boolean, near: object}} o  near: Bildschirm, wenn nichts Passendes gemerkt ist
 * @returns {{bounds: object, max: boolean, known: boolean}}
 */
function place(saved, displays, o) {
  if (!isRect(saved)) return { bounds: center(o.near, o.width, o.height), max: false, known: false };
  const w = o.fixed ? o.width : saved.width, h = o.fixed ? o.height : saved.height;
  if (saved.max) {
    const d = sameDisplay(saved.display, displays);
    const on = d && displayOf(saved, displays) === d;
    return { bounds: on ? { ...pick(saved), width: w, height: h } : center(d || o.near, w, h), max: true, known: !!d };
  }
  const d = displayOf(saved, displays);
  if (!d) return { bounds: center(o.near, w, h), max: false, known: false };
  // Fenster größer als der Bildschirm (z. B. kleinere Auflösung): einpassen
  if (w > d.workArea.width + 2 * TITLE || h > d.workArea.height + 2 * TITLE) return { bounds: center(d, w, h), max: false, known: true };
  return { bounds: { x: saved.x, y: saved.y, width: w, height: h }, max: false, known: true };
}

class Fenster {
  /** @param {{file: string, screen: object}} o  screen: Electron screen */
  constructor(o) {
    this.file = o.file;
    this.screen = o.screen;
    this.wins = new Map(); // offenes Fenster -> Art
    this.timer = null;
    this.saved = {};
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (s && typeof s === 'object' && !Array.isArray(s)) for (const k of Object.keys(s)) if (isRect(s[k])) this.saved[k] = s[k];
    } catch (e) { /* noch nichts gemerkt */ }
  }

  displays() { return this.screen.getAllDisplays(); }

  /** Bildschirm eines offenen Fensters oder, wenn es zu ist, der gemerkte. Sonst der Hauptbildschirm. */
  displayFor(kind) {
    for (const [w, k] of this.wins) if (k === kind && !w.isDestroyed()) return this.screen.getDisplayMatching(w.getBounds());
    const s = this.saved[kind];
    return (s && (s.max ? sameDisplay(s.display, this.displays()) : displayOf(s, this.displays()))) || this.screen.getPrimaryDisplay();
  }

  place(kind, o) { return place(this.saved[kind], this.displays(), { near: this.screen.getPrimaryDisplay(), ...o }); }

  /** Fenster beobachten und seinen Platz merken */
  track(win, kind) {
    this.wins.set(win, kind);
    const later = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 500);
    };
    for (const ev of ['move', 'resize', 'maximize', 'unmaximize']) win.on(ev, later);
    win.on('close', () => { this.note(win); later(); });
    win.on('closed', () => this.wins.delete(win));
  }

  note(win) {
    const kind = this.wins.get(win);
    // Verkleinert (Taskleiste) oder Vollbild: der Platz davor gilt weiter
    if (!kind || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const max = win.isMaximized(), b = win.getNormalBounds();
    if (!isRect(b)) return;
    this.saved[kind] = { ...pick(b), max, display: pick(this.screen.getDisplayMatching(max ? win.getBounds() : b).bounds) };
  }

  flush() {
    clearTimeout(this.timer);
    for (const w of this.wins.keys()) this.note(w);
    const text = JSON.stringify(this.saved);
    if (text === this.written) return;
    try { fs.writeFileSync(this.file, text); this.written = text; } catch (e) { /* nur Komfort */ }
  }
}

/** Windows: liegt der Zielbildschirm auf einer anderen Skalierung, stimmt die Größe erst nach erneutem Setzen */
function settle(win, bounds) {
  win.setBounds(bounds);
  const b = win.getBounds();
  if (b.width !== bounds.width || b.height !== bounds.height || b.x !== bounds.x || b.y !== bounds.y) win.setBounds(bounds);
}

module.exports = { Fenster, place, center, atPoint, displayOf, sameDisplay, settle };
