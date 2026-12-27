import { api, fileUrl, isDownloaded, keptOnPhone } from './api.js';
import { change, create, handlers, here, listeners, record, refresh, remove, select, state } from './canvas.js';
import { pageKind } from './cards.js';
import { asUrl, formatTime, isVideo, parseTime, parseVideo, shortUrl, videoTitle, videoUrl } from './links.js';
import { ask, el, showMenu, sideMenu, toast } from './ui.js';

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;
const world = document.getElementById('world');
const nodeFile = document.getElementById('node-file');

let openNode = () => {};

export function setOpenNode(open) {
  openNode = open;
}

export function report(error) {
  toast(error.message);
  return null;
}

function chooseFile() {
  return new Promise((resolve) => {
    nodeFile.value = '';
    nodeFile.onchange = () => resolve(nodeFile.files[0] || null);
    nodeFile.oncancel = () => resolve(null);
    nodeFile.click();
  });
}

function focusText(target, all) {
  target.focus();
  const range = document.createRange();
  range.selectNodeContents(target);
  if (!all) range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

// Editing ends on Escape (cancel), a click outside (keep), or when onKey calls end.
function whileEditing(box, onKey, finish) {
  let over = false;
  const end = (keep) => {
    if (over) return;
    over = true;
    document.removeEventListener('pointerdown', outside, true);
    box.removeEventListener('keydown', key);
    box.removeEventListener('mousedown', keepFocus);
    box.classList.remove('editing');
    finish(keep && box.isConnected);
  };
  const outside = (event) => {
    if (!box.contains(event.target)) end(true);
  };
  const keepFocus = (event) => {
    if (!event.target.isContentEditable) event.preventDefault();
  };
  const key = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      end(false);
    } else {
      onKey(event, end);
    }
  };
  document.addEventListener('pointerdown', outside, true);
  box.addEventListener('keydown', key);
  box.addEventListener('mousedown', keepFocus);
  box.classList.add('editing');
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

// A new node asks only for its title. Enter or a click elsewhere keeps it, Escape drops it.
export function newNode(point) {
  const where = here();
  const x = Math.round(point.x - 30);
  const y = Math.round(point.y - 24);
  const box = el('div', 'item node draft');
  const title = el('div', 'title');
  title.contentEditable = 'plaintext-only';
  box.append(title);
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  world.append(box);
  listeners.changed();
  whileEditing(
    box,
    (event, end) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      end(true);
    },
    async (keep) => {
      const name = oneLine(title.innerText);
      box.remove();
      listeners.changed();
      if (!keep || !name) return;
      try {
        const item = await create({ kind: 'node', x, y, data: { title: name, type: 'plan', done: false } }, where);
        select(item.id);
      } catch (error) {
        toast(error.message);
      }
    },
  );
  focusText(title, true);
}

function textForm(box, body, done) {
  body.contentEditable = 'plaintext-only';
  whileEditing(
    box,
    (event, end) => {
      if (event.key !== 'Enter' || !event.ctrlKey) return;
      event.preventDefault();
      end(true);
    },
    (keep) => {
      body.contentEditable = 'false';
      done(keep ? body.innerText.replace(/\s+$/, '') : null);
    },
  );
  focusText(body, true);
}

export function newText(point) {
  const where = here();
  const x = Math.round(point.x - 9);
  const y = Math.round(point.y - 16);
  const box = el('div', 'item text draft');
  const body = el('div', 'body');
  box.append(body);
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  world.append(box);
  listeners.changed();
  textForm(box, body, (text) => {
    box.remove();
    listeners.changed();
    if (text) create({ kind: 'text', x, y, data: { text } }, where).catch(report);
  });
}

function editText(id) {
  const item = state.items.get(id);
  const box = state.elements.get(id);
  textForm(box, box.querySelector('.body'), (text) => {
    if (text === null || text === item.data.text) refresh(id);
    else if (!text) remove(id);
    else change(id, { data: { text } });
  });
}

