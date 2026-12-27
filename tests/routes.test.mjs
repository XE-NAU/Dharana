import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRoot, rootKey, splitRoute } from '../static/js/routes.js';

const ROOT = '6f1c2d3e-0000-4000-8000-000000000001';
const NODE = '6f1c2d3e-0000-4000-8000-000000000002';

test('a local address gives its root and node as before', () => {
  assert.deepEqual(splitRoute(''), []);
  assert.deepEqual(splitRoute('#/'), []);
  assert.deepEqual(splitRoute(`#/${ROOT}`), [ROOT]);
  assert.deepEqual(splitRoute(`#/${ROOT}/${NODE}`), [ROOT, NODE]);
  assert.deepEqual(splitRoute('#/~colours'), ['~colours']);
});

test('a shared address keeps the space inside the root', () => {
  assert.deepEqual(splitRoute(`#/s/team-1/${ROOT}`), [`s/team-1/${ROOT}`, undefined]);
  assert.deepEqual(splitRoute(`#/s/team-1/${ROOT}/${NODE}`), [`s/team-1/${ROOT}`, NODE]);
});

test('a root key says which space it is in, and a local id says none', () => {
  assert.deepEqual(parseRoot(rootKey('team-1', ROOT)), { spaceId: 'team-1', id: ROOT });
  assert.deepEqual(parseRoot(ROOT), { spaceId: null, id: ROOT });
  assert.deepEqual(parseRoot(null), { spaceId: null, id: null });
  // Half an address is not a shared root.
  assert.deepEqual(parseRoot('s/team-1'), { spaceId: null, id: 's/team-1' });
});

test('the address made from a root key leads back to the same key', () => {
  const key = rootKey('team-1', ROOT);
  assert.deepEqual(splitRoute(`#/${key}/${NODE}`), [key, NODE]);
});
