// Icons used only on the drawing page, drawn like the ones in icons.js.
const SVG = 'http://www.w3.org/2000/svg';

const EYE = 'M2.5 10c1.8-3.2 4.3-4.8 7.5-4.8s5.7 1.6 7.5 4.8c-1.8 3.2-4.3 4.8-7.5 4.8S4.3 13.2 2.5 10z';
const SHAPES = {
  select: 'M3.5 6.5v-3h3 M9 3.5h2 M13.5 3.5h3v3 M16.5 9v2 M16.5 13.5v3h-3 M11 16.5H9 M6.5 16.5h-3v-3 M3.5 11V9',
  swap: 'M3.5 8.5v-3h9 M10 3l2.5 2.5L10 8 M16.5 11.5v3h-9 M10 12l-2.5 2.5L10 17',
  eye: `${EYE} M10 12.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4z`,
  hidden: `${EYE} M4.5 4l11 12`,
  add: 'M10 4.5v11 M4.5 10h11',
  copy: 'M7.5 7.5h9v9h-9z M12.5 7.5v-4h-9v9h4',
  bin: 'M4 6h12 M8 6V4h4v2 M5.5 6l.7 10.5h7.6L14.5 6 M8.5 9v4.5 M11.5 9v4.5',
  up: 'M10 15.5v-11 M5.5 9L10 4.5 14.5 9',
  down: 'M10 4.5v11 M5.5 11l4.5 4.5 4.5-4.5',
  merge: 'M4 4.5h12 M10 7v6.5 M7 10.5l3 3 3-3 M4 16.5h12',
};

export function paintIcon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', SHAPES[name]);
  svg.append(path);
  return svg;
}
