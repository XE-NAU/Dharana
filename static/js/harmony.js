export function hexToHsv(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const high = Math.max(r, g, b);
  const spread = high - Math.min(r, g, b);
  let h = 0;
  if (spread) {
    if (high === r) h = ((g - b) / spread) % 6;
    else if (high === g) h = (b - r) / spread + 2;
    else h = (r - g) / spread + 4;
  }
  return { h: (h * 60 + 360) % 360, s: high ? spread / high : 0, v: high };
}

export function hsvToHex({ h, s, v }) {
  const part = (n) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}

export const RULES = [
  ['analogous', 'Analogous'],
  ['monochromatic', 'Monochromatic'],
  ['complementary', 'Complementary'],
  ['split', 'Split complementary'],
  ['triad', 'Triad'],
  ['square', 'Square'],
  ['compound', 'Compound'],
  ['shades', 'Shades'],
  ['custom', 'Custom'],
];

// Where each rule puts its colours around the wheel, in degrees from the base colour.
const TURNS = {
  complementary: [0, 180],
  split: [0, 150, 210],
  triad: [0, 120, 240],
  square: [0, 90, 180, 270],
  compound: [0, 30, 180, 210],
};
// Once a rule has used all its places on the wheel, the next colours reuse them, softer or darker.
const ROUNDS = [[1, 1], [0.55, 0.9], [0.8, 0.6], [0.35, 1], [0.65, 0.45]];
const TONES = [[1, 1], [0.6, 1], [1, 0.65], [0.4, 0.9], [0.8, 0.45], [0.25, 1], [1, 0.3], [0.55, 0.75], [0.9, 0.85], [0.3, 0.55]];

const clamp = (value) => Math.min(1, Math.max(0, value));

// How colour number `index` differs from the base colour: a turn around the wheel, and how much weaker or darker.
function step(rule, index, count) {
  if (rule === 'analogous') {
    const gap = Math.min(30, 150 / count);
    return { turn: Math.ceil(index / 2) * gap * (index % 2 ? 1 : -1), s: 1, v: 1 };
  }
  if (rule === 'monochromatic') return { turn: 0, s: TONES[index % TONES.length][0], v: TONES[index % TONES.length][1] };
  if (rule === 'shades') return { turn: 0, s: 1, v: 1 - (0.75 * index) / Math.max(1, count - 1) };
  const turns = TURNS[rule];
  const [s, v] = ROUNDS[Math.floor(index / turns.length) % ROUNDS.length];
  return { turn: turns[index % turns.length], s, v };
}

// Builds a palette of `count` colours from a base colour and a harmony rule.
export function harmony(base, rule, count) {
  const colours = [];
  for (let index = 0; index < count; index += 1) {
    const { turn, s, v } = step(rule, index, count);
    colours.push({ h: (base.h + turn + 360) % 360, s: clamp(base.s * s), v: clamp(base.v * v) });
  }
  return colours;
}

// Changes one colour of a palette. Under a harmony rule the others follow, so the palette keeps its rule.
export function recolour(colours, index, colour, rule) {
  if (rule === 'custom') return colours.map((old, at) => (at === index ? colour : old));
  const { turn, s, v } = step(rule, index, colours.length);
  const base = { h: (colour.h - turn + 360) % 360, s: clamp(colour.s / (s || 1)), v: clamp(colour.v / (v || 1)) };
  const result = harmony(base, rule, colours.length);
  result[index] = colour;
  return result;
}

// Adds or removes colours. Under a rule the palette is rebuilt from its first colour.
export function resize(colours, count, rule) {
  if (rule !== 'custom') return harmony(colours[0], rule, count);
  const result = colours.slice(0, count);
  while (result.length < count) {
    const last = result[result.length - 1];
    result.push({ h: (last.h + 30) % 360, s: last.s, v: last.v });
  }
  return result;
}

const toHex = (parts) => `#${parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

// Picks the main colours of a picture. pixels is RGBA data. Returns up to `count` colours, most used first.
export function extractPalette(pixels, count) {
  const points = [];
  for (let at = 0; at < pixels.length; at += 4) {
    if (pixels[at + 3] >= 128) points.push([pixels[at], pixels[at + 1], pixels[at + 2]]);
  }
  if (!points.length) return [];

  const groups = [points];
  while (groups.length < count) {
    // Split the group whose colours differ the most, along the channel where they differ the most.
    let pick = null;
    groups.forEach((group, index) => {
      for (let channel = 0; channel < 3; channel += 1) {
        let low = 255;
        let high = 0;
        for (const point of group) {
          low = Math.min(low, point[channel]);
          high = Math.max(high, point[channel]);
        }
        if (high - low > 12 && (!pick || high - low > pick.range)) pick = { index, channel, range: high - low };
      }
    });
    if (!pick) break;
    const group = groups[pick.index];
    const middle = group.reduce((total, point) => total + point[pick.channel], 0) / group.length;
    const lower = group.filter((point) => point[pick.channel] < middle);
    const upper = group.filter((point) => point[pick.channel] >= middle);
    if (!lower.length || !upper.length) break;
    groups.splice(pick.index, 1, lower, upper);
  }

  return groups
    .sort((a, b) => b.length - a.length)
    .map((group) => toHex([0, 1, 2].map((channel) => group.reduce((total, point) => total + point[channel], 0) / group.length)));
}
