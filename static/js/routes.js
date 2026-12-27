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
