import { act, addDropped, edit, itemMenu, newNode, newText, openItem, openStep, report, stepMenu } from './actions.js';
import { api } from './api.js';
import {
  applyView, centre, create, drawEdges, edgeLine, edgeStart, here, isPage, listeners, markAt, pathOf, redo, remove, save,
  select, showAll, state, strokePath, svg, toWorld, undo, zoomAt,
} from './canvas.js';
import { watchColors } from './colors.js';
import { openPicker } from './picker.js';
import { tidy } from './shapes.js';
import { keyFor, toolFor, watchKeys } from './shortcuts.js';
import { el, showMenu, toast } from './ui.js';

const PEN_COLORS = ['#1f2328', '#8a8f98', '#b3261e', '#2b6cb0', '#2f855a', '#b7791f'];
const PEN_WIDTHS = [2, 4, 8];
const PEN_MODES = [
  ['pen', 'Pen', 'Draw freely'],
  ['shape', 'Shape', 'A rough line, circle or box becomes a perfect one'],
  ['write', 'Write', 'Handwriting turns into typed text when you pause'],
];
const READ_AFTER = 1100;
const PEN_KEY = 'dharana.pen';
const TOOL_NAMES = ['select', 'node', 'text', 'draw', 'erase', 'connect'];
const TOOL_TITLES = {
  select: 'Select and move',
  node: 'Add a node',
  text: 'Write text',
  draw: 'Draw',
  erase: 'Erase drawings',
  connect: 'Connect two cards',
};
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

const pen = { color: PEN_COLORS[0], width: PEN_WIDTHS[1], mode: 'pen', ...JSON.parse(localStorage.getItem(PEN_KEY) || '{}') };
let drag = null;
let spaceDown = false;
let pointer = null;
// Handwriting drawn in Write mode, waiting for a pause before it is read.
let writing = [];
let readTimer = null;
// True while the current mouse press is erasing, so its right-click does not also open a menu.
let erased = false;

const round = (value) => Math.round(value * 10) / 10;
const active = () => Boolean(state.rootId) && !isPage();
const freeform = () => state.board === 'board' || state.board === 'draw';

export function setTool(name) {
  if (writing.length) readWriting();
  state.tool = name;
  for (const tool of TOOL_NAMES) viewport.classList.toggle(`tool-${tool}`, tool === name);
  for (const button of dock.children) {
    button.classList.toggle('on', button.dataset.tool === name);
    button.setAttribute('aria-pressed', String(button.dataset.tool === name));
  }
  pens.hidden = name !== 'draw';
  listeners.selection();
  tip.textContent = name === 'select' && freeform() ? TIPS.select.replace('add a node', 'write') : TIPS[name];
}

