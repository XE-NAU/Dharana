import { itemMenu } from './actions.js';
import { listeners, state } from './canvas.js';
import { pageKind } from './cards.js';
import { formatSize, hostName } from './links.js';
import { el } from './ui.js';

const box = document.getElementById('props');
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

// Shows what is selected, with the things that can be done to it.
function showProps() {
  const item = state.items.get(state.selected);
  box.replaceChildren();
  if (!item) {
    const hint = state.tool === 'draw' ? 'Choose a pen, colour and thickness.' : 'Select a card to see its details.';
    box.append(el('p', 'empty', hint));
    return;
  }
  let kind = item.kind === 'node' ? pageKind(item.data) : item.kind;
  if (item.kind === 'text') kind = 'note';
  const name = item.data.title || item.data.name || item.data.text || '';
  box.append(el('div', 'kind', NAMES[kind] || kind));
  if (name) box.append(el('div', 'name', name.length > 80 ? `${name.slice(0, 80)}...` : name));
  for (const fact of facts(item, kind)) if (fact) box.append(el('p', 'fact', fact));

  const does = el('div', 'does');
  for (const entry of itemMenu(item)) {
    const button = el('button', entry.danger ? 'danger' : '', entry.label);
    button.type = 'button';
    button.addEventListener('click', entry.run);
    does.append(button);
  }
  box.append(does);
}

listeners.selection = showProps;
showProps();
