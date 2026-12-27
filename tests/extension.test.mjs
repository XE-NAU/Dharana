import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addPick, cleanHex, cleanSource, findDharana, makePick, pickNote, sendWaiting, waiting } from '../extension/queue.js';

function answer(status, body) {
  return { ok: status < 300, status, json: async () => JSON.parse(body) };
}

// Stands in for the browser's fetch. programs says what listens on each port: 'dharana', 'other' or nothing.
// Dharana takes at most `room` colours, then stops answering, as if it had been closed.
function computer(programs, room = Infinity) {
  const got = [];
  const asked = [];
  async function request(url, options = {}) {
    const { port, pathname } = new URL(url);
    asked.push(`${options.method || 'GET'} ${port}${pathname}`);
    const program = programs[port];
    if (!program) throw new TypeError('Failed to fetch');
    if (program === 'other') return answer(200, pathname === '/api/hello' ? '{"app": "something else"}' : '<html>');
    if (pathname === '/api/hello') return answer(200, '{"app": "dharana"}');
    if (program === 'refusing') return answer(403, '{"detail": "no"}');
    if (got.length >= room) throw new TypeError('Failed to fetch');
    got.push(JSON.parse(options.body));
    return answer(200, '{"ok": true}');
  }
  return { request, got, asked };
}

function picked(...colours) {
  let picks = [];
  for (const hex of colours) picks = addPick(picks, makePick(hex, 'example.com'));
  return picks;
}

test('Dharana is found on the first known port that says it is Dharana', async () => {
  const busy = computer({ 8765: 'other', 8767: 'dharana', 8768: 'dharana' });
  assert.equal(await findDharana(busy.request), 'http://127.0.0.1:8767');
  assert.deepEqual(busy.asked, ['GET 8765/api/hello', 'GET 8766/api/hello', 'GET 8767/api/hello']);

  assert.equal(await findDharana(computer({ 8765: 'other', 9000: 'dharana' }).request), null);
});

test('colours picked while Dharana is closed arrive once each when it opens', async () => {
  let picks = picked('#111111', '#222222', '#333333');
  const saves = [];
  const save = async (now) => saves.push(now);

  const closed = computer({});
  let result = await sendWaiting(picks, closed.request, save);
  assert.equal(result.open, false);
  assert.equal(waiting(result.picks).length, 3);
  assert.match(pickNote(result, '#333333'), /^Dharana is closed/);

  const open = computer({ 8766: 'dharana' });
  result = await sendWaiting(result.picks, open.request, save);
  assert.equal(result.open, true);
  assert.deepEqual(open.got.map((colour) => colour.hex), ['#111111', '#222222', '#333333']);
  assert.deepEqual(open.got[0], { id: picks[2].id, hex: '#111111', source: 'example.com' });
  assert.deepEqual(waiting(result.picks), []);
  assert.equal(saves.length, 3);
  assert.deepEqual(saves[2], result.picks);
  assert.equal(pickNote(result, '#333333'), 'Saved #333333 in Dharana.');

  await sendWaiting(result.picks, open.request, save);
  assert.equal(open.got.length, 3);
});

test('when Dharana closes halfway, only the colours that did not arrive are sent again', async () => {
  const picks = picked('#111111', '#222222', '#333333');
  let kept = picks;
  const save = async (now) => {
    kept = now;
  };

  const closing = computer({ 8765: 'dharana' }, 1);
  await sendWaiting(picks, closing.request, save);
  assert.deepEqual(waiting(kept).map((pick) => pick.hex), ['#222222', '#333333']);

  const back = computer({ 8765: 'dharana' });
  await sendWaiting(kept, back.request, save);
  assert.deepEqual(back.got.map((colour) => colour.hex), ['#222222', '#333333']);
  assert.deepEqual(waiting(kept), []);
});

test('a colour Dharana does not take stays waiting', async () => {
  const result = await sendWaiting(picked('#111111'), computer({ 8765: 'refusing' }).request, async () => {});
  assert.equal(result.open, true);
  assert.equal(waiting(result.picks).length, 1);
  assert.match(pickNote(result, '#111111'), /could not save #111111 yet/);
});

test('a colour picked again replaces the older pick and is sent again', () => {
  let picks = picked('#111111', '#222222').map((pick) => ({ ...pick, sent: true }));
  picks = addPick(picks, makePick('#111111', 'other.example'));
  assert.deepEqual(picks.map((pick) => [pick.hex, pick.source, pick.sent]), [
    ['#111111', 'other.example', false],
    ['#222222', 'example.com', true],
  ]);
});

test('a long list drops old colours but never one that is still waiting', () => {
  let picks = picked('#aaaaaa', '#bbbbbb');
  picks = picks.map((pick) => ({ ...pick, sent: pick.hex === '#bbbbbb' }));
  for (let number = 0; number < 40; number += 1) {
    const hex = `#0000${String(number).padStart(2, '0')}`;
    picks = addPick(picks, { ...makePick(hex, 'example.com'), sent: true });
  }
  assert.equal(picks.length, 25);
  assert.equal(picks[0].hex, '#000039');
  assert.deepEqual(waiting(picks).map((pick) => pick.hex), ['#aaaaaa']);
  assert.equal(picks.some((pick) => pick.hex === '#bbbbbb'), false);
});

test('only real colour codes and plain source names are kept', () => {
  assert.equal(cleanHex(' #0D9488 '), '#0d9488');
  for (const bad of ['red', '#12345', '#0d9488ff', 'rgb(1, 2, 3)', '', undefined]) assert.equal(cleanHex(bad), null);

  assert.equal(cleanSource('Docs.Example.com'), 'docs.example.com');
  assert.equal(cleanSource('[::1]'), '[::1]');
  assert.equal(cleanSource('<b>evil</b>.example'), 'bevilb.example');
  assert.equal(cleanSource(''), 'a local page');
  assert.equal(cleanSource(`${'a'.repeat(120)}.example.com`).length, 100);
  assert.match(cleanSource(`${'a'.repeat(120)}.example.com`), /\.example\.com$/);
});
