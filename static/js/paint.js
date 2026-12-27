import { api, fileUrl } from './api.js';
import { floodFill } from './fill.js';
import { icon } from './icons.js';
import { colourFor, swapColours, takeColour } from './paintcolors.js';
import {
  activeLayer,
  canDraw,
  colourAt,
  doc,
  flatten,
  layout,
  makeLayer,
  patchBytes,
  patchSince,
  pixelsOf,
  putPatch,
  putPixels,
  savedCanvas,
  setScale,
  showDoc,
  sketchCtx,
  snapshot,
  spot,
  wipe,
} from './paintdoc.js';
import { canRedo, canUndo, forgetSteps, record, stepBack, stepForth, watchSteps } from './painthistory.js';
import { paintIcon } from './painticons.js';
import { drawLayers } from './paintlayers.js';
import { changedBox, fitScale, nextZoom, stepsBetween } from './paintmath.js';
import { askSize, cropToSelection, resizeTo } from './paintresize.js';
import {
  copiedPicture,
  copySelected,
  dragSelect,
  nudge,
  overSelection,
  pastePicture,
  pressSelect,
  releaseSelect,
  removeSelected,
  selectAll,
  selection,
  setSelection,
  settle,
  watchSelection,
} from './paintselect.js';
import { keyFor, toolFor, watchKeys } from './shortcuts.js';
import { el, showMenu, toast } from './ui.js';

const TOOLS = [
  ['select', 'Select'],
  ['brush', 'Brush'],
  ['eraser', 'Eraser'],
  ['fill', 'Fill'],
  ['line', 'Line'],
  ['box', 'Box'],
  ['oval', 'Oval'],
  ['picker', 'Picker'],
];
// These tools show their own size under the pointer instead of the system cursor.
const SIZED = ['brush', 'eraser', 'line', 'box', 'oval'];
const SHAPES = ['line', 'box', 'oval'];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// A brush smaller than this on the screen would be lost, so its ring is never drawn smaller.
const SMALLEST_RING = 4;
// Space kept free around the picture when it is fitted into the window.
const MARGIN = 64;
// How far two fingers can zoom out and in.
const SMALLEST_ZOOM = 0.05;
const LARGEST_ZOOM = 8;

const section = document.getElementById('paint');
const stage = document.getElementById('paint-stage');
const desk = document.getElementById('paint-desk');
const cursor = document.getElementById('paint-cursor');
const toolBox = document.getElementById('paint-tools');
const sizeSlider = document.getElementById('paint-size');
const sizeLabel = document.getElementById('paint-size-label');
const status = document.getElementById('paint-state');
const info = document.getElementById('paint-info');
const undoButton = document.getElementById('paint-undo');
const redoButton = document.getElementById('paint-redo');
const cropButton = document.getElementById('paint-crop');
const zoomButton = document.getElementById('paint-zoom');

// The picture that is open: { id, dirty, timer }.
let art = null;
let tool = 'brush';
let size = 6;
// What the pressed pointer is doing: { tool, colour, from, last, before }.
let stroke = null;
// True when the last press on the picture was a finger.
let finger = false;
// Where a finger pressed with Fill or Picker. It acts when it is lifted, so that a long press can use
// the secondary colour and a second finger can move the picture instead.
let pressed = null;
// Where the pointer is over the desk, in window pixels, or null when it is elsewhere.
let pointer = null;
// While this is true the picture is kept as large as fits in the window.
let fit = true;
let saving = Promise.resolve();
let opened = 0;
let sizePreview = null;

function showCursor(at = pointer) {
  const drawn = Boolean(art && at) && SIZED.includes(tool);
  cursor.hidden = !drawn;
  if (!drawn) return;
  const rect = desk.getBoundingClientRect();
  const across = Math.max(SMALLEST_RING, size * doc.scale);
  cursor.classList.toggle('eraser', tool === 'eraser');
  cursor.style.width = `${across}px`;
  cursor.style.height = `${across}px`;
  cursor.style.left = `${at.x - rect.left}px`;
  cursor.style.top = `${at.y - rect.top}px`;
}

function setTool(name) {
  if (name !== 'select') settle();
  tool = name;
  desk.dataset.tool = name;
  for (const button of toolBox.children) button.classList.toggle('on', button.dataset.tool === name);
  showCursor();
}

function nameTools() {
  for (const button of toolBox.children) {
    const key = keyFor(`paint.${button.dataset.tool}`);
    button.title = key ? `${button.dataset.label} (${key.toUpperCase()})` : button.dataset.label;
  }
}

