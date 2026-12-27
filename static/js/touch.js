// Fingers on the board and on a drawing. Two fingers move and zoom it, a double tap is a double-click
// and a long press is a right-click. Nothing here changes anything for a mouse or a pen.
import { applyView, isPage, markAt, remove, state, toWorld, zoomAt } from './canvas.js';
import { cancelDrag } from './input.js';
import { cancelStroke, moveView } from './paint.js';

// How long a finger rests before it counts as a long press, in milliseconds.
const HOLD_MS = 550;
// The longest pause between the two taps of a double tap, in milliseconds.
const DOUBLE_MS = 350;
// How far a resting finger may wander, and how far apart two taps may land, in pixels.
const SLOP = 10;
const NEAR = 30;
// The space kept between a field being typed in and the edge of the board, in pixels.
const EDGE = 12;
// The tips on screen are written for a mouse. These are the same things said for fingers.
const WORDS = [
  // One finger moves the board without being told, and the line has to fit a narrow screen.
  ['Drag empty space to move around \u00b7 ', ''],
  ['Drop in pictures, files or links.', 'Add pictures, files or links from the menu.'],
  ['Drop in pictures.', 'Add pictures from the menu.'],
  ['Double-click', 'Double-tap'],
  ['Right-click', 'Hold on'],
  ['Ctrl + scroll', 'Pinch'],
  ['Click', 'Tap'],
];

const page = document.documentElement;
const viewport = document.getElementById('viewport');
const world = document.getElementById('world');
const stage = document.getElementById('paint-stage');
const notes = [document.getElementById('tip'), document.getElementById('hint')];

// The fingers on the screen now: pointer id -> where it is, where it started, and the area it is in:
// 'board', 'paint' (the picture on the drawing page) or null for anywhere else.
const fingers = new Map();
// Where the fingers were at the last move, while two of them are moving the board or the picture.
let pinch = null;
let holdTimer = null;
let lastTap = null;
// Where the last finger was lifted.
let lifted = null;
// True after a long press, so lifting the finger does not also count as a tap.
let held = false;

const usingTouch = () => page.classList.contains('touch');
const boardOpen = () => Boolean(state.rootId) && !isPage();
const isField = (target) => target.isContentEditable || Boolean(target.closest('input, textarea, select'));
const fingersIn = (area) => [...fingers.values()].filter((finger) => finger.area === area);

// Two fingers move and zoom the board, and the picture on the drawing page.
function areaOf(under) {
  if (boardOpen() && viewport.contains(under)) return 'board';
  if (state.board === 'paint' && stage.contains(under)) return 'paint';
  return null;
}

function reword() {
  for (const note of notes) {
    let text = note.textContent;
    for (const [mouse, finger] of WORDS) text = text.replaceAll(mouse, finger);
    if (text !== note.textContent) note.textContent = text;
  }
}

// The class "touch" on <html> switches on the rules in touch.css.
function setTouch(on) {
  if (on === usingTouch()) return;
  page.classList.toggle('touch', on);
  if (on) reword();
}

// The middle of the fingers in an area, and how far apart the first two are.
function measure(area) {
  const all = fingersIn(area);
  const x = all.reduce((sum, finger) => sum + finger.x, 0) / all.length;
  const y = all.reduce((sum, finger) => sum + finger.y, 0) / all.length;
  const spread = all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0;
  return { area, x, y, spread };
}

function moveBoard(dx, dy, ratio, at) {
  state.view.x += dx;
  state.view.y += dy;
  if (ratio === 1) applyView();
  else zoomAt(state.view.z * ratio, at);
}

function mouseEvent(name, x, y, more) {
  return new MouseEvent(name, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, ...more });
}

// A long press does what a right-click does: a menu, or in Draw it erases the line under the finger.
function longPress(target, x, y) {
  if (!target.isConnected || isField(target)) return;
  held = true;
  const drawing = boardOpen() && state.tool === 'draw' && viewport.contains(target);
  const line = drawing ? markAt(toWorld({ clientX: x, clientY: y })) : null;
  if (line) {
    cancelDrag();
    remove(line);
    return;
  }
  if (target.closest('.item')) cancelDrag();
  target.dispatchEvent(mouseEvent('contextmenu', x, y, { button: 2 }));
}

// The browser hands a touch to the nearest button, field or dot within reach of the finger.
// On the board the middle of the finger decides instead, so a card can be moved from anywhere on it.
function pressUnder(event, under) {
  event.preventDefault();
  event.stopPropagation();
  const { pointerId, pointerType, isPrimary, clientX, clientY } = event;
  const press = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 1 };
  under.dispatchEvent(new PointerEvent('pointerdown', { ...press, pointerId, pointerType, isPrimary, clientX, clientY }));
}

