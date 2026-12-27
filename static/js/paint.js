import { api, fileUrl } from './api.js';
import { createColors } from './colors.js';
import { floodFill } from './fill.js';
import { icon } from './icons.js';
import { keyFor, toolFor, watchKeys } from './shortcuts.js';
import { el, toast } from './ui.js';

const TOOLS = [
  ['brush', 'Brush'],
  ['eraser', 'Eraser'],
  ['fill', 'Fill'],
  ['line', 'Line'],
  ['box', 'Box'],
  ['oval', 'Oval'],
  ['picker', 'Picker'],
];
const PAPER = '#ffffff';
const UNDO_STEPS = 30;

const section = document.getElementById('paint');
const canvas = document.getElementById('paint-canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const toolBox = document.getElementById('paint-tools');
const sizeSlider = document.getElementById('paint-size');
const sizeLabel = document.getElementById('paint-size-label');
const status = document.getElementById('paint-state');

// The picture that is open: { id, dirty, timer }.
let art = null;
let tool = 'brush';
let color = '#1f2328';
let size = 6;
let undone = [];
let redone = [];
let stroke = null;

const colors = createColors(document.getElementById('paint-colors'), (picked) => {
  color = picked;
});
colors.setColor(color);

function setTool(name) {
  tool = name;
  for (const button of toolBox.children) button.classList.toggle('on', button.dataset.tool === name);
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
  button.append(icon(name), el('span', '', label));
  button.addEventListener('click', () => setTool(name));
  toolBox.append(button);
}
nameTools();
watchKeys(nameTools);
setTool(tool);

const whole = () => ctx.getImageData(0, 0, canvas.width, canvas.height);

function spot(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) * canvas.width) / rect.width,
    y: ((event.clientY - rect.top) * canvas.height) / rect.height,
  };
}

async function save() {
  if (!art?.dirty || art.waiting) return;
  const { id } = art;
  clearTimeout(art.timer);
  art.dirty = false;
  try {
    const picture = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    await api.savePaint(id, picture);
    if (art?.id === id && !art.dirty) status.textContent = 'Saved';
  } catch (error) {
    if (art?.id === id) art.dirty = true;
    toast(error.message);
  }
}

function changed(before) {
  if (before) {
    undone.push(before);
    if (undone.length > UNDO_STEPS) undone.shift();
    redone = [];
  }
  art.dirty = true;
  status.textContent = 'Saving';
  clearTimeout(art.timer);
  art.timer = setTimeout(save, 700);
}

function step(from, to) {
  if (!art || !from.length) return;
  to.push(whole());
  ctx.putImageData(from.pop(), 0, 0);
  changed();
}

function pen() {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size;
  ctx.strokeStyle = tool === 'eraser' ? PAPER : color;
  ctx.fillStyle = ctx.strokeStyle;
}

function shape(from, to) {
  ctx.beginPath();
  if (tool === 'line') {
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
  } else if (tool === 'box') {
    ctx.rect(from.x, from.y, to.x - from.x, to.y - from.y);
  } else {
    ctx.ellipse((from.x + to.x) / 2, (from.y + to.y) / 2, Math.abs(to.x - from.x) / 2, Math.abs(to.y - from.y) / 2, 0, 0, Math.PI * 2);
  }
  ctx.stroke();
}

canvas.addEventListener('pointerdown', (event) => {
  if (!art || event.button !== 0) return;
  const at = spot(event);
  const before = whole();
  if (tool === 'picker') {
    const [r, g, b] = ctx.getImageData(Math.floor(at.x), Math.floor(at.y), 1, 1).data;
    color = `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
    colors.setColor(color);
    return;
  }
  if (tool === 'fill') {
    const rgb = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));
    const filled = floodFill(before.data, canvas.width, canvas.height, Math.floor(at.x), Math.floor(at.y), [...rgb, 255]);
    if (!filled) return;
    const old = whole();
    ctx.putImageData(before, 0, 0);
    changed(old);
    return;
  }
  canvas.setPointerCapture(event.pointerId);
  pen();
  stroke = { from: at, last: at, before };
  if (tool === 'brush' || tool === 'eraser') {
    ctx.beginPath();
    ctx.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
    ctx.fill();
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (!stroke) return;
  const at = spot(event);
  if (tool === 'brush' || tool === 'eraser') {
    ctx.beginPath();
    ctx.moveTo(stroke.last.x, stroke.last.y);
    ctx.lineTo(at.x, at.y);
    ctx.stroke();
    stroke.last = at;
  } else {
    ctx.putImageData(stroke.before, 0, 0);
    shape(stroke.from, at);
  }
});

function finish() {
  if (!stroke) return;
  changed(stroke.before);
  stroke = null;
}
canvas.addEventListener('pointerup', finish);
canvas.addEventListener('pointercancel', finish);

sizeSlider.addEventListener('input', () => {
  size = Number(sizeSlider.value);
  sizeLabel.textContent = sizeSlider.value;
});
document.getElementById('paint-undo').addEventListener('click', () => step(undone, redone));
document.getElementById('paint-redo').addEventListener('click', () => step(redone, undone));
document.getElementById('paint-clear').addEventListener('click', () => {
  if (!art) return;
  const before = whole();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  changed(before);
});
document.getElementById('paint-outside').addEventListener('click', async () => {
  await save();
  if (art) api.openFile(art.id, 'default').catch((error) => toast(error.message));
});

window.addEventListener('keydown', (event) => {
  if (!art || section.hidden || event.target.closest('input:not([type="range"]), dialog')) return;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  if (command && key === 'z') step(event.shiftKey ? redone : undone, event.shiftKey ? undone : redone);
  else if (command && key === 'y') step(redone, undone);
  else if (!command && !event.altKey && TOOLS.some((entry) => entry[0] === toolFor('paint', key))) setTool(toolFor('paint', key));
  else return;
  event.preventDefault();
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

export async function open(id, node) {
  if (art?.id === id) return;
  await close();
  undone = [];
  redone = [];
  status.textContent = '';
  const picture = new Image();
  // A picture from a shared space comes from the server, and may only be read back when asked for like this.
  picture.crossOrigin = 'anonymous';
  picture.src = `${fileUrl(node)}?now=${Date.now()}`;
  try {
    await picture.decode();
  } catch {
    toast('That picture could not be opened.');
    return;
  }
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, 0, 0);
  art = { id, dirty: false, timer: null, node };
}