for (const [name, label] of TOOLS) {
  const button = el('button');
  button.type = 'button';
  button.dataset.tool = name;
  button.dataset.label = label;
  button.append(name === 'select' ? paintIcon('select') : icon(name), el('span', '', label));
  button.addEventListener('click', () => setTool(name));
  toolBox.append(button);
}
nameTools();
watchKeys(nameTools);
setTool(tool);

function zoomTo(scale) {
  setScale(scale);
  zoomButton.textContent = `${Math.round(scale * 100)}%`;
  showCursor();
}

function zoomToFit() {
  if (stage.clientWidth) zoomTo(fitScale(doc.width, doc.height, stage.clientWidth - MARGIN, stage.clientHeight - MARGIN));
}

function zoomBy(direction) {
  if (!art) return;
  fit = false;
  zoomTo(nextZoom(doc.scale, direction));
}

// Two fingers move the picture by (dx, dy) screen pixels and make it ratio times larger around the point at,
// so the part of the picture under the fingers stays under them.
export function moveView(dx, dy, ratio, at) {
  if (!art) return;
  if (ratio !== 1) {
    const under = spot(at);
    fit = false;
    zoomTo(Math.min(LARGEST_ZOOM, Math.max(SMALLEST_ZOOM, doc.scale * ratio)));
    const now = spot(at);
    stage.scrollLeft += (under.x - now.x) * doc.scale;
    stage.scrollTop += (under.y - now.y) * doc.scale;
  }
  stage.scrollLeft -= dx;
  stage.scrollTop -= dy;
}

// Brings everything around the picture up to date after it changed.
function refresh() {
  if (fit) zoomToFit();
  layout();
  drawLayers();
  undoButton.disabled = !canUndo();
  redoButton.disabled = !canRedo();
  cropButton.disabled = !selection();
  info.textContent = `${doc.width} \u00d7 ${doc.height} px`;
  showCursor();
}

const asFile = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

// The PNG of a layer. It is made again only after the layer changed, because making it takes time.
async function layerFile(layer) {
  const canvas = savedCanvas(layer);
  if (canvas !== layer.canvas) return asFile(canvas);
  if (layer.kept?.version !== layer.version) {
    const { version } = layer;
    layer.kept = { version, file: await asFile(canvas) };
  }
  return layer.kept.file;
}

// Saves the flat picture and its layers together. While waiting is set, someone else's version is on offer
// and nothing is saved until the user has chosen.
async function saveNow(mine) {
  if (!mine?.dirty || mine.waiting) return;
  clearTimeout(mine.timer);
  mine.dirty = false;
  try {
    const facts = doc.layers.map(({ name, visible, opacity, paper }) => ({ name, visible, opacity, paper }));
    const picture = asFile(flatten());
    const layers = await Promise.all(doc.layers.map(layerFile));
    await api.savePaintLayers(mine.id, await picture, { active: doc.active, layers: facts }, layers);
    if (art === mine && !mine.dirty) status.textContent = 'Saved';
  } catch (error) {
    mine.dirty = true;
    toast(error.message);
  }
}

// One save runs after the other, so an older picture can never land on top of a newer one.
function save() {
  const mine = art;
  saving = saving.then(() => saveNow(mine));
  return saving;
}

function autosave() {
  if (art && stroke) art.timer = setTimeout(autosave, 700);
  else save();
}

function changed() {
  if (!art) return;
  refresh();
  art.dirty = true;
  status.textContent = 'Saving';
  clearTimeout(art.timer);
  art.timer = setTimeout(autosave, 700);
}
watchSteps(changed);
watchSelection(() => {
  cropButton.disabled = !selection();
});

// Puts a step on the screen: side is 'before' to undo it and 'after' to redo it.
function apply(step, side) {
  if (step.patch) putPatch(step.patch, side);
  if (step.doc) showDoc(step.doc[side]);
  if (step.prop) step.prop.layer[step.prop.key] = step.prop[side];
  const layer = step.patch?.layer || step.layer;
  if (doc.layers.includes(layer)) doc.active = doc.layers.indexOf(layer);
  setSelection(step.selection[side]);
  changed();
}

function undo() {
  const step = art && !stroke && stepBack();
  if (step) apply(step, 'before');
}

function redo() {
  const step = art && !stroke && stepForth();
  if (step) apply(step, 'after');
}

// Makes one step of what a tool changed on a layer. These tools work with nothing selected.
function remember(patch) {
  if (patch) record({ patch, selection: { before: null, after: null }, bytes: patchBytes(patch) });
}