export function edit(id) {
  const item = state.items.get(id);
  const box = state.elements.get(id);
  if (!item || !box || box.classList.contains('editing')) return;
  if (item.kind === 'text') {
    editText(id);
    return;
  }
  const target = box.querySelector('.title');
  if (!target) return;
  target.contentEditable = 'plaintext-only';
  whileEditing(
    box,
    (event, end) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      end(true);
    },
    (keep) => {
      const text = oneLine(target.innerText);
      if (keep && text && text !== item.data.title) change(id, { data: { title: text } });
      else refresh(id);
    },
  );
  focusText(target, true);
}

export function openItem(item, program) {
  if (item.kind === 'text') return;
  const page = item.kind === 'node' ? pageKind(item.data) : item.kind;
  // An Excel sheet kept on a phone has no page to open in there, so it is handed over like any other file.
  const plain = page === 'file' || page === 'image' || (page === 'sheet' && keptOnPhone(item.id));
  if (plain || program) api.openFile(item.id, program).catch(report);
  else if (item.kind === 'node') openNode(item.id);
  else if (item.kind === 'video' && item.data.video) api.openUrl(videoUrl(item.data)).catch(report);
  else api.openUrl(item.data.url).catch(report);
}

async function pickFile(id) {
  const file = await chooseFile();
  if (!file || !state.items.has(id)) return;
  try {
    change(id, { data: await api.upload(file) });
  } catch (error) {
    toast(error.message);
  }
}

export function act(item, action) {
  if (action === 'pick') pickFile(item.id);
}

async function attachLink(id) {
  const item = state.items.get(id);
  const answer = await ask({
    title: 'Attach a link',
    text: 'Leave it empty to remove the link.',
    value: item.data.link || '',
    placeholder: 'https://',
    check: (value) => (value && !asUrl(value) ? 'That does not look like a web address.' : ''),
  });
  if (answer === null) return;
  const link = answer ? asUrl(answer) : null;
  if (link !== (item.data.link || null)) change(id, { data: { link } });
}

async function setStart(id) {
  const item = state.items.get(id);
  const answer = await ask({
    title: 'Where should the video start?',
    text: 'Write a time such as 1:30. Leave it empty to play the whole video.',
    value: item.data.start ? formatTime(item.data.start) : '',
    placeholder: '1:30',
    check: (value) => (parseTime(value) === null ? 'Write the time like 1:30 or 90.' : ''),
  });
  if (answer === null) return;
  const start = parseTime(answer);
  if (start !== (item.data.start || 0)) change(id, { data: { start } });
}

function findStep(parentId, stepId) {
  return (state.steps[parentId] || []).find((entry) => entry.id === stepId);
}

async function stepChange(parentId, stepId, before, after) {
  const step = findStep(parentId, stepId);
  if (!step) return;
  Object.assign(step, after);
  refresh(parentId);
  try {
    await api.updateItem(stepId, { data: after });
    record(
      () => api.updateItem(stepId, { data: before }),
      () => api.updateItem(stepId, { data: after }),
    );
  } catch (error) {
    Object.assign(step, before);
    refresh(parentId);
    toast(error.message);
  }
}

// A bullet is a node kept inside another node. data.type says what opens when it is double-clicked.
async function addBullet(parentId, data) {
  const item = await api.createItem({
    id: crypto.randomUUID(),
    notebook_id: state.rootId,
    parent_id: parentId,
    kind: 'node',
    data: { done: false, ...data },
  });
  if (!state.items.has(parentId)) return;
  record(
    () => api.updateItem(item.id, { deleted: true }),
    () => api.updateItem(item.id, { deleted: false }),
  );
  const step = { id: item.id, title: data.title, done: false, type: pageKind(data), name: data.name || '' };
  state.steps[parentId] = [...(state.steps[parentId] || []), step];
  const old = state.elements.get(parentId)?.querySelector('.add');
  const typed = old?.value || '';
  // Only a box that was being typed in gets the keyboard back, so a pick from the list does not reopen the list.
  const typing = Boolean(old) && document.activeElement === old;
  refresh(parentId);
  const input = state.elements.get(parentId)?.querySelector('.add');
  if (input) {
    input.value = typed;
    if (typing) input.focus();
  }
}

