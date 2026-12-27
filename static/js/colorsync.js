import { api } from './api.js';
import { loadColors, watchColors } from './colors.js';

const EVERY = 3000;
let shown = '';
let checking = false;

watchColors((library) => {
  shown = JSON.stringify(library);
});

// The browser extension adds colours behind the app's back, so the saved colours are read again
// now and then. The screen is redrawn only when something really changed.
async function check() {
  if (checking || document.hidden) return;
  checking = true;
  try {
    const saved = await api.colors();
    if (JSON.stringify(saved) !== shown) await loadColors();
  } catch {
    // The app may be closing. The next check tries again.
  }
  checking = false;
}

window.addEventListener('focus', check);
document.addEventListener('visibilitychange', check);
setInterval(check, EVERY);