function pen(ctx, colour) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size;
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
}

function shape(ctx, kind, from, to, colour) {
  pen(ctx, colour);
  ctx.beginPath();
  if (kind === 'line') {
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
  } else if (kind === 'box') {
    ctx.rect(from.x, from.y, to.x - from.x, to.y - from.y);
  } else {
    ctx.ellipse((from.x + to.x) / 2, (from.y + to.y) / 2, Math.abs(to.x - from.x) / 2, Math.abs(to.y - from.y) / 2, 0, 0, Math.PI * 2);
  }
  ctx.stroke();
}

// The eraser is a square, as in Paint. It is stamped at every pixel along the way.
function rub(layer, from, to) {
  for (const point of stepsBetween(from, to)) {
    wipe(layer, Math.round(point.x - size / 2), Math.round(point.y - size / 2), size, size);
  }
}

function fill(at, colour) {
  const layer = activeLayer();
  const old = pixelsOf(layer);
  const filled = new ImageData(new Uint8ClampedArray(old.data), doc.width, doc.height);
  const rgb = [1, 3, 5].map((start) => parseInt(colour.slice(start, start + 2), 16));
  if (!floodFill(filled.data, doc.width, doc.height, Math.floor(at.x), Math.floor(at.y), [...rgb, 255])) return;
  const box = changedBox(old.data, filled.data, doc.width, doc.height);
  if (box) remember(putPixels(layer, filled, box));
}

function pick(at, button) {
  const x = Math.floor(at.x);
  const y = Math.floor(at.y);
  if (x >= 0 && y >= 0 && x < doc.width && y < doc.height) takeColour(button, colourAt(x, y));
}

function sketch(at) {
  sketchCtx.clearRect(0, 0, doc.width, doc.height);
  shape(sketchCtx, stroke.tool, stroke.from, at, stroke.colour);
}

// Fill and Picker work at one spot. button is 0 for the primary colour and 2 for the secondary.
function dab(at, button) {
  if (tool === 'picker') pick(at, button);
  else if (canDraw()) fill(at, colourFor(button));
}

desk.addEventListener('pointerdown', (event) => {
  if (!art || stroke || event.target.closest('.paint-grip')) return;
  if (event.button !== 0 && event.button !== 2) return;
  const at = spot(event);
  finger = event.pointerType === 'touch';
  if (tool === 'picker' || tool === 'fill') {
    if (finger) pressed = at;
    else dab(at, event.button);
    return;
  }
  if (!canDraw()) return;
  if (tool === 'select' && event.button !== 0) return;
  desk.setPointerCapture(event.pointerId);
  const layer = activeLayer();
  stroke = { tool, colour: colourFor(event.button), from: at, last: at };
  if (tool === 'select') {
    pressSelect(at);
    return;
  }
  stroke.before = snapshot(layer);
  if (tool === 'brush') {
    pen(layer.ctx, stroke.colour);
    layer.ctx.beginPath();
    layer.ctx.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
    layer.ctx.fill();
  } else if (tool === 'eraser') {
    rub(layer, at, at);
  } else {
    sketch(at);
  }
});

desk.addEventListener('pointermove', (event) => {
  pointer = event.target.closest('.paint-grip') ? null : { x: event.clientX, y: event.clientY };
  showCursor();
  const at = spot(event);
  desk.classList.toggle('over-area', tool === 'select' && overSelection(at));
  if (!stroke) return;
  const layer = activeLayer();
  if (stroke.tool === 'select') {
    dragSelect(at);
  } else if (stroke.tool === 'brush') {
    layer.ctx.beginPath();
    layer.ctx.moveTo(stroke.last.x, stroke.last.y);
    layer.ctx.lineTo(at.x, at.y);
    layer.ctx.stroke();
  } else if (stroke.tool === 'eraser') {
    rub(layer, stroke.last, at);
  } else {
    sketch(at);
  }
  stroke.last = at;
});

function finish() {
  if (!stroke) return;
  const done = stroke;
  stroke = null;
  if (done.tool === 'select') {
    releaseSelect();
    return;
  }
  const layer = activeLayer();
  if (SHAPES.includes(done.tool)) {
    sketchCtx.clearRect(0, 0, doc.width, doc.height);
    shape(layer.ctx, done.tool, done.from, done.last, done.colour);
  }
  remember(patchSince(layer, done.before));
}

