import { act, addDropped, edit, itemMenu, newNode, newText, openItem, openStep, report, stepMenu } from './actions.js';
import {
  applyView, centre, create, drawEdges, edgeLine, edgeStart, markAt, redo, remove, save, select, showAll, state,
  strokePath, svg, toWorld, undo, zoomAt,
} from './canvas.js';
import { el, showMenu } from './ui.js';

const PEN_COLORS = ['#1f2328', '#8a8f98', '#b3261e', '#2b6cb0', '#2f855a', '#b7791f'];
const PEN_WIDTHS = [2, 4, 8];
const PEN_KEY = 'dharana.pen';
const TOOL_KEYS = { v: 'select', n: 'node', t: 'text', d: 'draw', e: 'erase', c: 'connect' };
const TIPS = {
  select: 'Drag empty space to move around \u00b7 Double-click to add a node \u00b7 Ctrl + scroll to zoom',
  node: 'Click where the new node should go',
  text: 'Click where you want to write',
  draw: 'Drag to draw \u00b7 Right-click a line to erase it',
  erase: 'Drag over drawings or arrows to erase them',
  connect: 'Drag from one card to another to connect them',
};

const viewport = document.getElementById('viewport');
const edgeLayer = document.getElementById('edges');
const strokeLayer = document.getElementById('strokes');
const dock = document.getElementById('dock');
const pens = document.getElementById('pens');
const tip = document.getElementById('tip');

const pen = { color: PEN_COLORS[0], width: PEN_WIDTHS[1], ...JSON.parse(localStorage.getItem(PEN_KEY) || '{}') };
let drag = null;
let spaceDown = false;
let pointer = null;
// True while the current mouse press is erasing, so its right-click does not also open a menu.
let erased = false;

const round = (value) => Math.round(value * 10) / 10;

export function setTool(name) {
  state.tool = name;
  for (const tool of Object.values(TOOL_KEYS)) viewport.classList.toggle(`tool-${tool}`, tool === name);
  for (const button of dock.children) button.classList.toggle('on', button.dataset.tool === name);
  pens.hidden = name !== 'draw';
  const writes = name === 'select' && state.board === 'board';
  tip.textContent = writes ? TIPS.select.replace('add a node', 'write') : TIPS[name];
}

function isControl(target) {
  return Boolean(target.closest('input, textarea, button, a, .editing, #dock, #pens, #welcome'));
}

function typing() {
  if (document.querySelector('dialog[open]')) return true;
  const active = document.activeElement;
  return Boolean(active?.isContentEditable || active?.matches('input:not([type="checkbox"]), textarea'));
}

function eraseAt(point) {
  const id = markAt(point);
  if (!id) return;
  remove(id);
  erased = true;
}

viewport.addEventListener('pointerdown', (event) => {
  if (drag) endDrag(event);
  erased = false;
  if (!state.rootId || isControl(event.target)) return;
  if (document.activeElement !== document.body) document.activeElement?.blur();
  const point = toWorld(event);
  const start = { sx: event.clientX, sy: event.clientY, point };
  const box = event.target.closest('.item');
  const item = box ? state.items.get(box.dataset.id) : null;
  const tool = state.tool;
  const pan = () => {
    drag = { type: 'pan', ...start, x: state.view.x, y: state.view.y };
    viewport.classList.add('panning');
  };

  if (event.button === 1 || (event.button === 0 && spaceDown)) {
    pan();
  } else if (event.button === 2) {
    if (box) return;
    erased = true;
    drag = { type: 'erase' };
    eraseAt(point);
  } else if (event.button !== 0 || (box && !item)) {
    return;
  } else if (tool === 'draw') {
    select(null);
    drag = { type: 'draw', ...start, points: [round(point.x), round(point.y)], path: null };
  } else if (tool === 'erase') {
    drag = { type: 'erase' };
    eraseAt(point);
  } else if (item && (tool === 'connect' || event.target.classList.contains('handle-connect'))) {
    drag = { type: 'connect', from: item.id, line: null };
  } else if (item && event.target.classList.contains('handle-resize')) {
    select(item.id);
    drag = { type: 'resize', ...start, id: item.id, w: item.w, h: item.h };
  } else if (item) {
    select(item.id);
    const action = event.target.closest('[data-action]')?.dataset.action;
    drag = { type: 'move', ...start, id: item.id, x: item.x, y: item.y, moved: false, action };
  } else if (event.target.closest('.edge') && state.items.has(event.target.closest('.edge').dataset.id)) {
    select(event.target.closest('.edge').dataset.id);
  } else if (tool === 'select') {
    select(null);
    pan();
  }
});