function isControl(target) {
  return Boolean(target.closest('input, textarea, button, a, .editing, #dock, #pens'));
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
    clearTimeout(readTimer);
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
    listeners.drawing(drag.path, drag.points);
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

function saveStroke(stroke, where) {
  const xs = stroke.points.filter((value, index) => index % 2 === 0);
  const ys = stroke.points.filter((value, index) => index % 2 === 1);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const data = { points: stroke.points, color: stroke.color, width: stroke.width };
  if (stroke.straight) data.straight = true;
  return create({ kind: 'stroke', x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, data }, where);
}

// Sends the waiting handwriting to be read. It becomes typed text, or stays a drawing if it cannot be read.
async function readWriting() {
  clearTimeout(readTimer);
  const strokes = writing;
  writing = [];
  if (!strokes.length) return;
  const where = strokes[0].where;
  let text = '';
  let problem = 'That could not be read, so it was kept as a drawing.';
  try {
    text = (await api.recognize(strokes.map((stroke) => stroke.points))).text.trim();
  } catch (error) {
    problem = `${error.message}. It was kept as a drawing.`;
  }
  try {
    if (text) {
      const all = strokes.flatMap((stroke) => stroke.points);
      const left = Math.min(...all.filter((value, index) => index % 2 === 0));
      const ys = all.filter((value, index) => index % 2 === 1);
      const top = Math.min(...ys);
      const lineHeight = (Math.max(...ys) - top) / text.split('\n').length;
      const size = Math.min(48, Math.max(14, Math.round(lineHeight * 0.7)));
      await create({ kind: 'text', x: Math.round(left - 9), y: Math.round(top - 5), data: { text, size } }, where);
    } else {
      for (const stroke of strokes) await saveStroke(stroke, where);
      toast(problem);
    }
  } catch (error) {
    toast(error.message);
  }
  for (const stroke of strokes) stroke.path.remove();
}

function finishDraw(done) {
  if (!done.path) {
    if (writing.length) readTimer = setTimeout(readWriting, READ_AFTER);
    return;
  }
  const stroke = { points: done.points, color: pen.color, width: pen.width, path: done.path, where: here() };
  if (pen.mode === 'write') {
    writing.push(stroke);
    readTimer = setTimeout(readWriting, READ_AFTER);
    return;
  }
  const shape = pen.mode === 'shape' ? tidy(done.points) : null;
  if (shape) {
    stroke.points = shape.points;
    stroke.straight = shape.straight;
    done.path.setAttribute('d', pathOf(stroke));
  }
  saveStroke(stroke, stroke.where)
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

// Drops the drag in progress and puts things back as they were. Touch calls this when a second finger lands.
export function cancelDrag() {
  if (!drag) return;
  const done = drag;
  drag = null;
  viewport.classList.remove('panning');
  done.line?.remove();
  done.path?.remove();
  if (done.type === 'draw' && writing.length) readTimer = setTimeout(readWriting, READ_AFTER);
  const item = state.items.get(done.id);
  const box = state.elements.get(done.id);
  if (!item || !box) return;
  if (done.type === 'move') Object.assign(item, { x: done.x, y: done.y });
  if (done.type === 'resize') Object.assign(item, { w: done.w, h: done.h });
  box.style.left = `${item.x}px`;
  box.style.top = `${item.y}px`;
  if (done.type === 'resize') box.style.width = `${item.w}px`;
  drawEdges();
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
  if (!active() || spaceDown || state.tool !== 'select' || isControl(event.target)) return;
  const box = event.target.closest('.item');
  if (!box) {
    if (freeform()) newText(toWorld(event));
    else newNode(toWorld(event));
    return;
  }
  const item = state.items.get(box.dataset.id);
  const line = event.target.closest('.bullet');
  if (!item) return;
  const steps = item.kind === 'node' && (item.data.type || 'plan') === 'plan';
  if (line) openStep(item.id, line.dataset.step);
  else if (steps || item.kind === 'text') edit(item.id);
  else openItem(item);
});

document.addEventListener('contextmenu', (event) => {
  if (event.target.isContentEditable || event.target.closest('input, textarea')) return;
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
    if (!active() || !viewport.contains(event.target) || event.target.closest('#dock, #pens')) return;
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
  if (!active() || typing()) return;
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
  } else if (!command && !event.altKey && toolFor('board', key)) {
    setTool(toolFor('board', key));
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
  if (!active() || typing()) return;
  const at = pointer?.inside ? toWorld(pointer) : centre();
  if (addDropped(event.clipboardData, at)) event.preventDefault();
});

window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());

let dropCard = null;

function markDrop(card) {
  if (card === dropCard) return;
  dropCard?.classList.remove('dropping');
  dropCard = card;
  dropCard?.classList.add('dropping');
}

viewport.addEventListener('dragover', (event) => {
  event.dataTransfer.dropEffect = 'copy';
  const files = event.dataTransfer.types.includes('Files');
  markDrop(files ? event.target.closest('.item.node.plan') : null);
});
viewport.addEventListener('dragleave', (event) => {
  if (!viewport.contains(event.relatedTarget)) markDrop(null);
});

// Files dropped onto a steps node become its bullets. Everything else lands on the board.
viewport.addEventListener('drop', (event) => {
  markDrop(null);
  if (!active()) return;
  const card = event.target.closest('.item.node.plan');
  const parentId = card && state.items.has(card.dataset.id) ? card.dataset.id : undefined;
  addDropped(event.dataTransfer, toWorld(event), parentId, { x: event.clientX, y: event.clientY });
});