function down(event) {
  if (!event.isTrusted) return;
  const touch = event.pointerType === 'touch';
  setTouch(touch);
  if (!touch) return;
  // The first finger of a new touch: forget anything left over from a touch that never ended.
  if (event.isPrimary) {
    fingers.clear();
    pinch = null;
  }
  clearTimeout(holdTimer);
  held = false;
  const { clientX: x, clientY: y } = event;
  const under = document.elementFromPoint(x, y) || event.target;
  const area = areaOf(under);
  fingers.set(event.pointerId, { x, y, startX: x, startY: y, area });
  if (fingers.size === 1) {
    holdTimer = setTimeout(longPress, HOLD_MS, under, x, y);
    if (area === 'board' && under !== event.target) pressUnder(event, under);
    return;
  }
  if (!area || fingersIn(area).length < 2) return;
  // A second finger in the same area: the two now move and zoom it, and what the first finger began is dropped.
  event.stopPropagation();
  if (!pinch && area === 'board') cancelDrag();
  if (!pinch && area === 'paint') cancelStroke();
  pinch = measure(area);
}

function move(event) {
  // A mouse that moves takes over again, so hovering works at once on a computer with a touch screen.
  if (event.pointerType === 'mouse') setTouch(false);
  const finger = fingers.get(event.pointerId);
  if (!finger) return;
  finger.x = event.clientX;
  finger.y = event.clientY;
  if (Math.hypot(finger.x - finger.startX, finger.y - finger.startY) > SLOP) clearTimeout(holdTimer);
  if (!pinch || finger.area !== pinch.area) return;
  event.stopPropagation();
  const now = measure(pinch.area);
  const ratio = pinch.spread && now.spread ? now.spread / pinch.spread : 1;
  const move = pinch.area === 'board' ? moveBoard : moveView;
  move(now.x - pinch.x, now.y - pinch.y, ratio, { clientX: now.x, clientY: now.y });
  pinch = now;
}

function up(event) {
  const finger = fingers.get(event.pointerId);
  if (!finger) return;
  fingers.delete(event.pointerId);
  clearTimeout(holdTimer);
  lifted = { x: finger.x, y: finger.y };
  if (!pinch || finger.area !== pinch.area) return;
  event.stopPropagation();
  // A finger that stays down keeps moving the board or the picture.
  pinch = fingersIn(pinch.area).length ? measure(pinch.area) : null;
}

function tapped(event) {
  if (event.pointerType !== 'touch') return;
  if (held) {
    held = false;
    event.stopPropagation();
    event.preventDefault();
    return;
  }
  // Where the finger really was: the click itself may have been handed to something nearby.
  const { x, y } = lifted || { x: event.clientX, y: event.clientY };
  const tap = { x, y, time: event.timeStamp, target: document.elementFromPoint(x, y) };
  const near = lastTap && tap.target === lastTap.target && Math.hypot(x - lastTap.x, y - lastTap.y) < NEAR;
  const second = near && tap.time - lastTap.time < DOUBLE_MS;
  lastTap = second ? null : tap;
  if (!second || !tap.target) return;
  // Sent after this tap has finished, the order a mouse gives: click, click, double-click.
  setTimeout(() => tap.target.dispatchEvent(mouseEvent('dblclick', x, y, { detail: 2 })), 0);
}

// The browser's own double-click and long-press differ between phones, so only the ones made above count.
// Its "the mouse came in" is dropped too: a tap would open a hover menu under the finger and then press it.
function ownOnly(event) {
  if (!event.isTrusted || !usingTouch()) return;
  if (event.type === 'contextmenu') {
    if (isField(event.target)) return;
    event.preventDefault();
  }
  event.stopPropagation();
}

// Slides the board so the field being typed in is not under the keyboard or off the edge.
function keepInView() {
  const field = document.activeElement;
  if (!usingTouch() || !field || !world.contains(field)) return;
  const box = field.getBoundingClientRect();
  const area = viewport.getBoundingClientRect();
  const seen = window.visualViewport;
  const bottom = Math.min(area.bottom, seen.offsetTop + seen.height) - EDGE;
  const right = Math.min(area.right, seen.offsetLeft + seen.width) - EDGE;
  let dx = Math.min(0, right - box.right);
  let dy = Math.min(0, bottom - box.bottom);
  if (box.left + dx < area.left + EDGE) dx = area.left + EDGE - box.left;
  if (box.top + dy < area.top + EDGE) dy = area.top + EDGE - box.top;
  if (!dx && !dy) return;
  state.view.x += dx;
  state.view.y += dy;
  applyView();
}

// Listening on the window, before anyone else, lets a two-finger move be kept from the mouse code.
window.addEventListener('pointerdown', down, true);
window.addEventListener('pointermove', move, true);
window.addEventListener('pointerup', up, true);
window.addEventListener('pointercancel', up, true);
window.addEventListener('click', tapped, true);
window.addEventListener('dblclick', ownOnly, true);
window.addEventListener('contextmenu', ownOnly, true);
window.addEventListener('mouseenter', ownOnly, true);
document.addEventListener('focusin', keepInView);
window.visualViewport.addEventListener('resize', keepInView);

const rewordLater = new MutationObserver(() => {
  if (usingTouch()) reword();
});
for (const note of notes) rewordLater.observe(note, { childList: true });

// On a phone the finger is the main pointer, so the touch rules apply from the start.
setTouch(window.matchMedia('(pointer: coarse)').matches);
