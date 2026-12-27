import { api } from './api.js';
import { change, watchColors } from './colors.js';
import { RULES, extractPalette, harmony, hexToHsv, hsvToHex, recolour, resize } from './harmony.js';
import { icon } from './icons.js';
import { openPicker } from './picker.js';
import { el, showMenu, toast } from './ui.js';

const SIZE = 300;
const MIN = 2;
const MAX = 10;

const section = document.getElementById('studio');
const wheel = document.getElementById('studio-wheel');
const ctx = wheel.getContext('2d');
const light = document.getElementById('studio-light');
const ruleBox = document.getElementById('studio-rules');
const countBox = document.getElementById('studio-count');
const stripBox = document.getElementById('studio-strips');
const nameBox = document.getElementById('studio-name');
const savedBox = document.getElementById('studio-saved');
const paletteBox = document.getElementById('studio-palettes');
const picture = document.getElementById('studio-picture');

// The palette being made: its colours, the harmony rule that links them, and which colour is selected.
const palette = { colours: harmony({ h: 340, s: 0.72, v: 1 }, 'complementary', 5), rule: 'complementary', selected: 0 };
let library = { saved: [], palettes: [] };
let disc = null;
let dragging = false;

const codes = () => palette.colours.map(hsvToHex);

function drawWheel() {
  if (!disc) {
    disc = ctx.createImageData(SIZE, SIZE);
    const middle = SIZE / 2;
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const far = Math.hypot(x - middle, y - middle) / middle;
        if (far > 1) continue;
        const angle = (Math.atan2(y - middle, x - middle) * 180) / Math.PI;
        const code = hsvToHex({ h: (angle + 360) % 360, s: far, v: 1 });
        const at = (y * SIZE + x) * 4;
        for (let part = 0; part < 3; part += 1) disc.data[at + part] = parseInt(code.slice(1 + part * 2, 3 + part * 2), 16);
        disc.data[at + 3] = 255;
      }
    }
  }
  ctx.putImageData(disc, 0, 0);
  const spots = palette.colours.map(place);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const spot of spots) {
    ctx.moveTo(SIZE / 2, SIZE / 2);
    ctx.lineTo(spot.x, spot.y);
  }
  ctx.stroke();
  spots.forEach((spot, index) => {
    const chosen = index === palette.selected;
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, chosen ? 13 : 10, 0, Math.PI * 2);
    ctx.fillStyle = hsvToHex(palette.colours[index]);
    ctx.fill();
    ctx.lineWidth = chosen ? 4 : 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    if (chosen) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
    }
  });
}

// Where a colour sits on the wheel: its hue is the angle, its strength the distance from the middle.
function place(colour) {
  const angle = (colour.h * Math.PI) / 180;
  const reach = colour.s * (SIZE / 2 - 14);
  return { x: SIZE / 2 + Math.cos(angle) * reach, y: SIZE / 2 + Math.sin(angle) * reach };
}

function readable(colour) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hsvToHex(colour).slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#0f172a' : '#ffffff';
}

async function copyCode(index) {
  const code = hsvToHex(palette.colours[index]).toUpperCase();
  try {
    await navigator.clipboard.writeText(code);
    toast(`Copied ${code}.`);
  } catch {
    toast('The code could not be copied. Select it under the colour and press Ctrl + C.');
  }
}

function stripButton(picture, title, run) {
  const button = el('button');
  button.type = 'button';
  button.title = title;
  button.append(icon(picture));
  button.addEventListener('click', run);
  return button;
}

// One strip per colour: its code to type over, a button for the "Edit colour" popup and one to copy the code.
function buildStrips() {
  stripBox.replaceChildren();
  palette.colours.forEach((colour, index) => {
    const strip = el('div', 'strip');
    const code = el('input');
    code.maxLength = 7;
    code.spellcheck = false;
    code.title = 'Type a colour code';
    code.addEventListener('change', () => {
      const typed = code.value.trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(typed)) setColour(index, hexToHsv(typed));
      else code.value = hsvToHex(palette.colours[index]).toUpperCase();
    });
    strip.addEventListener('pointerdown', (event) => {
      if (event.target === code) return;
      palette.selected = index;
      show();
    });
    const edit = stripButton('pencil', 'Edit colour', () => {
      const start = hsvToHex(palette.colours[index]);
      openPicker({ anchor: strip, color: start, onChange: (hex) => setColour(index, hexToHsv(hex)) });
    });
    const tools = el('div', 'strip-tools');
    tools.append(edit, stripButton('copy', 'Copy code', () => copyCode(index)));
    strip.append(tools, code);
    stripBox.append(strip);
  });
}

