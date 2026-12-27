const CIRCLE_STEPS = 72;

function measure(points) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let length = 0;
  for (let i = 0; i < points.length; i += 2) {
    left = Math.min(left, points[i]);
    right = Math.max(right, points[i]);
    top = Math.min(top, points[i + 1]);
    bottom = Math.max(bottom, points[i + 1]);
    if (i) length += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  }
  return { left, top, right, bottom, length };
}

const round = (value) => Math.round(value * 10) / 10;

function line(points) {
  let [x1, y1] = points;
  let x2 = points[points.length - 2];
  let y2 = points[points.length - 1];
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  if (dy < dx * 0.07) y1 = y2 = (y1 + y2) / 2;
  if (dx < dy * 0.07) x1 = x2 = (x1 + x2) / 2;
  return { name: 'line', straight: true, points: [x1, y1, x2, y2].map(round) };
}

function ellipse(cx, cy, rx, ry) {
  const points = [];
  for (let step = 0; step <= CIRCLE_STEPS; step += 1) {
    const angle = (step / CIRCLE_STEPS) * Math.PI * 2;
    points.push(round(cx + rx * Math.cos(angle)), round(cy + ry * Math.sin(angle)));
  }
  return points;
}

// Turns a rough hand-drawn stroke into a perfect line, circle, oval or rectangle.
// Returns null when the stroke is none of those, so it stays as drawn.
export function tidy(points) {
  if (points.length < 4) return null;
  const { left, top, right, bottom, length } = measure(points);
  const width = right - left;
  const height = bottom - top;
  if (Math.hypot(width, height) < 14) return null;

  const gap = Math.hypot(points[points.length - 2] - points[0], points[points.length - 1] - points[1]);
  if (gap > length * 0.94) return line(points);
  if (gap > length * 0.2) return null;

  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const rx = width / 2;
  const ry = height / 2;
  if (rx < 7 || ry < 7) return null;

  let roundMiss = 0;
  let boxMiss = 0;
  const count = points.length / 2;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    roundMiss += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
    boxMiss += Math.min(x - left, right - x, y - top, bottom - y) / Math.min(rx, ry);
  }
  roundMiss /= count;
  boxMiss /= count;

  if (roundMiss < 0.11 && roundMiss <= boxMiss) {
    if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) {
      const radius = (rx + ry) / 2;
      return { name: 'circle', straight: false, points: ellipse(cx, cy, radius, radius) };
    }
    return { name: 'oval', straight: false, points: ellipse(cx, cy, rx, ry) };
  }
  if (boxMiss < 0.09) {
    const corners = [left, top, right, top, right, bottom, left, bottom, left, top];
    return { name: 'rectangle', straight: true, points: corners.map(round) };
  }
  return null;
}