window.addEventListener('pointermove', (event) => {
  pointer = { clientX: event.clientX, clientY: event.clientY, inside: viewport.contains(event.target) };
  if (!drag) return;
  if (event.buttons === 0) {
    endDrag(event);
    return;
  }
  const point = toWorld(event);
  const far = Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) >= 4;

  if (drag.type === 'pan') {
    state.view.x = drag.x + event.clientX - drag.sx;
    state.view.y = drag.y + event.clientY - drag.sy;
    applyView();
  } else if (drag.type === 'erase') {
    eraseAt(point);
  } else if (drag.type === 'connect') {
    drag.line?.remove();
    drag.line = edgeLine('edge draft', edgeStart(drag.from, point), point);
    drag.line.querySelector('.hit').remove();
    edgeLayer.append(drag.line);
  } else if (drag.type === 'move') {
    const item = state.items.get(drag.id);
    const box = state.elements.get(drag.id);
    if (!item || !box || (!drag.moved && !far)) return;
    drag.moved = true;
    item.x = Math.round(drag.x + point.x - drag.point.x);
    item.y = Math.round(drag.y + point.y - drag.point.y);
    box.style.left = `${item.x}px`;
    box.style.top = `${item.y}px`;
    drawEdges();
  } else if (drag.type === 'resize') {
    const item = state.items.get(drag.id);
    const box = state.elements.get(drag.id);
    if (!item || !box) return;
    const ratio = drag.w ? drag.h / drag.w : 1;
    item.w = Math.min(4000, Math.max(60, Math.round(drag.w + point.x - drag.point.x)));
    item.h = Math.round(item.w * ratio);
    box.style.width = `${item.w}px`;
    drawEdges();
  } else if (drag.type === 'draw') {
    if (!drag.path) {
      if (!far) return;
      drag.path = svg('path', { class: 'vis', stroke: pen.color, 'stroke-width': pen.width });
      strokeLayer.append(drag.path);
    }
    const last = drag.points.length - 2;
    const gap = Math.hypot(point.x - drag.points[last], point.y - drag.points[last + 1]) * state.view.z;
    if (gap < 2) return;
    drag.points.push(round(point.x), round(point.y));
    drag.path.setAttribute('d', strokePath(drag.points));
  }
});

function finishConnect(done, event) {
  done.line?.remove();
  const to = document.elementFromPoint(event.clientX, event.clientY)?.closest('.item')?.dataset.id;
  if (!to || to === done.from || !state.items.has(to)) return;
  const exists = [...state.items.values()].some(
    (item) => item.kind === 'edge' && item.data.from === done.from && item.data.to === to,
  );
  if (!exists) create({ kind: 'edge', x: 0, y: 0, data: { from: done.from, to } }).catch(report);
}

function finishDraw(done) {
  if (!done.path) return;
  const xs = done.points.filter((value, index) => index % 2 === 0);
  const ys = done.points.filter((value, index) => index % 2 === 1);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const data = { points: done.points, color: pen.color, width: pen.width };
  create({ kind: 'stroke', x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, data })
    .catch(report)
    .finally(() => done.path.remove());
}

function endDrag(event) {
  if (!drag) return;
  const done = drag;
  drag = null;
  const item = state.items.get(done.id);

  if (done.type === 'pan') {
    viewport.classList.remove('panning');
  } else if (done.type === 'connect') {
    finishConnect(done, event);
  } else if (done.type === 'draw') {
    finishDraw(done);
  } else if (done.type === 'move' && item) {
    if (done.moved) save(item.id, { x: done.x, y: done.y }, { x: item.x, y: item.y });
    else if (done.action) act(item, done.action);
  } else if (done.type === 'resize' && item && item.w !== done.w) {
    save(item.id, { w: done.w, h: done.h }, { w: item.w, h: item.h });
  }
}

window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

viewport.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});

// The Node and Text tools place on click, so the new card can take the keyboard.
viewport.addEventListener('click', (event) => {
  const placing = state.tool === 'node' || state.tool === 'text';
  if (!state.rootId || !placing || isControl(event.target) || event.target.closest('.item')) return;
  if (state.tool === 'node') newNode(toWorld(event));
  else newText(toWorld(event));
  setTool('select');
});

viewport.addEventListener('dblclick', (event) => {
  if (!state.rootId || spaceDown || state.tool !== 'select' || isControl(event.target)) return;
  const box = event.target.closest('.item');
  if (!box) {
    if (state.board === 'board') newText(toWorld(event));
    else newNode(toWorld(event));
    return;
  }
  const item = state.items.get(box.dataset.id);
  const line = event.target.closest('.bullet');
  if (!item) return;
  if (line) openStep(item.id, line.dataset.step);
  else if (item.kind === 'text') edit(item.id);
  else if (item.kind === 'node' || item.kind === 'image') openItem(item);
});

