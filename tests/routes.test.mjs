import assert from 'node:assert/strict';
import test from 'node:test';
import { isPrivateHost, parseRoot, rootKey, splitRoute } from '../static/js/routes.js';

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

test('only an address on a private network counts as one', () => {
  for (const host of ['10.0.2.2', '192.168.18.225', '172.16.0.1', '172.31.255.254', '169.254.3.4', '127.0.0.1']) assert.equal(isPrivateHost(host), true, host);
  for (const host of ['172.32.0.1', '172.15.0.1', '8.8.8.8', '192.169.1.1', '10.0.0.256', '10.0.0', 'localhost', 'office-pc', '10.0.0.1.example.com', '']) {
    assert.equal(isPrivateHost(host), false, host);
  }
});

test('the address made from a root key leads back to the same key', () => {
  const key = rootKey('team-1', ROOT);
  assert.deepEqual(splitRoute(`#/${key}/${NODE}`), [key, NODE]);
});
