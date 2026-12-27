// Runs before the page is drawn, so the window never flashes the wrong theme. themes.js keeps the same key.
// It is a file of its own because the hosted server does not run scripts written inside the page.
document.documentElement.dataset.theme = localStorage.getItem('dharana.theme') || 'friendly';
