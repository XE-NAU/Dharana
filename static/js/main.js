import { addFiles, addLink, setOpenNode } from './actions.js';
import { api, keptOnPhone, spaces, splitRoot, splitRoute } from './api.js';
import { centre, clearCanvas, listeners, redo, remove, showAll, showCanvas, state, undo, zoomAt } from './canvas.js';
import { loadColors } from './colors.js';
import './colorsync.js';
import { icon } from './icons.js';
import { setTool } from './input.js';
import { asUrl } from './links.js';
import * as paint from './paint.js';
import { boardPicture } from './pdf.js';
import './props.js';
import * as reader from './reader.js';
import { closeSettings, openSettings } from './settings.js';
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
const home = document.getElementById('home');
const homeLead = document.getElementById('home-lead');
const homeTiles = document.getElementById('home-tiles');
const homeShared = document.getElementById('home-shared');
const hint = document.getElementById('hint');
const tip = document.getElementById('tip');
const zoomer = document.getElementById('zoomer');
const fileInput = document.getElementById('file-input');

// Pages that open in place of the board, by the kind of file the node holds.
const PAGES = {
  text: { section: document.getElementById('writer'), editor: text },
  sheet: { section: document.getElementById('sheet'), editor: sheet },
  paint: { section: document.getElementById('paint'), editor: paint },
  pdf: { section: document.getElementById('reader'), editor: reader },
};
const HINTS = {
  plan: 'Double-click anywhere to add a node. Drop in pictures, files or links.',
  board: 'Double-click anywhere to write. Press Draw to draw. Drop in pictures.',
  draw: 'Drag to draw. Use Shape for perfect lines and circles, or Write to turn handwriting into text.',
};

// The Colours and Settings pages have their own addresses, so Back and Forward work with them like any other page.
const STUDIO = '~colours';
const SETTINGS = '~settings';
// When each node was last opened on this computer, for the tiles on the first screen.
const OPENED_KEY = 'dharana.opened';
const DAY = 24 * 60 * 60 * 1000;
const NOTHING = 'Nothing here for this page';

const opened = JSON.parse(localStorage.getItem(OPENED_KEY) || '{}');
let roots = [];
let lastRoot = null;
let placed = 0;
let trail = [];
let board = null;
let homeTurn = 0;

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

function rootMenu(entry, button) {
  const rect = button.getBoundingClientRect();
  showMenu(rect.left, rect.bottom + 4, [
    { label: 'Rename', run: () => renameRoot(entry) },
    ...copyEntries(entry),
    { label: 'Delete', run: () => deleteRoot(entry), danger: true },
  ]);
}

