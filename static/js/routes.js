// Addresses of shared boards. A local board is "#/<root>/<node>". A shared one is "#/s/<space>/<root>/<node>",
// and everywhere in the app its top-level node goes by the one key "s/<space>/<root>".

export function rootKey(spaceId, id) {
  return `s/${spaceId}/${id}`;
}

// The space and the node inside a root key. spaceId is null for a local node.
export function parseRoot(key) {
  const [mark, spaceId, id] = String(key ?? '').split('/');
  if (mark !== 's' || !id) return { spaceId: null, id: key };
  return { spaceId, id };
}

// True for an address on a home or office network, or this device itself:
// 10.x.x.x, 172.16 to 172.31, 192.168.x.x, 169.254.x.x and 127.x.x.x. A name is never one.
export function isPrivateHost(host) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const [a, b, c, d] = host.split('.').map(Number);
  if (Math.max(a, b, c, d) > 255) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

// The root and the node named in an address.
export function splitRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] !== 's') return parts;
  return [parts.slice(0, 3).join('/'), parts[3]];
}
