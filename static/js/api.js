import { isLocalNetwork, parseRoot, rootKey as keyOf, serverAddress, splitRoute } from './routes.js';

export { isLocalNetwork, serverAddress, splitRoute };

const SPACES_KEY = 'dharana.spaces';
const STORED = /^[0-9a-f]{32}$/;
const FILE_KEY = /^[0-9a-f]{40}$/;

// The name this open page gives itself. The server leaves this page out when it passes its changes on.
export const clientId = crypto.randomUUID();

function readSpaces() {
  try {
    const kept = JSON.parse(localStorage.getItem(SPACES_KEY) || '[]');
    return Array.isArray(kept) ? kept.filter((space) => space && space.id && space.token) : [];
  } catch {
    return [];
  }
}

// The shared spaces joined on this device: { server, id, token }.
// server is the address of the server, or '' when this page comes from the server itself.
export const spaces = readSpaces();

// Set by share.js: called when the server no longer accepts a space's token.
export const events = { signedOut: () => {} };

// True when the server itself serves this page: there are no local nodes then, only shared spaces.
let onServer = false;
// True inside the Android app. The page comes out of the app itself there, and device.js keeps the local nodes
// on the phone and answers what the desktop app's own backend answers on a PC.
const onDevice = location.hostname === 'app.dharana.local';
let device = null;
const deviceReady = onDevice
  ? import('./device.js').then(async (found) => {
      await found.open();
      device = found;
    })
  : null;
// The root and the space of the board that is showing. The space is null on a local board.
let openRoot = null;
let openSpace = null;
// Which space each node, item and stored file seen so far belongs to. Anything not listed is local.
const homes = new Map();
// The stored file each shared item holds, for downloading it.
const held = new Map();

let enter = () => {};

// What the program serving this page says about itself: { mode: 'desktop' } or { mode: 'server', invite }.
// In the Android app nothing serves the page, so the answer is made here: { mode: 'device' }.
export const config = onDevice
  ? Promise.resolve({ mode: 'device' })
  : fetch('/api/config')
      .then((response) => (response.ok ? response.json() : {}))
      .catch(() => ({}));

export const hosted = config.then((found) => found.mode === 'server');

// On the server nothing can be asked for until a space has been joined.
const ready = hosted.then((yes) => {
  onServer = yes;
  if (onDevice) return deviceReady;
  if (!yes || spaces.length) return null;
  return new Promise((resolve) => {
    enter = resolve;
  });
});

export function findSpace(id) {
  return spaces.find((space) => space.id === id) || null;
}

export function addSpace(space) {
  const old = spaces.findIndex((other) => other.id === space.id);
  if (old >= 0) spaces.splice(old, 1);
  spaces.push(space);
  localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
  enter();
}

export function removeSpace(space) {
  const at = spaces.indexOf(space);
  if (at >= 0) spaces.splice(at, 1);
  localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
  for (const [id, place] of homes) if (place === space) homes.delete(id);
}

// The key a top-level node of a shared space goes by everywhere in the app (see routes.js).
export function rootKey(space, id) {
  return keyOf(space.id, id);
}

// The joined space a root key belongs to (null for a local node, or when that space is not joined here).
export function splitRoot(key) {
  const { spaceId, id } = parseRoot(key);
  return { space: spaceId ? findSpace(spaceId) : null, spaceId, id };
}

// Notes where an ID belongs: a shared space, or null for this PC. An ID that is already known keeps its place,
// so nothing a shared space sends can make the app send a local node's changes, or another space's, to it.
// True when the ID belongs where it was said to.
function claim(id, space) {
  if (id && !homes.has(id)) homes.set(id, space);
  return homes.get(id) === space;
}

// Notes that an item, and the file it holds, belong to a shared space.
export function remember(space, item) {
  if (!claim(item.id, space)) return;
  const file = item.data?.file;
  if (file && claim(file, space) && space) held.set(item.id, item.data);
}

