// The layers panel: the list of layers, and adding, deleting, reordering and merging them.
import { activeLayer, doc, docState, layout, makeLayer, showDoc } from './paintdoc.js';
import { record } from './painthistory.js';
import { paintIcon } from './painticons.js';
import { MAX_LAYERS, MAX_PIXELS, copyName, freshName, moved } from './paintmath.js';
import { settle } from './paintselect.js';
import { el, toast } from './ui.js';

const THUMB = { width: 36, height: 27 };
const NAME_LENGTH = 40;

const list = document.getElementById('paint-layer-list');
const buttonBox = document.getElementById('paint-layer-buttons');
const slider = document.getElementById('paint-opacity');
const sliderLabel = document.getElementById('paint-opacity-label');
const buttons = {};

const names = () => doc.layers.map((layer) => layer.name);
// Every action in this panel first sets a moved piece down, so no step here has a selected area.
const nothingSelected = () => ({ before: null, after: null });

// Puts a changed list of layers on the page as one step. gone is how many layers only undo still holds.
function change(layers, active, gone = 0) {
  const before = docState();
  showDoc({ ...before, layers, active });
  const bytes = gone * doc.width * doc.height * 4;
  record({ doc: { before, after: docState() }, selection: nothingSelected(), bytes });
}

function setProp(layer, key, before, after) {
  record({ prop: { layer, key, before, after }, selection: nothingSelected(), bytes: 0 });
}

function roomForOneMore() {
  if (doc.layers.length >= MAX_LAYERS) {
    toast(`A picture can have up to ${MAX_LAYERS} layers. Merge or delete one first.`);
    return false;
  }
  if (doc.width * doc.height * (doc.layers.length + 1) > MAX_PIXELS) {
    toast('This picture is too large for another layer. Merge two layers first.');
    return false;
  }
  return true;
}

function putAbove(layer) {
  const layers = [...doc.layers];
  layers.splice(doc.active + 1, 0, layer);
  change(layers, doc.active + 1);
}

function addLayer() {
  settle();
  if (roomForOneMore()) putAbove(makeLayer(doc.width, doc.height, { name: freshName(names()) }));
}

function duplicateLayer() {
  settle();
  if (!roomForOneMore()) return;
  const from = activeLayer();
  const copy = makeLayer(doc.width, doc.height, { ...from, name: copyName(from.name, names()) });
  copy.ctx.drawImage(from.canvas, 0, 0);
  putAbove(copy);
}

function deleteLayer() {
  if (doc.layers.length === 1) return;
  settle();
  const layers = doc.layers.filter((layer) => layer !== activeLayer());
  change(layers, Math.max(0, doc.active - 1), 1);
}

// Moves the active layer one place up (by 1) or down (by -1).
function shiftLayer(by) {
  const to = doc.active + by;
  if (to < 0 || to >= doc.layers.length) return;
  settle();
  change(moved(doc.layers, doc.active, to), to);
}

// Makes one layer of the active layer and the one below it. The picture looks the same afterwards.
function mergeDown() {
  if (doc.active === 0) return;
  settle();
  const upper = activeLayer();
  const lower = doc.layers[doc.active - 1];
  if (!upper.visible || !lower.visible) {
    toast('Show both layers before merging them.');
    return;
  }
  const merged = makeLayer(doc.width, doc.height, { name: lower.name, paper: lower.paper && lower.opacity === 1 });
  for (const layer of [lower, upper]) {
    merged.ctx.globalAlpha = layer.opacity;
    merged.ctx.drawImage(layer.canvas, 0, 0);
  }
  merged.ctx.globalAlpha = 1;
  const layers = [...doc.layers];
  layers.splice(doc.active - 1, 2, merged);
  change(layers, doc.active - 1, 2);
}

function chooseLayer(index) {
  if (index === doc.active) return;
  settle();
  doc.active = index;
  layout();
  drawLayers();
}

function toggleLayer(layer) {
  settle();
  layer.visible = !layer.visible;
  setProp(layer, 'visible', !layer.visible, layer.visible);
}

