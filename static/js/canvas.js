import { api } from './api.js';
import { fillCard } from './cards.js';
import { el, toast } from './ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const VIEWS_KEY = 'dharana.views';
const CARD_KINDS = ['node', 'image', 'video', 'link', 'text'];
const START_VIEW = { x: 40, y: 56, z: 1 };
const PAGES = ['text', 'sheet', 'paint'];

const viewport = document.getElementById('viewport');
const world = document.getElementById('world');
const edgeLayer = document.getElementById('edges');
const strokeLayer = document.getElementById('strokes');
const zoomButton = document.getElementById('zoom');

export const state = {
  rootId: null,
  parentId: null,
  board: 'plan',
  tool: 'select',
  items: new Map(),
  steps: {},
  elements: new Map(),
  selected: null,
  view: { ...START_VIEW },
};

export const handlers = {};
export const listeners = { changed: () => {}, selection: () => {} };

// True when the open node is a page with its own editor instead of a board.
export function isPage(board = state.board) {
  return PAGES.includes(board);
}

const undoStack = [];
const redoStack = [];
const views = JSON.parse(localStorage.getItem(VIEWS_KEY) || '{}');
let viewTimer = null;
let loadTurn = 0;

export function svg(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function viewKey() {
  return `${state.rootId}/${state.parentId || ''}`;
}

export function applyView() {
  const { x, y, z } = state.view;
  world.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
  let grid = 24 * z;
  while (grid < 16) grid *= 2;
  viewport.style.backgroundSize = `${grid}px ${grid}px`;
  viewport.style.backgroundPosition = `${x}px ${y}px`;
  zoomButton.textContent = `${Math.round(z * 100)}%`;
  if (!state.rootId) return;
  views[viewKey()] = { x, y, z };
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => localStorage.setItem(VIEWS_KEY, JSON.stringify(views)), 400);
}

export function toWorld(event) {
  const rect = viewport.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - state.view.x) / state.view.z,
    y: (event.clientY - rect.top - state.view.y) / state.view.z,
  };
}

function middleOfScreen() {
  const rect = viewport.getBoundingClientRect();
  return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
}

export function centre() {
  return toWorld(middleOfScreen());
}

export function zoomAt(zoom, at = middleOfScreen()) {
  const rect = viewport.getBoundingClientRect();
  const next = Math.min(4, Math.max(0.1, zoom));
  const px = at.clientX - rect.left;
  const py = at.clientY - rect.top;
  state.view.x = px - (px - state.view.x) * (next / state.view.z);
  state.view.y = py - (py - state.view.y) * (next / state.view.z);
  state.view.z = next;
  applyView();
}

function rectOf(id) {
  const item = state.items.get(id);
  const box = state.elements.get(id);
  if (!item || !box) return null;
  return { x: item.x, y: item.y, w: box.offsetWidth, h: box.offsetHeight };
}

export function showAll() {
  const boxes = [];
  for (const item of state.items.values()) {
    if (item.kind !== 'edge') boxes.push(rectOf(item.id) || item);
  }
  if (!boxes.length) {
    state.view = { ...START_VIEW };
    applyView();
    return;
  }
  const rect = viewport.getBoundingClientRect();
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const width = Math.max(...boxes.map((box) => box.x + box.w)) - left;
  const height = Math.max(...boxes.map((box) => box.y + box.h)) - top;
  const fit = Math.min((rect.width - 120) / Math.max(width, 1), (rect.height - 170) / Math.max(height, 1));
  const z = Math.min(1, Math.max(0.1, fit));
  state.view = {
    x: (rect.width - width * z) / 2 - left * z,
    y: (rect.height - height * z) / 2 - top * z + 20,
    z,
  };
  applyView();
}

export function strokePath(points) {
  let path = `M ${points[0]} ${points[1]}`;
  if (points.length === 2) return `${path} l 0.01 0`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const midX = (points[i] + points[i + 2]) / 2;
    const midY = (points[i + 1] + points[i + 3]) / 2;
    path += ` Q ${points[i]} ${points[i + 1]} ${midX} ${midY}`;
  }
  return `${path} L ${points[points.length - 2]} ${points[points.length - 1]}`;
}