// The strips are kept and only recoloured, so a strip stays in place while its colour is being edited.
function showStrips() {
  if (stripBox.children.length !== palette.colours.length) buildStrips();
  stripBox.classList.toggle('many', palette.colours.length > 6);
  palette.colours.forEach((colour, index) => {
    const strip = stripBox.children[index];
    const code = strip.querySelector('input');
    strip.classList.toggle('on', index === palette.selected);
    strip.style.background = hsvToHex(colour);
    strip.style.color = readable(colour);
    if (document.activeElement !== code) code.value = hsvToHex(colour).toUpperCase();
  });
}

function show() {
  palette.selected = Math.min(palette.selected, palette.colours.length - 1);
  drawWheel();
  showStrips();
  light.value = Math.round(palette.colours[palette.selected].v * 100);
  countBox.textContent = String(palette.colours.length);
  for (const button of ruleBox.children) button.classList.toggle('on', button.dataset.rule === palette.rule);
}

function setColour(index, colour) {
  palette.colours = recolour(palette.colours, index, colour, palette.rule);
  palette.selected = index;
  show();
}

function setCount(count) {
  count = Math.min(MAX, Math.max(MIN, count));
  if (count === palette.colours.length) return;
  palette.colours = resize(palette.colours, count, palette.rule);
  show();
}

function setRule(rule) {
  palette.rule = rule;
  if (rule !== 'custom') palette.colours = harmony(palette.colours[0], rule, palette.colours.length);
  palette.selected = 0;
  show();
}

function load(colours, name) {
  palette.colours = colours.slice(0, MAX).map(hexToHsv);
  palette.rule = 'custom';
  palette.selected = 0;
  if (name) nameBox.value = name;
  show();
}

function onWheel(event, pick) {
  const rect = wheel.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * SIZE;
  const y = ((event.clientY - rect.top) / rect.height) * SIZE;
  if (pick) {
    const near = palette.colours.map(place).map((spot) => Math.hypot(spot.x - x, spot.y - y));
    const closest = near.indexOf(Math.min(...near));
    if (near[closest] < 22) palette.selected = closest;
  }
  const reach = SIZE / 2 - 14;
  const old = palette.colours[palette.selected];
  const colour = {
    h: ((Math.atan2(y - SIZE / 2, x - SIZE / 2) * 180) / Math.PI + 360) % 360,
    s: Math.min(1, Math.hypot(x - SIZE / 2, y - SIZE / 2) / reach),
    v: old.v,
  };
  setColour(palette.selected, colour);
}

wheel.addEventListener('pointerdown', (event) => {
  wheel.setPointerCapture(event.pointerId);
  dragging = true;
  onWheel(event, true);
});
wheel.addEventListener('pointermove', (event) => {
  if (dragging) onWheel(event, false);
});
wheel.addEventListener('pointerup', () => {
  dragging = false;
});
light.addEventListener('input', () => {
  setColour(palette.selected, { ...palette.colours[palette.selected], v: Number(light.value) / 100 });
});

for (const [rule, label] of RULES) {
  const button = el('button', '', label);
  button.type = 'button';
  button.dataset.rule = rule;
  button.addEventListener('click', () => setRule(rule));
  ruleBox.append(button);
}
document.getElementById('studio-fewer').addEventListener('click', () => setCount(palette.colours.length - 1));
document.getElementById('studio-more').addEventListener('click', () => setCount(palette.colours.length + 1));

// Pulls the main colours out of a picture, as many as the palette has now.
async function fromPicture(file) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
  } catch {
    toast('That file is not a picture Dharana can read.');
    return;
  } finally {
    URL.revokeObjectURL(image.src);
  }
  const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(image.naturalWidth * scale));
  small.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const pen = small.getContext('2d');
  // Shrinking without smoothing keeps only colours that are really in the picture.
  pen.imageSmoothingEnabled = false;
  pen.drawImage(image, 0, 0, small.width, small.height);
  const found = extractPalette(pen.getImageData(0, 0, small.width, small.height).data, palette.colours.length);
  if (found.length < MIN) {
    toast('That picture has only one colour.');
    return;
  }
  if (found.length < palette.colours.length) toast(`That picture has ${found.length} main colours.`);
  load(found, file.name.replace(/\.[^.]+$/, ''));
}

