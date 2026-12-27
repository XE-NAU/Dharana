import { fileUrl } from './api.js';
import { pathOf, state } from './canvas.js';

const MARGIN = 40;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const INK = '#1f2328';
const ARROW = '#7a808a';

function loadImage(address) {
  return new Promise((resolve) => {
    const image = new Image();
    // A picture from a shared space comes from the server, and may only be painted when asked for like this.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = address;
  });
}

function wrap(ctx, text, width) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const longer = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(longer).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawArrows(ctx) {
  ctx.strokeStyle = ARROW;
  ctx.fillStyle = ARROW;
  ctx.lineWidth = 2;
  for (const line of document.querySelectorAll('#edges .edge .vis')) {
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
    const angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 12 * Math.cos(angle - 0.4), y2 - 12 * Math.sin(angle - 0.4));
    ctx.lineTo(x2 - 12 * Math.cos(angle + 0.4), y2 - 12 * Math.sin(angle + 0.4));
    ctx.fill();
  }
}

// Paints the open board as one picture: pictures, then cards and text, arrows, and drawings on top.
// Returns null when the board is empty.
export async function boardPicture() {
  const boxes = [];
  for (const item of state.items.values()) {
    if (item.kind === 'edge') continue;
    const card = state.elements.get(item.id);
    const extra = item.kind === 'stroke' ? item.data.width : 0;
    boxes.push({
      item,
      x: item.x - extra,
      y: item.y - extra,
      w: (card ? card.offsetWidth : item.w) + extra * 2,
      h: (card ? card.offsetHeight : item.h) + extra * 2,
    });
  }
  if (!boxes.length) return null;

  const left = Math.min(...boxes.map((box) => box.x)) - MARGIN;
  const top = Math.min(...boxes.map((box) => box.y)) - MARGIN;
  const width = Math.max(...boxes.map((box) => box.x + box.w)) + MARGIN - left;
  const height = Math.max(...boxes.map((box) => box.y + box.h)) + MARGIN - top;
  const scale = Math.min(2, 5000 / Math.max(width, height));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  ctx.textBaseline = 'top';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const { item, x, y, w, h } of boxes) {
    const image = item.kind === 'image' ? await loadImage(fileUrl(item.data)) : null;
    if (image) ctx.drawImage(image, x, y, w, h);
  }
  for (const { item, x, y, w, h } of boxes) {
    if (item.kind === 'image' || item.kind === 'stroke') continue;
    ctx.fillStyle = INK;
    if (item.kind === 'text') {
      const size = item.data.size || 17;
      ctx.fillStyle = item.data.color || INK;
      ctx.font = `${size}px ${FONT}`;
      wrap(ctx, item.data.text, w - 16).forEach((line, row) => ctx.fillText(line, x + 9, y + 5 + size * (0.2 + row * 1.4)));
      continue;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#d9d9d3';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `600 14px ${FONT}`;
    wrap(ctx, item.data.title || '', w - 28).slice(0, 3).forEach((line, row) => ctx.fillText(line, x + 14, y + 14 + row * 20));
  }
  drawArrows(ctx);
  for (const { item } of boxes) {
    if (item.kind !== 'stroke') continue;
    ctx.strokeStyle = item.data.color;
    ctx.lineWidth = item.data.width;
    ctx.stroke(new Path2D(pathOf(item.data)));
  }

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  return { blob, scale };
}
