import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const kept = new Map();
globalThis.localStorage = {
  getItem: (name) => kept.get(name) ?? null,
  setItem: (name, value) => kept.set(name, value),
  removeItem: (name) => kept.delete(name),
};

const { keyFor, resetKeys, setKey, toolFor, watchKeys } = await import('../static/js/shortcuts.js');

beforeEach(() => kept.clear());

test('the same key can mean one tool on the board and another on the drawing page', () => {
  assert.equal(toolFor('board', 'e'), 'erase');
  assert.equal(toolFor('paint', 'e'), 'eraser');
  assert.equal(toolFor('board', 'q'), null);
});

test('a changed key replaces the old one and is remembered', () => {
  assert.equal(setKey('board.draw', 'P'), null);
  assert.equal(keyFor('board.draw'), 'p');
  assert.equal(toolFor('board', 'p'), 'draw');
  assert.equal(toolFor('board', 'd'), null);
  assert.match(kept.get('dharana.keys'), /board\.draw/);
});

test('a key already used in the same place is refused', () => {
  const taken = setKey('board.draw', 'v');
  assert.equal(taken.id, 'board.select');
  assert.equal(keyFor('board.draw'), 'd');
  assert.equal(setKey('paint.brush', 'v'), null);
});

test('a shortcut can be cleared, and only letters and digits are accepted', () => {
  assert.equal(setKey('board.node', ''), null);
  assert.equal(toolFor('board', 'n'), null);
  assert.equal(toolFor('board', ''), null);
  assert.throws(() => setKey('board.node', 'ab'));
  assert.throws(() => setKey('board.node', '+'));
});

test('reset brings the defaults back and watchers hear every change', () => {
  let heard = 0;
  watchKeys(() => { heard += 1; });
  setKey('paint.fill', 'f');
  resetKeys();
  assert.equal(keyFor('paint.fill'), 'g');
  assert.equal(heard, 2);
});
