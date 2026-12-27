import { addFiles, addLink, setOpenNode } from './actions.js';
import { api, splitRoute } from './api.js';
import { centre, clearCanvas, listeners, redo, remove, showAll, showCanvas, state, undo, zoomAt } from './canvas.js';
import { loadColors } from './colors.js';
import './colorsync.js';
import { setTool } from './input.js';
import { asUrl } from './links.js';
import * as paint from './paint.js';
import { boardPicture } from './pdf.js';
import './props.js';
import { copyEntries } from './share.js';
import * as sheet from './sheet.js';
import { closeStudio, openStudio } from './studio.js';
import * as text from './text.js';
import { ask, el, showMenu, toast } from './ui.js';

const list = document.getElementById('roots');
const crumbs = document.getElementById('crumbs');
const title = document.getElementById('board-title');
const panel = document.getElementById('panel');
const viewport = document.getElementById('viewport');
const world = document.getElementById('world');
const welcome = document.getElementById('welcome');
const hint = document.getElementById('hint');
const tip = document.getElementById('tip');
const zoomer = document.getElementById('zoomer');
const fileInput = document.getElementById('file-input');

// Pages that open in place of the board, by the kind of file the node holds.
const PAGES = {
  text: { section: document.getElementById('writer'), editor: text },
  sheet: { section: document.getElementById('sheet'), editor: sheet },
  paint: { section: document.getElementById('paint'), editor: paint },
};
const HINTS = {
  plan: 'Double-click anywhere to add a node. Drop in pictures, files or links.',
  board: 'Double-click anywhere to write. Press Draw to draw. Drop in pictures.',
  draw: 'Drag to draw. Use Shape for perfect lines and circles, or Write to turn handwriting into text.',
};

// The Colours page has its own address, so Back and Forward work with it like any other page.
const STUDIO = '~colours';

let roots = [];
let lastRoot = null;
let placed = 0;
let trail = [];
let board = null;

function route() {
  const [root = null, node = null] = splitRoute(location.hash);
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
        ...copyEntries(entry),
        { label: 'Delete', run: () => deleteRoot(entry), danger: true },
      ]);
    });
    line.append(link, more);
    list.append(line);
  }
}

function showPage(kind, id, node) {
  for (const [name, page] of Object.entries(PAGES)) {
    page.section.hidden = name !== kind;
    if (name !== kind) page.editor.close();
  }
  if (PAGES[kind]) PAGES[kind].editor.open(id, node);
  viewport.hidden = Boolean(PAGES[kind]);
  panel.hidden = Boolean(PAGES[kind]);
}

function showStudio() {
  clearCanvas();
  board = null;
  trail = [];
  showPage(null);
  viewport.hidden = true;
  panel.hidden = true;
  welcome.hidden = true;
  crumbs.replaceChildren(el('span', 'here', 'Colours'));
  document.title = 'Colours - Dharana';
  openStudio();
}

function showEmpty() {
  clearCanvas();
  board = null;
  trail = [];
  showPage(null);
  crumbs.replaceChildren();
  title.textContent = '';
  for (const part of [tip, zoomer]) part.hidden = true;
  setTool('select');
  welcome.hidden = false;
  document.title = 'Dharana';
}

function showBoard(data) {
  board = data.board;
  trail = [{ label: data.notebook.name, node: null }];
  for (const part of data.path) trail.push({ label: part.title || 'Untitled', node: part.id, kind: part.type });
  lastRoot = data.notebook.id;
  const here = trail[trail.length - 1];

  welcome.hidden = true;
  for (const part of [tip, zoomer]) part.hidden = false;
  showPage(data.board, here.node, data.node);
  if (data.moved) setTool(data.board === 'draw' ? 'draw' : 'select');
  else setTool(state.tool);
  hint.textContent = HINTS[data.board] || HINTS.plan;
  title.textContent = here.label;

  crumbs.replaceChildren();
  trail.forEach((part, index) => {
    if (index) crumbs.append(el('span', 'sep', '/'));
    if (index === trail.length - 1) {
      crumbs.append(el('span', 'here', part.label));
      return;
    }
    if (part.kind === 'plan') {
      crumbs.append(el('span', 'plain', part.label));
      return;
    }
    const link = el('a', '', part.label);
    link.href = address(data.notebook.id, part.node);
    link.draggable = false;
    crumbs.append(link);
  });
  document.title = `${here.label} - Dharana`;
}

