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

// The root and the node named in an address.
export function splitRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] !== 's') return parts;
  return [parts.slice(0, 3).join('/'), parts[3]];
}

// True for the address of a server on a PC of the same network (or this PC itself), not on the internet.
export function isLocalNetwork(address) {
  return /^http:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
}

// A server address as typed, made whole. One made of numbers is a PC on the same network, reached without https.
export function serverAddress(typed) {
  const address = typed.trim();
  if (/^https?:\/\//i.test(address)) return address;
  return `${/^[\d.]+(:\d+)?$/.test(address) ? 'http' : 'https'}://${address}`;
}
