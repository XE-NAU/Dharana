import assert from 'node:assert/strict';
import test from 'node:test';
import { isLocalNetwork, parseRoot, rootKey, serverAddress, splitRoute } from '../static/js/routes.js';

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

test('a server on the same network is told from one on the internet', () => {
  for (const address of ['http://127.0.0.1:8780', 'http://192.168.1.20:8780', 'http://10.0.0.7:8781', 'http://172.16.4.2:8780', 'http://localhost:8780']) {
    assert.equal(isLocalNetwork(address), true, address);
  }
  for (const address of ['https://dharana.example', 'http://172.32.0.1:8780', 'http://8.8.8.8:8780', 'https://192.168.1.20', 'http://192.169.1.1', '']) {
    assert.equal(isLocalNetwork(address), false, address);
  }
});

test('a typed server address is made whole', () => {
  assert.equal(serverAddress(' 192.168.1.20:8780 '), 'http://192.168.1.20:8780');
  assert.equal(serverAddress('http://192.168.1.20:8780'), 'http://192.168.1.20:8780');
  assert.equal(serverAddress('dharana.example'), 'https://dharana.example');
  assert.equal(serverAddress('https://dharana.example'), 'https://dharana.example');
});
