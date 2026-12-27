// Changing the size of the picture: the handles on its edges, the Resize box, and Crop to selection.
import { doc, docState, makeLayer, showDoc } from './paintdoc.js';
import { record } from './painthistory.js';
import { anchorOffset, draggedSize, matchSide, sizeProblem } from './paintmath.js';
import { selectedBox, selection, settle } from './paintselect.js';
import { el, toast } from './ui.js';

const ghost = document.getElementById('paint-ghost');
const tip = document.getElementById('paint-size-tip');
const box = document.getElementById('paint-resize-box');
const form = document.getElementById('paint-resize-form');
const widthBox = document.getElementById('paint-width');
const heightBox = document.getElementById('paint-height');
const keep = document.getElementById('paint-keep');
const anchorBox = document.getElementById('paint-anchor');
const errorBox = document.getElementById('paint-resize-error');

// Which part of the picture stays where it is when the canvas changes size: [column, row].
let anchor = [0, 0];
// The handle being dragged: { handle, x, y, size }.
let pull = null;

// Gives every layer a new size as one step. draw(ctx, old) paints the old layer onto its new canvas.
// selected is the area that was selected before, for undo to bring back.
function reshape(width, height, draw, selected = null) {
  const before = docState();
  const layers = before.layers.map((old) => {
    const layer = makeLayer(width, height, old);
    draw(layer.ctx, old.canvas);
    return layer;
  });
  showDoc({ width, height, layers, active: before.active });
  const bytes = before.layers.length * before.width * before.height * 4;
  record({ doc: { before, after: docState() }, selection: { before: selected, after: null }, bytes });
}

// Resizes the canvas around the picture, or stretches the picture to the new size.
// Returns '' when done, or a message saying why the size cannot be used.
export function resizeTo(width, height, stretch, keepAt = [0, 0]) {
  const problem = sizeProblem(width, height, doc.layers.length);
  if (problem) return problem;
  if (width === doc.width && height === doc.height) return '';
  settle();
  if (stretch) {
    reshape(width, height, (ctx, old) => {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(old, 0, 0, width, height);
    });
  } else {
    const at = anchorOffset(doc.width, doc.height, width, height, keepAt);
    reshape(width, height, (ctx, old) => ctx.drawImage(old, at.x, at.y));
  }
  return '';
}

export function cropToSelection() {
  const area = selectedBox();
  if (!area) {
    toast('Select an area with the Select tool first, then crop to it.');
    return;
  }
  const problem = sizeProblem(area.w, area.h, doc.layers.length);
  if (problem) {
    toast(problem);
    return;
  }
  // A piece that was being moved is set down first, as a step of its own.
  const selected = selection().piece ? null : selection();
  settle();
  reshape(area.w, area.h, (ctx, old) => ctx.drawImage(old, -area.x, -area.y), selected);
}

function showPull(event) {
  const { width, height } = pull.size;
  ghost.hidden = false;
  ghost.style.width = `${width * doc.scale}px`;
  ghost.style.height = `${height * doc.scale}px`;
  tip.hidden = false;
  tip.textContent = `${width} \u00d7 ${height} px`;
  tip.style.left = `${event.clientX + 16}px`;
  tip.style.top = `${event.clientY + 16}px`;
}

function endPull() {
  pull = null;
  ghost.hidden = true;
  tip.hidden = true;
}

for (const grip of document.querySelectorAll('.paint-grip')) {
  grip.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    if (event.button !== 0 || !doc.layers.length) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    pull = { handle: grip.dataset.grip, x: event.clientX, y: event.clientY, size: { width: doc.width, height: doc.height } };
    showPull(event);
  });
  grip.addEventListener('pointermove', (event) => {
    if (!pull) return;
    const dx = (event.clientX - pull.x) / doc.scale;
    const dy = (event.clientY - pull.y) / doc.scale;
    pull.size = draggedSize(doc.width, doc.height, pull.handle, dx, dy);
    showPull(event);
  });
  grip.addEventListener('pointerup', () => {
    if (!pull) return;
    const { width, height } = pull.size;
    endPull();
    const problem = resizeTo(width, height, false);
    if (problem) toast(problem);
  });
  grip.addEventListener('pointercancel', endPull);
}
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && pull) endPull();
});

const stretching = () => form.elements['paint-how'].value === 'stretch';

function showAnchor() {
  for (const button of anchorBox.children) {
    button.classList.toggle('on', Number(button.dataset.column) === anchor[0] && Number(button.dataset.row) === anchor[1]);
    button.disabled = stretching();
  }
}

const PLACES = [['top', 'middle', 'bottom'], ['left', 'centre', 'right']];
for (let row = 0; row < 3; row += 1) {
  for (let column = 0; column < 3; column += 1) {
    const button = el('button');
    button.type = 'button';
    button.dataset.column = column;
    button.dataset.row = row;
    button.title = `Keep the picture at the ${PLACES[0][row]} ${PLACES[1][column]}`;
    button.addEventListener('click', () => {
      anchor = [column, row];
      showAnchor();
    });
    anchorBox.append(button);
  }
}

// With "Keep proportions" ticked, typing one side fills in the other.
function follow(side, typed, other) {
  const value = Number(typed.value);
  if (!keep.checked || !Number.isInteger(value) || value < 1) return;
  const size = matchSide(doc.width, doc.height, side, value);
  other.value = side === 'width' ? size.height : size.width;
}
widthBox.addEventListener('input', () => follow('width', widthBox, heightBox));
heightBox.addEventListener('input', () => follow('height', heightBox, widthBox));
keep.addEventListener('change', () => follow('width', widthBox, heightBox));

for (const choice of form.elements['paint-how']) {
  choice.addEventListener('change', () => {
    // Stretching to another shape distorts the picture, so the tick comes on with it.
    keep.checked = stretching();
    follow('width', widthBox, heightBox);
    showAnchor();
  });
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const problem = resizeTo(Number(widthBox.value), Number(heightBox.value), stretching(), anchor);
  errorBox.textContent = problem;
  errorBox.hidden = !problem;
  if (!problem) box.close();
});
document.getElementById('paint-resize-cancel').addEventListener('click', () => box.close());

// Opens the Resize box with the size the picture has now.
export function askSize() {
  widthBox.value = doc.width;
  heightBox.value = doc.height;
  errorBox.hidden = true;
  showAnchor();
  box.showModal();
  widthBox.select();
}
