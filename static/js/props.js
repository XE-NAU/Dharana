import { itemMenu } from './actions.js';
import { change, listeners, state } from './canvas.js';
import { pageKind } from './cards.js';
import { icon } from './icons.js';
import { formatSize, hostName } from './links.js';
import { openPicker } from './picker.js';
import { el, entryIcon } from './ui.js';

const box = document.getElementById('props');
const TEXT_SIZES = [12, 14, 17, 20, 24, 32, 40, 48, 64];
const NODE_SIZES = [12, 14, 16, 18, 20, 24];
// The colour text on a board has until another one is chosen.
const TEXT_INK = '#1f2328';
const NAMES = {
  plan: 'Node',
  board: 'Whiteboard',
  draw: 'Drawing page',
  text: 'Text file',
  sheet: 'Excel sheet',
  paint: 'Drawing',
  file: 'File',
  image: 'Picture',
  video: 'Video',
  link: 'Link',
  note: 'Text',
  edge: 'Arrow',
};

function facts(item, kind) {
  const data = item.data;
  if (kind === 'plan') {
    const steps = state.steps[item.id] || [];
    const done = steps.filter((step) => step.done).length;
    return [data.subtitle, steps.length ? `${done} of ${steps.length} bullets done` : 'No bullets yet'];
  }
  if (item.kind === 'node') return [data.subtitle, data.file ? `${data.name}, ${formatSize(data.size || 0)}` : ''];
  if (item.kind === 'image') return [`${Math.round(item.w)} by ${Math.round(item.h)}`];
  if (item.kind === 'video' || item.kind === 'link') return [data.video ? 'youtube.com' : hostName(data.url)];
  return [];
}

function sizeRow(sizes, current, onPick) {
  const row = el('label', 'prop');
  const choice = el('select');
  for (const size of [...new Set([...sizes, current])].sort((a, b) => a - b)) choice.append(new Option(String(size), String(size)));
  choice.value = String(current);
  choice.addEventListener('change', () => onPick(Number(choice.value)));
  row.append(el('span', '', 'Text size'), choice);
  return row;
}

// The text shows every colour while a handle is dragged, but it is saved once, when the popup closes,
// so a single Ctrl + Z brings the old colour back.
function colourRow(item) {
  const start = item.data.color || TEXT_INK;
  const row = el('div', 'prop');
  const pick = el('button', 'colour-pick');
  pick.type = 'button';
  pick.title = 'Choose the colour of this text';
  const chip = el('span', 'chip');
  chip.style.background = start;
  const code = el('span', '', start.toUpperCase());
  pick.append(chip, code);
  pick.addEventListener('click', () => {
    const body = state.elements.get(item.id)?.querySelector('.body');
    openPicker({
      anchor: pick,
      under: true,
      color: start,
      onChange: (color) => {
        chip.style.background = color;
        code.textContent = color.toUpperCase();
        if (body) body.style.color = color;
      },
      onClose: (color) => {
        if (color !== start) change(item.id, { data: { color } });
      },
    });
  });
  row.append(el('span', '', 'Colour'), pick);
  return row;
}

// With nothing selected the panel says what to do next. Under Draw the pen choices above it are the properties.
function emptyProps() {
  if (state.tool === 'draw') return el('p', 'note', 'Choose a pen, colour and thickness.');
  const empty = el('p', 'empty');
  empty.append(icon('select'), el('span', '', 'Select a card to see its details.'));
  return empty;
}

// Shows what is selected, with the things that can be done to it.
function showProps() {
  const item = state.items.get(state.selected);
  box.replaceChildren();
  if (!item) {
    box.append(emptyProps());
    return;
  }
  let kind = item.kind === 'node' ? pageKind(item.data) : item.kind;
  if (item.kind === 'text') kind = 'note';
  const name = item.data.title || item.data.name || item.data.text || '';
  box.append(el('div', 'kind', NAMES[kind] || kind));
  if (name) box.append(el('div', 'name', name.length > 80 ? `${name.slice(0, 80)}...` : name));
  for (const fact of facts(item, kind)) if (fact) box.append(el('p', 'fact', fact));
  if (item.kind === 'text') {
    box.append(sizeRow(TEXT_SIZES, item.data.size || 17, (size) => change(item.id, { data: { size } })));
    box.append(colourRow(item));
  }
  if (item.kind === 'node') box.append(sizeRow(NODE_SIZES, item.data.fontSize || 14, (fontSize) => change(item.id, { data: { fontSize } })));

  const does = el('div', 'does');
  for (const entry of itemMenu(item)) {
    const button = el('button', entry.danger ? 'danger' : '');
    button.type = 'button';
    if (entryIcon(entry)) button.append(icon(entryIcon(entry)));
    button.append(el('span', '', entry.label));
    button.addEventListener('click', entry.run);
    does.append(button);
  }
  box.append(does);
}

listeners.selection = showProps;
showProps();
