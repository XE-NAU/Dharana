import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_BYTES, MAX_STEPS, canRedo, canUndo, forgetSteps, lastStep, record, stepBack, stepForth } from '../static/js/painthistory.js';
import {
  anchorOffset,
  changedBox,
  clip,
  copyName,
  draggedSize,
  fitScale,
  freshName,
  inside,
  matchSide,
  moved,
  nextZoom,
  rectBetween,
  sizeProblem,
  stepsBetween,
} from '../static/js/paintmath.js';

test('a picture is 16 to 4000 pixels each way, in whole pixels', () => {
  assert.equal(sizeProblem(16, 4000), '');
  assert.match(sizeProblem(15, 800), /between 16 and 4000/);
  assert.match(sizeProblem(1280, 4001), /between 16 and 4000/);
  assert.match(sizeProblem(100.5, 100), /whole numbers/);
  assert.match(sizeProblem(NaN, 100), /whole numbers/);
});

test('many layers leave less room for a large picture', () => {
  assert.equal(sizeProblem(4000, 4000, 10), '');
  assert.match(sizeProblem(4000, 4000, 11), /too large for a picture with 11 layers/);
});

test('a handle changes only its own side and stops at the limits', () => {
  assert.deepEqual(draggedSize(1280, 800, 'right', 100.4, 999), { width: 1380, height: 800 });
  assert.deepEqual(draggedSize(1280, 800, 'bottom', 999, -100), { width: 1280, height: 700 });
  assert.deepEqual(draggedSize(1280, 800, 'corner', -5000, 5000), { width: 16, height: 4000 });
});

test('keeping proportions fills in the other side', () => {
  assert.deepEqual(matchSide(1280, 800, 'width', 640), { width: 640, height: 400 });
  assert.deepEqual(matchSide(1280, 800, 'height', 200), { width: 320, height: 200 });
  assert.deepEqual(matchSide(4000, 16, 'width', 20), { width: 20, height: 1 });
});

test('the anchor says where the old picture stays on the new canvas', () => {
  assert.deepEqual(anchorOffset(100, 100, 300, 200, [0, 0]), { x: 0, y: 0 });
  assert.deepEqual(anchorOffset(100, 100, 300, 200, [1, 1]), { x: 100, y: 50 });
  assert.deepEqual(anchorOffset(100, 100, 300, 200, [2, 2]), { x: 200, y: 100 });
  assert.deepEqual(anchorOffset(300, 200, 100, 100, [2, 1]), { x: -200, y: -50 });
});

test('a selection is a whole-pixel rectangle inside the picture, whichever way it is dragged', () => {
  assert.deepEqual(rectBetween({ x: 10.2, y: 20.7 }, { x: 30.1, y: 40.5 }, 100, 100), { x: 10, y: 20, w: 21, h: 21 });
  assert.deepEqual(rectBetween({ x: 30.1, y: 40.5 }, { x: 10.2, y: 20.7 }, 100, 100), { x: 10, y: 20, w: 21, h: 21 });
  assert.deepEqual(rectBetween({ x: -50, y: -5 }, { x: 150, y: 20 }, 100, 100), { x: 0, y: 0, w: 100, h: 20 });
  assert.deepEqual(rectBetween({ x: 120, y: 10 }, { x: 150, y: 20 }, 100, 100).w, 0);
});

test('inside and clip follow the edges of a rectangle', () => {
  const rect = { x: 10, y: 10, w: 20, h: 20 };
  assert.equal(inside(rect, { x: 10, y: 10 }), true);
  assert.equal(inside(rect, { x: 29.9, y: 29.9 }), true);
  assert.equal(inside(rect, { x: 30, y: 15 }), false);
  assert.deepEqual(clip({ x: -10, y: 90, w: 30, h: 30 }, 100, 100), { x: 0, y: 90, w: 20, h: 10 });
  assert.equal(clip({ x: 100, y: 0, w: 30, h: 30 }, 100, 100), null);
});