// Where anything without a home goes: the desktop app, or on the server the space that is open.
function fallback() {
  return onServer ? openSpace || spaces[0] || null : null;
}

function home(id) {
  return homes.get(id) || fallback();
}

export function isShared(id) {
  return Boolean(home(id));
}

// True when a file is saved to Downloads instead of opened in a program: in a shared space, and on a phone.
export function isDownloaded(id) {
  return onDevice || isShared(id);
}

// True for a local node in the Android app, where what needs the desktop app is not offered.
// Without an id it is asked of the board that is open.
export function keptOnPhone(id) {
  return onDevice && !(id ? home(id) : openSpace);
}

// Tells this module which board is showing, so files and links added to it go to the right place.
export function use(root) {
  openRoot = root;
  openSpace = root ? splitRoot(root).space : null;
}

function ofRoot(key) {
  const { space, spaceId, id } = splitRoot(key);
  if (spaceId && !space) {
    const error = new Error(`Join the shared space "${spaceId}" to open this.`);
    error.status = 404;
    throw error;
  }
  return { space: space || fallback(), id };
}

async function call(method, path, body, space = null) {
  await ready;
  const target = space || fallback();
  if (onDevice && !target) return device.request(method, path, body);
  const options = { method, headers: {} };
  if (body instanceof FormData) {
    options.body = body;
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (target) {
    options.headers.Authorization = `Bearer ${target.token}`;
    options.headers['X-Dharana-Client'] = clientId;
  }

  let response;
  try {
    response = await fetch(target ? `${target.server}/w/${target.id}${path}` : path, options);
  } catch {
    if (target) throw new Error('Cannot reach the shared space. Check the connection and try again.');
    throw new Error('Cannot reach Dharana. Close the app and open it again.');
  }
  if (response.ok) return response.json();

  let message = 'Something went wrong';
  try {
    const detail = (await response.json()).detail;
    if (typeof detail === 'string') message = detail;
  } catch {
    message = 'Something went wrong';
  }
  if (target && response.status === 401) events.signedOut(target);
  const error = new Error(message);
  error.status = response.status;
  throw error;
}

// Asks a server, not a space on it: is it a Dharana server, join a space, create one, leave.
export async function askServer(server, path, body, token) {
  const options = { method: body ? 'POST' : 'GET', headers: {} };
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (token) options.headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(`${server}${path}`, options);
  } catch {
    throw new Error('Cannot reach that server. Check the address and the connection.');
  }
  const found = await response.json().catch(() => ({}));
  if (response.ok) return found;
  throw new Error(typeof found.detail === 'string' ? found.detail : 'The server could not do that.');
}

// How much of a file is handed to the Android app in one go, in bytes.
const PIECE = 512 * 1024;
// The app writes one file from start to finish, so a second one waits for the first.
let handing = Promise.resolve();

function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function handToApp(app, blob, name) {
  app.startFile(name);
  for (let at = 0; at < blob.size; at += PIECE) app.addToFile(await base64Of(blob.slice(at, at + PIECE)));
  app.finishFile();
}

