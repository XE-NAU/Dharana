import {
  addSpace, api, askServer, clientId, config, events, fileUrl, isLocalNetwork, remember, removeSpace, rootKey, serverAddress,
  spaces, splitRoot, splitRoute,
} from './api.js';
import { endDraft, isPage, listeners, putItem, putStep, showDraft, state, takeItem, takeStep } from './canvas.js';
import { pageKind } from './cards.js';
import * as paint from './paint.js';
import * as sheet from './sheet.js';
import * as text from './text.js';
import { ask, el, showMenu, toast } from './ui.js';

// The server address offered when joining or creating a shared space. Set it once the server is hosted.
export const DEFAULT_SERVER = 'https://dharana-server-production.up.railway.app';

const SERVER_KEY = 'dharana.server';
const FIRST_PAUSE = 1000;
const LONGEST_PAUSE = 30000;
const PING_EVERY = 25000;
const QUIET_TOO_LONG = 70000;
const SEND_EVERY = 120;
const POINTS_AT_ONCE = 2000;
const BAD_TOKEN = 4401;
const GONE = 4410;
const EDITORS = { text, sheet, paint };
const OUTSIDE_BUTTONS = ['writer-notepad', 'sheet-outside', 'paint-outside', 'reader-outside'];
const MARKS = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting' };

const sidebar = document.getElementById('sidebar');
const strokeLayer = document.getElementById('strokes');
const box = document.getElementById('shared') || sidebar.appendChild(el('div'));
box.id = 'shared';
const banner = el('p', '', 'Reconnecting to the shared space. Changes show again as soon as it is back.');
banner.id = 'share-banner';
banner.hidden = true;
const notice = el('div');
notice.id = 'share-notice';
notice.hidden = true;
document.body.append(banner, notice);

// What is known about each joined space while the app is open, by its ID: its top-level nodes, its connection
// and how that is doing, how many people are in it, and when the server was last heard from.
const live = new Map();
// True when the server itself serves this page, and whether it wants an invite code for a new space.
let onServer = false;
// True inside the Android app, where a file is saved to Downloads instead of opened in a program.
let onDevice = false;
let wantsInvite = true;
let canCreate = true;
let signIn = null;
// Sharing on the same Wi-Fi, as the desktop app says it is: { available, on, address, own, invite }.
let wifi = { available: false };

function openRoot() {
  return splitRoute(location.hash)[0] || null;
}

function openEntry() {
  const { space } = splitRoot(openRoot());
  return space ? live.get(space.id) : null;
}

// Makes the app load the open address again, as it does when the address changes.
function loadAgain() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

function people(count) {
  return count > 1 ? `${count} people` : 'only you';
}

function showStatus() {
  const entry = openEntry();
  banner.hidden = !entry || entry.mark !== 'reconnecting';
  for (const id of OUTSIDE_BUTTONS) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.dataset.local ??= button.textContent;
    button.textContent = entry || onServer || onDevice ? 'Download' : button.dataset.local;
  }
}

function moreButton(title, entries) {
  const more = el('button', 'more', '\u22ef');
  more.type = 'button';
  more.title = title;
  more.addEventListener('click', () => {
    const rect = more.getBoundingClientRect();
    showMenu(rect.left, rect.bottom + 4, entries());
  });
  return more;
}

// True for a space kept on a PC on the same network instead of on the internet.
function onWifi(space) {
  return isLocalNetwork(space.server || location.origin);
}

async function switchWifi(on) {
  try {
    wifi = await api.setWifi(on);
  } catch (error) {
    toast(error.message);
  }
  render();
  // The spaces kept on this PC are back at once, without waiting for their next try.
  for (const entry of live.values()) if (wifi.on && !entry.socket && entry.space.server === wifi.own) connect(entry);
}

async function copyAddress() {
  try {
    await navigator.clipboard.writeText(wifi.address);
    toast('Copied the address. On the other device, join a shared space and give this as the server address.');
  } catch {
    toast(`The address is ${wifi.address}`);
  }
}

