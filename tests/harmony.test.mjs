import assert from 'node:assert/strict';
import test from 'node:test';

import { RULES, extractPalette, harmony, hexToHsv, hsvToHex, recolour, resize } from '../static/js/harmony.js';

const base = { h: 20, s: 0.8, v: 0.9 };
const turn = (a, b) => Math.round(((b.h - a.h + 540) % 360) - 180);

test('colour codes survive a round trip through hue, saturation and brightness', () => {
  for (const code of ['#ff4885', '#47ff59', '#1f2328', '#ffffff', '#000000', '#0d9488']) {
    assert.equal(hsvToHex(hexToHsv(code)), code);
  }
});

test('every rule gives the number of colours asked for, from 2 to 10', () => {
  for (const [rule] of RULES) {
    if (rule === 'custom') continue;
    for (let count = 2; count <= 10; count += 1) {
      const colours = harmony(base, rule, count);
      assert.equal(colours.length, count);
      assert.equal(hsvToHex(colours[0]), hsvToHex(base), `${rule} keeps the base colour first`);
      for (const colour of colours) assert.match(hsvToHex(colour), /^#[0-9a-f]{6}$/);
    }
  }
});

test('the rules place colours where colour theory says', () => {
  assert.equal(Math.abs(turn(...harmony(base, 'complementary', 2))), 180);
  const triad = harmony(base, 'triad', 3);
  assert.deepEqual([turn(triad[0], triad[1]), turn(triad[0], triad[2])], [120, -120]);
  const square = harmony(base, 'square', 4);
  assert.deepEqual(square.map((colour) => Math.round(colour.h)), [20, 110, 200, 290]);
  const near = harmony(base, 'analogous', 5);
  assert.ok(near.every((colour) => Math.abs(turn(base, colour)) <= 60));
  assert.equal(new Set(near.map((colour) => Math.round(colour.h))).size, 5);
  for (const rule of ['monochromatic', 'shades']) {
    const colours = harmony(base, rule, 6);
    assert.ok(colours.every((colour) => Math.round(colour.h) === 20), `${rule} keeps one hue`);
    assert.equal(new Set(colours.map(hsvToHex)).size, 6, `${rule} still gives different colours`);
  }
});

test('changing one colour moves the others so the rule still holds', () => {
  const before = harmony(base, 'complementary', 4);
  const picked = { h: 200, s: 0.5, v: 0.7 };
  const after = recolour(before, 1, picked, 'complementary');
  assert.deepEqual(after[1], picked);
  assert.equal(Math.round(after[0].h), 20);
  assert.equal(Math.abs(turn(after[0], after[1])), 180);
  assert.notEqual(hsvToHex(after[0]), hsvToHex(before[0]));

  const triad = recolour(harmony(base, 'triad', 3), 2, { h: 300, s: 1, v: 1 }, 'triad');
  assert.deepEqual(triad.map((colour) => Math.round(colour.h)), [60, 180, 300]);
});

test('a custom palette changes only the colour that was edited', () => {
  const before = harmony(base, 'triad', 3);
  const after = recolour(before, 1, { h: 5, s: 1, v: 1 }, 'custom');
  assert.deepEqual([after[0], after[2]], [before[0], before[2]]);
  assert.equal(Math.round(after[1].h), 5);
});

test('adding and removing colours', () => {
  const five = resize(harmony(base, 'triad', 3), 5, 'triad');
  assert.deepEqual(five, harmony(base, 'triad', 5));
  const custom = resize(harmony(base, 'triad', 3), 5, 'custom');
  assert.deepEqual(custom.slice(0, 3), harmony(base, 'triad', 3));
  assert.equal(resize(custom, 2, 'custom').length, 2);
});

function picture(parts) {
  const pixels = [];
  for (const [colour, share] of parts) {
    for (let n = 0; n < share; n += 1) pixels.push(...colour, 255);
  }
  return new Uint8ClampedArray(pixels);
}

test('a picture gives back its main colours, most used first', () => {
  const pixels = picture([[[250, 250, 250], 600], [[200, 30, 40], 300], [[20, 60, 180], 100]]);
  assert.deepEqual(extractPalette(pixels, 3), ['#fafafa', '#c81e28', '#143cb4']);
  assert.equal(extractPalette(pixels, 8).length, 3, 'a picture with three colours cannot give eight');
  assert.deepEqual(extractPalette(new Uint8ClampedArray([1, 2, 3, 0]), 3), [], 'see-through pixels are ignored');
});
