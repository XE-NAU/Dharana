import { FORMATS, readCode, writeCode } from './codes.js';
import { watchColors } from './colors.js';
import { hexToHsv, hsvToHex } from './harmony.js';
import { icon } from './icons.js';
import { el, onScreen } from './ui.js';

const FORMAT_KEY = 'dharana.format';
const MOST_SWATCHES = 36;

function slider(className, label, max) {
  const input = el('input', className);
  input.type = 'range';
  input.min = 0;
  input.max = max;
  input.setAttribute('aria-label', label);
  return input;
}

const box = el('div', 'picker');
box.setAttribute('role', 'dialog');
box.setAttribute('aria-label', 'Edit colour');
box.popover = 'manual';
const shut = el('button', 'tool');
shut.type = 'button';
shut.title = 'Close (Esc)';
shut.append(icon('close'));
const head = el('div', 'picker-head');
head.append(el('strong', '', 'Edit colour'), shut);
const formatBox = el('div', 'picker-formats');
const chip = el('span', 'picker-chip');
const code = el('input', 'picker-code');
code.spellcheck = false;
code.autocomplete = 'off';
code.setAttribute('aria-label', 'Colour code');
const codeRow = el('div', 'picker-row');
codeRow.append(formatBox, chip, code);
const area = el('div', 'picker-area');
area.tabIndex = 0;
area.setAttribute('role', 'slider');
area.setAttribute('aria-label', 'Saturation and brightness. Use the arrow keys.');
const handle = el('span', 'picker-handle');
area.append(handle);
const hue = slider('picker-hue', 'Hue', 359);
const light = slider('picker-light', 'Brightness', 100);
const number = el('input', 'picker-number');
number.type = 'number';
number.min = 0;
number.max = 100;
number.setAttribute('aria-label', 'Brightness, 0 to 100');
const lightRow = el('div', 'picker-row');
lightRow.append(light, number);
const swatchBox = el('div', 'picker-swatches');
box.append(head, codeRow, area, hue, el('div', 'picker-label', 'Brightness'), lightRow, el('div', 'picker-label', 'Saved colours'), swatchBox);

let hsv = { h: 0, s: 0, v: 0 };
let format = FORMATS.includes(localStorage.getItem(FORMAT_KEY)) ? localStorage.getItem(FORMAT_KEY) : FORMATS[0];
// The popup that is showing: { anchor, opener, onChange, onClose }, or null.
let open = null;

const clamp = (value) => Math.min(1, Math.max(0, value));

function show() {
  const hex = hsvToHex(hsv);
  box.style.setProperty('--hue', hsvToHex({ h: hsv.h, s: 1, v: 1 }));
  box.style.setProperty('--full', hsvToHex({ ...hsv, v: 1 }));
  handle.style.left = `${hsv.s * 100}%`;
  handle.style.top = `${(1 - hsv.v) * 100}%`;
  handle.style.background = hex;
  chip.style.background = hex;
  area.setAttribute('aria-valuetext', `Saturation ${Math.round(hsv.s * 100)}, brightness ${Math.round(hsv.v * 100)}`);
  hue.value = Math.round(hsv.h);
  light.value = Math.round(hsv.v * 100);
  if (document.activeElement !== number) number.value = Math.round(hsv.v * 100);
  if (document.activeElement !== code) code.value = writeCode(hex, format);
  for (const button of formatBox.children) button.setAttribute('aria-pressed', String(button.textContent === format));
}

// Every change goes through here, so the caller hears about each one while a handle is dragged.
function change(next) {
  hsv = { ...hsv, ...next };
  show();
  open?.onChange?.(hsvToHex(hsv));
}

// Grey and black have no hue of their own, so the hue slider stays where it was for them.
function useHex(hex) {
  const next = hexToHsv(hex);
  if (!next.s || !next.v) next.h = hsv.h;
  change(next);
}

function onArea(event) {
  const rect = area.getBoundingClientRect();
  change({ s: clamp((event.clientX - rect.left) / rect.width), v: clamp(1 - (event.clientY - rect.top) / rect.height) });
}

