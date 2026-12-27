import { fileUrl } from './api.js';
import { icon, iconFor } from './icons.js';
import { asUrl, formatSize, formatTime, hostName, shortUrl, thumbUrl } from './links.js';
import { el } from './ui.js';

export const TYPES = [
  ['plan', 'Steps'],
  ['board', 'Whiteboard'],
  ['file', 'File'],
];

const EDITORS = { '.txt': 'text', '.xlsx': 'sheet', '.png': 'paint' };

// What opens for a node: a board of its type, or the editor for the kind of file it holds.
export function pageKind(data) {
  const type = data.type || 'plan';
  if (type !== 'file' && type !== 'text') return type;
  const name = (data.name || '').toLowerCase();
  const ending = Object.keys(EDITORS).find((end) => name.endsWith(end));
  return ending ? EDITORS[ending] : 'file';
}

function checkbox(checked, onChange) {
  const box = el('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

function row(title, badge, name, meta) {
  const line = el('div', 'row');
  line.title = title;
  line.append(el('span', 'badge', badge), el('span', 'name', name));
  if (meta) line.append(el('span', 'meta', meta));
  return line;
}

function fileBadge(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1, dot + 6).toUpperCase() : 'FILE';
}

function stepList(item, steps, on) {
  const list = el('ul', 'bullets');
  for (const step of steps) {
    const line = el('li', step.done ? 'bullet done' : 'bullet');
    line.dataset.step = step.id;
    line.title = step.type === 'plan' ? '' : 'Double-click to open';
    line.append(
      checkbox(step.done, (done) => on.toggleStep(item.id, step.id, done)),
      el('span', 'label', step.title),
    );
    const kind = iconFor(step.type, step.name);
    if (kind) line.append(icon(kind));
    list.append(line);
  }
  return list;
}

function addRow(item, on) {
  const line = el('div', 'add-row');
  const add = el('input', 'add');
  add.placeholder = 'Add bullet';
  add.addEventListener('keydown', (event) => {
    const title = add.value.trim();
    if (event.key === 'Enter' && title) {
      add.value = '';
      on.addStep(item.id, title);
    }
    if (event.key === 'Escape') add.blur();
  });
  const more = el('button', 'more-steps', 'Kind \u25be');
  more.type = 'button';
  more.title = 'Choose what the bullet is: text, whiteboard, drawing, Excel sheet, PDF or a file';
  const choose = (event) => {
    if (event.buttons === 0) on.moreSteps(item.id, more, add);
  };
  more.addEventListener('click', choose);
  more.addEventListener('mouseenter', choose);
  line.append(add, more);
  return line;
}

function nodeCard(box, item, steps, on) {
  const type = item.data.type || 'plan';
  box.classList.add(type);
  box.classList.toggle('done', Boolean(item.data.done));

  const head = el('div', 'head');
  const check = checkbox(Boolean(item.data.done), (done) => on.toggle(item.id, done));
  check.title = 'Mark as done';
  head.append(check, el('div', 'title', item.data.title));
  if (type === 'plan' && steps.length) {
    const finished = steps.filter((step) => step.done).length;
    head.append(el('span', 'count', `${finished}/${steps.length}`));
  }
  if (type === 'plan') {
    const open = el('button', 'open', '\u203a');
    open.type = 'button';
    open.title = 'Open as a board';
    open.addEventListener('click', () => on.open(item.id));
    head.append(open);
  }
  box.append(head);
  if (item.data.subtitle) box.append(el('div', 'content', item.data.subtitle));

  const holdsFile = type === 'file' || type === 'text';
  if (type === 'board') {
    box.append(row('Double-click to open', 'BOARD', 'Whiteboard'));
  } else if (type === 'draw') {
    box.append(row('Double-click to open', 'DRAW', 'Drawing'));
  } else if (holdsFile && item.data.file) {
    const name = item.data.name || 'File';
    box.append(row('Double-click to open', fileBadge(name), name, formatSize(item.data.size || 0)));
  } else if (holdsFile) {
    const pick = row('Choose a file from this computer', 'FILE', 'Choose a file');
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
  box.append(el('div', 'title', item.data.title), el('div', 'meta', hostName(item.data.url)));
}

function textCard(box, item) {
  const body = el('div', 'body', item.data.text);
  if (item.data.size) body.style.fontSize = `${item.data.size}px`;
  box.append(body);
}

const cards = { node: nodeCard, image: imageCard, video: videoCard, link: linkCard, text: textCard };

export function fillCard(box, item, steps, on) {
  box.className = `item ${item.kind}`;
  box.dataset.id = item.id;
  box.style.left = `${item.x}px`;
  box.style.top = `${item.y}px`;
  box.style.width = '';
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
