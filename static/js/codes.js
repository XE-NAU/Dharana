import { hexToHsv } from './harmony.js';

// The ways a colour can be written in the "Edit colour" popup.
export const FORMATS = ['HEX', 'RGB', 'HSL'];

const rgbOf = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const hexOf = (parts) => `#${parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

function hslOf(hex) {
  const parts = rgbOf(hex).map((part) => part / 255);
  const high = Math.max(...parts);
  const low = Math.min(...parts);
  const l = (high + low) / 2;
  const s = high === low ? 0 : (high - low) / (1 - Math.abs(2 * l - 1));
  return { h: hexToHsv(hex).h, s, l };
}

function hslToHex(h, s, l) {
  const reach = s * Math.min(l, 1 - l);
  const part = (n) => {
    const k = (n + h / 30) % 12;
    return (l - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return hexOf([part(0), part(8), part(4)]);
}

// Writes a colour (#rrggbb) the way the chosen format shows it.
export function writeCode(hex, format) {
  if (format === 'RGB') return rgbOf(hex).join(', ');
  if (format === 'HSL') {
    const { h, s, l } = hslOf(hex);
    return `${Math.round(h) % 360}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%`;
  }
  return hex.toUpperCase();
}

// Reads what was typed in the chosen format. Returns #rrggbb, or null when it is not a colour.
export function readCode(text, format) {
  const typed = String(text).trim().toLowerCase();
  if (format === 'HEX') {
    const digits = typed.replace(/^#/, '');
    if (/^[0-9a-f]{6}$/.test(digits)) return `#${digits}`;
    if (/^[0-9a-f]{3}$/.test(digits)) return `#${[...digits].map((digit) => digit + digit).join('')}`;
    return null;
  }
  const numbers = (typed.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (numbers.length !== 3) return null;
  if (format === 'RGB') return numbers.every((part) => part <= 255) ? hexOf(numbers) : null;
  const [h, s, l] = numbers;
  return h <= 360 && s <= 100 && l <= 100 ? hslToHex(h, s / 100, l / 100) : null;
}
