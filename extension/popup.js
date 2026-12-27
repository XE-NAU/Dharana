import { startPick } from './pick.js';
import { waiting } from './queue.js';

const PROBLEMS = {
  blocked:
    'The eyedropper cannot run on this page. Browser pages, the extension store and PDF files do not allow it. Open an ordinary web page and try again.',
  'no-eyedropper':
    'The browser does not offer the eyedropper on this page. It needs Chrome or Edge, and a page whose address starts with https.',
  failed: 'The eyedropper could not start. Try again, or try another page.',
};

const status = document.getElementById('status');
const message = document.getElementById('message');
const list = document.getElementById('picks');
// Asked for straight away, so the tab is already known when the button is pressed.
const activeTab = chrome.tabs.query({ active: true, currentWindow: true });

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function showStatus(open, count) {
  const many = count === 1 ? '1 colour is' : `${count} colours are`;
  status.classList.toggle('open', open);
  if (open) status.textContent = count ? `Dharana is open, but ${many} not saved yet.` : 'Dharana is open.';
  else if (count) status.textContent = `Dharana is closed. ${many} waiting and will be sent when you open it.`;
  else status.textContent = 'Dharana is closed. Colours you pick are kept here until you open it.';
}

function row(pick) {
  const button = el('button', 'pick');
  button.type = 'button';
  button.title = `Copy ${pick.hex}`;
  const swatch = el('span', 'swatch');
  swatch.style.background = pick.hex;
  const state = el('span', 'state', pick.sent ? '' : 'Waiting');
  button.append(swatch, el('span', 'code', pick.hex), el('span', 'from', pick.source), state);
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(pick.hex);
    state.textContent = 'Copied';
    setTimeout(() => {
      state.textContent = pick.sent ? '' : 'Waiting';
    }, 1200);
  });
  const item = el('li', '');
  item.append(button);
  return item;
}

function showPicks(picks) {
  list.replaceChildren(...picks.map(row));
  if (!picks.length) list.append(el('li', 'none', 'Colours you pick will be listed here.'));
}

// background.js sends anything that is waiting and says whether Dharana answered.
async function refresh() {
  const result = await chrome.runtime.sendMessage({ type: 'sync' });
  if (!result) return;
  showPicks(result.picks);
  showStatus(result.open, waiting(result.picks).length);
}

document.getElementById('pick').addEventListener('click', async () => {
  const [tab] = await activeTab;
  message.hidden = true;
  // Hidden while the eyedropper is open, so the popup shrinks and does not cover the page.
  document.body.hidden = true;
  const result = tab ? await startPick(tab.id) : 'blocked';
  document.body.hidden = false;
  if (PROBLEMS[result]) {
    message.textContent = PROBLEMS[result];
    message.hidden = false;
  }
  if (result === 'picked') refresh();
});

async function start() {
  const kept = await chrome.storage.local.get({ picks: [] });
  showPicks(kept.picks);
  refresh();
}

start();
