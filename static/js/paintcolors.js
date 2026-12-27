// The two colours of the drawing page, the row of ready colours, and the colour wheel beside the picture.
import { createColors } from './colors.js';
import { paintIcon } from './painticons.js';
import { keyFor, watchKeys } from './shortcuts.js';
import { el } from './ui.js';

// The colours of classic Paint: a strong row, and a row of lighter tints under it.
const READY = [
  ['#000000', 'Black'],
  ['#7f7f7f', 'Grey'],
  ['#880015', 'Dark red'],
  ['#ed1c24', 'Red'],
  ['#ff7f27', 'Orange'],
  ['#fff200', 'Yellow'],
  ['#22b14c', 'Green'],
  ['#00a2e8', 'Turquoise'],
  ['#3f48cc', 'Blue'],
  ['#a349a4', 'Purple'],
  ['#ffffff', 'White'],
  ['#c3c3c3', 'Light grey'],
  ['#b97a57', 'Brown'],
  ['#ffaec9', 'Rose'],
  ['#ffc90e', 'Gold'],
  ['#efe4b0', 'Cream'],
  ['#b5e61d', 'Lime'],
  ['#99d9ea', 'Light turquoise'],
  ['#7092be', 'Blue grey'],
  ['#c8bfe7', 'Lavender'],
];
const STORE = 'dharana.paint.colours';
const HEX = /^#[0-9a-f]{6}$/;
const USES = { primary: 'Primary colour, used by the left mouse button', secondary: 'Secondary colour, used by the right mouse button' };

const chips = { primary: document.getElementById('paint-primary'), secondary: document.getElementById('paint-secondary') };
const swapButton = document.getElementById('paint-swap');
const readyBox = document.getElementById('paint-ready');

// target is the one of the two that the wheel, the code field and the saved colours change.
const pair = { primary: '#1f2328', secondary: '#ffffff', target: 'primary' };

function remembered() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || {};
  } catch {
    return {};
  }
}
const kept = remembered();
for (const which of ['primary', 'secondary']) {
  if (HEX.test(kept[which])) pair[which] = kept[which];
}

const wheel = createColors(document.getElementById('paint-colors'), (picked) => {
  pair[pair.target] = picked;
  show();
});

function show() {
  for (const [which, chip] of Object.entries(chips)) {
    chip.style.background = pair[which];
    chip.classList.toggle('on', which === pair.target);
    chip.title = `${USES[which]}: ${pair[which]}. Click to change it with the colour wheel.`;
  }
  localStorage.setItem(STORE, JSON.stringify({ primary: pair.primary, secondary: pair.secondary }));
}

function setColour(which, hex) {
  pair[which] = hex;
  show();
  if (which === pair.target) wheel.setColor(hex);
}

function aim(which) {
  pair.target = which;
  show();
  wheel.setColor(pair[which]);
}

// The colour a mouse button draws with: the left button the primary, the right button the secondary.
export const colourFor = (button) => (button === 2 ? pair.secondary : pair.primary);

// Makes a colour the one a mouse button draws with.
export function takeColour(button, hex) {
  setColour(button === 2 ? 'secondary' : 'primary', hex);
}

export function swapColours() {
  [pair.primary, pair.secondary] = [pair.secondary, pair.primary];
  show();
  wheel.setColor(pair[pair.target]);
}

function nameSwap() {
  const key = keyFor('paint.swap');
  swapButton.title = key ? `Swap the two colours (${key.toUpperCase()})` : 'Swap the two colours';
}

for (const [hex, name] of READY) {
  const button = el('button');
  button.type = 'button';
  button.style.background = hex;
  button.title = `${name}. Left click for the primary colour, right click for the secondary.`;
  button.addEventListener('click', () => takeColour(0, hex));
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    takeColour(2, hex);
  });
  readyBox.append(button);
}
for (const which of ['primary', 'secondary']) chips[which].addEventListener('click', () => aim(which));
swapButton.append(paintIcon('swap'));
swapButton.addEventListener('click', swapColours);
nameSwap();
watchKeys(nameSwap);
aim('primary');