area.addEventListener('pointerdown', (event) => {
  area.setPointerCapture(event.pointerId);
  onArea(event);
});
area.addEventListener('pointermove', (event) => {
  if (area.hasPointerCapture(event.pointerId)) onArea(event);
});
area.addEventListener('keydown', (event) => {
  const step = event.shiftKey ? 0.1 : 0.01;
  const moves = { ArrowLeft: { s: -step }, ArrowRight: { s: step }, ArrowUp: { v: step }, ArrowDown: { v: -step } };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  change({ s: clamp(hsv.s + (move.s || 0)), v: clamp(hsv.v + (move.v || 0)) });
});
hue.addEventListener('input', () => change({ h: Number(hue.value) }));
light.addEventListener('input', () => change({ v: Number(light.value) / 100 }));
number.addEventListener('input', () => {
  if (number.value !== '') change({ v: clamp(Number(number.value) / 100) });
});
number.addEventListener('blur', show);
code.addEventListener('input', () => {
  const hex = readCode(code.value, format);
  if (hex) useHex(hex);
});
code.addEventListener('blur', show);
code.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') code.blur();
});

for (const name of FORMATS) {
  const button = el('button', '', name);
  button.type = 'button';
  button.addEventListener('click', () => {
    format = name;
    localStorage.setItem(FORMAT_KEY, name);
    show();
  });
  formatBox.append(button);
}

// Saved colours and the colours of saved palettes, to pick from. They are changed on the Colours page.
watchColors((library) => {
  const codes = [...library.saved.map((saved) => saved.hex), ...library.palettes.flatMap((entry) => entry.colors)];
  swatchBox.replaceChildren();
  for (const hex of [...new Set(codes)].slice(0, MOST_SWATCHES)) {
    const button = el('button', 'swatch');
    button.type = 'button';
    button.style.background = hex;
    button.title = hex.toUpperCase();
    button.addEventListener('click', () => useHex(hex));
    swatchBox.append(button);
  }
  if (!swatchBox.children.length) swatchBox.append(el('span', 'none', 'Colours you save on the Colours page appear here.'));
});

// Beside the anchor: to its right when there is room, otherwise to its left, and always on the screen.
// With under set it goes below the anchor when it fits there, for an anchor in the narrow panel at the edge of the window.
function place(anchor, under) {
  const rect = anchor.getBoundingClientRect();
  const right = rect.right + 10;
  const fits = right + box.offsetWidth <= window.innerWidth - 8;
  const beside = { x: fits ? right : rect.left - box.offsetWidth - 10, y: rect.top };
  // Under the anchor it keeps to the edge of the window, so it covers as little of the board as it can.
  const below = { x: window.innerWidth, y: rect.bottom + 8 };
  const room = below.y + box.offsetHeight <= window.innerHeight - 8;
  const wanted = under && room ? below : beside;
  const spot = onScreen(wanted.x, wanted.y, box.offsetWidth, box.offsetHeight);
  box.style.left = `${spot.x}px`;
  box.style.top = `${spot.y}px`;
}

// Closes the popup. onClose is told the colour it ended on.
export function closePicker() {
  if (!open) return;
  const { opener, onClose } = open;
  open = null;
  box.hidePopover?.();
  box.remove();
  if (opener?.isConnected && opener !== document.body) opener.focus();
  onClose?.(hsvToHex(hsv));
}

// Shows the "Edit colour" popup beside anchor (or under it, with under: true), starting from color (#rrggbb).
// onChange(hex) is called for every change, also while dragging. Asking again for the same anchor closes it.
export function openPicker({ anchor, color, onChange, onClose, under = false }) {
  const again = open?.anchor === anchor;
  closePicker();
  if (again) return;
  hsv = hexToHsv(color);
  open = { anchor, opener: document.activeElement, onChange, onClose };
  // Inside a dialog the popup has to live in that dialog, or the dialog would block every click on it.
  (anchor.closest('dialog[open]') || document.body).append(box);
  box.showPopover?.();
  show();
  place(anchor, under);
  area.focus();
}

shut.addEventListener('click', closePicker);
// Keys pressed inside the popup are its own: they must not reach the board's shortcuts.
box.addEventListener('keydown', (event) => event.stopPropagation());
window.addEventListener(
  'keydown',
  (event) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  },
  true,
);
window.addEventListener(
  'pointerdown',
  (event) => {
    if (open && !box.contains(event.target) && !open.anchor.contains(event.target)) closePicker();
  },
  true,
);
window.addEventListener('resize', closePicker);
window.addEventListener('hashchange', closePicker);
