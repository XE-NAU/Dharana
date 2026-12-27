// The backend of the Android app. There the page comes out of the app itself, with no Python behind it,
// so this module answers what the desktop backend answers for local nodes, and keeps everything in the
// phone's own storage (IndexedDB). api.js loads it in the Android app only.
import { createStore, problem } from './devicestore.js';

const TABLES = ['notebooks', 'items', 'colors', 'palettes', 'files'];
const KEEP_DELETED = 30 * 24 * 60 * 60 * 1000;
const MAX_LAYERS = 20;
const UNSAFE = /[<>:"/\\|?*\x00-\x1f]/g;
const NO_ROOM = 'That could not be kept on this phone. It may be out of room.';
// What needs the desktop app or a server, and what to say instead of doing it.
const NOT_HERE = [
  [/^\/api\/sheet\//, 'Excel sheets cannot be opened on the phone. Hold a finger on it and choose Download.'],
  [/^\/api\/new-file$/, 'That kind of file cannot be made on the phone.'],
  [/^\/api\/(fetch-image|preview)$/, 'Pictures and previews from the web cannot be fetched on the phone.'],
  [/^\/api\/pdf$/, 'A page cannot be saved as a PDF on the phone.'],
];

let db = null;
let store = null;
// The stored files, by their id: { id, name, blob, layers }. layers is { active, layers, pictures } for a drawing.
const files = new Map();
// An address for each stored file that an <img> can show at once.
const urls = new Map();
// Rows changed by the request being answered, written to storage together before the answer is given.
let pending = [];

function openStorage() {
  return new Promise((resolve, reject) => {
    const asking = indexedDB.open('dharana', 1);
    asking.onupgradeneeded = () => {
      for (const table of TABLES) asking.result.createObjectStore(table, { keyPath: 'id' });
    };
    asking.onsuccess = () => resolve(asking.result);
    asking.onerror = () => reject(problem(500, 'The storage of this phone could not be opened.'));
  });
}

function readAll(table) {
  return new Promise((resolve, reject) => {
    const asking = db.transaction(table).objectStore(table).getAll();
    asking.onsuccess = () => resolve(asking.result);
    asking.onerror = () => reject(problem(500, 'The storage of this phone could not be read.'));
  });
}

// Writes the changed rows in one go, so a request is kept whole or not at all.
function flush() {
  const changes = pending;
  pending = [];
  if (!changes.length) return null;
  return new Promise((resolve, reject) => {
    const writing = db.transaction(TABLES, 'readwrite');
    for (const [table, id, row] of changes) {
      if (row) writing.objectStore(table).put(row);
      else writing.objectStore(table).delete(id);
    }
    writing.oncomplete = resolve;
    writing.onerror = () => reject(problem(507, NO_ROOM));
    writing.onabort = () => reject(problem(507, NO_ROOM));
  });
}

function keep(record) {
  if (urls.has(record.id)) URL.revokeObjectURL(urls.get(record.id));
  files.set(record.id, record);
  urls.set(record.id, URL.createObjectURL(record.blob));
}

function putFile(record) {
  keep(record);
  pending.push(['files', record.id, record]);
}

function removeFiles(ids) {
  for (const id of ids) {
    if (!files.has(id)) continue;
    URL.revokeObjectURL(urls.get(id));
    files.delete(id);
    urls.delete(id);
    pending.push(['files', id, null]);
  }
}

// The stored file an item holds, which must end as given when an ending is asked for.
function fileOf(itemId, ending = '') {
  const record = files.get(store.fileOf(itemId));
  if (!record) throw problem(404, 'File not found');
  if (!record.name.toLowerCase().endsWith(ending)) throw problem(400, 'That file cannot be edited here');
  return record;
}

function safeName(name) {
  const last = String(name || '').split(/[\\/]/).pop();
  return last.replace(UNSAFE, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 120) || 'file';
}

// Keeps a copy of a file. The bytes are read now, because a file chosen on the phone may be gone later.
async function saveFile(file, name) {
  const blob = new Blob([await file.arrayBuffer()], { type: file.type });
  const record = { id: crypto.randomUUID().replaceAll('-', ''), name: safeName(name), blob, layers: null };
  putFile(record);
  return { file: record.id, name: record.name, size: blob.size };
}

function blankPicture(width = 1280, height = 800) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

async function newFile(kind, name) {
  const blank = { txt: () => new Blob([], { type: 'text/plain' }), png: blankPicture }[kind];
  if (!blank) throw problem(400, NOT_HERE[1][1]);
  const full = safeName(name);
  return saveFile(await blank(), full.toLowerCase().endsWith(`.${kind}`) ? full : `${full}.${kind}`);
}

async function readText(itemId) {
  const text = await fileOf(itemId, '.txt').blob.text();
  return { text: text.replace(/^\ufeff/, '') };
}

// Changes what a stored file holds, and notes its new size on the item that holds it.
function replace(itemId, record, blob, layers = null) {
  putFile({ ...record, blob, layers });
  store.updateItem(itemId, { data: { size: blob.size } });
}

// Lines end the Windows way, as the desktop app writes them, so a downloaded file opens well in Notepad.
function writeText(itemId, text) {
  const blob = new Blob([String(text).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')], { type: 'text/plain' });
  replace(itemId, fileOf(itemId, '.txt'), blob);
  return { size: blob.size };
}

// A drawing is its flat picture, which any program can open, and its layers kept beside it.
function saveDrawing(itemId, form) {
  const facts = JSON.parse(form.get('info'));
  const pictures = form.getAll('layers');
  const fits = facts.layers.length >= 1 && facts.layers.length <= MAX_LAYERS && pictures.length === facts.layers.length;
  if (!fits) throw problem(400, 'The layers do not match their pictures');
  replace(itemId, fileOf(itemId, '.png'), form.get('file'), { active: facts.active, layers: facts.layers, pictures });
  return { ok: true };
}

function layersOf(itemId) {
  const kept = fileOf(itemId).layers;
  return kept ? { active: kept.active, layers: kept.layers } : { active: 0, layers: [] };
}

function withColors(change) {
  change();
  return store.colors();
}

// Each request the page makes for a local node: the method, the address, and what answers it.
// The parts of the address in brackets are handed over as a list, then what was sent.
const ROUTES = [
  ['GET', /^\/api\/notebooks$/, () => store.notebooks()],
  ['POST', /^\/api\/notebooks$/, (parts, body) => store.createNotebook(body.id, body.name)],
  ['PATCH', /^\/api\/notebooks\/([^/]+)$/, ([id], body) => store.renameNotebook(id, body.name)],
  ['DELETE', /^\/api\/notebooks\/([^/]+)$/, ([id]) => removeFiles(store.deleteNotebook(id)) || { ok: true }],
  ['GET', /^\/api\/notebooks\/([^/]+)\/canvas(?:\?parent=(.+))?$/, ([id, parent]) => store.canvas(id, parent || null)],
  ['POST', /^\/api\/items$/, (parts, body) => store.createItem(body)],
  ['PATCH', /^\/api\/items\/([^/]+)$/, ([id], body) => store.updateItem(id, body)],
  ['POST', /^\/api\/files$/, (parts, form) => saveFile(form.get('file'), form.get('file').name)],
  ['POST', /^\/api\/new-file$/, (parts, body) => newFile(body.kind, body.name)],
  // Only a file that nothing on a board points to is removed.
  ['POST', /^\/api\/discard$/, (parts, body) => (store.usesFile(body.file) ? null : removeFiles([body.file])) || { ok: true }],
  ['GET', /^\/api\/text\/([^/]+)$/, ([id]) => readText(id)],
  ['PUT', /^\/api\/text\/([^/]+)$/, ([id], body) => writeText(id, body.text)],
  ['PUT', /^\/api\/paint\/([^/]+)$/, ([id], form) => replace(id, fileOf(id, '.png'), form.get('file')) || { ok: true }],
  ['GET', /^\/api\/paint\/([^/]+)\/layers$/, ([id]) => layersOf(id)],
  ['PUT', /^\/api\/paint\/([^/]+)\/layers$/, ([id], form) => saveDrawing(id, form)],
  ['GET', /^\/api\/colors$/, () => store.colors()],
  ['POST', /^\/api\/colors$/, (parts, body) => withColors(() => store.saveColor(body.id, body.hex))],
  ['DELETE', /^\/api\/colors\/([^/]+)$/, ([id]) => withColors(() => store.deleteColor(id))],
  ['PUT', /^\/api\/palettes\/([^/]+)$/, ([id], body) => withColors(() => store.savePalette(id, body.name, body.colors))],
  ['DELETE', /^\/api\/palettes\/([^/]+)$/, ([id]) => withColors(() => store.deletePalette(id))],
];

// Answers one request as the desktop backend would, or throws an error with its status and a message.
export async function request(method, path, body) {
  const route = ROUTES.find(([verb, pattern]) => verb === method && pattern.test(path));
  if (!route) throw problem(400, NOT_HERE.find(([pattern]) => pattern.test(path))?.[1] || 'That cannot be done on the phone.');
  try {
    return await route[2](path.match(route[1]).slice(1), body);
  } finally {
    await flush();
  }
}

// The address of a stored file, for showing it. Empty when there is no such file.
export function fileUrl(stored) {
  return urls.get(stored) || '';
}

// The file an item holds, for saving it to the phone's Downloads: { name, blob }.
export function download(itemId) {
  return fileOf(itemId);
}

// The picture of one saved layer of a drawing. Number 0 is the bottom layer.
export function layerBlob(itemId, number) {
  const picture = fileOf(itemId).layers?.pictures[number];
  if (!picture) throw problem(404, 'Layer not found');
  return picture;
}

// Reads everything kept on the phone. Called once, before the first request.
export async function open() {
  db = await openStorage();
  const rows = {};
  for (const table of TABLES) rows[table] = await readAll(table);
  for (const record of rows.files) keep(record);
  store = createStore(rows, (table, id, row) => pending.push([table, id, row]));
  removeFiles(store.purge(KEEP_DELETED));
  await flush();
  // Asks Android not to clear this storage when the phone runs short of room.
  navigator.storage?.persist?.().catch(() => {});
}
