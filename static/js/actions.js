import { api, fileUrl } from './api.js';
import { change, create, handlers, here, listeners, record, refresh, remove, select, state } from './canvas.js';
import { TYPES } from './cards.js';
import { asUrl, formatTime, parseTime, parseVideo, shortUrl, videoTitle, videoUrl } from './links.js';
import { ask, el, toast } from './ui.js';

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;
const world = document.getElementById('world');
const nodeFile = document.getElementById('node-file');

let openNode = () => {};
let lastOpened = { id: null, at: 0 };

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

function nodeForm(box, start, done) {
  const title = el('div', 'title', start.title);
  const content = el('div', 'content', start.subtitle || '');
  const types = el('div', 'types');
  const picked = el('div', 'picked', start.name || '');
  let type = start.type;
  let file = null;

  const chips = TYPES.map(([key, label]) => {
    const chip = el('button', 'chip', label);
    chip.type = 'button';
    chip.addEventListener('click', async () => {
      type = key;
      mark();
      focusText(title.textContent ? content : title, false);
      if (key !== 'file') return;
      const chosen = await chooseFile();
      if (!chosen) return;
      file = chosen;
      picked.textContent = chosen.name;
      if (!title.textContent) title.textContent = chosen.name;
      focusText(content, false);
    });
    types.append(chip);
    return [key, chip];
  });
  const mark = () => {
    for (const [key, chip] of chips) chip.classList.toggle('on', key === type);
    picked.hidden = type !== 'file';
  };
  mark();

  title.contentEditable = 'plaintext-only';
  content.contentEditable = 'plaintext-only';
  box.replaceChildren(title, content, types, picked);
  whileEditing(
    box,
    (event, end) => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      event.preventDefault();
      if (event.target === title && !event.ctrlKey) focusText(content, false);
      else end(true);
    },
    (keep) => {
      if (!keep) return done(null);
      const chosen = type === 'file' ? file : null;
      return done({ title: oneLine(title.innerText), subtitle: content.innerText.trim(), type, file: chosen });
    },
  );
  focusText(title, true);
}

export function newNode(point) {
  const where = here();
  const x = Math.round(point.x - 30);
  const y = Math.round(point.y - 24);
  const box = el('div', 'item node draft');
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  world.append(box);
  listeners.changed();
  nodeForm(box, { title: '', type: 'plan' }, async (result) => {
    box.remove();
    listeners.changed();
    if (!result || (!result.title && !result.file)) return;
    try {
      const data = { title: result.title || result.file.name, type: result.type, done: false };
      if (result.subtitle) data.subtitle = result.subtitle;
      if (result.file) Object.assign(data, await api.upload(result.file));
      const item = await create({ kind: 'node', x, y, data }, where);
      select(item.id);
    } catch (error) {
      toast(error.message);
    }
  });
}

