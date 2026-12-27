import { api } from './api.js';
import { continueList, shiftLines, toggleList } from './lists.js';
import { toast } from './ui.js';

const FONTS = ['Consolas', 'Segoe UI', 'Calibri', 'Arial', 'Georgia', 'Times New Roman', 'Verdana', 'Courier New'];
const SIZES = [12, 14, 15, 16, 18, 20, 24, 28, 32];
const PLAIN = { textFont: 'Consolas', textSize: 15, textBold: false, textItalic: false };

const text = document.getElementById('writer-text');
const status = document.getElementById('writer-state');
const font = document.getElementById('writer-font');
const size = document.getElementById('writer-size');
const bold = document.getElementById('writer-bold');
const italic = document.getElementById('writer-italic');

// The text file that is open: { id, dirty, timer, look }.
let page = null;

for (const name of FONTS) font.append(new Option(name, name));
for (const points of SIZES) size.append(new Option(String(points), String(points)));

// Font, size, bold and italic apply to the whole file, as in Notepad. The .txt itself stays plain text.
function showLook() {
  const look = page.look;
  text.style.fontFamily = `"${look.textFont}", Consolas, monospace`;
  text.style.fontSize = `${look.textSize}px`;
  text.style.fontWeight = look.textBold ? '700' : '400';
  text.style.fontStyle = look.textItalic ? 'italic' : 'normal';
  font.value = look.textFont;
  size.value = String(look.textSize);
  bold.classList.toggle('on', look.textBold);
  italic.classList.toggle('on', look.textItalic);
}

function setLook(change) {
  if (!page) return;
  Object.assign(page.look, change);
  showLook();
  api.updateItem(page.id, { data: page.look }).catch((error) => toast(error.message));
  text.focus();
}

async function save() {
  if (!page?.dirty || page.waiting) return;
  const { id } = page;
  clearTimeout(page.timer);
  page.dirty = false;
  try {
    await api.writeText(id, text.value);
    if (page?.id === id && !page.dirty) status.textContent = 'Saved';
  } catch (error) {
    if (page?.id === id) page.dirty = true;
    toast(error.message);
  }
}

function changed() {
  page.dirty = true;
  status.textContent = 'Saving';
  clearTimeout(page.timer);
  page.timer = setTimeout(save, 300);
}

// Replaces the whole text through the browser's own editing, so Ctrl + Z still undoes it.
function rewrite(result) {
  text.focus();
  text.select();
  const done = document.execCommand(result.text ? 'insertText' : 'delete', false, result.text);
  if (!done) {
    text.value = result.text;
    changed();
  }
  text.setSelectionRange(result.start, result.end);
}

function makeList(numbered) {
  if (!page) return;
  const typing = text.selectionStart === text.selectionEnd;
  const result = toggleList(text.value, text.selectionStart, text.selectionEnd, numbered);
  // With nothing selected, the cursor goes to the end of the line so typing carries on after the marker.
  if (typing) result.start = result.end;
  rewrite(result);
}

text.addEventListener('input', changed);
text.addEventListener('blur', save);
text.addEventListener('keydown', (event) => {
  const { selectionStart: start, selectionEnd: end, value } = text;
  if (event.key === 'Tab') {
    event.preventDefault();
    rewrite(shiftLines(value, start, end, event.shiftKey));
  } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && start === end) {
    const next = continueList(value, start);
    if (!next) return;
    event.preventDefault();
    rewrite({ text: next.text, start: next.at, end: next.at });
  }
});

font.addEventListener('change', () => setLook({ textFont: font.value }));
size.addEventListener('change', () => setLook({ textSize: Number(size.value) }));
bold.addEventListener('click', () => setLook({ textBold: !page.look.textBold }));
italic.addEventListener('click', () => setLook({ textItalic: !page.look.textItalic }));
document.getElementById('writer-bullets').addEventListener('click', () => makeList(false));
document.getElementById('writer-numbers').addEventListener('click', () => makeList(true));
document.getElementById('writer-notepad').addEventListener('click', async () => {
  await save();
  if (page) api.openFile(page.id, 'notepad').catch((error) => toast(error.message));
});

// Coming back from Notepad: show what was saved there, unless there are unsaved changes here.
window.addEventListener('focus', async () => {
  if (!page || page.dirty) return;
  const { id } = page;
  const fresh = await api.readText(id).catch(() => null);
  if (!fresh || page?.id !== id || page.dirty) return;
  const now = fresh.text.replace(/\r\n/g, '\n');
  if (now !== text.value) text.value = now;
});

// Shows the file as someone else in a shared space saved it. With unsaved changes here it answers false and
// holds back saving, so nothing of theirs is lost before the user has chosen: reload(true) or keep().
export async function reload(force = false) {
  if (!page) return true;
  if (page.dirty && !force) {
    page.waiting = true;
    return false;
  }
  const { id } = page;
  clearTimeout(page.timer);
  page.dirty = false;
  page.waiting = false;
  const fresh = await api.readText(id).catch(() => null);
  if (!fresh || page?.id !== id || page.dirty) return true;
  const now = fresh.text.replace(/\r\n/g, '\n');
  if (now === text.value) return true;
  const at = Math.min(text.selectionStart, now.length);
  text.value = now;
  text.setSelectionRange(at, at);
  status.textContent = '';
  return true;
}

// Saves what was typed here over what someone else saved.
export function keep() {
  if (page) page.waiting = false;
  return save();
}

export async function close() {
  const leaving = keep();
  page = null;
  await leaving;
}

export async function open(id, node) {
  if (page?.id === id) return;
  await close();
  const look = { ...PLAIN };
  for (const key of Object.keys(PLAIN)) if (node[key] !== undefined) look[key] = node[key];
  page = { id, dirty: false, timer: null, look };
  showLook();
  text.value = '';
  text.disabled = true;
  status.textContent = '';
  try {
    const found = await api.readText(id);
    if (page?.id !== id) return;
    text.value = found.text;
    text.disabled = false;
    text.focus();
  } catch (error) {
    toast(error.message);
  }
}
