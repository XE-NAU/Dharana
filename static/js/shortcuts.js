// Every tool shortcut lives here, so Settings can show and change them.
// The part of the id before the dot is the place it works in: the board or the drawing page.
export const SHORTCUTS = [
  { id: 'board.select', group: 'Board', label: 'Select', key: 'v' },
  { id: 'board.node', group: 'Board', label: 'Node', key: 'n' },
  { id: 'board.text', group: 'Board', label: 'Text', key: 't' },
  { id: 'board.draw', group: 'Board', label: 'Draw', key: 'd' },
  { id: 'board.erase', group: 'Board', label: 'Erase', key: 'e' },
  { id: 'board.connect', group: 'Board', label: 'Connect', key: 'c' },
  { id: 'paint.brush', group: 'Drawing', label: 'Brush', key: 'b' },
  { id: 'paint.eraser', group: 'Drawing', label: 'Eraser', key: 'e' },
  { id: 'paint.fill', group: 'Drawing', label: 'Fill', key: 'g' },
  { id: 'paint.line', group: 'Drawing', label: 'Line', key: 'l' },
  { id: 'paint.box', group: 'Drawing', label: 'Box', key: 'r' },
  { id: 'paint.oval', group: 'Drawing', label: 'Oval', key: 'o' },
  { id: 'paint.picker', group: 'Drawing', label: 'Picker', key: 'i' },
  { id: 'paint.select', group: 'Drawing', label: 'Select area', key: 's' },
  { id: 'paint.swap', group: 'Drawing', label: 'Swap the two colours', key: 'x' },
];

const STORE = 'dharana.keys';
const watchers = [];

function changed() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
}

const place = (id) => id.split('.')[0];

export function keyFor(id) {
  return changed()[id] ?? SHORTCUTS.find((entry) => entry.id === id).key;
}

// The tool a key stands for on the board ('board') or the drawing page ('paint'), or null.
export function toolFor(where, key) {
  const found = key && SHORTCUTS.find((entry) => place(entry.id) === where && keyFor(entry.id) === key);
  return found ? found.id.slice(where.length + 1) : null;
}

// Gives a shortcut a new key: one letter or digit, or '' for none.
// When another shortcut in the same place already has that key, nothing changes and that shortcut is returned.
export function setKey(id, key) {
  const wanted = String(key).toLowerCase();
  if (wanted && !/^[a-z0-9]$/.test(wanted)) throw new Error('A shortcut is one letter or digit.');
  const taken = wanted && SHORTCUTS.find((entry) => entry.id !== id && place(entry.id) === place(id) && keyFor(entry.id) === wanted);
  if (taken) return taken;
  localStorage.setItem(STORE, JSON.stringify({ ...changed(), [id]: wanted }));
  for (const watcher of watchers) watcher();
  return null;
}

export function resetKeys() {
  localStorage.removeItem(STORE);
  for (const watcher of watchers) watcher();
}

export function watchKeys(callback) {
  watchers.push(callback);
}
