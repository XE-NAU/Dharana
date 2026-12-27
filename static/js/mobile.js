// What a narrow screen needs besides its style sheet (mobile.css): the drawer that holds the node list,
// the details of what is selected as a sheet above the tools, the two panels of the drawing page,
// and the colour of the phone's own bars. On a wide screen the classes set here change nothing.
import { state } from './canvas.js';
import { closePicker } from './picker.js';
import { hideMenu } from './ui.js';

const body = document.body;
const sidebar = document.getElementById('sidebar');
const drawerButton = document.getElementById('open-drawer');
const details = document.getElementById('details');
const detailsButton = document.getElementById('details-open');
const detailsTitle = document.getElementById('details-title');
const props = document.getElementById('props');
const paint = document.getElementById('paint');
const panelButtons = document.querySelectorAll('#paint-panels button');
const menu = document.getElementById('menu');
const barColour = document.querySelector('meta[name="theme-color"]');

// The selected item the details sheet was last shown for, so a new selection starts with a fresh sheet.
let shownFor = null;

function setDrawer(open) {
  body.classList.toggle('drawer', open);
  drawerButton.setAttribute('aria-expanded', String(open));
}

drawerButton.addEventListener('click', () => setDrawer(!body.classList.contains('drawer')));
document.getElementById('scrim').addEventListener('click', () => setDrawer(false));
// Choosing a node or a page closes the drawer, also when it is the one already open.
sidebar.addEventListener('click', (event) => {
  if (event.target.closest('a')) setDrawer(false);
});
window.addEventListener('hashchange', () => setDrawer(false));

function setDetails(open) {
  details.classList.toggle('open', open);
  detailsButton.setAttribute('aria-expanded', String(open));
}

// props.js fills the Properties box whenever the selection changes. The sheet shows its first two lines as a title.
function showDetails() {
  const kind = props.querySelector('.kind');
  if (state.selected !== shownFor) {
    shownFor = state.selected;
    details.classList.remove('closed');
    setDetails(false);
  }
  details.classList.toggle('has', Boolean(kind));
  if (!kind) return;
  const name = props.querySelector('.name');
  detailsTitle.textContent = name ? `${kind.textContent}: ${name.textContent}` : kind.textContent;
}

detailsButton.addEventListener('click', () => setDetails(!details.classList.contains('open')));
document.getElementById('details-close').addEventListener('click', () => details.classList.add('closed'));
new MutationObserver(showDetails).observe(props, { childList: true });
showDetails();

// On the drawing page the colour wheel and the layers open one at a time. name is 'colours', 'layers' or ''.
function showPanel(name) {
  if (name) paint.dataset.panel = name;
  else delete paint.dataset.panel;
  for (const button of panelButtons) button.setAttribute('aria-pressed', String(button.dataset.panel === name));
}

for (const button of panelButtons) {
  button.addEventListener('click', () => showPanel(paint.dataset.panel === button.dataset.panel ? '' : button.dataset.panel));
}

// A phone's browser, and the Android app, colour their own bars like the bar at the top of the page.
function showBarColour() {
  const colour = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
  barColour.content = colour;
  window.DharanaApp?.setBarColour(colour);
}

new MutationObserver(showBarColour).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
showBarColour();

// The Android app asks this when Back is pressed. It closes the topmost thing that is open on the page
// and answers true, or answers false when nothing was open, and then Back goes back a page.
window.dharanaBack = () => {
  const dialog = [...document.querySelectorAll('dialog[open]')].pop();
  if (document.querySelector('.picker')) closePicker();
  else if (!menu.hidden) hideMenu();
  else if (dialog) dialog.close();
  else if (body.classList.contains('drawer')) setDrawer(false);
  else if (details.classList.contains('open')) setDetails(false);
  else if (paint.dataset.panel && !paint.hidden) showPanel('');
  else return false;
  return true;
};
