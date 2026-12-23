'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { place, center, atPoint, displayOf } = require('../lib/fenster');

const mon = (id, x, y, w, h) => ({ id, bounds: { x, y, width: w, height: h }, workArea: { x, y, width: w, height: h - 40 } });
// Vier Bildschirme: Hauptbildschirm, rechts daneben, links daneben (negative Koordinaten), darüber
const A = mon(1, 0, 0, 1920, 1080), B = mon(2, 1920, 0, 2560, 1440), C = mon(3, -1920, 0, 1920, 1080), D = mon(4, 0, -1080, 1920, 1080);
const ALL = [A, B, C, D];
const size = { width: 1440, height: 900, near: A };

test('ohne gemerkten Platz mittig auf dem gewünschten Bildschirm', () => {
  const p = place(null, ALL, { ...size, near: C });
  assert.equal(p.known, false);
  assert.deepEqual(p.bounds, { x: -1680, y: 70, width: 1440, height: 900 });
});

test('Fenster geht auf jedem der vier Bildschirme genau dort wieder auf', () => {
  for (const b of [{ x: 50, y: 40, width: 1000, height: 700 }, { x: 2500, y: 300, width: 1200, height: 800 }, { x: -1800, y: 20, width: 900, height: 700 }, { x: 100, y: -1000, width: 900, height: 700 }]) {
    assert.deepEqual(place({ ...b, max: false }, ALL, size), { bounds: b, max: false, known: true });
  }
});

test('großes (maximiertes) Fenster geht auf seinem Bildschirm groß auf, auch wenn die Normalgröße woanders lag', () => {
  const p = place({ x: 100, y: 100, width: 1440, height: 900, max: true, display: B.bounds }, ALL, size);
  assert.equal(p.max, true);
  assert.equal(displayOf(p.bounds, ALL).id, 2);
});

test('Bildschirm abgesteckt: sichtbar auf einem vorhandenen', () => {
  for (const max of [false, true]) {
    const p = place({ x: 2500, y: 300, width: 1200, height: 800, max, display: B.bounds }, [A], size);
    assert.equal(p.max, max);
    assert.equal(displayOf(p.bounds, [A]), A);
    assert.ok(p.bounds.x >= 0 && p.bounds.y >= 0 && p.bounds.x + p.bounds.width <= 1920 && p.bounds.y + p.bounds.height <= 1040);
  }
});

test('nur ein schmaler Rest oder die Titelleiste außerhalb: gilt als nicht sichtbar', () => {
  assert.equal(place({ x: 1900, y: 100, width: 900, height: 700, max: false }, [A], size).known, false);
  assert.equal(place({ x: 200, y: -300, width: 900, height: 700, max: false }, [A], size).known, false);
});

test('Anmeldung behält ihre feste Größe, zu große Fenster werden eingepasst', () => {
  assert.deepEqual(place({ x: 10, y: 10, width: 999, height: 999 }, ALL, { width: 480, height: 780, fixed: true, near: A }).bounds, { x: 10, y: 10, width: 480, height: 780 });
  const p = place({ x: 0, y: 0, width: 2500, height: 1400, max: false }, [A], size);
  assert.deepEqual(p.bounds, { x: 0, y: 0, width: 1920, height: 1040 });
  assert.deepEqual(center(C, 5000, 5000), { x: -1920, y: 0, width: 1920, height: 1040 });
});

test('herausgezogenes Fenster bleibt ganz auf dem Bildschirm unter dem Mauszeiger', () => {
  for (const pt of [{ x: 4470, y: 1430 }, { x: 1921, y: 1 }, { x: 3000, y: 200 }]) {
    const b = atPoint(B, pt, 1280, 860);
    assert.ok(b.x >= 1920 && b.x + b.width <= 4480 && b.y >= 0 && b.y + b.height <= 1400, JSON.stringify(b));
  }
});

test('kaputte Angaben werden ignoriert', () => {
  for (const s of [{}, { x: 'a', y: 1, width: 2, height: 3 }, { x: 0, y: 0, width: 0, height: 0 }, { x: NaN, y: 0, width: 5, height: 5 }]) assert.equal(place(s, ALL, size).known, false);
});
