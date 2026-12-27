const dialog = document.getElementById('ask');
const form = document.getElementById('ask-form');
const titleBox = document.getElementById('ask-title');
const textBox = document.getElementById('ask-text');
const inputBox = document.getElementById('ask-input');
const errorBox = document.getElementById('ask-error');
const okButton = document.getElementById('ask-ok');
const cancelButton = document.getElementById('ask-cancel');
const menu = document.getElementById('menu');
const toastBox = document.getElementById('toast');

let toastTimer = null;

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function toast(message) {
  toastBox.textContent = message;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastBox.hidden = true;
  }, 4000);
}

export function ask({ title, text = '', input = true, value = '', placeholder = '', ok = 'Save', danger = false, check }) {
  return new Promise((resolve) => {
    titleBox.textContent = title;
    textBox.textContent = text;
    textBox.hidden = !text;
    inputBox.hidden = !input;
    inputBox.value = value;
    inputBox.placeholder = placeholder;
    errorBox.hidden = true;
    okButton.textContent = ok;
    okButton.classList.toggle('danger', danger);

    const finish = (answer) => {
      form.onsubmit = null;
      cancelButton.onclick = null;
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      resolve(answer);
    };

    form.onsubmit = (event) => {
      event.preventDefault();
      const answer = inputBox.value.trim();
      const problem = input && check ? check(answer) : '';
      if (problem) {
        errorBox.textContent = problem;
        errorBox.hidden = false;
        return;
      }
      finish(input ? answer : true);
    };
    cancelButton.onclick = () => finish(null);
    dialog.onclose = () => finish(null);

    dialog.showModal();
    if (input) inputBox.select();
    else okButton.focus();
  });
}

let leaving = null;

export function hideMenu() {
  menu.hidden = true;
  if (leaving) document.removeEventListener('pointermove', leaving);
  leaving = null;
}

// Shows a menu at (x, y). With an anchor, the menu closes by itself once the pointer leaves both of them.
export function showMenu(x, y, entries, anchor) {
  hideMenu();
  menu.replaceChildren();
  for (const entry of entries) {
    const button = el('button', entry.danger ? 'danger' : '', entry.label);
    button.type = 'button';
    button.addEventListener('click', () => {
      hideMenu();
      entry.run();
    });
    menu.append(button);
  }
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  if (!anchor) return;
  const over = (box, event) => {
    const rect = box.getBoundingClientRect();
    const across = event.clientX >= rect.left - 8 && event.clientX <= rect.right + 8;
    return across && event.clientY >= rect.top - 8 && event.clientY <= rect.bottom + 8;
  };
  leaving = (event) => {
    if (!over(anchor, event) && !over(menu, event)) hideMenu();
  };
  document.addEventListener('pointermove', leaving);
}

window.addEventListener(
  'pointerdown',
  (event) => {
    if (!menu.hidden && !menu.contains(event.target)) hideMenu();
  },
  true,
);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hideMenu();
});
window.addEventListener('blur', hideMenu);
window.addEventListener('wheel', hideMenu, { passive: true });