// Drops what the pressed pointer has drawn so far. Touch calls this when a second finger lands to move the picture.
export function cancelStroke() {
  pressed = null;
  if (!stroke) return;
  const dropped = stroke;
  stroke = null;
  if (dropped.tool === 'select') {
    releaseSelect();
    return;
  }
  const layer = activeLayer();
  sketchCtx.clearRect(0, 0, doc.width, doc.height);
  layer.ctx.clearRect(0, 0, doc.width, doc.height);
  layer.ctx.drawImage(dropped.before, 0, 0);
}

// What a long press offers with the Select tool, where a keyboard would use Ctrl + X, C and V and Delete.
function areaMenu() {
  const entries = [];
  if (selection()) {
    entries.push({ label: 'Cut', run: cut }, { label: 'Copy', run: copySelected });
    entries.push({ label: 'Delete', run: removeSelected, danger: true });
  }
  if (copiedPicture()) entries.push({ label: 'Paste', run: () => paste(copiedPicture()) });
  entries.push({ label: 'Select all', run: selectEverything });
  return entries;
}

desk.addEventListener('pointerup', () => {
  if (pressed) dab(pressed, 0);
  pressed = null;
  finish();
});
desk.addEventListener('pointercancel', () => {
  pressed = null;
  finish();
});
desk.addEventListener('pointerleave', () => {
  pointer = null;
  showCursor();
});
// A mouse has already used its right button by now. A long press with a finger arrives here as a right-click
// (touch.js makes it): Fill and Picker then use the secondary colour, and Select opens its menu.
desk.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (!finger || !art) return;
  if (pressed) {
    dab(pressed, 2);
    pressed = null;
  } else if (tool === 'select') {
    finish();
    showMenu(event.clientX, event.clientY, areaMenu());
  }
});

sizeSlider.addEventListener('input', () => {
  size = Number(sizeSlider.value);
  sizeLabel.textContent = sizeSlider.value;
  // The pointer is on the slider now, so the new size is shown in the middle of the stage for a moment.
  const rect = stage.getBoundingClientRect();
  showCursor({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  clearTimeout(sizePreview);
  sizePreview = setTimeout(showCursor, 900);
});

function clear() {
  if (!art || !canDraw()) return;
  settle();
  const layer = activeLayer();
  const before = snapshot(layer);
  wipe(layer, 0, 0, doc.width, doc.height);
  remember(patchSince(layer, before));
}

function selectEverything() {
  if (!canDraw()) return;
  setTool('select');
  selectAll();
}

function cut() {
  if (copySelected()) removeSelected();
}

// The picture pixel at the top left corner of what can be seen, where a pasted picture is put.
function cornerInView() {
  const seen = stage.getBoundingClientRect();
  const at = spot({ clientX: seen.left, clientY: seen.top });
  return { x: Math.max(0, Math.floor(at.x)), y: Math.max(0, Math.floor(at.y)) };
}

function paste(picture) {
  if (!canDraw()) return;
  setTool('select');
  const at = cornerInView();
  // As in Paint, the canvas grows when the pasted picture does not fit on it.
  const width = Math.max(doc.width, at.x + picture.width);
  const height = Math.max(doc.height, at.y + picture.height);
  const grows = width > doc.width || height > doc.height;
  const problem = grows ? resizeTo(width, height, false) : '';
  pastePicture(picture, at);
  if (problem) toast('The pasted picture is too large for the canvas. What lies outside the canvas is cut off when it is set down.');
  else if (grows) toast('The canvas was made larger to hold the pasted picture.');
}

undoButton.addEventListener('click', undo);
redoButton.addEventListener('click', redo);
cropButton.addEventListener('click', () => {
  if (art) cropToSelection();
});
document.getElementById('paint-resize').addEventListener('click', () => {
  if (art) askSize();
});
document.getElementById('paint-clear').addEventListener('click', clear);
document.getElementById('paint-zoom-out').addEventListener('click', () => zoomBy(-1));
document.getElementById('paint-zoom-in').addEventListener('click', () => zoomBy(1));
zoomButton.addEventListener('click', () => {
  fit = true;
  if (art) zoomToFit();
});
document.getElementById('paint-outside').addEventListener('click', async () => {
  await save();
  if (art) api.openFile(art.id, 'default').catch((error) => toast(error.message));
});

// A button clicked with the mouse lets go of the keys again. Otherwise the next Enter or Space
// would press it a second time, and a focus ring would stay on it while shortcuts are used.
section.addEventListener('click', (event) => {
  if (event.detail && !event.target.closest('dialog')) event.target.closest('button')?.blur();
});

stage.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1 : -1);
  },
  { passive: false },
);
new ResizeObserver(() => {
  if (art && fit) zoomToFit();
}).observe(stage);

