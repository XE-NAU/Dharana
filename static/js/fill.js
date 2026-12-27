// True when one of the four pixels beside this one has been filled.
function touchesFilled(filled, width, index) {
  const x = index % width;
  const left = x > 0 && filled[index - 1];
  const right = x < width - 1 && filled[index + 1];
  return Boolean(left || right || filled[index - width] || filled[index + width]);
}

// The soft edge of a stroke is partly see-through. After an empty part of a layer was filled,
// the colour is put beneath that edge too, two pixels deep. Without this the layer below
// would show through as a thin line between the stroke and the fill.
function fillUnderEdges(pixels, width, filled, color) {
  for (let round = 0; round < 2; round += 1) {
    const edge = [];
    for (let index = 0; index < filled.length; index += 1) {
      const alpha = pixels[index * 4 + 3];
      if (!filled[index] && alpha > 0 && alpha < 255 && touchesFilled(filled, width, index)) edge.push(index);
    }
    for (const index of edge) {
      const at = index * 4;
      const cover = pixels[at + 3] / 255;
      for (let part = 0; part < 3; part += 1) {
        pixels[at + part] = Math.round(pixels[at + part] * cover + color[part] * (1 - cover));
      }
      pixels[at + 3] = 255;
      filled[index] = 1;
    }
  }
}

// Fills the area of one colour around (x, y), like a paint bucket.
// pixels is RGBA data, color is [r, g, b, a]. Returns false when there was nothing to fill.
export function floodFill(pixels, width, height, x, y, color, tolerance = 28) {
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const start = (y * width + x) * 4;
  const target = [pixels[start], pixels[start + 1], pixels[start + 2], pixels[start + 3]];
  if (target.every((part, index) => part === color[index])) return false;

  const seen = new Uint8Array(width * height);
  const matches = (index) => {
    if (seen[index]) return false;
    const at = index * 4;
    for (let part = 0; part < 4; part += 1) {
      if (Math.abs(pixels[at + part] - target[part]) > tolerance) return false;
    }
    return true;
  };
  const paint = (index) => {
    seen[index] = 1;
    pixels.set(color, index * 4);
  };

  const waiting = [[x, y]];
  while (waiting.length) {
    const [fromX, row] = waiting.pop();
    if (!matches(row * width + fromX)) continue;
    let left = fromX;
    while (left >= 0 && matches(row * width + left)) left -= 1;
    left += 1;
    let above = false;
    let below = false;
    for (let col = left; col < width && matches(row * width + col); col += 1) {
      paint(row * width + col);
      const up = row > 0 && matches((row - 1) * width + col);
      if (up && !above) waiting.push([col, row - 1]);
      above = up;
      const down = row < height - 1 && matches((row + 1) * width + col);
      if (down && !below) waiting.push([col, row + 1]);
      below = down;
    }
  }
  if (target[3] <= tolerance && color[3] === 255) fillUnderEdges(pixels, width, seen, color);
  return true;
}
