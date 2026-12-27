import { icon } from './icons.js';
import { SHORTCUTS, keyFor, resetKeys, setKey, watchKeys } from './shortcuts.js';
import { THEMES, currentTheme, setTheme } from './themes.js';
import { el, toast } from './ui.js';

const section = document.getElementById('settings');
const themeBox = document.getElementById('settings-themes');
const keyBox = document.getElementById('settings-keys');

// For each shortcut, the parts of its row that change: { row, cap, note }.
const rows = {};
// The id of the shortcut that is waiting for a key to be pressed, or null.
let waiting = null;

// A small picture of the app in one theme. Giving it data-theme makes it use that theme's colours.
function preview(theme) {
  const picture = el('span', 'theme-preview');
  picture.dataset.theme = theme.id;
  const side = el('span', 'side');
  side.append(el('i'), el('i', 'on'), el('i'));
  const paper = el('span', 'sheet paper');
  paper.append(el('i'), el('i'));
  const tools = el('span', 'tools');
  tools.append(el('i', 'on'), el('i'), el('i'), el('i'));
  picture.append(el('span', 'bar'), side, paper, tools);
  return picture;
}

function showThemes() {
  for (const tile of themeBox.children) tile.setAttribute('aria-pressed', String(tile.dataset.pick === currentTheme()));
}

for (const theme of THEMES) {
  const tile = el('button', 'theme-tile');
  tile.type = 'button';
  tile.dataset.pick = theme.id;
  const name = el('strong', '', theme.name);
  name.append(icon('check'));
  tile.append(preview(theme), name, el('span', 'about', theme.about));
  tile.addEventListener('click', () => {
    setTheme(theme.id);
    showThemes();
  });
  themeBox.append(tile);
}

function say(id, message) {
  for (const entry of SHORTCUTS) rows[entry.id].note.textContent = entry.id === id ? message : '';
}

function showKeys() {
  for (const entry of SHORTCUTS) {
    const key = keyFor(entry.id);
    rows[entry.id].cap.textContent = key ? key.toUpperCase() : 'None';
    rows[entry.id].cap.classList.toggle('none', !key);
  }
}

function stopWaiting() {
  if (waiting) rows[waiting].row.classList.remove('waiting');
  waiting = null;
}

function wait(id) {
  stopWaiting();
  waiting = id;
  rows[id].row.classList.add('waiting');
  say(id, 'Press a letter or a digit. Esc cancels.');
}

function keyRow(entry) {
  const row = el('div', 'key-row');
  const pick = el('button', 'key-pick');
  pick.type = 'button';
  const cap = el('kbd');
  pick.append(el('span', 'label', entry.label), cap);
  pick.addEventListener('click', () => wait(entry.id));
  pick.addEventListener('blur', () => {
    if (waiting === entry.id) stopWaiting();
  });
  const clear = el('button', 'tool');
  clear.type = 'button';
  clear.title = `Clear the shortcut for ${entry.label}`;
  clear.append(icon('close'));
  clear.addEventListener('click', () => {
    stopWaiting();
    setKey(entry.id, '');
    say(entry.id, 'Cleared. This tool has no shortcut now.');
  });
  const note = el('p', 'key-note');
  note.setAttribute('role', 'status');
  row.append(pick, clear, note);
  rows[entry.id] = { row, cap, note };
  return row;
}

for (const group of new Set(SHORTCUTS.map((entry) => entry.group))) {
  const list = el('div', 'key-group');
  list.append(el('h4', '', group));
  for (const entry of SHORTCUTS.filter((other) => other.group === group)) list.append(keyRow(entry));
  keyBox.append(list);
}

// While a row is waiting, the next key becomes its shortcut. Tab and the modifier keys alone are left alone.
section.addEventListener('keydown', (event) => {
  if (!waiting || ['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
  event.preventDefault();
  const id = waiting;
  const key = event.key.toLowerCase();
  if (event.key === 'Escape') {
    stopWaiting();
    say(id, '');
  } else if (event.ctrlKey || event.altKey || event.metaKey || !/^[a-z0-9]$/.test(key)) {
    say(id, 'A shortcut is a single letter or digit. Press one, or Esc to cancel.');
  } else {
    const taken = setKey(id, key);
    stopWaiting();
    say(id, taken ? `${key.toUpperCase()} is already used by ${taken.label}. Nothing was changed.` : 'Saved.');
  }
});

document.getElementById('settings-reset').addEventListener('click', () => {
  stopWaiting();
  resetKeys();
  say(null, '');
  toast('The shortcuts are back to their defaults.');
});

watchKeys(showKeys);
showKeys();
showThemes();

export function openSettings() {
  section.hidden = false;
}

export function closeSettings() {
  stopWaiting();
  section.hidden = true;
}
