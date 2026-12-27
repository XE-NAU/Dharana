// The sums of the drawing page. Nothing here touches the screen, so each part can be tested on its own.

const MIN_SIDE = 16;
const MAX_SIDE = 4000;
export const MAX_LAYERS = 20;
// All layers together may hold this many pixels, so a big picture with many layers cannot use up the memory.
export const MAX_PIXELS = 160_000_000;
const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

// Says what is wrong with a new picture size, or '' when it is fine.
export function sizeProblem(width, height, layers = 1) {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return 'Type the width and height as whole numbers.';
  if (Math.min(width, height) < MIN_SIDE || Math.max(width, height) > MAX_SIDE) {
    return `Width and height must be between ${MIN_SIDE} and ${MAX_SIDE} pixels.`;
  }
  if (width * height * layers > MAX_PIXELS) {
    return `That is too large for a picture with ${layers} layers. Merge some layers or choose a smaller size.`;
  }
  return '';
}

const clampSide = (value) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(value)));

// The picture size after a handle was dragged by (dx, dy) picture pixels. handle is 'right', 'bottom' or 'corner'.
export function draggedSize(width, height, handle, dx, dy) {
  return {
    width: handle === 'bottom' ? width : clampSide(width + dx),
    height: handle === 'right' ? height : clampSide(height + dy),
  };
}

// Keeps the shape of the picture: when one side gets a new value, this gives the other side.
export function matchSide(width, height, side, value) {
  if (side === 'width') return { width: value, height: Math.max(1, Math.round((value * height) / width)) };
  return { width: Math.max(1, Math.round((value * width) / height)), height: value };
}

// Where the old picture goes on a canvas of a new size.
// anchor is [column, row], each 0, 1 or 2: [0, 0] keeps the top left corner in place, [1, 1] the middle.
export function anchorOffset(oldWidth, oldHeight, width, height, anchor) {
  return {
    x: Math.round(((width - oldWidth) * anchor[0]) / 2),
    y: Math.round(((height - oldHeight) * anchor[1]) / 2),
  };
}

// The rectangle between two points in whole pixels, cut off at the edges of the picture.
export function rectBetween(a, b, width, height) {
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x)));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y)));
  const right = Math.min(width, Math.ceil(Math.max(a.x, b.x)));
  const bottom = Math.min(height, Math.ceil(Math.max(a.y, b.y)));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

export function inside(rect, point) {
  return point.x >= rect.x && point.x < rect.x + rect.w && point.y >= rect.y && point.y < rect.y + rect.h;
}

// The part of a rectangle that lies on the picture, or null when none of it does.
export function clip(rect, width, height) {
  const cut = rectBetween({ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }, width, height);
  return cut.w && cut.h ? cut : null;
}

// Compares two pictures of the same size, given as RGBA bytes.
// Returns the smallest rectangle holding every pixel that differs, or null when they are the same.
export function changedBox(before, after, width, height) {
  const old = new Uint32Array(before.buffer, before.byteOffset, width * height);
  const now = new Uint32Array(after.buffer, after.byteOffset, width * height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (old[row + x] === now[row + x]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

// Every whole-pixel spot on the way from one point to another, so a square eraser leaves no gaps.
export function stepsBetween(from, to) {
  const count = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))));
  const spots = [];
  for (let step = 1; step <= count; step += 1) {
    spots.push({
      x: Math.round(from.x + ((to.x - from.x) * step) / count),
      y: Math.round(from.y + ((to.y - from.y) * step) / count),
    });
  }
  return spots;
}

// A copy of a list with one entry moved to another place.
export function moved(list, from, to) {
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}

// A name for a new layer that no other layer has: 'Layer 2', 'Layer 3' and so on.
export function freshName(names) {
  let number = names.length + 1;
  while (names.includes(`Layer ${number}`)) number += 1;
  return `Layer ${number}`;
}

// A name for the copy of a layer: 'Sky copy', then 'Sky copy 2'.
export function copyName(name, names) {
  const stem = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  if (!names.includes(stem)) return stem;
  let number = 2;
  while (names.includes(`${stem} ${number}`)) number += 1;
  return `${stem} ${number}`;
}

// The largest scale, up to full size, at which the whole picture fits in the room there is.
export function fitScale(width, height, roomWidth, roomHeight) {
  return Math.max(0.02, Math.min(1, roomWidth / width, roomHeight / height));
}

// The next zoom step above (direction 1) or below (direction -1) a scale.
export function nextZoom(scale, direction) {
  if (direction > 0) return ZOOMS.find((zoom) => zoom > scale + 0.001) ?? ZOOMS[ZOOMS.length - 1];
  return [...ZOOMS].reverse().find((zoom) => zoom < scale - 0.001) ?? ZOOMS[0];
}
