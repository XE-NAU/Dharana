import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../static/js/devicestore.js';

const ROOT = '6f1c2d3e-0000-4000-8000-000000000001';
const id = (number) => `6f1c2d3e-0000-4000-8000-0000000001${String(number).padStart(2, '0')}`;
const DAY = 24 * 60 * 60 * 1000;

// A store with one top-level node, a clock that can be moved, and a list of every row that was written.
function start() {
  const time = { now: 1000 };
  const written = [];
  const store = createStore({}, (table, rowId, row) => written.push([table, rowId, row]), () => time.now);
  store.createNotebook(ROOT, '  Trip   plan ');
  const add = (number, fields = {}) => store.createItem({ id: id(number), notebook_id: ROOT, kind: 'node', x: 0, y: 0, data: {}, ...fields });
  return { store, time, written, add };
}

test('a board lists its cards in the order they were made, with the bullets of each node', () => {
  const { store, add } = start();
  add(1, { data: { title: 'Pack', type: 'plan' } });
  add(2, { kind: 'text', data: { text: 'Leave on Friday' } });
  add(3, { parent_id: id(1), data: { title: 'Passport', done: true } });
  add(4, { parent_id: id(1), data: { title: 'Notes', type: 'file', name: 'Notes.txt', file: 'a'.repeat(32) } });
  add(5, { parent_id: id(1), data: { title: 'Costs', type: 'file', name: 'Costs.xlsx' } });
  add(6, { parent_id: id(1), data: { title: 'Ticket', type: 'file', name: 'Ticket.PDF' } });
  const board = store.canvas(ROOT);
  assert.deepEqual(board.notebook, { id: ROOT, name: 'Trip plan' });
  assert.deepEqual([board.board, board.path, board.node], ['plan', [], {}]);
  assert.deepEqual(board.items.map((item) => item.id), [id(1), id(2)]);
  assert.deepEqual(board.items[0], { id: id(1), notebook_id: ROOT, parent_id: null, kind: 'node', x: 0, y: 0, w: 0, h: 0, data: { title: 'Pack', type: 'plan' } });
  assert.deepEqual(board.children, {
    [id(1)]: [
      { id: id(3), title: 'Passport', done: true, type: 'plan', name: '' },
      { id: id(4), title: 'Notes', done: false, type: 'text', name: 'Notes.txt' },
      // An Excel sheet cannot be opened on the phone, so there it counts as a plain file.
      { id: id(5), title: 'Costs', done: false, type: 'file', name: 'Costs.xlsx' },
      { id: id(6), title: 'Ticket', done: false, type: 'pdf', name: 'Ticket.PDF' },
    ],
  });
});

test('the board inside a node knows the way to it and what kind of page it is', () => {
  const { store, add } = start();
  add(1, { data: { title: 'Pack' } });
  add(2, { parent_id: id(1), data: { title: 'Ideas', type: 'board' } });
  add(3, { parent_id: id(2), kind: 'stroke', data: { points: [1, 2] } });
  const board = store.canvas(ROOT, id(2));
  assert.deepEqual(board.path, [{ id: id(1), title: 'Pack', type: 'plan' }, { id: id(2), title: 'Ideas', type: 'board' }]);
  assert.equal(board.board, 'board');
  assert.deepEqual(board.node, { title: 'Ideas', type: 'board' });
  assert.deepEqual(board.items.map((item) => item.kind), ['stroke']);
  assert.throws(() => store.canvas(ROOT, id(9)), { status: 404 });
  assert.throws(() => store.canvas(id(9)), { status: 404 });
});

test('an update merges into data, and null takes an entry away', () => {
  const { store, add } = start();
  add(1, { x: 5, y: 6, data: { title: 'Pack', link: 'https://example.com', done: false } });
  const changed = store.updateItem(id(1), { x: 40, data: { done: true, link: null, fontSize: 18 } });
  assert.deepEqual([changed.x, changed.y], [40, 6]);
  assert.deepEqual(changed.data, { title: 'Pack', done: true, fontSize: 18 });
  assert.deepEqual(store.canvas(ROOT).items[0].data, changed.data);
  assert.throws(() => store.updateItem(id(9), { x: 1 }), { status: 404 });
});

test('a deleted card leaves the board with its arrows, and undo brings both back in place', () => {
  const { store, add } = start();
  add(1);
  add(2);
  add(3, { kind: 'edge', data: { from: id(1), to: id(2) } });
  add(4);
  store.updateItem(id(2), { deleted: true });
  assert.deepEqual(store.canvas(ROOT).items.map((item) => item.id), [id(1), id(4)]);
  store.updateItem(id(2), { deleted: false });
  assert.deepEqual(store.canvas(ROOT).items.map((item) => item.id), [id(1), id(2), id(3), id(4)]);
});

test('what was deleted a month ago is removed for good, with what was inside it', () => {
  const { store, time, written, add } = start();
  add(1, { data: { file: 'a'.repeat(32) } });
  add(2, { parent_id: id(1), data: { file: 'b'.repeat(32) } });
  add(3);
  add(4, { kind: 'edge', data: { from: id(1), to: id(3) } });
  add(5, { data: { file: 'c'.repeat(32) } });
  store.updateItem(id(1), { deleted: true });
  time.now += 31 * DAY;
  store.updateItem(id(5), { deleted: true });
  written.length = 0;
  assert.deepEqual(store.purge(30 * DAY).sort(), ['a'.repeat(32), 'b'.repeat(32)]);
  assert.deepEqual(written.map(([table, rowId, row]) => [table, rowId, row]).sort(), [id(1), id(2), id(4)].map((gone) => ['items', gone, null]));
  // Deleted a moment ago: still there for undo, and its file is still in use.
  assert.equal(store.usesFile('c'.repeat(32)), true);
  assert.equal(store.usesFile('a'.repeat(32)), false);
  assert.deepEqual(store.purge(30 * DAY), []);
});

test('rows read back from storage give the same boards, and new rows come after them', () => {
  const { store, written, add } = start();
  add(1, { data: { title: 'First' } });
  add(2, { data: { title: 'Second' } });
  store.saveColor(id(7), '#3B5BDB');
  store.savePalette(id(8), 'Sea', ['#112233']);
  const kept = { notebooks: [], items: [], colors: [], palettes: [] };
  for (const [table, , row] of written) kept[table].push(row);
  // Storage gives rows back in the order of their ids, not the order they were made.
  kept.items.reverse();
  const again = createStore(kept, () => {}, () => 0);
  again.createItem({ id: id(3), notebook_id: ROOT, kind: 'node', data: { title: 'Third' } });
  assert.deepEqual(again.canvas(ROOT).items.map((item) => item.data.title), ['First', 'Second', 'Third']);
  assert.deepEqual(again.canvas(ROOT).items[2].y, 90 + 24);
  assert.deepEqual(again.colors(), { saved: [{ id: id(7), hex: '#3b5bdb', source: '' }], palettes: [{ id: id(8), name: 'Sea', colors: ['#112233'] }] });
  assert.deepEqual(again.deleteNotebook(ROOT), []);
  assert.deepEqual(again.notebooks(), []);
});
