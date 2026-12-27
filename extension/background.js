import { addPick, cleanHex, makePick, pickNote, sendWaiting, waiting } from './queue.js';

const FAILED = 'The eyedropper could not start on this page. Click the Dharana button and try again.';
let last = Promise.resolve();

// Picks and sends run one after another, so two of them never change the list at the same time.
function inTurn(task) {
  last = last.then(task, task);
  return last;
}

async function loadPicks() {
  const kept = await chrome.storage.local.get({ picks: [] });
  return kept.picks;
}

function savePicks(picks) {
  showWaiting(picks);
  return chrome.storage.local.set({ picks });
}

// The number on the toolbar button says how many colours have not reached Dharana yet.
function showWaiting(picks) {
  const count = waiting(picks).length;
  chrome.action.setBadgeBackgroundColor({ color: '#0f766e' });
  chrome.action.setBadgeText({ text: count ? String(count) : '' });
}

// Sends everything that is waiting. A colour given here is put on the list first.
async function sync(pick) {
  let picks = await loadPicks();
  if (pick) {
    picks = addPick(picks, pick);
    await savePicks(picks);
  }
  const result = await sendWaiting(picks, fetch, savePicks);
  showWaiting(result.picks);
  return result;
}

// Runs inside the web page. It cannot use anything from outside this function.
function noteInPage(text, hex) {
  const old = document.getElementById('dharana-note');
  if (old) old.remove();
  const note = document.createElement('div');
  note.id = 'dharana-note';
  note.setAttribute('role', 'status');
  note.style.cssText =
    'all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647; display: flex; gap: 10px; ' +
    'align-items: center; max-width: 340px; padding: 10px 14px; border: 1px solid #cbd5e1; border-radius: 8px; ' +
    'background: #ffffff; color: #0f172a; font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 6px 20px rgba(15, 23, 42, 0.2);';
  if (hex) {
    const swatch = document.createElement('span');
    swatch.style.cssText = `all: initial; flex: none; width: 22px; height: 22px; border: 1px solid #cbd5e1; border-radius: 6px; background: ${hex};`;
    note.append(swatch);
  }
  const words = document.createElement('span');
  words.style.cssText = 'all: initial; color: #0f172a; font: 14px/1.4 system-ui, sans-serif;';
  words.textContent = text;
  note.append(words);
  document.documentElement.append(note);
  setTimeout(() => note.remove(), 5000);
}

async function showNote(tab, text, hex) {
  if (!tab) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: noteInPage, args: [text, hex || ''] });
  } catch {
    // The tab was closed or went to another page. The colour is kept either way.
  }
}

async function picked(message, tab) {
  const hex = cleanHex(message.hex);
  if (!hex) {
    await showNote(tab, FAILED);
    return;
  }
  const result = await sync(makePick(hex, message.host));
  await showNote(tab, pickNote(result, hex), hex);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'picked') inTurn(() => picked(message, sender.tab)).then(reply);
  else if (message.type === 'pick-failed') showNote(sender.tab, FAILED).then(reply);
  else if (message.type === 'sync') inTurn(() => sync()).then(reply);
  else return false;
  // The answer comes later, and the browser keeps this worker running until it does.
  return true;
});

chrome.runtime.onStartup.addListener(() => inTurn(() => sync()));
chrome.runtime.onInstalled.addListener(() => inTurn(() => sync()));
