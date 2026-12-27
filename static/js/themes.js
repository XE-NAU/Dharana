// The looks to choose from in Settings. Each one is a set of CSS variables in style.css.
export const THEMES = [
  { id: 'friendly', name: 'Friendly', about: 'Light, soft and roomy.' },
  { id: 'studio', name: 'Studio', about: 'Dark and compact, like a drawing program.' },
  { id: 'document', name: 'Document', about: 'Calm and plain, text first.' },
];

// The small script at the top of index.html reads the same key before the page is drawn.
const STORE = 'dharana.theme';

export function currentTheme() {
  const saved = localStorage.getItem(STORE);
  return THEMES.some((theme) => theme.id === saved) ? saved : THEMES[0].id;
}

export function setTheme(id) {
  localStorage.setItem(STORE, id);
  document.documentElement.dataset.theme = id;
}