function saveAs(blob, name) {
  // Inside the Android app a file made on the page cannot be saved the browser's way, so the app writes it.
  if (window.DharanaApp) {
    handing = handing.then(() => handToApp(window.DharanaApp, blob, name)).catch(() => {});
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// A shared file cannot be opened in a program on this PC from here, so it is downloaded instead.
async function download(space, itemId) {
  let data = held.get(itemId);
  if (!data) {
    const { id } = splitRoot(openRoot);
    data = (await call('GET', `/api/notebooks/${id}/canvas?parent=${itemId}`, undefined, space)).node;
  }
  if (!data?.file) throw new Error('There is no file here to download.');
  claim(data.file, space);
  let response;
  try {
    response = await fetch(`${fileUrl(data)}?download=1`);
  } catch {
    throw new Error('Cannot reach the shared space. Check the connection and try again.');
  }
  if (!response.ok) throw new Error('That file could not be downloaded.');
  saveAs(await response.blob(), storedName(response));
  return { ok: true };
}

// The name the server keeps a file under, which shows what kind of file it really is.
// The name on its card is not used: anyone in the space can change that, for example to hide an ".exe".
function storedName(response) {
  const header = response.headers.get('Content-Disposition') || '';
  const coded = header.match(/filename\*=utf-8''([^;]+)/i);
  const plain = header.match(/filename="([^"]+)"/);
  try {
    if (coded) return decodeURIComponent(coded[1]);
  } catch {
    return 'file';
  }
  return plain ? plain[1] : 'file';
}

function rememberBoard(space, data, parentId) {
  claim(parentId, space);
  for (const item of data.items) remember(space, item);
  for (const steps of Object.values(data.children)) for (const step of steps) claim(step.id, space);
  claim(data.node.file, space);
}

async function stored(space, saving) {
  const saved = await saving;
  claim(saved.file, space);
  return saved;
}

async function blobOf(response) {
  if (!response.ok) throw new Error('That picture could not be loaded.');
  return response.blob();
}

export const api = {
  roots: async () => ((await hosted) ? [] : call('GET', '/api/notebooks')),
  spaceRoots: async (space) => {
    const found = await call('GET', '/api/notebooks', undefined, space);
    return found.map((root) => ({ id: rootKey(space, root.id), name: root.name }));
  },
  createRoot: async (id, name, space = fallback()) => {
    const made = await call('POST', '/api/notebooks', { id, name }, space);
    return space ? { id: rootKey(space, made.id), name: made.name } : made;
  },
  renameRoot: async (key, name) => {
    const { space, id } = ofRoot(key);
    return { id: key, name: (await call('PATCH', `/api/notebooks/${id}`, { name }, space)).name };
  },
  deleteRoot: async (key) => {
    const { space, id } = ofRoot(key);
    return call('DELETE', `/api/notebooks/${id}`, undefined, space);
  },
  canvas: async (key, parentId) => {
    const { space, id } = ofRoot(key);
    const data = await call('GET', `/api/notebooks/${id}/canvas${parentId ? `?parent=${parentId}` : ''}`, undefined, space);
    rememberBoard(space, data, parentId);
    data.notebook.id = key;
    return data;
  },
  createItem: async (item) => {
    const { space, id } = ofRoot(item.notebook_id);
    remember(space, item);
    return call('POST', '/api/items', { ...item, notebook_id: id }, space);
  },
  updateItem: (id, changes) => {
    const space = home(id);
    if (space && changes.data?.file) remember(space, { id, data: changes.data });
    return call('PATCH', `/api/items/${id}`, changes, space);
  },
  fetchImage: (url) => stored(openSpace, call('POST', '/api/fetch-image', { url }, openSpace)),
  preview: (url) => call('GET', `/api/preview?url=${encodeURIComponent(url)}`, undefined, openSpace),
  openFile: async (itemId, program) => {
    const space = home(itemId);
    if (space) return download(space, itemId);
    if (!onDevice) return call('POST', '/api/open', { item: itemId, program });
    // A phone has no programs to hand a local file to, so it goes to Downloads.
    await ready;
    const kept = device.download(itemId);
    saveAs(kept.blob, kept.name);
    return { ok: true };
  },
  openUrl: async (url) => {
    if (!onServer && !onDevice) return call('POST', '/api/open', { url });
    // Anyone in the space can put a link on a board, so only a real web address is ever opened.
    if (!/^https?:\/\//i.test(String(url))) throw new Error('That cannot be opened');
    window.open(url, '_blank', 'noopener');
    return { ok: true };
  },
  newFile: (kind, name) => stored(openSpace, call('POST', '/api/new-file', { kind, name }, openSpace)),
  readText: (itemId) => call('GET', `/api/text/${itemId}`, undefined, home(itemId)),
  writeText: (itemId, text) => call('PUT', `/api/text/${itemId}`, { text }, home(itemId)),
  recognize: async (strokes) => {
    if (onServer || onDevice) throw new Error('Handwriting can only be read in the Windows app');
    return call('POST', '/api/recognize', { strokes });
  },
  readSheet: (itemId, sheet) => call('GET', `/api/sheet/${itemId}${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ''}`, undefined, home(itemId)),
  writeSheet: (itemId, sheet, cells) => call('PUT', `/api/sheet/${itemId}`, { sheet, cells }, home(itemId)),
  savePaint: (itemId, picture) => {
    const form = new FormData();
    form.append('file', picture, 'drawing.png');
    return call('PUT', `/api/paint/${itemId}`, form, home(itemId));
  },
  paintLayers: (itemId) => call('GET', `/api/paint/${itemId}/layers`, undefined, home(itemId)),
  savePaintLayers: (itemId, picture, info, layers) => {
    const form = new FormData();
    form.append('file', picture, 'drawing.png');
    form.append('info', JSON.stringify(info));
    layers.forEach((layer, index) => form.append('layers', layer, `${index}.png`));
    return call('PUT', `/api/paint/${itemId}/layers`, form, home(itemId));
  },
  // One saved layer of a drawing. A shared one needs the token, so it is fetched instead of shown in an <img>.
  paintLayer: async (itemId, number) => {
    await ready;
    const space = home(itemId);
    if (onDevice && !space) return device.layerBlob(itemId, number);
    const path = `/api/paint/${itemId}/layers/${number}`;
    const headers = space ? { Authorization: `Bearer ${space.token}` } : {};
    return blobOf(await fetch(space ? `${space.server}/w/${space.id}${path}` : path, { headers, cache: 'no-store' }));
  },
  // The address of a file kept on the phone is not a web address: it cannot carry a question mark and what follows.
  fileBlob: async (address) => blobOf(await fetch(address.startsWith('blob:') ? address.split('?')[0] : address)),
  exportFile: async (file, name) => {
    if (onServer || onDevice) {
      saveAs(file, name);
      return { name, folder: 'your downloads' };
    }
    const form = new FormData();
    form.append('file', file, 'export');
    form.append('name', name);
    return call('POST', '/api/export', form);
  },
  discard: (file) => call('POST', '/api/discard', { file }, home(file)),
  // Sharing on the same Wi-Fi is run by the desktop app on this PC, so these two always go to it.
  wifi: async () => ((await hosted) || onDevice ? { available: false } : call('GET', '/api/wifi')),
  setWifi: (on) => call('POST', '/api/wifi', { on }),
  colors: () => call('GET', '/api/colors'),
  saveColor: (hex) => call('POST', '/api/colors', { id: crypto.randomUUID(), hex }),
  deleteColor: (id) => call('DELETE', `/api/colors/${id}`),
  savePalette: (id, name, colors) => call('PUT', `/api/palettes/${id}`, { name, colors }),
  deletePalette: (id) => call('DELETE', `/api/palettes/${id}`),
  makePdf: (picture, name, scale) => {
    const form = new FormData();
    form.append('file', picture, 'page.jpg');
    form.append('name', name);
    form.append('scale', String(scale));
    return stored(openSpace, call('POST', '/api/pdf', form, openSpace));
  },
  upload: (file, space = openSpace) => {
    const form = new FormData();
    form.append('file', file, file.name || 'image.png');
    return stored(space, call('POST', '/api/files', form, space));
  },
};

// The address of a stored file. A shared one has a link of its own, made by the server for that file only.
export function fileUrl(data) {
  const space = home(data.file);
  if (!space && onDevice) return device.fileUrl(data.file);
  if (!space) return `/files/${data.file}`;
  if (!STORED.test(data.file) || !FILE_KEY.test(data.key)) return '';
  return `${space.server}/f/${space.id}/${data.file}/${data.key}`;
}