export function pathOf(data) {
  if (!data.straight) return strokePath(data.points);
  let path = `M ${data.points[0]} ${data.points[1]}`;
  for (let i = 2; i < data.points.length; i += 2) path += ` L ${data.points[i]} ${data.points[i + 1]}`;
  return path;
}

function strokeElement(item) {
  const attributes = { class: 'vis stroke', 'data-id': item.id, d: pathOf(item.data) };
  return svg('path', { ...attributes, stroke: item.data.color, 'stroke-width': item.data.width });
}

function middle(rect) {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

function borderPoint(rect, toward) {
  const from = middle(rect);
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  if (!dx && !dy) return from;
  const scale = Math.min(
    dx ? rect.w / 2 / Math.abs(dx) : Infinity,
    dy ? rect.h / 2 / Math.abs(dy) : Infinity,
  );
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

function edgeEnds(item) {
  const from = rectOf(item.data.from);
  const to = rectOf(item.data.to);
  if (!from || !to) return null;
  return [borderPoint(from, middle(to)), borderPoint(to, middle(from))];
}

export function edgeLine(className, start, end) {
  const group = svg('g', { class: className });
  const ends = { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  group.append(
    svg('line', { class: 'vis', 'marker-end': 'url(#arrow)', ...ends }),
    svg('line', { class: 'hit', ...ends }),
  );
  return group;
}

export function edgeStart(id, toward) {
  const rect = rectOf(id);
  return rect ? borderPoint(rect, toward) : toward;
}

export function drawEdges() {
  const keep = edgeLayer.querySelector('.draft');
  edgeLayer.replaceChildren();
  for (const item of state.items.values()) {
    const ends = item.kind === 'edge' ? edgeEnds(item) : null;
    if (!ends) continue;
    const group = edgeLine(state.selected === item.id ? 'edge selected' : 'edge', ends[0], ends[1]);
    group.dataset.id = item.id;
    edgeLayer.append(group);
  }
  if (keep) edgeLayer.append(keep);
}

function distance(point, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const along = length ? Math.min(1, Math.max(0, ((point.x - ax) * dx + (point.y - ay) * dy) / length)) : 0;
  return Math.hypot(point.x - ax - along * dx, point.y - ay - along * dy);
}

// Finds the drawing or arrow under a point, newest first.
export function markAt(point) {
  const reach = 8 / state.view.z;
  for (const item of [...state.items.values()].reverse()) {
    if (item.kind === 'edge') {
      const ends = edgeEnds(item);
      if (ends && distance(point, ends[0].x, ends[0].y, ends[1].x, ends[1].y) <= reach) return item.id;
    }
    if (item.kind !== 'stroke') continue;
    const near = reach + item.data.width / 2;
    if (point.x < item.x - near || point.x > item.x + item.w + near) continue;
    if (point.y < item.y - near || point.y > item.y + item.h + near) continue;
    const points = item.data.points;
    for (let i = 0; i < points.length; i += 2) {
      const next = Math.min(i + 2, points.length - 2);
      if (distance(point, points[i], points[i + 1], points[next], points[next + 1]) <= near) return item.id;
    }
  }
  return null;
}

const observer = new ResizeObserver((entries) => {
  drawEdges();
  for (const entry of entries) {
    const box = entry.target;
    const item = state.items.get(box.dataset.id);
    if (!item || item.kind === 'image' || box.classList.contains('editing')) continue;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    if (Math.abs(w - item.w) > 2 || Math.abs(h - item.h) > 2) {
      item.w = w;
      item.h = h;
      api.updateItem(item.id, { w, h }).catch(() => {});
    }
  }
});

function mount(item) {
  const box = el('div');
  fillCard(box, item, state.steps[item.id] || [], handlers);
  box.classList.toggle('selected', state.selected === item.id);
  world.append(box);
  state.elements.set(item.id, box);
  observer.observe(box);
}

function render() {
  observer.disconnect();
  for (const box of world.querySelectorAll('.item')) box.remove();
  state.elements.clear();
  strokeLayer.replaceChildren();
  for (const item of state.items.values()) {
    if (item.kind === 'stroke') strokeLayer.append(strokeElement(item));
    else if (CARD_KINDS.includes(item.kind)) mount(item);
  }
  applyView();
  drawEdges();
  listeners.changed();
  listeners.selection();
}

export function refresh(id) {
  const item = state.items.get(id);
  const box = state.elements.get(id);
  if (!item || !box) return;
  fillCard(box, item, state.steps[id] || [], handlers);
  box.classList.toggle('selected', state.selected === id);
  if (state.selected === id) listeners.selection();
}

export function select(id) {
  state.selected = id;
  for (const [itemId, box] of state.elements) box.classList.toggle('selected', itemId === id);
  drawEdges();
  listeners.selection();
}

export async function showCanvas(rootId, parentId) {
  const turn = ++loadTurn;
  const data = await api.canvas(rootId, parentId);
  if (turn !== loadTurn) return null;
  const moved = rootId !== state.rootId || parentId !== state.parentId;
  if (moved) {
    undoStack.length = 0;
    redoStack.length = 0;
    state.selected = null;
  }
  state.rootId = rootId;
  state.parentId = parentId;
  state.board = data.board;
  state.items = new Map(data.items.map((item) => [item.id, item]));
  state.steps = data.children;
  state.view = { ...START_VIEW, ...views[viewKey()] };
  if (!state.items.has(state.selected)) state.selected = null;
  render();
  return { ...data, moved };
}

export function clearCanvas() {
  loadTurn += 1;
  state.rootId = null;
  state.parentId = null;
  state.board = 'plan';
  state.items = new Map();
  state.steps = {};
  state.selected = null;
  state.view = { ...START_VIEW };
  render();
}

export async function reload() {
  if (!state.rootId) return;
  try {
    await showCanvas(state.rootId, state.parentId);
  } catch (error) {
    toast(error.message);
  }
}

export function record(undo, redo) {
  undoStack.push({ undo, redo });
  redoStack.length = 0;
}

async function replay(from, to, action) {
  const entry = from.pop();
  if (!entry) return;
  try {
    await entry[action]();
    to.push(entry);
  } catch (error) {
    toast(error.message);
  }
  await reload();
}

export const undo = () => replay(undoStack, redoStack, 'undo');
export const redo = () => replay(redoStack, undoStack, 'redo');

function apply(item, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (key !== 'data') {
      item[key] = value;
      continue;
    }
    for (const [name, part] of Object.entries(value)) {
      if (part === null) delete item.data[name];
      else item.data[name] = part;
    }
  }
}

export function here() {
  return { rootId: state.rootId, parentId: state.parentId };
}

export async function create(fields, where = state) {
  const { rootId, parentId } = where;
  const item = await api.createItem({
    id: crypto.randomUUID(),
    notebook_id: rootId,
    parent_id: parentId,
    ...fields,
  });
  if (rootId !== state.rootId || parentId !== state.parentId) return item;
  record(
    () => api.updateItem(item.id, { deleted: true }),
    () => api.updateItem(item.id, { deleted: false }),
  );
  state.items.set(item.id, item);
  if (item.kind === 'stroke') strokeLayer.append(strokeElement(item));
  else if (item.kind === 'edge') drawEdges();
  else mount(item);
  listeners.changed();
  return item;
}

export async function save(id, before, after) {
  try {
    await api.updateItem(id, after);
    record(
      () => api.updateItem(id, before),
      () => api.updateItem(id, after),
    );
  } catch (error) {
    const item = state.items.get(id);
    if (item) {
      apply(item, before);
      refresh(id);
      drawEdges();
    }
    toast(error.message);
  }
}

export function change(id, changes) {
  const item = state.items.get(id);
  if (!item) return null;
  const before = {};
  for (const [key, value] of Object.entries(changes)) {
    if (key !== 'data') {
      before[key] = item[key];
      continue;
    }
    before.data = {};
    for (const name of Object.keys(value)) before.data[name] = item.data[name] ?? null;
  }
  apply(item, changes);
  refresh(id);
  return save(id, before, changes);
}

export async function remove(id) {
  if (!state.items.delete(id)) return;
  if (state.selected === id) select(null);
  const box = state.elements.get(id);
  if (box) {
    observer.unobserve(box);
    box.remove();
    state.elements.delete(id);
  }
  strokeLayer.querySelector(`[data-id="${id}"]`)?.remove();
  drawEdges();
  listeners.changed();
  try {
    await api.updateItem(id, { deleted: true });
    record(
      () => api.updateItem(id, { deleted: false }),
      () => api.updateItem(id, { deleted: true }),
    );
  } catch (error) {
    toast(error.message);
    await reload();
  }
}
