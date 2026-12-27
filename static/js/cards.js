import { fileUrl } from './api.js';
import { asUrl, formatSize, formatTime, hostName, shortUrl, thumbUrl } from './links.js';
import { el } from './ui.js';

export const TYPES = [
  ['plan', 'Steps'],
  ['board', 'Whiteboard'],
  ['file', 'File'],
];

function checkbox(checked, onChange) {
  const box = el('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return box;
}

function row(action, title, badge, name, meta) {
  const line = el('div', 'row');
  line.dataset.action = action;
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
    line.append(
      checkbox(step.done, (done) => on.toggleStep(item.id, step.id, done)),
      el('span', '', step.title),
    );
    list.append(line);
  }
  return list;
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
  if (type !== 'file') {
    const open = el('button', 'open', '\u203a');
    open.type = 'button';
    open.title = 'Open';
    open.addEventListener('click', () => on.open(item.id));
    head.append(open);
  }
  box.append(head);
  if (item.data.subtitle) box.append(el('div', 'content', item.data.subtitle));

  if (type === 'board') {
    box.append(row('open', 'Open the whiteboard', 'BOARD', 'Whiteboard'));
  } else if (type === 'file' && item.data.file) {
    const name = item.data.name || 'File';
    box.append(row('open', 'Open the file', fileBadge(name), name, formatSize(item.data.size || 0)));
  } else if (type === 'file') {
    box.append(row('pick', 'Choose a file from this computer', 'FILE', 'Choose a file'));
  } else {
    if (steps.length) box.append(stepList(item, steps, on));
    const add = el('input', 'add');
    add.placeholder = 'Add a step';
    add.addEventListener('keydown', (event) => {
      const title = add.value.trim();
      if (event.key === 'Enter' && title) {
        add.value = '';
        on.addStep(item.id, title);
      }
      if (event.key === 'Escape') add.blur();
    });
    box.append(add);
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
  thumb.dataset.action = 'open';
  thumb.title = 'Open the video';
  const image = el('img');
  image.src = thumbUrl(item.data);
  image.alt = '';
  image.draggable = false;
  thumb.append(image);

  const label = item.data.start ? `Starts at ${formatTime(item.data.start)}` : 'Plays from the start';
  const time = el('button', 'time', label);
  time.type = 'button';
  time.title = 'Change where the video starts';
  time.addEventListener('click', () => on.setStart(item.id));
  box.append(thumb, el('div', 'title', item.data.title), time);
}

function linkCard(box, item) {
  const title = el('div', 'title', item.data.title);
  title.dataset.action = 'open';
  box.append(title, el('div', 'meta', hostName(item.data.url)));
}

function textCard(box, item) {
  box.append(el('div', 'body', item.data.text));
}

const cards = { node: nodeCard, image: imageCard, video: videoCard, link: linkCard, text: textCard };

export function fillCard(box, item, steps, on) {
  box.className = `item ${item.kind}`;
  box.dataset.id = item.id;
  box.style.left = `${item.x}px`;
  box.style.top = `${item.y}px`;
  box.style.width = '';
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