export function editNode(id) {
  const item = state.items.get(id);
  const box = state.elements.get(id);
  if (!item || !box || box.classList.contains('editing')) return;
  const start = { title: item.data.title, subtitle: item.data.subtitle, type: item.data.type || 'plan', name: item.data.name };
  nodeForm(box, start, async (result) => {
    if (!result) {
      refresh(id);
      return;
    }
    const data = { title: result.title || item.data.title, subtitle: result.subtitle || null, type: result.type };
    try {
      if (result.file) Object.assign(data, await api.upload(result.file));
    } catch (error) {
      toast(error.message);
    }
    const same = Object.entries(data).every(([key, value]) => (item.data[key] ?? null) === value);
    if (same) refresh(id);
    else change(id, { data });
  });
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
  if (item.kind === 'node') {
    editNode(id);
    return;
  }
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

export function openItem(item) {
  if (item.kind === 'text') return;
  if (item.kind === 'node' && item.data.type !== 'file') {
    openNode(item.id);
    return;
  }
  const now = Date.now();
  if (lastOpened.id === item.id && now - lastOpened.at < 700) return;
  lastOpened = { id: item.id, at: now };

  let opening;
  if (item.kind === 'video') opening = api.openUrl(videoUrl(item.data));
  else if (item.kind === 'link') opening = api.openUrl(item.data.url);
  else opening = api.openFile(item.id);
  opening.catch(report);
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
  else openItem(item);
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

async function addStep(parentId, title) {
  try {
    const data = { title, type: 'plan', done: false };
    const item = await api.createItem({
      id: crypto.randomUUID(),
      notebook_id: state.rootId,
      parent_id: parentId,
      kind: 'node',
      data,
    });
    if (!state.items.has(parentId)) return;
    record(
      () => api.updateItem(item.id, { deleted: true }),
      () => api.updateItem(item.id, { deleted: false }),
    );
    state.steps[parentId] = [...(state.steps[parentId] || []), { id: item.id, ...data }];
    const typed = state.elements.get(parentId)?.querySelector('.add')?.value || '';
    refresh(parentId);
    const input = state.elements.get(parentId)?.querySelector('.add');
    if (input) {
      input.value = typed;
      input.focus();
    }
  } catch (error) {
    toast(error.message);
  }
}

export function openStep(parentId, stepId) {
  const step = findStep(parentId, stepId);
  if (step) openItem({ kind: 'node', id: step.id, data: { type: step.type } });
}

async function renameStep(parentId, step) {
  const answer = await ask({ title: 'Rename step', value: step.title, check: (value) => (value ? '' : 'Write a name.') });
  if (answer && answer !== step.title) stepChange(parentId, step.id, { title: step.title }, { title: answer });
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
  return [
    { label: 'Open', run: () => openStep(parentId, stepId) },
    { label: 'Rename', run: () => renameStep(parentId, step) },
    { label: 'Delete', run: () => removeStep(parentId, stepId), danger: true },
  ];
}

export function itemMenu(item) {
  const entries = [];
  const add = (label, run, danger = false) => entries.push({ label, run, danger });
  const done = Boolean(item.data.done);
  const isFile = item.kind === 'node' && item.data.type === 'file';

  if (item.kind === 'node') {
    if (!isFile) add('Open', () => openItem(item));
    else if (item.data.file) add('Open file', () => openItem(item));
    add('Edit title, content and type', () => edit(item.id));
    if (isFile) add(item.data.file ? 'Choose another file' : 'Choose a file', () => pickFile(item.id));
    add(done ? 'Mark as not done' : 'Mark as done', () => change(item.id, { data: { done: !done } }));
  }
  if (item.kind === 'image') add('Open image', () => openItem(item));
  if (item.kind === 'video') {
    add('Open video', () => openItem(item));
    add('Set start time', () => setStart(item.id));
    add('Rename', () => edit(item.id));
  }
  if (item.kind === 'link') {
    add('Open link', () => openItem(item));
    add('Rename', () => edit(item.id));
  }
  if (item.kind === 'text') add('Edit text', () => edit(item.id));
  if (item.kind === 'node' || item.kind === 'image') {
    add(item.data.link ? 'Change link' : 'Attach a link', () => attachLink(item.id));
  }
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

export async function addFiles(files, at) {
  const where = here();
  let top = null;
  for (const file of files) {
    try {
      const stored = await api.upload(file);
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
  const video = parseVideo(address);
  try {
    if (video) {
      const data = { video: video.id, start: video.start, title: await videoTitle(video.id) };
      await create({ kind: 'video', x: Math.round(at.x - 145), y: Math.round(at.y - 110), data }, where);
    } else {
      const data = { url: address, title: shortUrl(address) };
      await create({ kind: 'link', x: Math.round(at.x - 125), y: Math.round(at.y - 30), data }, where);
    }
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

// Handles anything dropped or pasted in: files, a picture dragged out of a web page, or a link.
export function addDropped(transfer, at) {
  if (transfer.files.length) return addFiles([...transfer.files], at);
  const html = transfer.getData('text/html');
  const picture = html
    ? new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src')
    : null;
  const listed = transfer.getData('text/uri-list').split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  const address = asUrl(listed || transfer.getData('text/plain'));

  if (picture?.startsWith('data:image/')) return addImageFromUrl(picture, at);
  if (picture && asUrl(picture)) return addImageFromUrl(asUrl(picture), at);
  if (!address) return null;
  if (IMAGE_NAME.test(new URL(address).pathname)) return addImageFromUrl(address, at, address);
  return addLink(address, at);
}

Object.assign(handlers, {
  open: (id) => openNode(id),
  openUrl: (url) => api.openUrl(url).catch(report),
  toggle: (id, done) => change(id, { data: { done } }),
  toggleStep: (parentId, stepId, done) => stepChange(parentId, stepId, { done: !done }, { done }),
  addStep,
  setStart,
});
