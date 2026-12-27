// The Select tool: a rectangle on the active layer that can be moved, copied, cut, pasted and deleted.
import { activeLayer, cutFrom, doc, patchBytes, patchSince, setFloating, snapshot, wipe } from './paintdoc.js';
import { grew, lastStep, record } from './painthistory.js';
import { clip, inside, rectBetween } from './paintmath.js';

const ants = document.getElementById('paint-ants');
const outlines = ants.querySelectorAll('rect');

// The selected area: { x, y, w, h, piece }, or null.
// piece is the cut-out picture once it has been lifted off the layer; until then it is null.
// An area is never changed in place. A new one takes its place, so undo steps can keep the old one.
let area = null;
// What the pointer is dragging: a new rectangle, or the area that is there.
let drag = null;
let copied = null;
const watchers = [];

export const selection = () => area;
export const copiedPicture = () => copied;

// Calls back whenever the selected area changes.
export function watchSelection(callback) {
  watchers.push(callback);
}

function show() {
  ants.toggleAttribute('hidden', !area);
  if (area) {
    ants.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);
    for (const outline of outlines) {
      outline.setAttribute('x', area.x);
      outline.setAttribute('y', area.y);
      outline.setAttribute('width', area.w);
      outline.setAttribute('height', area.h);
    }
  }
  setFloating(area?.piece ? area : null);
  for (const watcher of watchers) watcher();
}

export function setSelection(next) {
  area = next;
  drag = null;
  show();
}

// One step for undo: what changed on the layer, and the selected area before and after.
function step(patch, before, after) {
  const piece = (after || before).piece;
  const bytes = patchBytes(patch) + (piece ? piece.width * piece.height * 4 : 0);
  return { patch, layer: activeLayer(), selection: { before, after }, bytes };
}

// Lifts the selected pixels off the layer so they can be moved. Returns what that changed on the layer.
function lift() {
  const layer = activeLayer();
  const before = snapshot(layer);
  const piece = cutFrom(layer.canvas, area);
  wipe(layer, area.x, area.y, area.w, area.h);
  area = { ...area, piece };
  return patchSince(layer, before);
}

// Sets a moved or pasted piece down on the active layer and ends the selection.
export function settle() {
  drag = null;
  if (!area) return;
  const was = area;
  area = null;
  if (!was.piece) {
    show();
    return;
  }
  const layer = activeLayer();
  const before = snapshot(layer);
  layer.ctx.drawImage(was.piece, was.x, was.y);
  show();
  record(step(patchSince(layer, before), was, null));
}

export function selectAll() {
  settle();
  area = { x: 0, y: 0, w: doc.width, h: doc.height, piece: null };
  show();
}

// The part of the selected area that lies on the picture, or null.
export function selectedBox() {
  return area ? clip(area, doc.width, doc.height) : null;
}

export const overSelection = (at) => Boolean(area) && inside(area, at);

export function pressSelect(at) {
  if (overSelection(at)) {
    drag = { from: at, start: area, patch: null };
    return;
  }
  settle();
  drag = { from: at, start: null };
}

export function dragSelect(at) {
  if (!drag) return;
  if (!drag.start) {
    const made = rectBetween(drag.from, at, doc.width, doc.height);
    area = made.w && made.h ? { ...made, piece: null } : null;
    show();
    return;
  }
  const x = drag.start.x + Math.round(at.x - drag.from.x);
  const y = drag.start.y + Math.round(at.y - drag.from.y);
  if (x === area.x && y === area.y) return;
  if (!area.piece) drag.patch = lift();
  area = { ...area, x, y };
  show();
}

export function releaseSelect() {
  if (drag?.start && area !== drag.start) record(step(drag.patch, drag.start, area));
  drag = null;
}

// Moves the selected pixels with the arrow keys. Presses that follow each other count as one step.
export function nudge(dx, dy) {
  if (!area) return;
  const was = area;
  const patch = area.piece ? null : lift();
  area = { ...area, x: area.x + dx, y: area.y + dy };
  show();
  const last = lastStep();
  if (!patch && last?.nudged && last.selection.after === was) {
    last.selection.after = area;
    grew();
    return;
  }
  record({ ...step(patch, was, area), nudged: true });
}

// Rubs out the selected pixels, or throws away a piece that was being moved.
export function removeSelected() {
  if (!area) return;
  const was = area;
  const layer = activeLayer();
  const before = snapshot(layer);
  if (!was.piece) wipe(layer, was.x, was.y, was.w, was.h);
  area = null;
  show();
  record(step(patchSince(layer, before), was, null));
}

// Copies the selected pixels, for pasting here and in other programs. Returns false when nothing is selected.
export function copySelected() {
  if (!area) return false;
  copied = area.piece || cutFrom(activeLayer().canvas, area);
  try {
    const file = new Promise((resolve) => copied.toBlob(resolve, 'image/png'));
    navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]).catch(() => {});
  } catch {
    // This browser cannot put a picture on the clipboard. Copy and paste inside Dharana still work.
  }
  return true;
}

// Puts a picture on the page as a piece that can be moved before it is set down.
export function pastePicture(picture, at) {
  settle();
  const piece = cutFrom(picture, { x: 0, y: 0, w: picture.width, h: picture.height });
  area = { x: at.x, y: at.y, w: piece.width, h: piece.height, piece };
  show();
  record(step(null, null, area));
}
