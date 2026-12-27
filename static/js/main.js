import { addFiles, addLink, setOpenNode } from './actions.js';
import { api } from './api.js';
import { centre, clearCanvas, listeners, showCanvas, state } from './canvas.js';
import { setTool } from './input.js';
import { asUrl } from './links.js';
import { boardPicture } from './pdf.js';
import { ask, el, showMenu, toast } from './ui.js';

const list = document.getElementById('roots');
const crumbs = document.getElementById('crumbs');
const actions = document.getElementById('actions');
const dock = document.getElementById('dock');
const welcome = document.getElementById('welcome');
const hint = document.getElementById('hint');
const tip = document.getElementById('tip');
const fileInput = document.getElementById('file-input');
const world = document.getElementById('world');
const viewport = document.getElementById('viewport');
const savePdf = document.getElementById('save-pdf');
const writer = document.getElementById('writer');
const writerText = document.getElementById('writer-text');
const writerState = document.getElementById('writer-state');

let roots = [];
let placed = 0;
let trail = [];
// The text file open in the writer: { id, dirty, timer }.
let page = null;

async function savePage() {
  if (!page?.dirty) return;
  const { id } = page;
  clearTimeout(page.timer);
  page.dirty = false;
  try {
    await api.writeText(id, writerText.value);
    if (page?.id === id && !page.dirty) writerState.textContent = 'Saved';
  } catch (error) {
    if (page?.id === id) page.dirty = true;
    toast(error.message);
  }
}

async function closeWriter() {
  const leaving = savePage();
  page = null;
  await leaving;
}

async function openWriter(id) {
  if (page?.id === id) return;
  await closeWriter();
  page = { id, dirty: false, timer: null };
  writerText.value = '';
  writerText.disabled = true;
  writerState.textContent = '';
  try {
    const { text } = await api.readText(id);
    if (page?.id !== id) return;
    writerText.value = text;
    writerText.disabled = false;
    writerText.focus();
  } catch (error) {
    toast(error.message);
  }
}

writerText.addEventListener('input', () => {
  page.dirty = true;
  writerState.textContent = 'Saving';
  clearTimeout(page.timer);
  page.timer = setTimeout(savePage, 300);
});
writerText.addEventListener('blur', savePage);
document.getElementById('writer-notepad').addEventListener('click', async () => {
  await savePage();
  if (page) api.openFile(page.id, 'notepad').catch((error) => toast(error.message));
});

// Coming back from Notepad: show what was saved there, unless there are unsaved changes here.
window.addEventListener('focus', async () => {
  if (!page || page.dirty) return;
  const { id } = page;
  const fresh = await api.readText(id).catch(() => null);
  if (!fresh || page?.id !== id || page.dirty) return;
  const text = fresh.text.replace(/\r\n/g, '\n');
  if (text !== writerText.value) writerText.value = text;
});

savePdf.addEventListener('click', async () => {
  const name = trail[trail.length - 1].label;
  try {
    const picture = await boardPicture();
    if (!picture) {
      toast('There is nothing on this page to save yet.');
      return;
    }
    const stored = await api.makePdf(picture.blob, name, picture.scale);
    await api.createItem({
      id: crypto.randomUUID(),
      notebook_id: state.rootId,
      parent_id: trail[trail.length - 2].node,
      kind: 'node',
      data: { title: stored.name, type: 'file', done: false, ...stored },
    });
    toast(`Saved as ${stored.name}, next to this page.`);
  } catch (error) {
    toast(error.message);
  }
});

function route() {
  const [root = null, node = null] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return { root, node };
}

function address(root, node) {
  if (!root) return '#/';
  return node ? `#/${root}/${node}` : `#/${root}`;
}

function go(root, node) {
  const next = address(root, node);
  if (location.hash === next) load();
  else location.hash = next;
}

function spot() {
  const middle = centre();
  const shift = (placed % 6) * 26;
  placed += 1;
  return { x: middle.x + shift, y: middle.y + shift };
}

listeners.changed = () => {
  const filled = [...state.items.values()].some((item) => item.kind !== 'edge');
  hint.hidden = !state.rootId || filled || Boolean(world.querySelector('.draft'));
};

function renderRoots() {
  const current = route().root;
  list.replaceChildren();
  for (const entry of roots) {
    const line = el('li', entry.id === current ? 'active' : '');
    const link = el('a', '', entry.name);
    link.href = address(entry.id);
    link.title = entry.name;
    link.draggable = false;
    const more = el('button', 'more', '\u22ef');
    more.type = 'button';
    more.title = 'Rename or delete';
    more.addEventListener('click', () => {
      const rect = more.getBoundingClientRect();
      showMenu(rect.left, rect.bottom + 4, [
        { label: 'Rename', run: () => renameRoot(entry) },
        { label: 'Delete', run: () => deleteRoot(entry), danger: true },
      ]);
    });
    line.append(link, more);
    list.append(line);
  }
}