// The kinds a bullet can be, in the order of the menu: what to make, its menu label, and what to call it.
const NEW_BULLETS = [
  ['txt', 'Text', 'text'],
  ['board', 'Whiteboard', 'whiteboard'],
  ['png', 'Drawing', 'drawing'],
  ['xlsx', 'Excel sheet', 'Excel sheet'],
  ['pdf', 'PDF', 'PDF'],
  ['pick', 'File from this computer', ''],
];

async function makeBullet(parentId, kind, noun, typed) {
  try {
    if (kind === 'pick') {
      const file = await chooseFile();
      if (!file) return;
      const stored = await api.upload(file);
      await addBullet(parentId, { title: typed || stored.name, type: 'file', ...stored });
      return;
    }
    const needsName = (value) => (value ? '' : 'Give it a name.');
    const title = typed || (await ask({ title: `New ${noun}`, placeholder: 'Name', ok: 'Create', check: needsName }));
    if (!title) return;
    if (kind === 'board') {
      await addBullet(parentId, { title, type: kind });
      return;
    }
    const stored = await api.newFile(kind, title);
    await addBullet(parentId, { title, type: 'file', ...stored });
  } catch (error) {
    toast(error.message);
  }
}

// The list of kinds a bullet can be, shown beside the "Add bullet" row of a node.
function moreSteps(parentId, row, input) {
  if (state.tool !== 'select') return;
  // An Excel sheet and a PDF are made by the desktop app, so a node kept on a phone does not offer them.
  const kinds = NEW_BULLETS.filter(([kind]) => !keptOnPhone(parentId) || !['xlsx', 'pdf'].includes(kind));
  const entries = kinds.map(([kind, label, noun]) => ({
    label,
    run: () => {
      const typed = input.value.trim();
      input.value = '';
      makeBullet(parentId, kind, noun, typed);
    },
  }));
  sideMenu(row, entries);
}

async function renameStep(parentId, step) {
  const answer = await ask({ title: 'Rename', value: step.title, check: (value) => (value ? '' : 'Write a name.') });
  if (answer && answer !== step.title) stepChange(parentId, step.id, { title: step.title }, { title: answer });
}

export function openStep(parentId, stepId, program) {
  const step = findStep(parentId, stepId);
  if (!step) return;
  if (step.type === 'plan') renameStep(parentId, step);
  else if (step.type === 'file' || program || (step.type === 'sheet' && keptOnPhone(step.id))) api.openFile(step.id, program).catch(report);
  else openNode(step.id);
}

async function removeStep(parentId, stepId) {
  try {
    await api.updateItem(stepId, { deleted: true });
    record(
      () => api.updateItem(stepId, { deleted: false }),
      () => api.updateItem(stepId, { deleted: true }),
    );
    state.steps[parentId] = (state.steps[parentId] || []).filter((step) => step.id !== stepId);
    refresh(parentId);
  } catch (error) {
    toast(error.message);
  }
}

export function stepMenu(parentId, stepId) {
  const step = findStep(parentId, stepId);
  if (!step) return [];
  const entries = [];
  const inApp = ['text', 'sheet', 'paint', 'pdf'].includes(step.type);
  // A file in a shared space cannot be opened in a program on this PC, so it is downloaded instead. So is any file on a phone.
  const shared = isDownloaded(step.id);
  const outside = shared ? 'Download' : 'Open file';
  if (step.type !== 'plan') entries.push({ label: step.type === 'file' ? outside : 'Open', run: () => openStep(parentId, stepId) });
  if (inApp) entries.push({ label: shared ? 'Download' : 'Open in another program', run: () => openStep(parentId, stepId, 'default') });
  if (step.type === 'text' && !shared) entries.push({ label: 'Open in Notepad', run: () => openStep(parentId, stepId, 'notepad') });
  entries.push({ label: 'Rename', run: () => renameStep(parentId, step) });
  entries.push({ label: 'Delete', run: () => removeStep(parentId, stepId), danger: true });
  return entries;
}

