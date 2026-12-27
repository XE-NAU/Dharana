import assert from 'node:assert/strict';
import test from 'node:test';

import { floodFill } from '../static/js/fill.js';
import { cellName, compute, display, parseCell } from '../static/js/formula.js';
import { continueList, renumber, shiftLines, toggleList } from '../static/js/lists.js';

const sheet = (cells) => compute(new Map(Object.entries(cells)));

test('cells are named like a spreadsheet', () => {
  assert.equal(cellName(0, 0), 'A1');
  assert.equal(cellName(11, 27), 'AB12');
  assert.deepEqual(parseCell('$ab$12'), { row: 11, col: 27 });
});

test('addition and SUM over a range', () => {
  const shown = sheet({ A1: '10', A2: '2.5', A3: 4, B1: '=A1+A2*2', B2: '=SUM(A1:A3)', B3: '=(A1-A3)/A2', B4: '=SUM(A1:A3, 100)' });
  assert.equal(shown.get('B1'), 15);
  assert.equal(shown.get('B2'), 16.5);
  assert.equal(shown.get('B3'), 2.4);
  assert.equal(shown.get('B4'), 116.5);
});

test('formulas follow other formulas, empty cells count as zero, text is skipped by SUM', () => {
  const shown = sheet({ A1: 'Rent', A2: '1,200', A3: '=A2*2', B1: '=SUM(A1:A9)', B2: '=A9+1', B3: '=AVERAGE(A2:A3)', B4: '=MAX(A2:A3)-MIN(A2:A3)', B5: '=COUNT(A1:A9)' });
  assert.equal(shown.get('A2'), 1200);
  assert.equal(shown.get('B1'), 3600);
  assert.equal(shown.get('B2'), 1);
  assert.equal(shown.get('B3'), 1800);
  assert.equal(shown.get('B4'), 1200);
  assert.equal(shown.get('B5'), 2);
});

test('mistakes show an error instead of a number', () => {
  const shown = sheet({ A1: 'word', A2: '=A1+1', A3: '=1/0', A4: '=A5', A5: '=A4', A6: '=NOPE(1)', A7: '=2+', A8: '=A3+1', A9: '=SUM(A3:A3)' });
  assert.equal(shown.get('A2'), '#VALUE');
  assert.equal(shown.get('A3'), '#DIV/0');
  assert.equal(shown.get('A4'), '#CYCLE');
  assert.equal(shown.get('A6'), '#NAME');
  assert.equal(shown.get('A7'), '#ERROR');
  assert.equal(shown.get('A8'), '#DIV/0');
  assert.equal(shown.get('A9'), '#DIV/0');
});

test('numbers are shown without rounding noise', () => {
  assert.equal(display(sheet({ A1: '=0.1+0.2' }).get('A1')), '0.3');
  assert.equal(display('Rent'), 'Rent');
});

test('selected lines become a bullet list and back', () => {
  const text = 'Shopping\nmilk\neggs\nEnd';
  const listed = toggleList(text, 9, 18, false);
  assert.equal(listed.text, 'Shopping\n\u2022 milk\n\u2022 eggs\nEnd');
  assert.equal(listed.text.slice(listed.start, listed.end), '\u2022 milk\n\u2022 eggs');
  assert.equal(toggleList(listed.text, listed.start, listed.end, false).text, text);
});

test('a numbered list counts up, and a bullet list can be switched to numbers', () => {
  assert.equal(toggleList('a\nb\nc', 0, 5, true).text, '1. a\n2. b\n3. c');
  assert.equal(toggleList('\u2022 a\n\u2022 b', 0, 7, true).text, '1. a\n2. b');
});

test('Enter continues a list and an empty item ends it', () => {
  const next = continueList('1. one\n2. two', 13);
  assert.equal(next.text, '1. one\n2. two\n3. ');
  assert.equal(next.at, next.text.length);
  const split = continueList('1. one two\n2. last', 6);
  assert.equal(split.text, '1. one\n2. two\n3. last');
  assert.deepEqual(continueList('\u2022 a\n\u2022 ', 6), { text: '\u2022 a\n', at: 4 });
  assert.equal(continueList('plain line', 5), null);
});

test('Tab starts a list inside a list with its own numbers', () => {
  const inner = shiftLines('1. a\n2. b\n3. c\n4. d', 5, 14, false);
  assert.equal(inner.text, '1. a\n    1. b\n    2. c\n2. d');
  assert.equal(shiftLines(inner.text, 5, 24, true).text, '1. a\n2. b\n3. c\n4. d');
});

test('numbering restarts after an ordinary line', () => {
  assert.equal(renumber('5. a\n9. b\nnote\n7. c'), '1. a\n2. b\nnote\n1. c');
});

function picture(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const pixels = new Uint8ClampedArray(width * height * 4);
  rows.join('').split('').forEach((mark, index) => pixels.set(mark === '#' ? [0, 0, 0, 255] : [255, 255, 255, 255], index * 4));
  return { pixels, width, height };
}

function marks({ pixels, width, height }) {
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    let row = '';
    for (let x = 0; x < width; x += 1) {
      const [r, g] = pixels.slice((y * width + x) * 4);
      row += r === 255 && g === 0 ? 'R' : r === 0 ? '#' : '.';
    }
    rows.push(row);
  }
  return rows;
}

test('the fill bucket stays inside a closed outline', () => {
  const image = picture(['.......', '.#####.', '.#...#.', '.#.#.#.', '.#...#.', '.#####.', '.......']);
  assert.ok(floodFill(image.pixels, image.width, image.height, 2, 2, [255, 0, 0, 255]));
  assert.deepEqual(marks(image), ['.......', '.#####.', '.#RRR#.', '.#R#R#.', '.#RRR#.', '.#####.', '.......']);
});

test('filling an empty layer puts the colour under the soft edge of a stroke', () => {
  const pixels = new Uint8ClampedArray(7 * 4);
  pixels.set([0, 0, 0, 60], 2 * 4);
  pixels.set([0, 0, 0, 160], 3 * 4);
  pixels.set([0, 0, 0, 255], 4 * 4);
  assert.ok(floodFill(pixels, 7, 1, 0, 0, [255, 0, 0, 255]));
  const at = (x) => [...pixels.slice(x * 4, x * 4 + 4)];
  assert.deepEqual([at(0), at(1)], [[255, 0, 0, 255], [255, 0, 0, 255]]);
  assert.deepEqual([at(2), at(3)], [[195, 0, 0, 255], [95, 0, 0, 255]]);
  assert.deepEqual([at(4), at(5), at(6)], [[0, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]);
});

test('the fill bucket floods everything it can reach, and does nothing on its own colour', () => {
  const image = picture(['..#..', '..#..', '.....']);
  floodFill(image.pixels, image.width, image.height, 0, 0, [255, 0, 0, 255]);
  assert.deepEqual(marks(image), ['RR#RR', 'RR#RR', 'RRRRR']);
  assert.equal(floodFill(image.pixels, image.width, image.height, 0, 0, [255, 0, 0, 255]), false);
});