// The switch for sharing on the same Wi-Fi and, while it is on, the address the other devices type.
function wifiBox() {
  const part = el('div', 'wifi');
  const line = el('label', 'wifi-switch');
  const toggle = el('input');
  toggle.type = 'checkbox';
  toggle.checked = Boolean(wifi.on);
  toggle.addEventListener('change', () => switchWifi(toggle.checked));
  line.append(el('span', '', 'Share on this Wi-Fi'), toggle);
  part.append(line);
  if (!wifi.on) return part;
  const where = el('div', 'wifi-address');
  where.append(el('span', '', wifi.address || 'This PC is not on a network.'));
  if (wifi.address) {
    const copy = el('button', '', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', copyAddress);
    where.append(copy);
  }
  const note = 'Windows may ask whether to allow Dharana on private networks: choose Allow. Keep this PC on, with Dharana open.';
  part.append(where, el('p', 'wifi-note', note));
  return part;
}

function render() {
  const current = openRoot();
  box.replaceChildren();
  for (const entry of live.values()) {
    const head = el('div', 'space-head');
    const name = el('span', 'space-name', entry.space.id);
    name.title = entry.space.server ? `${entry.space.id} on ${entry.space.server}` : entry.space.id;
    const mark = el('span', `space-mark ${entry.mark}`, entry.mark === 'live' ? `Live \u00b7 ${people(entry.people)}` : MARKS[entry.mark]);
    head.append(name);
    if (onWifi(entry.space)) head.append(el('span', 'space-kind', 'Wi-Fi'));
    head.append(moreButton('New node, copy the ID or leave', () => spaceMenu(entry)));
    const list = el('ul', 'space-roots');
    for (const root of entry.roots) {
      const line = el('li', root.id === current ? 'active' : '');
      const link = el('a', '', root.name);
      link.href = `#/${root.id}`;
      link.title = root.name;
      link.draggable = false;
      line.append(link, moreButton('Rename or delete', () => rootMenu(entry, root)));
      list.append(line);
    }
    if (!entry.roots.length) list.append(el('li', 'none', 'No nodes yet'));
    box.append(head, mark, list);
  }
  const join = el('button', '', 'Join a shared space');
  join.type = 'button';
  join.addEventListener('click', () => openForm(false));
  const create = el('button', '', 'Create a shared space');
  create.type = 'button';
  create.addEventListener('click', () => openForm(true));
  if (wifi.available) box.append(wifiBox());
  box.append(join);
  if (canCreate) box.append(create);
  showStatus();
}

function spaceMenu(entry) {
  return [
    { label: 'New node', run: () => newRoot(entry) },
    { label: 'Copy ID', run: () => copyId(entry.space) },
    { label: 'Leave', run: () => leave(entry), danger: true },
    { label: 'Delete this shared space', run: () => openDelete(entry), danger: true },
  ];
}

function rootMenu(entry, root) {
  return [
    { label: 'Rename', run: () => renameRoot(entry, root) },
    { label: 'Delete', run: () => deleteRoot(entry, root), danger: true },
  ];
}

async function copyId(space) {
  try {
    await navigator.clipboard.writeText(space.id);
    toast(`Copied the ID "${space.id}". The password is not copied.`);
  } catch {
    toast(`The ID is "${space.id}".`);
  }
}

const needsName = (value) => (value ? '' : 'Give the node a name.');

async function newRoot(entry) {
  const name = await ask({ title: `New node in ${entry.space.id}`, placeholder: 'Name', ok: 'Create', check: needsName });
  if (!name) return;
  try {
    const made = await api.createRoot(crypto.randomUUID(), name, entry.space);
    entry.roots.push(made);
    location.hash = `#/${made.id}`;
    render();
  } catch (error) {
    toast(error.message);
  }
}

async function renameRoot(entry, root) {
  const name = await ask({ title: 'Rename node', value: root.name, check: needsName });
  if (!name || name === root.name) return;
  try {
    root.name = (await api.renameRoot(root.id, name)).name;
    render();
    if (openRoot() === root.id) loadAgain();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteRoot(entry, root) {
  const sure = await ask({
    title: `Delete "${root.name}"?`,
    text: 'Everything inside this node will be removed for everyone in the shared space. This cannot be undone.',
    input: false,
    ok: 'Delete',
    danger: true,
  });
  if (!sure) return;
  try {
    await api.deleteRoot(root.id);
    forgetRoot(entry, root.id);
  } catch (error) {
    toast(error.message);
  }
}

function forgetRoot(entry, id) {
  entry.roots = entry.roots.filter((root) => root.id !== id);
  if (openRoot() === id) location.hash = '#/';
  render();
}

async function loadRoots(entry) {
  const heard = entry.heardRoots;
  let found;
  try {
    found = await api.spaceRoots(entry.space);
  } catch {
    // The list stays as it was. It is asked for again when the connection is back.
    return;
  }
  // A node made or deleted by someone while the list was on its way may be missing from it, so it is asked for again.
  if (heard !== entry.heardRoots) {
    loadRoots(entry);
    return;
  }
  entry.roots = found;
  render();
  goToFirst();
}

// On the server there is no local node to start on, so an empty address opens the first shared one.
function goToFirst() {
  if (!onServer || openRoot() || signIn) return;
  const first = [...live.values()].find((entry) => entry.roots.length);
  if (first) location.replace(`#/${first.roots[0].id}`);
}

function say(entry, message) {
  if (entry.socket?.readyState === WebSocket.OPEN) entry.socket.send(JSON.stringify(message));
}

function connect(entry) {
  clearTimeout(entry.timer);
  const base = entry.space.server || location.origin;
  const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/w/${entry.space.id}/ws`);
  entry.socket = socket;
  entry.heard = Date.now();
  // The token goes in the first message, never in the address, where it could end up in a log.
  socket.onopen = () => say(entry, { type: 'hello', token: entry.space.token, client: clientId });
  socket.onmessage = (event) => {
    entry.heard = Date.now();
    hear(entry, JSON.parse(event.data));
  };
  socket.onclose = (event) => lost(entry, socket, event.code);
}

function lost(entry, socket, code) {
  if (entry.socket !== socket) return;
  entry.socket = null;
  if (code === BAD_TOKEN) {
    signedOut(entry.space);
    return;
  }
  if (code === GONE) {
    deleted(entry.space);
    return;
  }
  entry.mark = 'reconnecting';
  render();
  // Each try waits longer than the last, so a server that is down is not hammered.
  entry.timer = setTimeout(() => connect(entry), entry.pause);
  entry.pause = Math.min(entry.pause * 2, LONGEST_PAUSE);
}

function welcome(entry, count) {
  const back = entry.met;
  entry.met = true;
  entry.mark = 'live';
  entry.people = count;
  entry.pause = FIRST_PAUSE;
  loadRoots(entry);
  render();
  if (!back || openEntry() !== entry) return;
  // Whatever happened while the connection was away is fetched again.
  loadAgain();
  EDITORS[state.board]?.reload?.(false);
}

function hear(entry, message) {
  if (message.type === 'welcome') {
    welcome(entry, message.people);
  } else if (message.type === 'people') {
    entry.people = message.count;
    render();
  } else if (message.type === 'root') {
    entry.heardRoots += 1;
    hearRoot(entry, message.root);
  } else if (message.type === 'root-gone') {
    entry.heardRoots += 1;
    const id = rootKey(entry.space, message.id);
    if (openRoot() === id) toast('Someone else deleted the node you had open.');
    forgetRoot(entry, id);
  } else if (message.type === 'item') {
    hearItem(entry, message);
  } else if (message.type === 'pen') {
    hearPen(entry, message);
  }
}

function hearRoot(entry, root) {
  const id = rootKey(entry.space, root.id);
  const known = entry.roots.find((other) => other.id === id);
  if (known) known.name = root.name;
  else entry.roots.push({ id, name: root.name });
  render();
  if (known && openRoot() === id) loadAgain();
}

function stepOf(item) {
  const data = item.data;
  return { id: item.id, title: data.title || '', done: Boolean(data.done), type: pageKind(data), name: data.name || '' };
}

// True when a message is about the board that is open here.
function onOpenBoard(entry, root, parent) {
  const open = splitRoot(state.rootId);
  return open.space === entry.space && open.id === root && (parent || null) === (state.parentId || null);
}

function hearItem(entry, { item, deleted, saved, new: isNew }) {
  remember(entry.space, item);
  const open = splitRoot(state.rootId);
  if (open.space !== entry.space || open.id !== item.notebook_id) return;
  const parent = item.parent_id || null;
  if (onOpenBoard(entry, item.notebook_id, parent)) {
    if (deleted) takeItem(item.id);
    else putItem(item);
  } else if (item.kind === 'node' && state.items.has(parent)) {
    const known = (state.steps[parent] || []).some((step) => step.id === item.id);
    if (deleted) takeStep(parent, item.id);
    else if (known || isNew) putStep(parent, stepOf(item));
    // A bullet brought back by Undo has its old place in the list, which only the server knows.
    else loadAgain();
  } else {
    hearOpenNode(item, deleted, saved);
  }
}

// A change to the node that is open, or to one above it: its name is on screen, and it may be gone.
function hearOpenNode(item, deleted, saved) {
  const part = state.trail.find((other) => other.id === item.id);
  if (!part) return;
  if (deleted) toast('Someone else deleted what you had open.');
  if (deleted || (item.data.title || '') !== part.title) loadAgain();
  else if (saved && item.id === state.parentId) theirSave(item.data);
}

// Someone else saved the file that is open here. Their version is shown, unless there are unsaved changes.
async function theirSave(node) {
  const editor = EDITORS[state.board];
  if (!editor?.reload) return;
  if (await editor.reload(false, node)) {
    notice.hidden = true;
    return;
  }
  const load = el('button', 'primary', 'Load their version');
  load.type = 'button';
  load.addEventListener('click', () => {
    notice.hidden = true;
    editor.reload(true, node);
  });
  const keep = el('button', '', 'Keep mine');
  keep.type = 'button';
  keep.addEventListener('click', () => {
    notice.hidden = true;
    editor.keep?.();
  });
  notice.replaceChildren(el('span', '', 'Someone else saved this file while you were changing it.'), load, keep);
  notice.hidden = false;
}

function hearPen(entry, pen) {
  if (!onOpenBoard(entry, pen.root, pen.parent) || isPage()) return;
  if (pen.end) endDraft(pen.id);
  else showDraft(pen.id, pen, pen.points);
}

// The lines being drawn on this screen, by their path on the board: what has been sent of each so far.
const lines = new Map();
let sendTimer = null;

function sendLines() {
  sendTimer = null;
  for (const line of lines.values()) {
    const points = line.points.slice(line.sent, line.sent + POINTS_AT_ONCE);
    if (!points.length) continue;
    line.sent += points.length;
    say(line.entry, { ...line.pen, points });
    if (line.sent < line.points.length && !sendTimer) sendTimer = setTimeout(sendLines, SEND_EVERY);
  }
}

// Called by the pen while a line is drawn: the others in the space see it grow.
listeners.drawing = (path, points) => {
  let line = lines.get(path);
  if (!line) {
    const entry = openEntry();
    if (!entry || entry.mark !== 'live') return;
    const pen = { type: 'pen', id: crypto.randomUUID(), root: splitRoot(state.rootId).id, parent: state.parentId || null };
    pen.color = path.getAttribute('stroke');
    pen.width = Number(path.getAttribute('stroke-width'));
    line = { entry, pen, points, sent: 0 };
    lines.set(path, line);
  }
  if (!sendTimer) sendTimer = setTimeout(sendLines, SEND_EVERY);
};

// The pen takes its line off the board once the real stroke is saved. That is when the others drop theirs.
new MutationObserver((changes) => {
  for (const change of changes) {
    for (const path of change.removedNodes) {
      const line = lines.get(path);
      if (!line) continue;
      lines.delete(path);
      const { id, root, parent } = line.pen;
      say(line.entry, { type: 'pen', id, root, parent, end: true });
    }
  }
}).observe(strokeLayer, { childList: true });

function watch(space) {
  const entry = { space, roots: [], socket: null, mark: 'connecting', people: 0, pause: FIRST_PAUSE, timer: null, heard: 0, met: false, heardRoots: 0 };
  live.set(space.id, entry);
  connect(entry);
  loadRoots(entry);
  return entry;
}

function unwatch(space) {
  const entry = live.get(space.id);
  if (!entry) return;
  live.delete(space.id);
  clearTimeout(entry.timer);
  const socket = entry.socket;
  entry.socket = null;
  socket?.close();
}

// Forgets a space on this device.
function drop(space) {
  const open = openEntry()?.space === space;
  unwatch(space);
  removeSpace(space);
  if (onServer && !spaces.length) {
    location.hash = '#/';
    location.reload();
    return;
  }
  if (open) location.hash = '#/';
  render();
}

function signedOut(space) {
  if (!spaces.includes(space)) return;
  drop(space);
  toast(`You were signed out of "${space.id}". Join it again with its password.`);
}

function deleted(space) {
  if (!spaces.includes(space)) return;
  drop(space);
  toast(`The shared space "${space.id}" was deleted, for everyone.`);
}

// Deleting a whole space asks for its password again, so a device left open cannot be used to do it.
function openDelete(entry) {
  const { space } = entry;
  const dialog = el('dialog', 'share-dialog');
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const form = el('form', 'share-form');
  form.noValidate = true;
  const password = field(form, 'Password of this shared space', 'password', 'password');
  const problem = el('p', 'share-error');
  problem.hidden = true;
  const buttons = el('div', 'share-buttons');
  const no = el('button', '', 'Cancel');
  no.type = 'button';
  no.addEventListener('click', close);
  const ok = el('button', 'primary danger', 'Delete for everyone');
  ok.type = 'submit';
  buttons.append(no, ok);
  form.append(problem, buttons);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    problem.hidden = true;
    ok.disabled = true;
    try {
      await askServer(space.server, `/api/spaces/${space.id}/delete`, { password: password.value }, space.token);
      close();
      deleted(space);
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    }
    ok.disabled = false;
  });
  const lead = 'This removes the shared space and everything in it, for everyone in it. It cannot be undone. Write its password to go on.';
  dialog.append(el('h2', '', `Delete "${space.id}"?`), el('p', '', lead), form);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  password.focus();
}

async function leave(entry) {
  const sure = await ask({
    title: `Leave "${entry.space.id}"?`,
    text: 'The shared space stays as it is for everyone else. You can join again with its ID and password.',
    input: false,
    ok: 'Leave',
    danger: true,
  });
  if (!sure) return;
  // The server forgets the token too. If it cannot be reached, the token is still forgotten here.
  askServer(entry.space.server, '/api/leave', {}, entry.space.token).catch(() => {});
  drop(entry.space);
}

function cleanServer(typed) {
  const address = serverAddress(typed);
  if (!typed.trim()) throw new Error('Write the address of the server.');
  try {
    return new URL(address).origin;
  } catch {
    throw new Error('Write the server address like https://example.com');
  }
}

function field(form, label, name, type = 'text') {
  const line = el('label', 'share-field');
  const input = el('input');
  input.name = name;
  input.type = type;
  if (type !== 'password') input.autocomplete = 'off';
  input.spellcheck = false;
  input.autocapitalize = 'off';
  line.append(el('span', '', label), input);
  form.append(line);
  return input;
}

// The form for joining a space or creating one. done(space) is called once the server has agreed.
function spaceForm(create, done, cancel) {
  const form = el('form', 'share-form');
  form.noValidate = true;
  const where = wifi.on ? form.appendChild(el('div', 'share-where')) : null;
  const server = onServer ? null : field(form, 'Server address', 'server', 'url');
  const id = field(form, 'ID', 'space');
  const password = field(form, 'Password', 'password', 'password');
  const again = create ? field(form, 'Password again', 'again', 'password') : null;
  const invite = create && wantsInvite ? field(form, onServer ? 'Invite code' : 'Invite code, if the server asks for one', 'invite') : null;
  if (server) server.value = localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER;
  if (server) server.placeholder = 'https://';
  // With sharing on this Wi-Fi switched on, the space can be kept on this PC or on the internet.
  const choose = (here) => {
    server.value = here ? wifi.own : localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER;
    for (const button of where.children) button.classList.toggle('on', (button.dataset.where === 'wifi') === here);
    // This PC's own app holds the code for creating a space here and sends it itself.
    if (invite) invite.parentNode.hidden = here;
  };
  for (const [name, label] of where ? [['wifi', 'This Wi-Fi'], ['internet', 'Internet']] : []) {
    const button = el('button', '', label);
    button.type = 'button';
    button.dataset.where = name;
    button.addEventListener('click', () => choose(name === 'wifi'));
    where.append(button);
  }
  if (where) choose(true);
  if (create) id.placeholder = '3 to 32 small letters, digits or hyphens';
  if (create) password.placeholder = 'At least 8 characters';
  const problem = el('p', 'share-error');
  problem.hidden = true;
  const buttons = el('div', 'share-buttons');
  const ok = el('button', 'primary', create ? 'Create' : 'Join');
  ok.type = 'submit';
  if (cancel) {
    const no = el('button', '', 'Cancel');
    no.type = 'button';
    no.addEventListener('click', cancel);
    buttons.append(no);
  }
  buttons.append(ok);
  form.append(problem, buttons);

  async function send() {
    const address = server ? cleanServer(server.value) : '';
    const body = { id: id.value.trim().toLowerCase(), password: password.value, invite: invite ? invite.value.trim() : '' };
    const here = Boolean(wifi.on) && address === wifi.own;
    if (here) body.invite = wifi.invite;
    if (!body.id) throw new Error('Write the ID of the shared space.');
    if (!body.password) throw new Error('Write the password.');
    if (again && again.value !== body.password) throw new Error('The two passwords are not the same.');
    if (server && (await askServer(address, '/api/config')).mode !== 'server') throw new Error('That address is not a Dharana server.');
    const found = await askServer(address, create ? '/api/spaces' : '/api/join', body);
    if (server && !here) localStorage.setItem(SERVER_KEY, address);
    return { server: address, id: found.id, token: found.token };
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    problem.hidden = true;
    ok.disabled = true;
    try {
      done(await send());
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    }
    ok.disabled = false;
  });
  return form;
}

function joined(space, created) {
  const old = spaces.find((other) => other.id === space.id);
  if (old) unwatch(old);
  addSpace(space);
  watch(space);
  render();
  toast(created ? `Created the shared space "${space.id}". Give its ID and password to the people you want in it.` : `Joined "${space.id}".`);
}

function openForm(create) {
  const dialog = el('dialog', 'share-dialog');
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const form = spaceForm(create, (space) => {
    close();
    joined(space, create);
  }, close);
  const lead = create
    ? 'Choose an ID and a password. Anyone who has both can open this shared space and change what is in it.'
    : 'Write the ID and password you were given.';
  dialog.append(el('h2', '', create ? 'Create a shared space' : 'Join a shared space'), el('p', '', lead), form);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  const first = [...form.elements].find((input) => input.tagName === 'INPUT' && !input.value);
  first?.focus();
}

// On the server, with no space joined yet, this screen is all there is.
function showSignIn(create = false) {
  signIn?.remove();
  signIn = el('div');
  signIn.id = 'signin';
  const card = el('div', 'signin-card');
  const form = spaceForm(create, (space) => {
    signIn.remove();
    signIn = null;
    joined(space, create);
  });
  const lead = create
    ? 'Choose an ID and a password. Anyone who has both can open this shared space and change what is in it.'
    : 'Open a shared space with its ID and password.';
  const other = el('button', 'signin-other', create ? 'I already have an ID and password' : 'Create a new shared space');
  other.type = 'button';
  other.addEventListener('click', () => showSignIn(!create));
  card.append(el('h1', '', 'Dharana'), el('p', '', lead), form);
  // A server with no invite code set takes no new spaces, so creating one is not offered there.
  if (canCreate) card.append(other);
  signIn.append(card);
  document.body.append(signIn);
  form.elements.space.focus();
}

// Copies a local node, with everything inside it, into a shared space. Returns how many files were left out.
async function copyBoard(from, to, space, ids) {
  let skipped = 0;
  const board = await api.canvas(from.root, from.parent);
  for (const item of board.items.filter((entry) => entry.kind !== 'edge')) {
    const data = { ...item.data };
    if (data.file) {
      const stored = await copyFile(data, space);
      if (!stored) skipped += 1;
      if (!stored && item.kind === 'image') continue;
      Object.assign(data, stored || { file: null, size: null });
    }
    const id = crypto.randomUUID();
    ids.set(item.id, id);
    const { kind, x, y, w, h } = item;
    await api.createItem({ id, notebook_id: to.root, parent_id: to.parent, kind, x, y, w, h, data });
    if (kind === 'node') skipped += await copyBoard({ root: from.root, parent: item.id }, { root: to.root, parent: id }, space, ids);
  }
  for (const edge of board.items.filter((entry) => entry.kind === 'edge')) {
    const data = { from: ids.get(edge.data.from), to: ids.get(edge.data.to) };
    if (!data.from || !data.to) continue;
    await api.createItem({ id: crypto.randomUUID(), notebook_id: to.root, parent_id: to.parent, kind: 'edge', x: 0, y: 0, data });
  }
  return skipped;
}

async function copyFile(data, space) {
  try {
    const response = await fetch(fileUrl(data));
    if (!response.ok) return null;
    return await api.upload(new File([await response.blob()], data.name || 'file'), space);
  } catch {
    return null;
  }
}

async function copyRoot(root, space) {
  const entry = live.get(space.id);
  toast(`Copying "${root.name}" to ${space.id}. This can take a moment.`);
  try {
    const made = await api.createRoot(crypto.randomUUID(), root.name, space);
    entry.roots.push(made);
    render();
    const skipped = await copyBoard({ root: root.id, parent: null }, { root: made.id, parent: null }, space, new Map());
    const left = skipped ? ` ${skipped} file${skipped > 1 ? 's were' : ' was'} too large for the shared space and left out.` : '';
    toast(`Copied "${root.name}" to ${space.id}.${left}`);
  } catch (error) {
    toast(`The copy stopped part of the way: ${error.message}`);
  }
}

// The extra lines for a local node's menu: one for each joined space it can be copied to.
export function copyEntries(root) {
  return spaces.map((space) => ({ label: `Copy to shared space "${space.id}"`, run: () => copyRoot(root, space) }));
}

events.signedOut = signedOut;
window.addEventListener('hashchange', () => {
  render();
  goToFirst();
  // A node made from the File menu on the server's own page is not in the list yet.
  const entry = openEntry();
  if (entry && !entry.roots.some((root) => root.id === openRoot())) loadRoots(entry);
});
window.addEventListener('online', () => {
  for (const entry of live.values()) if (!entry.socket) connect(entry);
});

// A connection that has gone silent is closed here, because a browser can take minutes to notice.
setInterval(() => {
  for (const entry of live.values()) {
    if (!entry.socket) continue;
    if (Date.now() - entry.heard > QUIET_TOO_LONG) {
      const socket = entry.socket;
      socket.onclose = null;
      socket.close();
      lost(entry, socket, 0);
    } else {
      say(entry, { type: 'ping' });
    }
  }
}, PING_EVERY);

for (const space of spaces) watch(space);
render();
api.wifi().then((found) => {
  wifi = found;
  render();
}).catch(() => {});

config.then((found) => {
  onServer = found.mode === 'server';
  onDevice = found.mode === 'device';
  if (onDevice) {
    document.body.classList.add('device');
    showStatus();
  }
  if (!onServer) return;
  wantsInvite = Boolean(found.invite);
  canCreate = found.create !== false;
  // No local nodes on the server: the Local list, its label and its button are taken out of view.
  document.body.classList.add('hosted');
  const local = document.getElementById('roots');
  for (const part of [local, local?.previousElementSibling, document.getElementById('new-root')]) if (part) part.hidden = true;
  render();
  if (!spaces.length) showSignIn();
  else goToFirst();
});