export function itemMenu(item) {
  const entries = [];
  const add = (label, run, danger = false) => entries.push({ label, run, danger });
  const done = Boolean(item.data.done);
  const type = item.kind === 'node' ? item.data.type || 'plan' : null;
  const page = type ? pageKind(item.data) : null;
  const holdsFile = type === 'file' || type === 'text';
  const inApp = ['text', 'sheet', 'paint', 'pdf'].includes(page);
  const shared = isDownloaded(item.id);

  if (type === 'board' || type === 'draw' || (inApp && item.data.file)) add('Open', () => openItem(item));
  if (page === 'file' && item.data.file) add(shared ? 'Download' : 'Open file', () => openItem(item));
  if (inApp && item.data.file) add(shared ? 'Download' : 'Open in another program', () => openItem(item, 'default'));
  if (page === 'text' && item.data.file && !shared) add('Open in Notepad', () => openItem(item, 'notepad'));
  if (holdsFile) add(item.data.file ? 'Choose another file' : 'Choose a file', () => pickFile(item.id));
  if (type) {
    add('Rename', () => edit(item.id));
    add(done ? 'Mark as not done' : 'Mark as done', () => change(item.id, { data: { done: !done } }));
  }
  if (item.kind === 'image') add(shared ? 'Download' : 'Open image', () => openItem(item));
  if (item.kind === 'video') {
    add('Open video', () => openItem(item));
    if (item.data.video) add('Set start time', () => setStart(item.id));
    add('Rename', () => edit(item.id));
  }
  if (item.kind === 'link') {
    add('Open link', () => openItem(item));
    add('Rename', () => edit(item.id));
  }
  if (item.kind === 'text') add('Edit text', () => edit(item.id));
  if (type || item.kind === 'image') add(item.data.link ? 'Change link' : 'Attach a link', () => attachLink(item.id));
  add('Delete', () => remove(item.id), true);
  return entries;
}

function imageSize(address) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ w: image.naturalWidth || 300, h: image.naturalHeight || 200 });
    image.onerror = () => resolve(null);
    image.src = address;
  });
}

async function addStored(stored, at, tryImage, top, where) {
  const size = tryImage ? await imageSize(fileUrl(stored)) : null;
  if (!size) {
    const data = { title: stored.name, type: 'file', done: false, ...stored };
    return create({ kind: 'node', x: Math.round(at.x - 132), y: Math.round(top ?? at.y - 40), data }, where);
  }
  const w = Math.min(size.w, 420);
  const h = Math.round((w * size.h) / size.w);
  const fields = { kind: 'image', x: Math.round(at.x - w / 2), y: Math.round(top ?? at.y - h / 2), w, h, data: stored };
  return create(fields, where);
}

// Files go onto the board as cards, or into a node as bullets when parentId is given.
export async function addFiles(files, at, parentId) {
  const where = here();
  let top = null;
  for (const file of files) {
    try {
      const stored = await api.upload(file);
      if (parentId) {
        await addBullet(parentId, { title: stored.name, type: 'file', ...stored });
        continue;
      }
      const item = await addStored(stored, at, file.type.startsWith('image/') || IMAGE_NAME.test(file.name), top, where);
      const height = state.elements.get(item.id)?.offsetHeight || item.h || 90;
      top = item.y + height + 18;
    } catch (error) {
      toast(`${file.name || 'File'}: ${error.message}`);
    }
  }
}

export async function addLink(address, at) {
  const where = here();
  const tube = parseVideo(address);
  try {
    if (tube) {
      const data = { video: tube.id, start: tube.start, title: await videoTitle(tube.id) };
      await create({ kind: 'video', x: Math.round(at.x - 145), y: Math.round(at.y - 110), data }, where);
      return;
    }
    const page = await api.preview(address).catch(() => ({}));
    const data = { url: address, title: page.title || shortUrl(address) };
    if (!page.video && !isVideo(address)) {
      await create({ kind: 'link', x: Math.round(at.x - 125), y: Math.round(at.y - 30), data }, where);
      return;
    }
    const cover = page.image ? await api.fetchImage(page.image).catch(() => ({})) : {};
    data.file = cover.file;
    data.key = cover.key;
    await create({ kind: 'video', x: Math.round(at.x - 145), y: Math.round(at.y - 110), data }, where);
  } catch (error) {
    toast(error.message);
  }
}