function markPens() {
  for (const button of pens.querySelectorAll('[data-pick]')) {
    const on = [pen.color, String(pen.width), pen.mode].includes(button.dataset.pick);
    button.classList.toggle('on', on);
  }
  // The "more colours" swatch stands for any pen colour that has no swatch of its own.
  moreColours.classList.toggle('on', !pens.querySelector('.pen-colour.on'));
  if (pen.custom) moreColours.style.setProperty('--custom', pen.custom);
}

function setPen(pick, value) {
  if (writing.length) readWriting();
  pen[pick] = value;
  localStorage.setItem(PEN_KEY, JSON.stringify(pen));
  markPens();
}

function penButton(title, pick, value, className) {
  const button = el('button', className);
  button.type = 'button';
  button.title = title;
  button.dataset.pick = value;
  button.addEventListener('click', () => setPen(pick, pick === 'width' ? Number(value) : value));
  return button;
}

function dot(size, color) {
  const mark = el('span');
  mark.style.width = `${size}px`;
  mark.style.height = `${size}px`;
  if (color) mark.style.background = color;
  return mark;
}

function colourButton(title, color) {
  const button = penButton(title, 'color', color, 'pen-colour');
  button.append(dot(16, color));
  return button;
}

const modeRow = el('div', 'pen-modes');
for (const [mode, label, title] of PEN_MODES) {
  const button = penButton(title, 'mode', mode, 'mode');
  button.textContent = label;
  modeRow.append(button);
}

// Any colour at all: the popup sets the pen colour, and the last one chosen is kept in this swatch.
const moreColours = el('button', 'more-colours');
moreColours.type = 'button';
moreColours.title = 'More colours';
moreColours.append(dot(20));
moreColours.addEventListener('click', () => {
  if (pen.custom) setPen('color', pen.custom);
  openPicker({
    anchor: moreColours,
    under: true,
    color: pen.color,
    onChange: (color) => {
      pen.custom = color;
      setPen('color', color);
    },
  });
});

const colourRow = el('div', 'pen-row');
for (const color of PEN_COLORS) colourRow.append(colourButton('Pen colour', color));
colourRow.append(moreColours);

const widthRow = el('div', 'pen-row');
for (const width of PEN_WIDTHS) {
  const button = penButton('Pen thickness', 'width', String(width), 'pen-width');
  button.append(dot(width + 3));
  widthRow.append(button);
}

const savedLabel = el('div', 'pen-label', 'Saved colours');
const savedPens = el('div', 'pen-row saved-pens');
pens.append(modeRow, el('div', 'pen-label', 'Colour'), colourRow, el('div', 'pen-label', 'Thickness'), widthRow, savedLabel, savedPens);

// Colours saved on the Colours page can be used as pen colours too.
watchColors((library) => {
  const codes = [...library.saved.map((saved) => saved.hex), ...library.palettes.flatMap((entry) => entry.colors)];
  const extra = [...new Set(codes)].filter((code) => !PEN_COLORS.includes(code)).slice(0, 28);
  savedPens.replaceChildren(...extra.map((color) => colourButton('Saved colour', color)));
  savedLabel.hidden = !extra.length;
  markPens();
});

// Space, Enter and letter keys belong to the board, so a button clicked with the mouse must not keep the keyboard.
// A button pressed from the keyboard (detail is 0) keeps it, so Tab can carry on from there.
document.addEventListener(
  'click',
  (event) => {
    const button = event.target.closest('button');
    if (button && event.detail && !button.closest('dialog, .editing, .picker, #settings')) button.blur();
  },
  true,
);

// Each tool's tooltip and key cap show its shortcut, also after it is changed in Settings.
function nameTools() {
  for (const button of dock.children) {
    const key = keyFor(`board.${button.dataset.tool}`).toUpperCase();
    const title = TOOL_TITLES[button.dataset.tool];
    button.title = key ? `${title} (${key})` : title;
    button.querySelector('kbd').textContent = key;
  }
}

nameTools();
watchKeys(nameTools);

for (const button of dock.children) button.addEventListener('click', () => setTool(button.dataset.tool));
document.getElementById('show-all').addEventListener('click', showAll);
document.getElementById('zoom').addEventListener('click', () => zoomAt(1));
document.getElementById('zoom-in').addEventListener('click', () => zoomAt(state.view.z * 1.25));
document.getElementById('zoom-out').addEventListener('click', () => zoomAt(state.view.z / 1.25));