// True while the keys belong to a field or a dialog and not to the picture.
function typing() {
  if (document.querySelector('dialog[open]')) return true;
  const active = document.activeElement;
  return Boolean(active?.isContentEditable || active?.matches('input:not([type="range"]), textarea, select'));
}

window.addEventListener('keydown', (event) => {
  if (!art || section.hidden || stroke || typing()) return;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  const arrow = ARROWS[event.key];
  const far = event.shiftKey ? 10 : 1;
  const onSlider = Boolean(document.activeElement?.matches('input[type="range"]'));
  const named = toolFor('paint', key);

  if (command && key === 'z' && event.shiftKey) redo();
  else if (command && key === 'z') undo();
  else if (command && key === 'y') redo();
  else if (command && key === 'a') selectEverything();
  else if (command && key === 'c') copySelected();
  else if (command && key === 'x') cut();
  else if (command || event.altKey) return;
  else if (arrow && selection() && !onSlider) nudge(arrow[0] * far, arrow[1] * far);
  else if ((key === 'delete' || key === 'backspace') && selection()) removeSelected();
  else if ((key === 'escape' || key === 'enter') && selection()) settle();
  else if (named === 'swap') swapColours();
  else if (TOOLS.some((entry) => entry[0] === named)) setTool(named);
  else return;
  event.preventDefault();
});

// Ctrl + V. A picture copied in another program comes first, then what was copied here.
document.addEventListener('paste', async (event) => {
  if (!art || section.hidden || stroke || typing()) return;
  event.preventDefault();
  const mine = art;
  const file = [...event.clipboardData.files].find((entry) => entry.type.startsWith('image/'));
  let picture = copiedPicture();
  if (file) {
    try {
      picture = await createImageBitmap(file);
    } catch {
      picture = null;
    }
  }
  if (art !== mine) return;
  if (picture) paste(picture);
  else if (file) toast('That picture could not be pasted.');
  else toast('There is no picture to paste. Copy a picture, or a selected area, first.');
});

// Shows the picture as someone else in a shared space saved it. With unsaved strokes here it answers false and
// holds back saving, so nothing of theirs is lost before the user has chosen: reload(true) or keep().
export async function reload(force = false, node = null) {
  if (!art) return true;
  if ((art.dirty || stroke) && !force) {
    art.waiting = true;
    return false;
  }
  const { id } = art;
  const holds = node || art.node;
  clearTimeout(art.timer);
  art = null;
  stroke = null;
  await open(id, holds);
  return true;
}

// Saves what was drawn here over what someone else saved.
export function keep() {
  if (art) art.waiting = false;
  return save();
}

export async function close() {
  const leaving = keep();
  art = null;
  stroke = null;
  await leaving;
}

// A picture is fetched as a file rather than shown in an <img>, so one from a shared space can be read back too.
async function loadPicture(file) {
  return createImageBitmap(await file);
}

function layerFrom(picture, facts) {
  const layer = makeLayer(picture.width, picture.height, facts);
  layer.ctx.drawImage(picture, 0, 0);
  return layer;
}

// The layers saved beside the PNG, or null when there are none to use.
async function storedLayers(id) {
  try {
    const stored = await api.paintLayers(id);
    if (!stored.layers.length) return null;
    const pictures = await Promise.all(stored.layers.map((facts, index) => loadPicture(api.paintLayer(id, index))));
    return { layers: stored.layers.map((facts, index) => layerFrom(pictures[index], facts)), active: stored.active };
  } catch {
    return null;
  }
}

// A picture without saved layers opens as one layer of paper.
async function flatLayer(node) {
  try {
    const picture = await loadPicture(api.fileBlob(`${fileUrl(node)}?now=${Date.now()}`));
    return { layers: [layerFrom(picture, { name: 'Background', paper: true })], active: 0 };
  } catch {
    return null;
  }
}

export async function open(id, node) {
  if (art?.id === id) return;
  await close();
  opened += 1;
  const mine = opened;
  status.textContent = '';
  const found = (await storedLayers(id)) || (await flatLayer(node));
  if (mine !== opened) return;
  if (!found) {
    toast('That picture could not be opened.');
    return;
  }
  forgetSteps();
  setSelection(null);
  const { width, height } = found.layers[0].canvas;
  showDoc({ width, height, layers: found.layers, active: found.active });
  art = { id, dirty: false, timer: null, node };
  fit = true;
  refresh();
}