async function addImageFromUrl(address, at, page) {
  const where = here();
  try {
    if (address.startsWith('data:image/')) {
      const blob = await (await fetch(address)).blob();
      const kind = blob.type.split('/')[1]?.split('+')[0] || 'png';
      await addFiles([new File([blob], `image.${kind}`, { type: blob.type })], at);
    } else {
      await addStored(await api.fetchImage(address), at, true, null, where);
    }
  } catch (error) {
    if (page) await addLink(page, at);
    else toast(`That picture could not be added. ${error.message}`);
  }
}

const MOVING = /\.gif(\?|$)|an_webp/i;

// A picture is either a dragged file or the address of one. True when it is a GIF or an animated WebP.
async function moves(picture) {
  if (typeof picture === 'string') return MOVING.test(picture);
  if (picture.type === 'image/gif') return true;
  if (picture.type !== 'image/webp') return false;
  const head = new Uint8Array(await picture.slice(0, 21).arrayBuffer());
  return String.fromCharCode(...head.slice(12, 16)) === 'VP8X' && (head[20] & 2) !== 0;
}

function keepPicture(picture, at, parentId) {
  if (typeof picture === 'string') return addImageFromUrl(picture, at);
  return addFiles([picture], at, parentId);
}

// Keeps only the first frame of a moving picture, as a PNG.
async function addStill(picture, at, parentId) {
  try {
    const fetched = typeof picture === 'string' ? await api.fetchImage(picture) : null;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = fetched ? fileUrl(fetched) : URL.createObjectURL(picture);
    await image.decode();
    const frame = document.createElement('canvas');
    frame.width = image.naturalWidth;
    frame.height = image.naturalHeight;
    frame.getContext('2d').drawImage(image, 0, 0);
    const still = await new Promise((resolve) => frame.toBlob(resolve, 'image/png'));
    if (fetched) api.discard(fetched.file).catch(() => {});
    else URL.revokeObjectURL(image.src);
    const name = `${(fetched || picture).name.replace(/\.[^.]+$/, '')}.png`;
    await addFiles([new File([still], name, { type: 'image/png' })], at, parentId);
  } catch (error) {
    toast(`That picture could not be added. ${error.message}`);
  }
}

// Handles anything dropped or pasted in: files, a video or picture dragged out of a web page, or a link.
// screen is where on the screen it was dropped, when a choice may have to be shown there.
export function addDropped(transfer, at, parentId, screen) {
  const files = [...transfer.files];
  const html = transfer.getData('text/html');
  const found = html
    ? new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src')
    : null;
  const listed = transfer.getData('text/uri-list').split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  const address = asUrl(listed || transfer.getData('text/plain'));
  const web = found && !found.startsWith('data:') ? asUrl(found) : null;

  const plain = () => {
    if (files.length) return addFiles(files, at, parentId);
    if (address && isVideo(address)) return addLink(address, at);
    if (found?.startsWith('data:image/')) return addImageFromUrl(found, at);
    if (web) return addImageFromUrl(web, at);
    if (!address) return null;
    if (IMAGE_NAME.test(new URL(address).pathname)) return addImageFromUrl(address, at, address);
    return addLink(address, at);
  };

  // A browser hands over a dragged video preview as a picture together with the link it points to.
  const picture = files.length === 1 && files[0].type.startsWith('image/') ? files[0] : files.length ? null : web;
  if (!screen || !picture || !address || address === web) return plain();

  return moves(picture).then((moving) => {
    if (!moving && !isVideo(address)) return plain();
    const entries = [{ label: isVideo(address) ? 'Keep the video link' : 'Keep the link', run: () => addLink(address, at) }];
    if (moving) {
      entries.push({ label: 'Keep a still picture', run: () => addStill(picture, at, parentId) });
      entries.push({ label: 'Keep the moving picture (GIF)', run: () => keepPicture(picture, at, parentId) });
    } else {
      entries.push({ label: 'Keep the picture', run: () => keepPicture(picture, at, parentId) });
    }
    showMenu(screen.x, screen.y, entries);
    return true;
  });
}

Object.assign(handlers, {
  openUrl: (url) => api.openUrl(url).catch(report),
  toggle: (id, done) => change(id, { data: { done } }),
  toggleStep: (parentId, stepId, done) => stepChange(parentId, stepId, { done: !done }, { done }),
  addStep: (parentId, title) => addBullet(parentId, { title, type: 'plan' }).catch(report),
  moreSteps,
  setStart,
});
