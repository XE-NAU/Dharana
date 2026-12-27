import { icon } from './icons.js';

const dialog = document.getElementById('ask');
const form = document.getElementById('ask-form');
const titleBox = document.getElementById('ask-title');
const textBox = document.getElementById('ask-text');
const inputBox = document.getElementById('ask-input');
const errorBox = document.getElementById('ask-error');
const okButton = document.getElementById('ask-ok');
const cancelButton = document.getElementById('ask-cancel');
const menu = document.getElementById('menu');
const toastBox = document.getElementById('toast');
const tipBox = document.getElementById('tooltip');

// The icon a menu entry gets when it does not name one itself, by its label.
const MENU_ICONS = {
  Open: 'open',
  'Open file': 'open',
  'Open image': 'open',
  'Open video': 'open',
  'Open link': 'open',
  'Open in another program': 'external',
  'Open in Notepad': 'txt',
  'Choose a file': 'folder',
  'Choose another file': 'folder',
  Rename: 'pencil',
  'Edit text': 'pencil',
  'Mark as done': 'done',
  'Mark as not done': 'done',
  'Set start time': 'clock',
  'Attach a link': 'link',
  'Change link': 'link',
  Delete: 'trash',
  Text: 'txt',
  Whiteboard: 'board',
  Drawing: 'paint',
  'Excel sheet': 'sheet',
  PDF: 'pdf',
  'File from this computer': 'folder',
};
const TIP_AFTER = 500;
// How long an anchored menu waits before closing, so the pointer can travel from its anchor to it.
const GRACE = 350;
const NEAR = 8;

let toastTimer = null;
let tipTimer = null;
let tipHost = null;
let pointer = { x: 0, y: 0 };
// What an open menu belongs to when it opened without a click, and the timer that closes it once it is left.
let menuAnchor = null;
let leaveTimer = null;

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Icons named in index.html are drawn here, so every icon comes from icons.js.
for (const slot of document.querySelectorAll('[data-icon]')) slot.replaceWith(icon(slot.dataset.icon));

export function toast(message) {
  toastBox.textContent = message;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastBox.hidden = true;
  }, 4000);
}

export function ask({ title, text = '', input = true, value = '', placeholder = '', ok = 'Save', danger = false, check }) {
  return new Promise((resolve) => {
    titleBox.textContent = title;
    textBox.textContent = text;
    textBox.hidden = !text;
    inputBox.hidden = !input;
    inputBox.value = value;
    inputBox.placeholder = placeholder;
    inputBox.setAttribute('aria-label', title);
    errorBox.hidden = true;
    okButton.textContent = ok;
    okButton.classList.toggle('danger', danger);

    const finish = (answer) => {
      form.onsubmit = null;
      cancelButton.onclick = null;
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      resolve(answer);
    };

    form.onsubmit = (event) => {
      event.preventDefault();
      const answer = inputBox.value.trim();
      const problem = input && check ? check(answer) : '';
      if (problem) {
        errorBox.textContent = problem;
        errorBox.hidden = false;
        return;
      }
      finish(input ? answer : true);
    };
    cancelButton.onclick = () => finish(null);
    dialog.onclose = () => finish(null);

    dialog.showModal();
    if (input) inputBox.select();
    else okButton.focus();
  });
}

export function hideMenu() {
  menu.hidden = true;
  menuAnchor = null;
  clearTimeout(leaveTimer);
  leaveTimer = null;
}

