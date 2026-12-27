import assert from 'node:assert/strict';
import test from 'node:test';

import { tidy } from '../static/js/shapes.js';

// Small repeatable wobble, like an unsteady hand.
function wobble(seed) {
  let state = seed;
  return (size) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return (state / 2147483648 - 0.5) * 2 * size;
  };
}

function path(count, at, shake = 3, seed = 7) {
  const jitter = wobble(seed);
  const points = [];
  for (let i = 0; i <= count; i += 1) {
    const [x, y] = at(i / count);
    points.push(x + jitter(shake), y + jitter(shake));
  }
  return points;
}

test('a shaky line becomes a straight one between its ends', () => {
  const shape = tidy(path(40, (t) => [20 + t * 300, 50 + t * 120]));
  assert.equal(shape.name, 'line');
  assert.equal(shape.points.length, 4);
  assert.ok(shape.straight);
});

test('an almost level line is made level', () => {
  const shape = tidy(path(40, (t) => [20 + t * 300, 80 + t * 6], 1));
  assert.equal(shape.points[1], shape.points[3]);
});

test('a rough circle becomes a perfect circle', () => {
  const rough = path(60, (t) => [200 + 82 * Math.cos(t * 6.4), 150 + 76 * Math.sin(t * 6.4)]);
  const shape = tidy(rough);
  assert.equal(shape.name, 'circle');
  const radii = [];
  for (let i = 0; i < shape.points.length; i += 2) radii.push(Math.hypot(shape.points[i] - 200, shape.points[i + 1] - 150));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 8, 'every point is the same distance from the middle');
});

test('a stretched loop becomes an oval, not a circle', () => {
  const shape = tidy(path(60, (t) => [200 + 140 * Math.cos(t * 6.3), 150 + 60 * Math.sin(t * 6.3)]));
  assert.equal(shape.name, 'oval');
});

test('a rough box becomes a rectangle with four corners', () => {
  const side = (t) => {
    const lap = (t * 4) % 4;
    if (lap < 1) return [100 + lap * 240, 100];
    if (lap < 2) return [340, 100 + (lap - 1) * 130];
    if (lap < 3) return [340 - (lap - 2) * 240, 230];
    return [100, 230 - (lap - 3) * 130];
  };
  const shape = tidy(path(80, side));
  assert.equal(shape.name, 'rectangle');
  assert.equal(shape.points.length, 10);
  assert.ok(shape.straight);
});

test('scribbles, curves and dots are left as drawn', () => {
  const wave = path(60, (t) => [50 + t * 300, 100 + 60 * Math.sin(t * 12)]);
  const arc = path(40, (t) => [200 + 90 * Math.cos(t * 3.4), 150 + 90 * Math.sin(t * 3.4)]);
  const star = path(50, (t) => [200 + (40 + 60 * (Math.round(t * 10) % 2)) * Math.cos(t * 6.3), 150 + (40 + 60 * (Math.round(t * 10) % 2)) * Math.sin(t * 6.3)], 0);
  assert.equal(tidy(wave), null);
  assert.equal(tidy(arc), null);
  assert.equal(tidy(star), null);
  assert.equal(tidy([10, 10, 12, 11, 13, 12]), null);
});