function showEmpty() {
  clearCanvas();
  closeWriter();
  crumbs.replaceChildren();
  for (const part of [actions, dock, tip, writer]) part.hidden = true;
  viewport.hidden = false;
  setTool('select');
  welcome.hidden = false;
  document.title = 'Dharana';
}

const HINTS = {
  plan: 'Double-click anywhere to add a node. Drop in pictures, files or links.',
  board: 'Double-click anywhere to write. Press Draw to draw. Drop in pictures.',
  draw: 'Drag to draw. Use Shape for perfect lines and circles, or Write to turn handwriting into text.',
};

function showBoard(data) {
  const isText = data.board === 'text';
  welcome.hidden = true;
  viewport.hidden = isText;
  writer.hidden = !isText;
  for (const part of [actions, dock, tip]) part.hidden = isText;
  savePdf.hidden = data.board !== 'board' && data.board !== 'draw';
  if (data.moved) setTool(data.board === 'draw' ? 'draw' : 'select');
  else setTool(state.tool);
  hint.textContent = HINTS[data.board] || HINTS.plan;

  trail = [{ label: data.notebook.name, node: null }];
  for (const part of data.path) trail.push({ label: part.title || 'Untitled', node: part.id });
  if (isText) openWriter(trail[trail.length - 1].node);
  else closeWriter();

  crumbs.replaceChildren();
  trail.forEach((part, index) => {
    if (index) crumbs.append(el('span', 'sep', '/'));
    if (index === trail.length - 1) {
      crumbs.append(el('span', 'here', part.label));
      return;
    }
    const link = el('a', '', part.label);
    link.href = address(data.notebook.id, part.node);
    link.draggable = false;
    crumbs.append(link);
  });
  document.title = `${trail[trail.length - 1].label} - Dharana`;
}

async function load() {
  const { root, node } = route();
  renderRoots();
  if (!root) {
    if (roots.length) location.replace(address(roots[0].id));
    else showEmpty();
    return;
  }
  try {
    const data = await showCanvas(root, node);
    if (data) showBoard(data);
  } catch (error) {
    toast(error.message);
    if (error.status !== 404) return;
    if (node) {
      location.replace(address(root));
      return;
    }
    roots = roots.filter((entry) => entry.id !== root);
    go(roots[0]?.id);
  }
}

const needsName = (value) => (value ? '' : 'Give the node a name.');

async function newRoot() {
  const name = await ask({ title: 'New node', placeholder: 'Name', ok: 'Create', check: needsName });
  if (!name) return;
  try {
    const made = await api.createRoot(crypto.randomUUID(), name);
    roots.push(made);
    go(made.id);
  } catch (error) {
    toast(error.message);
  }
}

async function renameRoot(entry) {
  const name = await ask({ title: 'Rename node', value: entry.name, check: needsName });
  if (!name || name === entry.name) return;
  try {
    entry.name = (await api.renameRoot(entry.id, name)).name;
    load();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteRoot(entry) {
  const sure = await ask({
    title: `Delete "${entry.name}"?`,
    text: 'Everything inside this node will be removed. This cannot be undone.',
    input: false,
    ok: 'Delete',
    danger: true,
  });
  if (!sure) return;
  try {
    await api.deleteRoot(entry.id);
    roots = roots.filter((other) => other.id !== entry.id);
    if (route().root === entry.id) go(roots[0]?.id);
    else renderRoots();
  } catch (error) {
    toast(error.message);
  }
}

document.getElementById('new-root').addEventListener('click', newRoot);
document.getElementById('first-root').addEventListener('click', newRoot);

document.getElementById('add-link').addEventListener('click', async () => {
  const answer = await ask({
    title: 'Add a link or video',
    text: 'Paste a web address. A YouTube link becomes a video card.',
    placeholder: 'https://',
    ok: 'Add',
    check: (value) => (asUrl(value) ? '' : 'That does not look like a web address.'),
  });
  if (answer) addLink(asUrl(answer), spot());
});

document.getElementById('add-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  if (files.length) addFiles(files, spot());
});

setOpenNode((id) => go(state.rootId, id));
window.addEventListener('hashchange', load);

api
  .roots()
  .then((found) => {
    roots = found;
  })
  .catch((error) => toast(error.message))
  .finally(load);