async function load() {
  const { root, node } = route();
  renderRoots();
  if (root === STUDIO) {
    showStudio();
    return;
  }
  closeStudio();
  if (!root) {
    if (roots.length) location.replace(address(roots[0].id));
    else showEmpty();
    return;
  }
  try {
    const data = await showCanvas(root, node);
    if (!data) return;
    if (node && data.board === 'plan') {
      // A node card has no board of its own: go to the nearest whiteboard above it, or the top board.
      const above = data.path.slice(0, -1).reverse().find((part) => part.type === 'board' || part.type === 'draw');
      location.replace(address(root, above?.id));
      return;
    }
    showBoard(data);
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

async function newLink() {
  const answer = await ask({
    title: 'Add a link or video',
    text: 'Paste a web address. A video link becomes a video card.',
    placeholder: 'https://',
    ok: 'Add',
    check: (value) => (asUrl(value) ? '' : 'That does not look like a web address.'),
  });
  if (answer) addLink(asUrl(answer), spot());
}

async function savePdf() {
  try {
    const picture = await boardPicture();
    if (!picture) {
      toast('There is nothing on this page to save yet.');
      return;
    }
    const stored = await api.makePdf(picture.blob, trail[trail.length - 1].label, picture.scale);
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
}

// What each menu offers depends on what is open: nothing, a board, or a page with its own editor.
function menuEntries(name) {
  const onBoard = Boolean(board) && !PAGES[board];
  const entries = [];
  const add = (label, run) => entries.push({ label, run });
  if (name === 'file') {
    add('New node', newRoot);
    if (onBoard) add('Add file', () => fileInput.click());
    if (onBoard) add('Add link or video', newLink);
    if (board === 'board' || board === 'draw') add('Save page as PDF', savePdf);
  } else if (name === 'edit' && onBoard) {
    add('Undo', undo);
    add('Redo', redo);
    if (state.items.has(state.selected)) add('Delete what is selected', () => remove(state.selected));
  } else if (name === 'view' && onBoard) {
    add('Zoom in', () => zoomAt(state.view.z * 1.25));
    add('Zoom out', () => zoomAt(state.view.z / 1.25));
    add('Actual size', () => zoomAt(1));
    add('Show all', showAll);
  }
  if (!entries.length) add('Nothing here for this page', () => {});
  return entries;
}

for (const button of document.querySelectorAll('#menubar button')) {
  button.addEventListener('click', () => {
    if (button.dataset.menu === 'colors') {
      location.hash = address(STUDIO);
      return;
    }
    const rect = button.getBoundingClientRect();
    showMenu(rect.left, rect.bottom + 2, menuEntries(button.dataset.menu));
  });
}

document.getElementById('nav-back').addEventListener('click', () => history.back());
document.getElementById('nav-forward').addEventListener('click', () => history.forward());
document.getElementById('nav-home').addEventListener('click', () => {
  const { root } = route();
  go(root && root !== STUDIO ? root : lastRoot || roots[0]?.id);
});
document.getElementById('new-root').addEventListener('click', newRoot);
document.getElementById('first-root').addEventListener('click', newRoot);
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  if (files.length) addFiles(files, spot());
});

setOpenNode((id) => go(state.rootId, id));
window.addEventListener('hashchange', load);
loadColors();

api
  .roots()
  .then((found) => {
    roots = found;
  })
  .catch((error) => toast(error.message))
  .finally(load);
