import { fileUrl } from './api.js';
import { icon, iconFor } from './icons.js';
import { asUrl, formatSize, formatTime, hostName, shortUrl, thumbUrl } from './links.js';
import { el } from './ui.js';

const EDITORS = { '.txt': 'text', '.xlsx': 'sheet', '.png': 'paint', '.pdf': 'pdf' };
const COLOUR = /^#[0-9a-f]{6}$/i;

// What opens for a node: a board of its type, or the editor for the kind of file it holds.
export function pageKind(data) {
  const type = data.type || 'plan';
  if (type !== 'file' && type !== 'text') return type;
  const name = (data.name || '').toLowerCase();
  const ending = Object.keys(EDITORS).find((end) => name.endsWith(end));
  return ending ? EDITORS[ending] : 'file';
}

function checkbox(checked, label, onChange) {
  const box = el('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.setAttribute('aria-label', label);
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

// The line under a card's title that says what it holds: an icon, a name and a small fact.
function row(title, picture, name, meta) {
  const line = el('div', 'row');
  line.title = title;
  const mark = el('span', 'badge');
  mark.append(icon(picture));
  line.append(mark, el('span', 'name', name));
  if (meta) line.append(el('span', 'meta', meta));
  return line;
}

function stepList(item, steps, on) {
  const list = el('ul', 'bullets');
  for (const step of steps) {
    const line = el('li', step.done ? 'bullet done' : 'bullet');
    line.dataset.step = step.id;
    line.title = step.type === 'plan' ? '' : 'Double-click to open';
    line.append(
      checkbox(step.done, `Done: ${step.title}`, (done) => on.toggleStep(item.id, step.id, done)),
      el('span', 'label', step.title),
    );
    const kind = iconFor(step.type, step.name);
    if (kind) line.append(icon(kind));
    list.append(line);
  }
  return list;
}

// The whole row is the way to add a bullet: type a plain step into it, or point at it for the list of kinds.
// The list opens on pointing, on a click or tap, and when the box gets the keyboard.
function addRow(item, on) {
  const line = el('div', 'add-row');
  const add = el('input', 'add');
  add.placeholder = 'Add bullet';
  add.setAttribute('aria-label', 'Add bullet. Type a step and press Enter, or choose a kind from the list.');
  add.addEventListener('keydown', (event) => {
    const title = add.value.trim();
    if (event.key === 'Enter' && title) {
      add.value = '';
      on.addStep(item.id, title);
    }
    if (event.key === 'Escape') add.blur();
  });
  const kinds = () => on.moreSteps(item.id, line, add);
  line.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse' && event.buttons === 0) kinds();
  });
  line.addEventListener('click', () => {
    add.focus();
    kinds();
  });
  add.addEventListener('focus', kinds);
  line.append(icon('plus'), add);
  return line;
}

// How many bullets are done, as a number and as a thin bar under the title.
function progress(box, head, steps) {
  const finished = steps.filter((step) => step.done).length;
  head.append(el('span', 'count', `${finished}/${steps.length}`));
  const bar = el('div', 'progress');
  bar.title = `${finished} of ${steps.length} bullets done`;
  bar.append(el('span'));
  bar.firstChild.style.width = `${(finished / steps.length) * 100}%`;
  box.append(bar);
}

function nodeCard(box, item, steps, on) {
  const type = item.data.type || 'plan';
  box.classList.add(type);
  box.classList.toggle('done', Boolean(item.data.done));
  // A node's text size scales the whole card, so longer lines still fit.
  if (item.data.fontSize) {
    box.style.fontSize = `${item.data.fontSize}px`;
    box.style.width = `${Math.round((272 * item.data.fontSize) / 14)}px`;
  }

  const head = el('div', 'head');
  const check = checkbox(Boolean(item.data.done), 'Mark as done', (done) => on.toggle(item.id, done));
  check.title = 'Mark as done';
  head.append(check, el('div', 'title', item.data.title));
  box.append(head);
  if (type === 'plan' && steps.length) progress(box, head, steps);
  if (item.data.subtitle) box.append(el('div', 'content', item.data.subtitle));

  const holdsFile = type === 'file' || type === 'text';
  if (type === 'board') {
    box.append(row('Double-click to open', 'board', 'Whiteboard'));
  } else if (type === 'draw') {
    box.append(row('Double-click to open', 'board', 'Drawing'));
  } else if (holdsFile && item.data.file) {
    const name = item.data.name || 'File';
    box.append(row('Double-click to open', iconFor(pageKind(item.data), name), name, formatSize(item.data.size || 0)));
  } else if (holdsFile) {
    const pick = row('Choose a file from this computer', 'folder', 'Choose a file');
    pick.dataset.action = 'pick';
    box.append(pick);
  } else {
    if (steps.length) box.append(stepList(item, steps, on));
    box.append(addRow(item, on));
  }
}

function imageCard(box, item) {
  const image = el('img');
  image.src = fileUrl(item.data);
  image.alt = item.data.name || '';
  image.draggable = false;
  box.style.width = `${item.w}px`;
  box.append(image, el('div', 'handle-resize'));
}

function videoCard(box, item, steps, on) {
  const thumb = el('div', 'thumb');
  thumb.title = 'Double-click to open the video';
  const cover = item.data.video ? thumbUrl(item.data) : item.data.file && fileUrl(item.data);
  if (cover) {
    const image = el('img');
    image.src = cover;
    image.alt = '';
    image.draggable = false;
    thumb.append(image);
  }
  box.append(thumb, el('div', 'title', item.data.title));
  if (!item.data.video) {
    box.append(el('div', 'meta', hostName(item.data.url)));
    return;
  }
  const label = item.data.start ? `Starts at ${formatTime(item.data.start)}` : 'Plays from the start';
  const time = el('button', 'time', label);
  time.type = 'button';
  time.title = 'Change where the video starts';
  time.addEventListener('click', () => on.setStart(item.id));
  box.append(time);
}

function linkCard(box, item) {
  box.title = 'Double-click to open the link';
  const mark = el('span', 'badge');
  mark.append(icon('globe'));
  const words = el('div', 'words');
  words.append(el('div', 'title', item.data.title), el('div', 'meta', hostName(item.data.url)));
  box.append(mark, words);
}

function textCard(box, item) {
  const body = el('div', 'body', item.data.text);
  if (item.data.size) body.style.fontSize = `${item.data.size}px`;
  if (COLOUR.test(item.data.color || '')) body.style.color = item.data.color;
  box.append(body);
}

const cards = { node: nodeCard, image: imageCard, video: videoCard, link: linkCard, text: textCard };

export function fillCard(box, item, steps, on) {
  box.className = `item ${item.kind}`;
  box.dataset.id = item.id;
  box.style.left = `${item.x}px`;
  box.style.top = `${item.y}px`;
  box.style.width = '';
  box.style.fontSize = '';
  box.title = '';
  box.replaceChildren();
  cards[item.kind](box, item, steps, on);

  const link = item.kind === 'node' || item.kind === 'image' ? asUrl(item.data.link || '') : null;
  if (link) {
    const attached = el('a', 'attached', shortUrl(link));
    attached.href = link;
    attached.title = link;
    attached.addEventListener('click', (event) => {
      event.preventDefault();
      on.openUrl(link);
    });
    box.append(attached);
  }
  for (const side of ['n', 'e', 's', 'w']) box.append(el('div', `handle-connect ${side}`));
}