document.getElementById('studio-from-picture').addEventListener('click', () => picture.click());
picture.addEventListener('change', () => {
  const file = picture.files[0];
  picture.value = '';
  if (file) fromPicture(file);
});
section.addEventListener('drop', (event) => {
  const file = [...event.dataTransfer.files].find((entry) => entry.type.startsWith('image/'));
  if (file) fromPicture(file);
});

const paletteName = () => nameBox.value.trim() || 'My palette';

document.getElementById('studio-save').addEventListener('click', async () => {
  const name = paletteName();
  const same = library.palettes.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  await change(api.savePalette(same ? same.id : crypto.randomUUID(), name, codes()));
  toast(same ? `Updated the palette "${name}".` : `Saved the palette "${name}".`);
});
document.getElementById('studio-keep').addEventListener('click', () => {
  change(api.saveColor(hsvToHex(palette.colours[palette.selected])));
});

async function send(file, name) {
  try {
    const saved = await api.exportFile(file, name);
    toast(`Exported ${saved.name} to ${saved.folder}.`);
  } catch (error) {
    toast(error.message);
  }
}

function exportPicture() {
  const sheet = document.createElement('canvas');
  const width = 240;
  sheet.width = width * palette.colours.length;
  sheet.height = 640;
  const pen = sheet.getContext('2d');
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, sheet.width, sheet.height);
  pen.textBaseline = 'middle';
  palette.colours.forEach((colour, index) => {
    pen.fillStyle = hsvToHex(colour);
    pen.fillRect(index * width, 0, width, 540);
    pen.fillStyle = '#0f172a';
    pen.font = '600 26px "Segoe UI", system-ui, sans-serif';
    pen.fillText(hsvToHex(colour).toUpperCase(), index * width + 24, 590);
  });
  sheet.toBlob((file) => send(file, `${paletteName()}.png`), 'image/png');
}

function exportCodes() {
  const lines = [paletteName(), '', ...codes().map((code) => code.toUpperCase())];
  send(new Blob([lines.join('\r\n')], { type: 'text/plain' }), `${paletteName()}.txt`);
}

document.getElementById('studio-export').addEventListener('click', (event) => {
  const rect = event.currentTarget.getBoundingClientRect();
  showMenu(rect.left, rect.top - 88, [
    { label: 'Picture of the palette (.png)', icon: 'image', run: exportPicture },
    { label: 'List of colour codes (.txt)', icon: 'txt', run: exportCodes },
  ]);
});

function swatch(code, title, onPick, onRemove) {
  const button = el('button', 'swatch');
  button.type = 'button';
  button.style.background = code;
  button.title = title;
  button.addEventListener('click', onPick);
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onRemove();
  });
  return button;
}

watchColors((now) => {
  library = now;
  savedBox.replaceChildren();
  for (const saved of now.saved) {
    const from = saved.source ? `, picked from ${saved.source}` : '';
    const use = () => setColour(palette.selected, hexToHsv(saved.hex));
    const button = swatch(saved.hex, `${saved.hex}${from}. Click to use, right-click to remove.`, use, () => change(api.deleteColor(saved.id)));
    // A colour picked on a web page is round, as it is beside a drawing.
    if (saved.source) button.classList.add('from-browser');
    savedBox.append(button);
  }
  if (!now.saved.length) savedBox.append(el('span', 'none', 'Select a colour and press "Save this colour".'));

  paletteBox.replaceChildren();
  for (const entry of now.palettes) {
    const row = el('div', 'saved-palette');
    row.title = 'Click to open this palette';
    const bar = el('div', 'bar');
    for (const code of entry.colors) bar.append(Object.assign(el('span'), { style: `background:${code}` }));
    const remove = el('button', 'tool');
    remove.type = 'button';
    remove.title = `Delete the palette "${entry.name}"`;
    remove.append(icon('trash'));
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      change(api.deletePalette(entry.id));
    });
    row.append(bar, el('span', 'name', entry.name), remove);
    row.addEventListener('click', () => {
      if (entry.colors.length >= MIN) load(entry.colors, entry.name);
      else toast('That palette needs at least two colours to open here.');
    });
    paletteBox.append(row);
  }
  if (!now.palettes.length) paletteBox.append(el('span', 'none', 'No palettes yet. Name this one and press "Save palette" to keep it.'));
});

export function openStudio() {
  section.hidden = false;
  show();
}

export function closeStudio() {
  section.hidden = true;
}