function renderRoots() {
  const current = route().root;
  document.getElementById('side-home').classList.toggle('active', !current);
  document.getElementById('side-colours').classList.toggle('active', current === STUDIO);
  document.getElementById('side-settings').classList.toggle('active', current === SETTINGS);
  document.querySelector('#menubar [data-menu="colors"]').classList.toggle('on', current === STUDIO);
  document.getElementById('open-settings').classList.toggle('on', current === SETTINGS);
  list.replaceChildren();
  for (const entry of roots) {
    const line = el('li', entry.id === current ? 'active' : '');
    const link = el('a', 'side-row');
    link.href = address(entry.id);
    link.title = entry.name;
    link.draggable = false;
    link.append(icon('node'), el('span', '', entry.name));
    const more = el('button', 'more tool');
    more.type = 'button';
    more.title = 'Rename or delete';
    more.append(icon('more'));
    more.addEventListener('click', () => rootMenu(entry, more));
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

// The first screen, Colours and Settings are whole pages: no board and no tools beside them.
function showPlain(label) {
  clearCanvas();
  board = null;
  trail = [];
  showPage(null);
  viewport.hidden = true;
  panel.hidden = true;
  crumbs.replaceChildren(el('span', 'here', label));
  document.title = `${label} - Dharana`;
}

function openedText(time) {
  if (!time) return 'Not opened yet';
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY);
  if (days < 1) return 'Opened today';
  return days === 1 ? 'Opened yesterday' : `Opened ${days} days ago`;
}

// What is inside a node is counted from its top board, which the app can already ask for.
async function fillTile(entry, facts, meter) {
  try {
    const found = await api.canvas(entry.id);
    const nodes = found.items.filter((item) => item.kind === 'node').length;
    const bullets = Object.values(found.children).flat();
    const done = bullets.filter((step) => step.done).length;
    const inside = nodes === 1 ? '1 node' : `${nodes} nodes`;
    facts.textContent = bullets.length ? `${inside} \u00b7 ${done} of ${bullets.length} bullets done` : inside;
    meter.hidden = !bullets.length;
    meter.firstChild.style.width = `${bullets.length ? (done / bullets.length) * 100 : 0}%`;
  } catch {
    facts.textContent = '';
  }
}

function nodeTile(entry) {
  const tile = el('a', 'tile');
  tile.href = address(entry.id);
  tile.draggable = false;
  const mark = el('span', 'tile-icon');
  mark.append(icon('node'));
  const facts = el('span', 'facts', '\u00a0');
  const meter = el('span', 'meter');
  meter.append(el('span'));
  tile.append(mark, el('strong', 'name', entry.name), facts, meter, el('span', 'when', openedText(opened[entry.id])));
  fillTile(entry, facts, meter);
  return tile;
}

// The nodes of each shared space joined on this device get tiles too, under the name of the space.
// turn says which showing of the first screen asked: an answer that comes back late is dropped.
async function showShared(turn) {
  const groups = [];
  for (const space of spaces) {
    const found = await api.spaceRoots(space).catch(() => []);
    if (!found.length) continue;
    const tiles = el('div', 'tiles');
    tiles.append(...found.map(nodeTile));
    groups.push(el('h3', '', `Shared space "${space.id}"`), tiles);
  }
  if (turn === homeTurn) homeShared.replaceChildren(...groups);
}

function showHome() {
  homeTurn += 1;
  showShared(homeTurn);
  const tiles = roots.map(nodeTile);
  const fresh = el('button', 'tile new');
  fresh.type = 'button';
  const mark = el('span', 'tile-icon');
  mark.append(icon('plus'));
  fresh.append(mark, el('strong', 'name', 'New node'), el('span', 'facts', 'Start a new plan'));
  fresh.addEventListener('click', newRoot);
  homeTiles.replaceChildren(...tiles, fresh);
  document.getElementById('home-title').textContent = roots.length ? 'Your nodes' : 'Welcome to Dharana';
  homeLead.textContent = roots.length
    ? 'Open a node to carry on, or start a new one.'
    : 'A node holds one plan: cards with bullets, files, pictures and whiteboards. Make your first one to begin.';
}

function showBoard(data) {
  board = data.board;
  trail = [{ label: data.notebook.name, node: null }];
  for (const part of data.path) trail.push({ label: part.title || 'Untitled', node: part.id, kind: part.type });
  lastRoot = data.notebook.id;
  opened[lastRoot] = Date.now();
  localStorage.setItem(OPENED_KEY, JSON.stringify(opened));
  const here = trail[trail.length - 1];

  for (const part of [tip, zoomer]) part.hidden = false;
  showPage(data.board, here.node, data.node);
  if (data.moved) setTool(data.board === 'draw' ? 'draw' : 'select');
  else setTool(state.tool);
  hint.textContent = HINTS[data.board] || HINTS.plan;
  title.textContent = here.label;

  crumbs.replaceChildren();
  trail.forEach((part, index) => {
    if (index) crumbs.append(icon('chevron-right'));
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
  home.hidden = Boolean(root);
  if (root === STUDIO) openStudio();
  else closeStudio();
  if (root === SETTINGS) openSettings();
  else closeSettings();
  if (!root || root === STUDIO || root === SETTINGS) {
    showPlain({ [STUDIO]: 'Colours', [SETTINGS]: 'Settings' }[root] || 'All nodes');
    if (!root) showHome();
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
    go(null);
  }
}

const needsName = (value) => (value ? '' : 'Give the node a name.');

async function newRoot() {
  const name = await ask({ title: 'New node', placeholder: 'Name', ok: 'Create', check: needsName });
  if (!name) return;
  try {
    const made = await api.createRoot(crypto.randomUUID(), name);
    // On the hosted server a new node lands in a shared space, and the Shared list shows it.
    if (!splitRoot(made.id).spaceId) roots.push(made);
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
    if (lastRoot === entry.id) lastRoot = null;
    if (route().root === entry.id) go(null);
    else if (home.hidden) renderRoots();
    else load();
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

// The drawing page has its own buttons for these, so its menu entries press them.
// An entry cannot be chosen while its button is switched off, for example Redo with nothing to redo.
function pressEntry(label, buttonId, picture, keys) {
  const button = document.getElementById(buttonId);
  return { label, run: () => button.click(), icon: picture, keys, off: button.disabled };
}

// What each menu offers depends on what is open: nothing, a board, or a page with its own editor.
function menuEntries(name) {
  const onBoard = Boolean(board) && !PAGES[board];
  const entries = [];
  const add = (label, run, picture, keys) => entries.push({ label, run, icon: picture, keys });
  if (name === 'file') {
    add('New node', newRoot, 'plus');
    if (onBoard) add('Add file', () => fileInput.click(), 'upload');
    if (onBoard) add('Add link or video', newLink, 'link');
    if ((board === 'board' || board === 'draw') && !keptOnPhone()) add('Save page as PDF', savePdf, 'pdf');
    add('Settings', () => go(SETTINGS), 'gear');
  } else if (name === 'edit' && board === 'paint') {
    entries.push(pressEntry('Undo', 'paint-undo', 'undo', 'Ctrl + Z'), pressEntry('Redo', 'paint-redo', 'redo', 'Ctrl + Y'));
    entries.push(pressEntry('Resize', 'paint-resize', 'fit'), pressEntry('Crop to selection', 'paint-crop', 'box'));
    entries.push(pressEntry('Clear the layer', 'paint-clear', 'eraser'));
  } else if (name === 'view' && board === 'paint') {
    entries.push(pressEntry('Zoom in', 'paint-zoom-in', 'zoom-in', 'Ctrl + scroll'), pressEntry('Zoom out', 'paint-zoom-out', 'zoom-out'));
    entries.push(pressEntry('Fit the picture in the window', 'paint-zoom', 'fit'));
  } else if (name === 'edit' && onBoard) {
    add('Undo', undo, 'undo', 'Ctrl + Z');
    add('Redo', redo, 'redo', 'Ctrl + Y');
    if (state.items.has(state.selected)) add('Delete what is selected', () => remove(state.selected), 'trash', 'Del');
  } else if (name === 'view' && onBoard) {
    add('Zoom in', () => zoomAt(state.view.z * 1.25), 'zoom-in', 'Ctrl + scroll');
    add('Zoom out', () => zoomAt(state.view.z / 1.25), 'zoom-out');
    add('Actual size', () => zoomAt(1), 'actual');
    add('Show all', showAll, 'fit');
  }
  if (!entries.length) entries.push({ label: NOTHING, run: () => {}, off: true });
  return entries;
}

for (const button of document.querySelectorAll('#menubar [data-menu]')) {
  button.addEventListener('click', () => {
    if (button.dataset.menu === 'colors') {
      go(STUDIO);
      return;
    }
    const rect = button.getBoundingClientRect();
    showMenu(rect.left, rect.bottom + 4, menuEntries(button.dataset.menu));
  });
}

document.getElementById('open-settings').addEventListener('click', () => go(SETTINGS));
// On a narrow screen the File, Edit and View menus are one list behind one button.
document.getElementById('menu-all').addEventListener('click', (event) => {
  const entries = ['file', 'edit', 'view'].flatMap(menuEntries).filter((entry) => entry.label !== NOTHING);
  const rect = event.currentTarget.getBoundingClientRect();
  showMenu(rect.right, rect.bottom + 4, entries);
});
document.getElementById('nav-back').addEventListener('click', () => history.back());
document.getElementById('nav-forward').addEventListener('click', () => history.forward());
document.getElementById('nav-home').addEventListener('click', () => {
  const { root } = route();
  go(root && root !== STUDIO && root !== SETTINGS ? root : lastRoot);
});
document.getElementById('new-root').addEventListener('click', newRoot);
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