// Swaps a layer's name for a field to type a new one. Enter or a click elsewhere keeps it, Escape does not.
function renameLayer(layer, label) {
  const field = el('input');
  field.value = layer.name;
  field.maxLength = NAME_LENGTH;
  field.spellcheck = false;
  let finished = false;
  const finish = (keep) => {
    if (finished) return;
    finished = true;
    const name = field.value.trim();
    if (!keep || !name || name === layer.name) {
      drawLayers();
      return;
    }
    settle();
    const before = layer.name;
    layer.name = name;
    setProp(layer, 'name', before, name);
  };
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    else if (event.key === 'Escape') finish(false);
  });
  field.addEventListener('blur', () => finish(true));
  label.replaceWith(field);
  field.select();
}

function thumbnail(layer) {
  const thumb = el('canvas', 'paint-thumb');
  thumb.width = THUMB.width;
  thumb.height = THUMB.height;
  const scale = Math.min(THUMB.width / doc.width, THUMB.height / doc.height);
  const width = doc.width * scale;
  const height = doc.height * scale;
  thumb.getContext('2d').drawImage(layer.canvas, (THUMB.width - width) / 2, (THUMB.height - height) / 2, width, height);
  return thumb;
}

function row(layer, index) {
  const line = el('div', 'paint-layer');
  line.dataset.index = index;
  line.classList.toggle('on', index === doc.active);
  line.classList.toggle('off', !layer.visible);
  const eye = el('button', 'paint-eye');
  eye.type = 'button';
  eye.title = layer.visible ? 'Hide this layer' : 'Show this layer';
  eye.append(paintIcon(layer.visible ? 'eye' : 'hidden'));
  const label = el('span', 'paint-name', layer.name);
  label.title = 'Double-click to rename';
  line.append(eye, thumbnail(layer), label);
  if (layer.paper) line.append(el('span', 'paint-paper-tag', 'Paper'));
  return line;
}

// Draws the panel again from the layers of the open picture. The top layer comes first.
export function drawLayers() {
  list.replaceChildren();
  doc.layers.forEach((layer, index) => list.prepend(row(layer, index)));
  const percent = Math.round(activeLayer().opacity * 100);
  slider.value = percent;
  sliderLabel.textContent = `${percent}%`;
  buttons.bin.disabled = doc.layers.length === 1;
  buttons.up.disabled = doc.active === doc.layers.length - 1;
  buttons.down.disabled = doc.active === 0;
  buttons.merge.disabled = doc.active === 0;
}

const BUTTONS = [
  ['add', 'Add a layer above this one', addLayer],
  ['copy', 'Duplicate this layer', duplicateLayer],
  ['bin', 'Delete this layer', deleteLayer],
  ['up', 'Move this layer up', () => shiftLayer(1)],
  ['down', 'Move this layer down', () => shiftLayer(-1)],
  ['merge', 'Merge this layer into the one below', mergeDown],
];
for (const [name, title, run] of BUTTONS) {
  const button = el('button');
  button.type = 'button';
  button.title = title;
  button.append(paintIcon(name));
  button.addEventListener('click', run);
  buttons[name] = button;
  buttonBox.append(button);
}

list.addEventListener('click', (event) => {
  const line = event.target.closest('.paint-layer');
  if (!line || event.target.closest('input')) return;
  const index = Number(line.dataset.index);
  if (event.target.closest('.paint-eye')) toggleLayer(doc.layers[index]);
  else chooseLayer(index);
});
list.addEventListener('dblclick', (event) => {
  const label = event.target.closest('.paint-name');
  if (label) renameLayer(doc.layers[Number(label.parentNode.dataset.index)], label);
});

// The layer follows the slider while it is dragged. The step for undo is made when it is let go.
let opacityBefore = null;
slider.addEventListener('input', () => {
  const percent = Number(slider.value);
  if (opacityBefore === null) {
    settle();
    opacityBefore = activeLayer().opacity;
  }
  activeLayer().opacity = percent / 100;
  slider.value = percent;
  sliderLabel.textContent = `${percent}%`;
  layout();
});
slider.addEventListener('change', () => {
  const layer = activeLayer();
  if (opacityBefore !== null && opacityBefore !== layer.opacity) setProp(layer, 'opacity', opacityBefore, layer.opacity);
  opacityBefore = null;
});