// Keeps a floating box of the given size on the screen, as near to (x, y) as it fits.
export function onScreen(x, y, width, height) {
  return {
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

// One line of a menu: an icon when the menu has any, the label, and the keys that do the same thing.
function menuLine(entry, picture, pictures) {
  const button = el('button', entry.danger ? 'danger' : '');
  button.type = 'button';
  button.setAttribute('role', 'menuitem');
  button.disabled = Boolean(entry.off);
  if (pictures) button.append(picture ? icon(picture) : el('span', 'icon'));
  button.append(el('span', 'label', entry.label));
  if (entry.keys) button.append(el('kbd', '', entry.keys));
  button.addEventListener('click', () => {
    hideMenu();
    entry.run();
  });
  return button;
}

// The icon that goes with a menu entry: the one it names, or the usual one for its label.
export function entryIcon(entry) {
  return entry.icon || MENU_ICONS[entry.label];
}

function fillMenu(entries, anchor) {
  hideMenu();
  const pictures = entries.map(entryIcon);
  const any = pictures.some(Boolean);
  menu.replaceChildren(...entries.map((entry, index) => menuLine(entry, pictures[index], any)));
  menu.hidden = false;
  menuAnchor = anchor || null;
}

function placeMenu(x, y) {
  const spot = onScreen(x, y, menu.offsetWidth, menu.offsetHeight);
  menu.style.left = `${spot.x}px`;
  menu.style.top = `${spot.y}px`;
}

// Shows a menu at (x, y). With an anchor, the menu closes by itself once the pointer leaves both of them.
// An entry is { label, run } and may add icon, keys (shown at the right), danger and off (cannot be chosen).
export function showMenu(x, y, entries, anchor) {
  fillMenu(entries, anchor);
  placeMenu(x, y);
}

// Puts the open menu beside its anchor: to the right when there is room, otherwise to its left,
// otherwise under or over it, so it never covers the anchor.
function placeBeside(anchor) {
  const rect = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  const right = rect.right + NEAR;
  const left = rect.left - NEAR - width;
  if (right + width <= window.innerWidth - 8) placeMenu(right, rect.top);
  else if (left >= 8) placeMenu(left, rect.top);
  else if (rect.bottom + NEAR + menu.offsetHeight <= window.innerHeight - 8) placeMenu(rect.left, rect.bottom + NEAR);
  else placeMenu(rect.left, rect.top - NEAR - menu.offsetHeight);
}

// Shows a menu beside the anchor, for a list that opens by pointing instead of clicking.
// Asking again for the same anchor leaves the open menu alone.
export function sideMenu(anchor, entries) {
  if (!menu.hidden && menuAnchor === anchor) return;
  fillMenu(entries, anchor);
  placeBeside(anchor);
}

// A phone's keyboard takes half the screen when it opens. A menu beside its anchor is then put beside it again,
// once everything else has made room for the keyboard.
window.visualViewport.addEventListener('resize', () => {
  requestAnimationFrame(() => {
    if (!menu.hidden && menuAnchor?.isConnected) placeBeside(menuAnchor);
  });
});

function pointerNear(box) {
  const rect = box.getBoundingClientRect();
  const across = pointer.x >= rect.left - NEAR && pointer.x <= rect.right + NEAR;
  return across && pointer.y >= rect.top - NEAR && pointer.y <= rect.bottom + NEAR;
}

// A menu with an anchor stays while the pointer or the keyboard is on the anchor or on the menu.
// Once both have left it waits a moment before closing, so it does not vanish on the way from one to the other.
function keepMenu() {
  if (menu.hidden || !menuAnchor) return;
  const held = [menuAnchor, menu].some((box) => pointerNear(box) || box.contains(document.activeElement));
  if (held) {
    clearTimeout(leaveTimer);
    leaveTimer = null;
  } else if (!leaveTimer) {
    leaveTimer = setTimeout(hideMenu, GRACE);
  }
}

// Up and Down walk through an open menu, Enter chooses, Escape closes it and nothing else.
function menuKey(event) {
  if (menu.hidden || !['Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    hideMenu();
    return;
  }
  const lines = [...menu.querySelectorAll('button:not(:disabled)')];
  const at = lines.indexOf(document.activeElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const first = step > 0 ? 0 : lines.length - 1;
  lines[at < 0 ? first : (at + step + lines.length) % lines.length]?.focus();
}

window.addEventListener(
  'pointerdown',
  (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !menuAnchor?.contains(event.target)) hideMenu();
  },
  true,
);
window.addEventListener('keydown', menuKey, true);
window.addEventListener('blur', hideMenu);
window.addEventListener('wheel', hideMenu, { passive: true });
// The focus has moved on only after this event, so the check waits for it.
document.addEventListener('focusout', () => setTimeout(keepMenu));

function hideTip() {
  clearTimeout(tipTimer);
  tipHost = null;
  if (!tipBox.classList.contains('on')) return;
  tipBox.classList.remove('on');
  tipBox.hidePopover?.();
}

// A small thing gets its tooltip under it. On a big one, such as a card, it appears by the pointer.
function showTip(host, byPointer) {
  if (!host.isConnected) return;
  const rect = host.getBoundingClientRect();
  const small = !byPointer || (rect.height <= 72 && rect.width <= 320);
  tipBox.textContent = host.dataset.tip;
  tipBox.classList.add('on');
  // Shown again each time, so it lands above a dialog or a colour popup that opened in between.
  tipBox.hidePopover?.();
  tipBox.showPopover?.();
  const x = (small ? rect.left + rect.width / 2 : pointer.x) - tipBox.offsetWidth / 2;
  let y = small ? rect.bottom + 8 : pointer.y + 20;
  if (y + tipBox.offsetHeight > window.innerHeight - 8) y = (small ? rect.top : pointer.y) - tipBox.offsetHeight - 8;
  const spot = onScreen(x, y, tipBox.offsetWidth, tipBox.offsetHeight);
  tipBox.style.left = `${spot.x}px`;
  tipBox.style.top = `${spot.y}px`;
}

// Every title="" in the app is shown as our own tooltip, so tooltips look the same everywhere.
// The title moves to data-tip the first time it is reached, which stops the browser showing its own.
function tipFor(target) {
  const host = target.closest?.('[title], [data-tip]');
  if (host?.hasAttribute('title')) {
    const text = host.getAttribute('title');
    host.removeAttribute('title');
    if (text) host.dataset.tip = text;
    else delete host.dataset.tip;
    if (text && !host.getAttribute('aria-label') && !host.textContent.trim()) host.setAttribute('aria-label', text);
  }
  return host?.dataset.tip ? host : null;
}

function aimTip(target, byPointer) {
  const host = tipFor(target);
  if (host === tipHost) return;
  hideTip();
  tipHost = host;
  if (host) tipTimer = setTimeout(() => showTip(host, byPointer), byPointer ? TIP_AFTER : 0);
}

document.addEventListener('pointermove', (event) => {
  pointer = { x: event.clientX, y: event.clientY };
  keepMenu();
});
document.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'mouse') aimTip(event.target, true);
});
document.addEventListener('pointerdown', hideTip, true);
document.addEventListener('focusin', (event) => {
  if (event.target.matches('button:focus-visible, a:focus-visible')) aimTip(event.target, false);
});
document.addEventListener('focusout', hideTip);
window.addEventListener('keydown', hideTip, true);
window.addEventListener('wheel', hideTip, { passive: true });
window.addEventListener('blur', hideTip);
