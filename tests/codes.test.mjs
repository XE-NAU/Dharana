import assert from 'node:assert/strict';
import test from 'node:test';

import { readCode, writeCode } from '../static/js/codes.js';

test('a colour is written as HEX, RGB and HSL', () => {
  assert.equal(writeCode('#3b5bdb', 'HEX'), '#3B5BDB');
  assert.equal(writeCode('#3b5bdb', 'RGB'), '59, 91, 219');
  assert.equal(writeCode('#3b5bdb', 'HSL'), '228, 69%, 55%');
  assert.equal(writeCode('#808080', 'HSL'), '0, 0%, 50%');
  assert.equal(writeCode('#ffffff', 'HSL'), '0, 0%, 100%');
});

test('a typed HEX code may leave out the # or use the short form', () => {
  assert.equal(readCode('#3B5BDB', 'HEX'), '#3b5bdb');
  assert.equal(readCode('  3b5bdb ', 'HEX'), '#3b5bdb');
  assert.equal(readCode('#fa0', 'HEX'), '#ffaa00');
  assert.equal(readCode('#3b5bd', 'HEX'), null);
  assert.equal(readCode('59, 91, 219', 'HEX'), null);
});

test('typed RGB and HSL codes are read, with or without the brackets around them', () => {
  assert.equal(readCode('59, 91, 219', 'RGB'), '#3b5bdb');
  assert.equal(readCode('rgb(255 0 0)', 'RGB'), '#ff0000');
  assert.equal(readCode('0, 100%, 50%', 'HSL'), '#ff0000');
  assert.equal(readCode('hsl(120, 100%, 25%)', 'HSL'), '#008000');
  assert.equal(readCode('240 100 50', 'HSL'), '#0000ff');
});

test('numbers that are out of range or missing are not a colour', () => {
  assert.equal(readCode('256, 0, 0', 'RGB'), null);
  assert.equal(readCode('10, 20', 'RGB'), null);
  assert.equal(readCode('361, 50%, 50%', 'HSL'), null);
  assert.equal(readCode('120, 101%, 50%', 'HSL'), null);
  assert.equal(readCode('', 'HSL'), null);
});

test('what is written in a format reads back as the same colour', () => {
  for (const hex of ['#000000', '#ffffff', '#ff0000', '#1f2328', '#0d9488']) {
    assert.equal(readCode(writeCode(hex, 'HEX'), 'HEX'), hex);
    assert.equal(readCode(writeCode(hex, 'RGB'), 'RGB'), hex);
  }
});