document.addEventListener('contextmenu', (event) => {
  if (event.target.isContentEditable || event.target.closest('input')) return;
  event.preventDefault();
  if (!viewport.contains(event.target) || erased) return;
  const box = event.target.closest('.item');
  const item = box ? state.items.get(box.dataset.id) : null;
  if (!item) return;
  select(item.id);
  const line = event.target.closest('.bullet');
  showMenu(event.clientX, event.clientY, line ? stepMenu(item.id, line.dataset.step) : itemMenu(item));
});

window.addEventListener(
  'wheel',
  (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
    if (!state.rootId || !viewport.contains(event.target) || event.target.closest('#dock, #pens')) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      zoomAt(state.view.z * Math.exp(-event.deltaY * unit * 0.0015), event);
      return;
    }
    const sideways = event.shiftKey && !event.deltaX;
    state.view.x -= (sideways ? event.deltaY : event.deltaX) * unit;
    state.view.y -= (sideways ? 0 : event.deltaY) * unit;
    applyView();
  },
  { passive: false },
);

window.addEventListener('keydown', (event) => {
  if (!state.rootId || typing()) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  const onButton = Boolean(document.activeElement?.matches('button, a, input[type="checkbox"]'));
  const item = state.items.get(state.selected);

  if (event.code === 'Space' && !onButton) {
    event.preventDefault();
    spaceDown = true;
  } else if (command && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (command && key === 'y') {
    event.preventDefault();
    redo();
  } else if (!command && !event.altKey && TOOL_KEYS[key]) {
    setTool(TOOL_KEYS[key]);
  } else if ((key === 'delete' || key === 'backspace') && item) {
    event.preventDefault();
    remove(item.id);
  } else if ((key === 'enter' || key === 'f2') && item && !onButton && item.kind !== 'edge' && item.kind !== 'image') {
    event.preventDefault();
    edit(item.id);
  } else if (key === 'escape') {
    select(null);
    setTool('select');
  }
});

window.addEventListener('keyup', (event) => {
  if (event.code === 'Space') spaceDown = false;
});
window.addEventListener('blur', () => {
  spaceDown = false;
});

document.addEventListener('paste', (event) => {
  if (!state.rootId || typing()) return;
  const at = pointer?.inside ? toWorld(pointer) : centre();
  if (addDropped(event.clipboardData, at)) event.preventDefault();
});

window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());

viewport.addEventListener('dragover', (event) => {
  event.dataTransfer.dropEffect = 'copy';
});

viewport.addEventListener('drop', (event) => {
  if (state.rootId) addDropped(event.dataTransfer, toWorld(event));
});

function markPens() {
  for (const button of pens.querySelectorAll('button')) {
    const on = button.dataset.color === pen.color || Number(button.dataset.width) === pen.width;
    button.classList.toggle('on', on);
  }
}

function penButton(title, size, color, pick) {
  const button = el('button');
  button.type = 'button';
  button.title = title;
  const dot = el('span');
  dot.style.width = `${size}px`;
  dot.style.height = `${size}px`;
  if (color) dot.style.background = color;
  button.append(dot);
  button.addEventListener('click', () => {
    pick();
    localStorage.setItem(PEN_KEY, JSON.stringify(pen));
    markPens();
  });
  return button;
}

for (const color of PEN_COLORS) {
  const button = penButton('Pen colour', 14, color, () => {
    pen.color = color;
  });
  button.dataset.color = color;
  pens.append(button);
}
pens.append(el('span', 'gap'));
for (const width of PEN_WIDTHS) {
  const button = penButton('Pen thickness', width + 3, null, () => {
    pen.width = width;
  });
  button.dataset.width = width;
  pens.append(button);
}
markPens();

// Space, Enter and letter keys belong to the board, so a clicked button must not keep the keyboard.
document.addEventListener(
  'click',
  (event) => {
    const button = event.target.closest('button');
    if (button && !button.closest('dialog, .editing')) button.blur();
  },
  true,
);

for (const button of dock.children) button.addEventListener('click', () => setTool(button.dataset.tool));
document.getElementById('show-all').addEventListener('click', showAll);
document.getElementById('zoom').addEventListener('click', () => zoomAt(1));
document.getElementById('zoom-in').addEventListener('click', () => zoomAt(state.view.z * 1.25));
document.getElementById('zoom-out').addEventListener('click', () => zoomAt(state.view.z / 1.25));
