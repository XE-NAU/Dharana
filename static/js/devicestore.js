// What the desktop app keeps in its database (dharana/store.py), kept in memory for the Android app.
// device.js gives it the rows read from the phone's storage, and is told about every row that changes
// so it can write that row back. Nothing here touches the screen or the storage, so it can be tested on its own.

const KINDS = ['node', 'image', 'video', 'link', 'text', 'stroke', 'edge'];
const ID = /^[A-Za-z0-9-]{8,64}$/;
const HEX = /^#[0-9a-f]{6}$/;
// The pages a file opens in. An Excel sheet needs the desktop app, so on the phone it is a plain file.
const PAGES = { '.txt': 'text', '.png': 'paint', '.pdf': 'pdf' };
const DEFAULT_HEIGHT = 90;
const MARGIN = 60;
const GAP = 24;

// An error as the desktop backend would answer it: 404 for something missing, 400 for something not allowed.
export function problem(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function checkId(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw problem(400, 'That id is not valid');
}

function cleanName(name) {
  const clean = String(name).split(/\s+/).filter(Boolean).join(' ');
  if (!clean) throw problem(400, 'A name is needed');
  return clean.slice(0, 120);
}

function cleanHex(value) {
  const clean = String(value).trim().toLowerCase();
  if (!HEX.test(clean)) throw problem(400, 'A colour is written like #3b5bdb');
  return clean;
}

// What opens for a node: a board of some type, or an editor chosen by the kind of file it holds.
function pageKind(data) {
  const kind = data.type || 'plan';
  if (kind !== 'file' && kind !== 'text') return kind;
  const name = String(data.name || '').toLowerCase();
  const ending = Object.keys(PAGES).find((end) => name.endsWith(end));
  return ending ? PAGES[ending] : 'file';
}

const copy = (value) => JSON.parse(JSON.stringify(value));
const byAge = (rows) => [...rows].sort((a, b) => a.created - b.created);

// An item as the page gets it: without the times and the deleted mark that only the store needs.
function asItem(row) {
  const { id, notebook_id, parent_id, kind, x, y, w, h, data } = row;
  return { id, notebook_id, parent_id, kind, x, y, w, h, data: copy(data) };
}

const storedFiles = (rows) => rows.map((row) => row.data.file).filter(Boolean);

// rows is { notebooks, items, colors, palettes }, each a list. changed(table, id, row) is called for every
// row that was added or changed, and with row null for one that was removed. clock gives the time in milliseconds.
export function createStore(rows = {}, changed = () => {}, clock = Date.now) {
  const tables = {};
  for (const name of ['notebooks', 'items', 'colors', 'palettes']) {
    tables[name] = new Map(byAge(rows[name] || []).map((row) => [row.id, row]));
  }
  const { notebooks, items, colors, palettes } = tables;
  let last = Math.max(0, ...[...notebooks.values(), ...items.values()].map((row) => row.created));

  // Rows are listed in the order they were made, so no two get the same time.
  function stamp() {
    last = Math.max(clock(), last + 1);
    return last;
  }

  function put(table, row) {
    tables[table].set(row.id, row);
    changed(table, row.id, row);
  }

  function drop(table, id) {
    if (tables[table].delete(id)) changed(table, id, null);
  }

  const shown = () => [...items.values()].filter((item) => !item.deleted);

  function listNotebooks() {
    return [...notebooks.values()].map(({ id, name }) => ({ id, name }));
  }

  function createNotebook(id, name) {
    checkId(id);
    if (notebooks.has(id)) throw problem(400, 'That notebook already exists');
    const created = stamp();
    put('notebooks', { id, name: cleanName(name), created, updated: created });
    return { id, name: notebooks.get(id).name };
  }

  function renameNotebook(id, name) {
    const old = notebooks.get(id);
    if (!old) throw problem(404, 'Notebook not found');
    put('notebooks', { ...old, name: cleanName(name), updated: clock() });
    return { id, name: notebooks.get(id).name };
  }

  // Removes a top-level node with everything in it. Returns the stored files that are no longer needed.
  function deleteNotebook(id) {
    if (!notebooks.has(id)) throw problem(404, 'Notebook not found');
    const inside = [...items.values()].filter((item) => item.notebook_id === id);
    for (const item of inside) drop('items', item.id);
    drop('notebooks', id);
    return storedFiles(inside);
  }

  // The nodes from the top board down to one node, as the address line shows them.
  function pathTo(notebookId, nodeId) {
    const path = [];
    while (nodeId !== null) {
      const row = items.get(nodeId);
      if (!row || row.notebook_id !== notebookId || row.kind !== 'node' || row.deleted) throw problem(404, 'Node not found');
      path.unshift({ id: row.id, title: row.data.title || '', type: pageKind(row.data) });
      nodeId = row.parent_id;
    }
    return path;
  }

  // The bullets of each of these nodes: { node id: [{ id, title, done, type, name }] }.
  function childrenOf(nodeIds) {
    const children = {};
    for (const row of shown()) {
      if (row.kind !== 'node' || !nodeIds.includes(row.parent_id)) continue;
      const { title = '', done, name = '' } = row.data;
      children[row.parent_id] ??= [];
      children[row.parent_id].push({ id: row.id, title, done: Boolean(done), type: pageKind(row.data), name });
    }
    return children;
  }

  // Everything needed to show one board: the top board of a node, or the board inside one of its nodes.
  function canvas(notebookId, parentId = null) {
    const notebook = notebooks.get(notebookId);
    if (!notebook) throw problem(404, 'Notebook not found');
    const path = pathTo(notebookId, parentId);
    const here = shown().filter((item) => item.notebook_id === notebookId && item.parent_id === parentId);
    const cards = new Set(here.filter((item) => item.kind !== 'edge').map((item) => item.id));
    // An arrow shows only while both cards it joins are there.
    const list = here.filter((item) => item.kind !== 'edge' || (cards.has(item.data.from) && cards.has(item.data.to)));
    return {
      notebook: { id: notebook.id, name: notebook.name },
      path,
      board: path.length ? path[path.length - 1].type : 'plan',
      node: parentId === null ? {} : copy(items.get(parentId).data),
      items: list.map(asItem),
      children: childrenOf(list.filter((item) => item.kind === 'node').map((item) => item.id)),
    };
  }

  // Where a new card goes when no place was given: under the lowest card on its board.
  function freeSpot(notebookId, parentId) {
    const boxes = shown().filter(
      (item) => item.notebook_id === notebookId && item.parent_id === parentId && item.kind !== 'edge' && item.kind !== 'stroke',
    );
    if (!boxes.length) return { x: MARGIN, y: MARGIN };
    return { x: MARGIN, y: Math.max(...boxes.map((item) => item.y + (item.h > 0 ? item.h : DEFAULT_HEIGHT))) + GAP };
  }

  function createItem(item) {
    checkId(item.id);
    if (!KINDS.includes(item.kind)) throw problem(400, 'Unknown kind of item');
    if (items.has(item.id)) throw problem(400, 'That item already exists');
    const parentId = item.parent_id ?? null;
    if (!notebooks.has(item.notebook_id)) throw problem(404, 'Notebook not found');
    const parent = parentId === null ? null : items.get(parentId);
    if (parentId !== null && (!parent || parent.notebook_id !== item.notebook_id || parent.kind !== 'node')) {
      throw problem(404, 'Parent node not found');
    }
    const placed = item.x == null || item.y == null ? freeSpot(item.notebook_id, parentId) : { x: item.x, y: item.y };
    const created = stamp();
    const row = {
      id: item.id,
      notebook_id: item.notebook_id,
      parent_id: parentId,
      kind: item.kind,
      ...placed,
      w: item.w || 0,
      h: item.h || 0,
      data: copy(item.data || {}),
      deleted: false,
      created,
      updated: created,
    };
    put('items', row);
    return asItem(row);
  }

  // Changes an item. In data, a value of null takes that entry away and anything else replaces it.
  // deleted: true hides the item and deleted: false brings it back, which is how undo works.
  function updateItem(id, changes) {
    const old = items.get(id);
    if (!old) throw problem(404, 'Item not found');
    const row = { ...old, data: { ...old.data }, updated: clock() };
    for (const [key, value] of Object.entries(changes.data || {})) {
      if (value === null) delete row.data[key];
      else row.data[key] = copy(value);
    }
    for (const key of ['x', 'y', 'w', 'h']) if (changes[key] != null) row[key] = changes[key];
    if (changes.deleted != null) row.deleted = Boolean(changes.deleted);
    put('items', row);
    return asItem(row);
  }

  // Removes for good what was deleted longer ago than maxAge milliseconds, with everything inside it
  // and the arrows that led to it. Returns the stored files that are no longer needed.
  function purge(maxAge) {
    const cutoff = clock() - maxAge;
    const gone = new Set([...items.values()].filter((item) => item.deleted && item.updated < cutoff).map((item) => item.id));
    if (!gone.size) return [];
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of items.values()) {
        if (gone.has(item.id) || !gone.has(item.parent_id)) continue;
        gone.add(item.id);
        grew = true;
      }
    }
    const rows = [...gone].map((id) => items.get(id));
    for (const item of items.values()) {
      if (item.kind === 'edge' && (gone.has(item.data.from) || gone.has(item.data.to))) gone.add(item.id);
    }
    for (const id of gone) drop('items', id);
    return storedFiles(rows);
  }

  // The stored file an item holds.
  function fileOf(itemId) {
    const row = items.get(itemId);
    if (!row || row.deleted || !row.data.file) throw problem(404, 'There is no file here');
    return row.data.file;
  }

  // True while any item, deleted ones too, still points to a stored file.
  function usesFile(stored) {
    return [...items.values()].some((item) => JSON.stringify(item.data).includes(`"${stored}"`));
  }

  function listColors() {
    return {
      saved: [...colors.values()].map(({ id, hex, source }) => ({ id, hex, source })),
      palettes: [...palettes.values()].map((row) => ({ id: row.id, name: row.name, colors: [...row.colors] })),
    };
  }

  function saveColor(id, value) {
    checkId(id);
    const hex = cleanHex(value);
    if (![...colors.values()].some((row) => row.hex === hex)) put('colors', { id, hex, source: '', created: stamp() });
  }

  function savePalette(id, name, list) {
    checkId(id);
    const old = palettes.get(id);
    put('palettes', { id, name: cleanName(name), colors: list.map(cleanHex).slice(0, 64), created: old ? old.created : stamp() });
  }

  return {
    notebooks: listNotebooks,
    createNotebook,
    renameNotebook,
    deleteNotebook,
    canvas,
    createItem,
    updateItem,
    purge,
    fileOf,
    usesFile,
    colors: listColors,
    saveColor,
    deleteColor: (id) => drop('colors', id),
    savePalette,
    deletePalette: (id) => drop('palettes', id),
  };
}
