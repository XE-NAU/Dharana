import { api } from './api.js';
import { cellName, colName, compute, display } from './formula.js';
import { el, toast } from './ui.js';

const MAX_ROWS = 500;
const MAX_COLS = 52;

const grid = document.getElementById('sheet-grid');
const scroll = document.getElementById('sheet-scroll');
const bar = document.getElementById('sheet-formula');
const nameBox = document.getElementById('sheet-cell');
const status = document.getElementById('sheet-state');
const tabs = document.getElementById('sheet-tabs');

// The sheet that is open: what was typed in each cell, where the cursor is, and what still has to be saved.
let book = null;
let cells = [];
let heads = { cols: [], rows: [] };
let editor = null;

const typedAt = (row, col) => book.typed.get(cellName(row, col)) ?? '';

function showValues() {
  const shown = compute(book.typed);
  for (let row = 0; row < book.rows; row += 1) {
    for (let col = 0; col < book.cols; col += 1) {
      const cell = cells[row][col];
      if (cell === editor?.parentNode) continue;
      const value = shown.get(cellName(row, col)) ?? '';
      const text = display(value);
      if (cell.textContent !== text) cell.textContent = text;
      cell.classList.toggle('number', typeof value === 'number');
      cell.classList.toggle('bad', typeof value === 'string' && value.startsWith('#'));
    }
  }
}

function build() {
  grid.replaceChildren();
  cells = [];
  heads = { cols: [], rows: [] };
  const top = el('tr');
  top.append(el('th'));
  for (let col = 0; col < book.cols; col += 1) heads.cols.push(top.appendChild(el('th', '', colName(col))));
  grid.createTHead().append(top);
  const body = grid.createTBody();
  for (let row = 0; row < book.rows; row += 1) {
    const line = body.insertRow();
    heads.rows.push(line.appendChild(el('th', '', String(row + 1))));
    cells.push([]);
    for (let col = 0; col < book.cols; col += 1) {
      const cell = line.insertCell();
      cell.dataset.row = row;
      cell.dataset.col = col;
      cells[row].push(cell);
    }
  }
  showValues();
}

function mark(on) {
  const { row, col } = book.at;
  cells[row]?.[col]?.classList.toggle('on', on);
  heads.rows[row]?.classList.toggle('on', on);
  heads.cols[col]?.classList.toggle('on', on);
}

function goTo(row, col) {
  row = Math.min(MAX_ROWS - 1, Math.max(0, row));
  col = Math.min(MAX_COLS - 1, Math.max(0, col));
  mark(false);
  book.at = { row, col };
  // Working near the edge adds more rows and columns, up to what a sheet here can hold.
  const rows = Math.min(MAX_ROWS, Math.max(book.rows, row + 6));
  const cols = Math.min(MAX_COLS, Math.max(book.cols, col + 3));
  if (rows !== book.rows || cols !== book.cols) {
    book.rows = rows;
    book.cols = cols;
    build();
  }
  mark(true);
  nameBox.textContent = cellName(row, col);
  bar.value = String(typedAt(row, col));
  cells[row][col].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function save() {
  if (!book?.changed.size) return;
  const { id, sheet } = book;
  const sending = book.changed;
  book.changed = new Map();
  clearTimeout(book.timer);
  try {
    await api.writeSheet(id, sheet, Object.fromEntries(sending));
    if (book?.id === id && !book.changed.size) status.textContent = 'Saved';
  } catch (error) {
    if (book?.id === id) for (const [name, text] of sending) if (!book.changed.has(name)) book.changed.set(name, text);
    toast(error.message);
  }
}

function setCell(row, col, text) {
  const name = cellName(row, col);
  text = String(text).trim();
  if (text === String(typedAt(row, col))) return;
  if (text) book.typed.set(name, text);
  else book.typed.delete(name);
  book.changed.set(name, text);
  status.textContent = 'Saving';
  clearTimeout(book.timer);
  book.timer = setTimeout(save, 400);
}

function stopEditing(keep) {
  if (!editor) return;
  const box = editor;
  editor = null;
  const { row, col } = book.at;
  if (keep) setCell(row, col, box.value);
  box.remove();
  showValues();
  bar.value = String(typedAt(row, col));
}

function edit(start) {
  stopEditing(true);
  const { row, col } = book.at;
  editor = el('input');
  editor.value = start ?? String(typedAt(row, col));
  editor.spellcheck = false;
  cells[row][col].replaceChildren(editor);
  editor.focus();
  editor.addEventListener('input', () => {
    bar.value = editor.value;
  });
  editor.addEventListener('blur', () => stopEditing(true));
  editor.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      stopEditing(false);
      scroll.focus();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      stopEditing(true);
      move(event.key === 'Enter' ? 1 : 0, event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0);
    }
  });
}

