const SVG = 'http://www.w3.org/2000/svg';

const PAGE = 'M5.5 2.5h6l3 3v12h-9z M11.5 2.5v3h3';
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
};

// Which icon a bullet or card gets: the page it opens, or the kind of file it holds.
export function iconFor(type, name = '') {
  if (type === 'text') return 'txt';
  if (type === 'sheet') return 'sheet';
  if (type === 'paint') return 'paint';
  if (type === 'board' || type === 'draw') return 'board';
  if (type === 'file') return name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'file';
  return null;
}

export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', SHAPES[name] || SHAPES.file);
  svg.append(path);
  return svg;
}
