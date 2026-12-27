const SVG = 'http://www.w3.org/2000/svg';

// Every icon is one path on a 20 by 20 grid, drawn with the same round stroke (see .icon in style.css).
const PAGE = 'M5.5 2.5h6l3 3v12h-9z M11.5 2.5v3h3';
const RING = 'M10 3.5a6.5 6.5 0 100 13a6.5 6.5 0 100-13z';
const FRAME = 'M4.5 4.5h11a1 1 0 011 1v9a1 1 0 01-1 1h-11a1 1 0 01-1-1v-9a1 1 0 011-1z';
const SHAPES = {
  txt: `${PAGE} M8 10h4 M8 13h4`,
  sheet: 'M3 4.5h14v11H3z M3 8.2h14 M3 11.8h14 M7.7 4.5v11 M12.3 4.5v11',
  paint: 'M3.5 16.5c.4-2.4 1.6-3.2 3-3.2l7.6-8.6 1.7 1.7-8.6 7.6c0 1.4-.8 2.6-3.7 2.5z',
  board: 'M3 4h14v9.5H3z M7.5 17l2.5-3.5 2.5 3.5',
  pdf: `${PAGE} M7.8 14.2v-3h1.1a1 1 0 010 2H7.8 M11.2 14.2v-3h.6a1.5 1.5 0 010 3z`,
  file: PAGE,
  brush: 'M3.5 16.5c.4-2.4 1.6-3.2 3-3.2l7.6-8.6 1.7 1.7-8.6 7.6c0 1.4-.8 2.6-3.7 2.5z',
  eraser: 'M9 16h7 M4.6 12.4l6.8-6.8 3.8 3.8L9 15.6H6.8z',
  fill: 'M9 3.5l6.2 6.2-5 5a1.5 1.5 0 01-2.1 0L4 10.6z M4.5 10.2h10 M16 13c.9 1.2 1.3 1.9 1.3 2.5a1.3 1.3 0 01-2.6 0c0-.6.4-1.3 1.3-2.5z',
  line: 'M4 16L16 4',
  box: 'M3.5 5h13v10h-13z',
  oval: 'M3.5 10a6.5 5.5 0 1013 0a6.5 5.5 0 10-13 0z',
  picker: 'M12.5 4.5l3 3 M11 6l3 3-6.5 6.5-3.5.5.5-3.5z M13.5 3.5a1.5 1.5 0 013 3',
  select: 'M5 3l10.5 6.2-4.6 1.2L9.2 15z',
  node: `${FRAME} M6.5 8.2h7 M6.5 11.6h4.5`,
  'add-node': `${FRAME} M10 7.5v5 M7.5 10h5`,
  text: 'M5 5h10 M10 5v10 M8 15h4',
  draw: 'M4 16l1-4 8.5-8.5 3 3L8 15z M12 5l3 3',
  connect: 'M3 14a2 2 0 104 0a2 2 0 10-4 0z M13 6a2 2 0 104 0a2 2 0 10-4 0z M6.6 12.7l6.8-5.4',
  plus: 'M10 4.5v11 M4.5 10h11',
  minus: 'M4.5 10h11',
  close: 'M5.5 5.5l9 9 M14.5 5.5l-9 9',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  'chevron-left': 'M12.5 4.5L7 10l5.5 5.5',
  'chevron-right': 'M7.5 4.5L13 10l-5.5 5.5',
  'chevron-down': 'M4.5 7.5L10 13l5.5-5.5',
  'chevron-up': 'M4.5 12.5L10 7l5.5 5.5',
  menu: 'M4 6h12 M4 10h12 M4 14h12',
  layers: 'M10 3.5l7 3.5-7 3.5-7-3.5z M3 10.5l7 3.5 7-3.5 M3 14l7 3.5 7-3.5',
  more: 'M4.2 10a.8.8 0 101.6 0a.8.8 0 10-1.6 0z M9.2 10a.8.8 0 101.6 0a.8.8 0 10-1.6 0z M14.2 10a.8.8 0 101.6 0a.8.8 0 10-1.6 0z',
  gear: 'M8.6 4.6l.2-1.9h2.4l.2 1.9 1.4.6L14.3 4 16 5.7l-1.2 1.5.6 1.4 1.9.2v2.4l-1.9.2-.6 1.4 1.2 1.5-1.7 1.7-1.5-1.2-1.4.6-.2 1.9H8.8l-.2-1.9-1.4-.6L5.7 16 4 14.3l1.2-1.5-.6-1.4-1.9-.2V8.8l1.9-.2.6-1.4L4 5.7 5.7 4l1.5 1.2z M10 7.4a2.6 2.6 0 100 5.2a2.6 2.6 0 100-5.2z',
  home: 'M3.5 9.5L10 4l6.5 5.5 M5.5 8.5V16h9V8.5',
  grid: 'M4 4h5v5H4z M11 4h5v5h-5z M4 11h5v5H4z M11 11h5v5h-5z',
  palette: 'M10 3.5a6.5 6.5 0 100 13c1 0 1.6-.7 1.6-1.5 0-.9-.6-1.2-.6-2 0-.8.7-1.4 1.5-1.4H14a2.5 2.5 0 002.5-2.5C16.5 6 13.6 3.5 10 3.5z M6.7 10.2h.01 M7.9 7h.01 M11.4 6.3h.01',
  trash: 'M4.5 6h11 M8 6V4.5h4V6 M6 6l.6 9.5h6.8L14 6 M8.5 9v4 M11.5 9v4',
  pencil: 'M4 16l.8-3.4 8.8-8.8 2.6 2.6-8.8 8.8z M12 5.4l2.6 2.6',
  copy: 'M8.5 7.5h6a1 1 0 011 1v6a1 1 0 01-1 1h-6a1 1 0 01-1-1v-6a1 1 0 011-1z M12.5 4.5h-7a1 1 0 00-1 1v7',
  link: 'M8.5 11.5a3 3 0 004.2 0l2.3-2.3a3 3 0 00-4.2-4.2l-.9.9 M11.5 8.5a3 3 0 00-4.2 0L5 10.8A3 3 0 009.2 15l.9-.9',
  external: 'M11 4.5h4.5V9 M15.5 4.5L9 11 M13.5 11.5v3a1 1 0 01-1 1h-7a1 1 0 01-1-1v-7a1 1 0 011-1h3',
  open: 'M4.5 10h10 M10.5 6l4 4-4 4',
  upload: 'M10 13V4.5 M6.5 8L10 4.5 13.5 8 M4.5 13v1.5a1 1 0 001 1h9a1 1 0 001-1V13',
  folder: 'M3.5 6a1 1 0 011-1h3.2l1.6 1.8h6.2a1 1 0 011 1v6.7a1 1 0 01-1 1h-11a1 1 0 01-1-1z',
  undo: 'M7.5 4.5L4 8l3.5 3.5 M4 8h7.5a4 4 0 010 8H9',
  redo: 'M12.5 4.5L16 8l-3.5 3.5 M16 8H8.5a4 4 0 000 8H11',
  'zoom-in': 'M9 3.5a5.5 5.5 0 100 11a5.5 5.5 0 100-11z M13 13l3.5 3.5 M9 6.8v4.4 M6.8 9h4.4',
  'zoom-out': 'M9 3.5a5.5 5.5 0 100 11a5.5 5.5 0 100-11z M13 13l3.5 3.5 M6.8 9h4.4',
  fit: 'M4 7.5V4h3.5 M12.5 4H16v3.5 M16 12.5V16h-3.5 M7.5 16H4v-3.5',
  actual: 'M5.5 7.5l2-1.5v8 M12.5 7.5l2-1.5v8 M10.5 8.5h.01 M10.5 12h.01',
  image: `${FRAME} M3.8 13.5l3.4-3.4 3 3 2.4-2.4 3.6 3.6 M12.6 7.8h.01`,
  video: `${FRAME} M8.5 7.5v5l4-2.5z`,
  globe: `${RING} M3.5 10h13 M10 3.5c1.9 1.8 2.8 4 2.8 6.5s-.9 4.7-2.8 6.5c-1.9-1.8-2.8-4-2.8-6.5s.9-4.7 2.8-6.5z`,
  keyboard: 'M3.5 5.5h13a1 1 0 011 1v7a1 1 0 01-1 1h-13a1 1 0 01-1-1v-7a1 1 0 011-1z M5.5 8.7h.01 M8.5 8.7h.01 M11.5 8.7h.01 M14.5 8.7h.01 M6.5 11.7h7',
  bullets: 'M4 6h.01 M4 10h.01 M4 14h.01 M7.5 6H16 M7.5 10H16 M7.5 14H16',
  numbers: 'M3.4 5.3l1.1-.8v3.3 M3.3 12.4c.3-.8 1.8-.8 1.8.1 0 .8-1.8 1.3-1.8 2.3h1.9 M8 6h8 M8 10h8 M8 14h8',
  done: `${RING} M7 10.2l2.2 2.2 3.8-4.4`,
  clock: `${RING} M10 6.5V10l2.5 1.5`,
  reset: 'M4 4.5V8h3.5 M4.4 8a6 6 0 11-.4 2.6',
};

// Which icon a bullet or card gets: the page it opens, or the kind of file it holds.
export function iconFor(type, name = '') {
  if (type === 'text') return 'txt';
  if (type === 'sheet') return 'sheet';
  if (type === 'paint') return 'paint';
  if (type === 'pdf') return 'pdf';
  if (type === 'board' || type === 'draw') return 'board';
  if (type === 'file') return name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'file';
  return null;
}

export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', SHAPES[name] || SHAPES.file);
  svg.append(path);
  return svg;
}
