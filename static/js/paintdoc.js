// The picture that is open on the drawing page: its layers, how they are shown, and what changed on them.
import { changedBox } from './paintmath.js';
import { el, toast } from './ui.js';

const PAPER = '#ffffff';

const paper = document.getElementById('paint-paper');
const view = document.getElementById('paint-view');
// Line, Box and Oval are drawn here while they are dragged out, just above the active layer.
const sketch = blankCanvas(1, 1);
export const sketchCtx = sketch.getContext('2d');
// Holds a copy of a layer from before an action, to find out afterwards what the action changed.
const spare = blankCanvas(1, 1);

// layers[0] is the bottom layer. scale is screen pixels per picture pixel.
export const doc = { width: 0, height: 0, layers: [], active: 0, scale: 1 };
// A cut-out piece that is being moved over the active layer: { piece, x, y, w, h }, or null.
let floating = null;

function blankCanvas(width, height) {
  const canvas = el('canvas');
  canvas.width = width;
  canvas.height = height;
  // The pixels are read back often, for undo and for saving. This keeps them where reading is quick.
  canvas.getContext('2d', { willReadFrequently: true });
  return canvas;
}

// A new canvas holding one rectangle of another.
export function cutFrom(canvas, box) {
  const piece = blankCanvas(box.w, box.h);
  piece.getContext('2d').drawImage(canvas, -box.x, -box.y);
  return piece;
}

// Rubs out a rectangle of a layer. A paper layer has no see-through parts, so there it leaves white.
export function wipe(layer, x, y, width, height) {
  if (layer.paper) {
    layer.ctx.fillStyle = PAPER;
    layer.ctx.fillRect(x, y, width, height);
  } else {
    layer.ctx.clearRect(x, y, width, height);
  }
}

// A layer is a canvas with a name. version goes up whenever its pixels change.
export function makeLayer(width, height, { name, visible = true, opacity = 1, paper: isPaper = false }) {
  const canvas = blankCanvas(width, height);
  const layer = { name, visible, opacity, paper: isPaper, canvas, ctx: canvas.getContext('2d'), version: 0, kept: null };
  if (isPaper) wipe(layer, 0, 0, width, height);
  return layer;
}

export const activeLayer = () => doc.layers[doc.active];

// The layers and size as they are now, to go back to later.
export function docState() {
  return { width: doc.width, height: doc.height, layers: [...doc.layers], active: doc.active };
}

function placePiece() {
  if (!floating) return;
  const style = floating.piece.style;
  style.left = `${(floating.x / doc.width) * 100}%`;
  style.top = `${(floating.y / doc.height) * 100}%`;
  style.width = `${(floating.w / doc.width) * 100}%`;
  style.height = `${(floating.h / doc.height) * 100}%`;
}

// Stacks the layers on the page, bottom layer first, the way they should look.
export function layout() {
  paper.style.width = `${doc.width * doc.scale}px`;
  paper.style.height = `${doc.height * doc.scale}px`;
  paper.classList.toggle('pixels', doc.scale > 1);
  const parts = [];
  for (const layer of doc.layers) {
    layer.canvas.hidden = !layer.visible;
    layer.canvas.style.opacity = layer.opacity;
    parts.push(layer.canvas);
    if (layer !== activeLayer()) continue;
    sketch.style.opacity = layer.opacity;
    parts.push(sketch);
    if (!floating) continue;
    floating.piece.style.opacity = layer.opacity;
    parts.push(floating.piece);
  }
  view.replaceChildren(...parts);
  placePiece();
}

export function showDoc(state) {
  doc.width = state.width;
  doc.height = state.height;
  doc.layers = [...state.layers];
  doc.active = state.active;
  sketch.width = doc.width;
  sketch.height = doc.height;
  layout();
}

export function setScale(scale) {
  doc.scale = scale;
  layout();
}

// Shows a cut-out piece over the active layer, or takes it away with null.
export function setFloating(area) {
  const same = floating?.piece === area?.piece;
  floating = area;
  if (same) placePiece();
  else layout();
}

// Where a pointer is, in picture pixels.
export function spot(event) {
  const rect = paper.getBoundingClientRect();
  return { x: (event.clientX - rect.left) / doc.scale, y: (event.clientY - rect.top) / doc.scale };
}

// Paints the picture as it looks: white paper, then every layer that is shown, moved by (x, y).
function paintAll(ctx, x, y) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(layer.canvas, x, y);
    if (floating && layer === activeLayer()) ctx.drawImage(floating.piece, floating.x + x, floating.y + y);
  }
  ctx.globalAlpha = 1;
}

// The flat picture that is saved as the PNG file.
export function flatten() {
  const canvas = blankCanvas(doc.width, doc.height);
  paintAll(canvas.getContext('2d'), 0, 0);
  return canvas;
}

// The colour seen at one pixel of the picture, as '#rrggbb'.
export function colourAt(x, y) {
  const ctx = blankCanvas(1, 1).getContext('2d');
  paintAll(ctx, -x, -y);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

// The canvas to save for a layer. A piece being moved over it is saved as if it had been set down.
export function savedCanvas(layer) {
  if (!floating || layer !== activeLayer()) return layer.canvas;
  const canvas = blankCanvas(doc.width, doc.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(layer.canvas, 0, 0);
  ctx.drawImage(floating.piece, floating.x, floating.y);
  return canvas;
}

const pixelsIn = (canvas) => canvas.getContext('2d').getImageData(0, 0, doc.width, doc.height);
export const pixelsOf = (layer) => pixelsIn(layer.canvas);

// Copies a layer as it is now. Call this before changing the layer, and patchSince afterwards.
export function snapshot(layer) {
  if (spare.width !== doc.width || spare.height !== doc.height) {
    spare.width = doc.width;
    spare.height = doc.height;
  }
  const ctx = spare.getContext('2d');
  ctx.clearRect(0, 0, doc.width, doc.height);
  ctx.drawImage(layer.canvas, 0, 0);
  return spare;
}

// What changed on a layer since `before` was taken with snapshot: the rectangle, and its picture then and now.
// Returns null when nothing changed. Only this rectangle is kept for undo, not the whole layer.
export function patchSince(layer, before) {
  const box = changedBox(pixelsIn(before).data, pixelsOf(layer).data, doc.width, doc.height);
  if (!box) return null;
  layer.version += 1;
  return { layer, box, before: cutFrom(before, box), after: cutFrom(layer.canvas, box) };
}

// Writes new pixels into one rectangle of a layer and returns the change, as patchSince does.
export function putPixels(layer, pixels, box) {
  const before = cutFrom(layer.canvas, box);
  layer.ctx.putImageData(pixels, 0, 0, box.x, box.y, box.w, box.h);
  layer.version += 1;
  return { layer, box, before, after: cutFrom(layer.canvas, box) };
}

export const patchBytes = (patch) => (patch ? patch.box.w * patch.box.h * 8 : 0);

// Puts one side of a patch on its layer: 'before' to undo the change and 'after' to redo it.
export function putPatch(patch, side) {
  const { x, y, w, h } = patch.box;
  patch.layer.ctx.clearRect(x, y, w, h);
  patch.layer.ctx.drawImage(patch[side], x, y);
  patch.layer.version += 1;
}

// Drawing on a layer that is not shown would change the picture without anything to see, so it is refused.
export function canDraw() {
  if (activeLayer().visible) return true;
  toast('This layer is hidden. Show it or choose another layer, then try again.');
  return false;
}