function move(down, right) {
  goTo(book.at.row + down, book.at.col + right);
  scroll.focus();
}

grid.addEventListener('mousedown', (event) => {
  const cell = event.target.closest('td');
  if (!book || !cell || event.target === editor) return;
  event.preventDefault();
  stopEditing(true);
  goTo(Number(cell.dataset.row), Number(cell.dataset.col));
  scroll.focus();
});

grid.addEventListener('dblclick', (event) => {
  if (book && event.target.closest('td') && event.target !== editor) edit();
});

scroll.addEventListener('keydown', (event) => {
  if (!book || editor) return;
  const steps = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0] };
  if (event.key === 'Tab') {
    event.preventDefault();
    move(0, event.shiftKey ? -1 : 1);
  } else if (event.key === 'F2') {
    edit();
  } else if (steps[event.key]) {
    event.preventDefault();
    move(...steps[event.key]);
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    setCell(book.at.row, book.at.col, '');
    showValues();
    bar.value = '';
  } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    edit(event.key);
  }
});

scroll.addEventListener('copy', (event) => {
  if (!book || editor) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', String(typedAt(book.at.row, book.at.col)));
});

// Pasting a block copied from a spreadsheet or a table fills cells from the selected one, across and down.
scroll.addEventListener('paste', (event) => {
  if (!book || editor) return;
  event.preventDefault();
  const lines = event.clipboardData.getData('text/plain').replace(/\r?\n$/, '').split(/\r?\n/);
  const { row, col } = book.at;
  lines.forEach((line, down) => {
    line.split('\t').forEach((text, across) => {
      if (row + down < MAX_ROWS && col + across < MAX_COLS) setCell(row + down, col + across, text);
    });
  });
  goTo(Math.min(MAX_ROWS - 1, row + lines.length - 1), col);
  goTo(row, col);
  showValues();
});

bar.addEventListener('keydown', (event) => {
  if (!book) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    setCell(book.at.row, book.at.col, bar.value);
    showValues();
    move(1, 0);
  } else if (event.key === 'Escape') {
    bar.value = String(typedAt(book.at.row, book.at.col));
    scroll.focus();
  }
});

document.getElementById('sheet-outside').addEventListener('click', async () => {
  await save();
  if (book) api.openFile(book.id, 'default').catch((error) => toast(error.message));
});

async function load(id, sheet, at = { row: 0, col: 0 }) {
  const found = await api.readSheet(id, sheet);
  const typed = new Map();
  let widest = 0;
  found.rows.forEach((line, row) => {
    line.forEach((value, col) => {
      if (value === '') return;
      typed.set(cellName(row, col), value);
      widest = Math.max(widest, col + 1);
    });
  });
  book = {
    id,
    sheet: found.sheet,
    typed,
    changed: new Map(),
    timer: null,
    at: { row: 0, col: 0 },
    rows: Math.min(MAX_ROWS, Math.max(40, found.rows.length + 20)),
    cols: Math.min(MAX_COLS, Math.max(12, widest + 4)),
  };
  tabs.replaceChildren();
  if (found.sheets.length > 1) {
    for (const name of found.sheets) {
      const tab = el('button', name === found.sheet ? 'on' : '', name);
      tab.type = 'button';
      tab.addEventListener('click', async () => {
        await save();
        load(id, name).catch((error) => toast(error.message));
      });
      tabs.append(tab);
    }
  }
  build();
  goTo(at.row, at.col);
  status.textContent = '';
  scroll.focus();
  if (found.cut) toast('This sheet is bigger than Dharana shows. Only the first 500 rows and 52 columns are here.');
}

// Reads the sheet again after someone else in a shared space saved it. Cells changed here are saved first, so
// both people's cells are kept. While a cell is being typed in it answers false, unless force is true.
export async function reload(force = false) {
  if (!book) return true;
  if (editor && !force) return false;
  stopEditing(true);
  await save();
  if (!book) return true;
  try {
    await load(book.id, book.sheet, book.at);
  } catch (error) {
    toast(error.message);
  }
  return true;
}

export async function close() {
  stopEditing(true);
  const leaving = save();
  book = null;
  await leaving;
}

export async function open(id) {
  if (book?.id === id) return;
  await close();
  grid.replaceChildren();
  try {
    await load(id);
  } catch (error) {
    toast(error.message);
  }
}