test('only the rectangle that changed is found', () => {
  const before = new Uint8ClampedArray(6 * 5 * 4);
  const after = new Uint8ClampedArray(before);
  assert.equal(changedBox(before, after, 6, 5), null);
  after[(1 * 6 + 2) * 4 + 3] = 255;
  assert.deepEqual(changedBox(before, after, 6, 5), { x: 2, y: 1, w: 1, h: 1 });
  after[(4 * 6 + 5) * 4] = 9;
  after[(3 * 6 + 0) * 4 + 1] = 9;
  assert.deepEqual(changedBox(before, after, 6, 5), { x: 0, y: 1, w: 6, h: 4 });
});

test('the eraser path has no gaps and ends where the pointer is', () => {
  const spots = stepsBetween({ x: 2.4, y: 3 }, { x: 40.2, y: -11.7 });
  assert.deepEqual(spots[spots.length - 1], { x: 40, y: -12 });
  let last = { x: 2, y: 3 };
  for (const spot of spots) {
    assert.ok(Math.abs(spot.x - last.x) <= 1 && Math.abs(spot.y - last.y) <= 1);
    last = spot;
  }
  assert.deepEqual(stepsBetween({ x: 5.6, y: 5.4 }, { x: 5.6, y: 5.4 }), [{ x: 6, y: 5 }]);
});

test('layers move up and down without losing one', () => {
  assert.deepEqual(moved(['paper', 'ink', 'sky'], 0, 2), ['ink', 'sky', 'paper']);
  assert.deepEqual(moved(['paper', 'ink', 'sky'], 2, 1), ['paper', 'sky', 'ink']);
});

test('new and copied layers get names no other layer has', () => {
  assert.equal(freshName(['Background']), 'Layer 2');
  assert.equal(freshName(['Background', 'Layer 3', 'Ink']), 'Layer 4');
  assert.equal(freshName(['Layer 3', 'Layer 4']), 'Layer 5');
  assert.equal(copyName('Sky', ['Sky']), 'Sky copy');
  assert.equal(copyName('Sky copy', ['Sky', 'Sky copy']), 'Sky copy 2');
  assert.equal(copyName('Sky copy 2', ['Sky', 'Sky copy', 'Sky copy 2']), 'Sky copy 3');
});

test('zoom fits the picture and steps through fixed sizes', () => {
  assert.equal(fitScale(1280, 800, 640, 1000), 0.5);
  assert.equal(fitScale(100, 100, 640, 1000), 1);
  assert.equal(nextZoom(0.63, 1), 0.75);
  assert.equal(nextZoom(0.63, -1), 0.5);
  assert.equal(nextZoom(1, 1), 1.5);
  assert.equal(nextZoom(8, 1), 8);
  assert.equal(nextZoom(0.1, -1), 0.1);
});

test('undo and redo walk through the steps, and a new step ends redo', () => {
  forgetSteps();
  assert.equal(stepBack(), null);
  record({ name: 'a' });
  record({ name: 'b' });
  assert.equal(stepBack().name, 'b');
  assert.equal(stepBack().name, 'a');
  assert.equal(canUndo(), false);
  assert.equal(stepForth().name, 'a');
  record({ name: 'c' });
  assert.equal(canRedo(), false);
  assert.equal(stepForth(), null);
  assert.equal(lastStep().name, 'c');
});

test('old steps are dropped when there are too many or they are too heavy', () => {
  forgetSteps();
  for (let number = 0; number < MAX_STEPS + 5; number += 1) record({ number, bytes: 10 });
  let count = 0;
  let oldest = null;
  for (let step = stepBack(); step; step = stepBack()) {
    count += 1;
    oldest = step.number;
  }
  assert.equal(count, MAX_STEPS);
  assert.equal(oldest, 5);

  forgetSteps();
  record({ number: 1, bytes: MAX_BYTES * 0.6 });
  record({ number: 2, bytes: MAX_BYTES * 0.6 });
  assert.equal(stepBack().number, 2);
  assert.equal(stepBack(), null);
  record({ number: 3, bytes: MAX_BYTES * 2 });
  assert.equal(stepBack().number, 3);
});
