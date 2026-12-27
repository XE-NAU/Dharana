import { api } from './api.js';
import { ask, el, showMenu, toast } from './ui.js';

const WHEEL = 184;
const panels = [];
let library = { saved: [], palettes: [] };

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

function redraw() {
  for (const panel of panels) panel.lists();
}

async function change(request) {
  try {
    library = await request;
    redraw();
  } catch (error) {
    toast(error.message);
  }
}

export async function loadColors() {
  await change(api.colors());
}

// Builds a colour panel inside host: a colour wheel, the saved colours and the named palettes.
// onPick(hex) is called whenever a colour is chosen.
export function createColors(host, onPick) {
  let hsv = { h: 225, s: 0.73, v: 0.86 };
  const wheel = el('canvas', 'wheel');
  wheel.width = WHEEL;
  wheel.height = WHEEL;
  const ctx = wheel.getContext('2d');
  const light = el('input', 'light');
  light.type = 'range';
  light.min = 0;
  light.max = 100;
  light.title = 'Brightness';
  const chip = el('span', 'chip-now');
  const code = el('input');
  code.maxLength = 7;
  code.spellcheck = false;
  const keep = el('button', '', 'Save');
  keep.type = 'button';
  keep.title = 'Add this colour to your saved colours';
  const now = el('div', 'now');
  now.append(chip, code, keep);
  const savedBox = el('div', 'swatches');
  const paletteBox = el('div');
  const more = el('button', 'new-palette', 'New palette');
  more.type = 'button';
  host.replaceChildren(wheel, light, now, el('h3', '', 'Saved colours'), savedBox, el('h3', '', 'Palettes'), paletteBox, more);

  const hex = () => hsvToHex(hsv);

  // The wheel always shows colours at full brightness. The slider under it makes the chosen colour darker.
  function drawWheel() {
    const image = ctx.createImageData(WHEEL, WHEEL);
    const middle = WHEEL / 2;
    for (let y = 0; y < WHEEL; y += 1) {
      for (let x = 0; x < WHEEL; x += 1) {
        const far = Math.hypot(x - middle, y - middle) / middle;
        if (far > 1) continue;
        const angle = (Math.atan2(y - middle, x - middle) * 180) / Math.PI;
        const colour = hsvToHex({ h: (angle + 360) % 360, s: far, v: 1 });
        const at = (y * WHEEL + x) * 4;
        for (let part = 0; part < 3; part += 1) image.data[at + part] = parseInt(colour.slice(1 + part * 2, 3 + part * 2), 16);
        image.data[at + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const angle = (hsv.h * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(middle + Math.cos(angle) * hsv.s * middle, middle + Math.sin(angle) * hsv.s * middle, 6, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#1f2328';
    ctx.stroke();
  }

  function show(tell = true) {
    drawWheel();
    light.value = Math.round(hsv.v * 100);
    chip.style.background = hex();
    if (document.activeElement !== code) code.value = hex();
    if (tell) onPick(hex());
  }

  function choose(colour, tell = true) {
    hsv = hexToHsv(colour);
    show(tell);
  }

  function swatch(colour, title, onRemove) {
    const button = el('button', 'swatch');
    button.type = 'button';
    button.style.background = colour;
    button.title = `${title}. Right-click to remove.`;
    button.addEventListener('click', () => choose(colour));
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onRemove();
    });
    return button;
  }

  function lists() {
    savedBox.replaceChildren();
    for (const saved of library.saved) {
      const from = saved.source ? `${saved.hex}, saved from the ${saved.source}` : saved.hex;
      const button = swatch(saved.hex, from, () => change(api.deleteColor(saved.id)));
      if (saved.source) button.classList.add('from-browser');
      savedBox.append(button);
    }
    if (!library.saved.length) savedBox.append(el('span', 'none', 'Pick a colour and press Save.'));

    paletteBox.replaceChildren();
    for (const palette of library.palettes) {
      const update = (name, colours) => change(api.savePalette(palette.id, name, colours));
      const box = el('div', 'palette');
      const head = el('div', 'palette-head');
      const add = el('button', '', '+');
      add.type = 'button';
      add.title = 'Add the current colour to this palette';
      add.addEventListener('click', () => {
        if (!palette.colors.includes(hex())) update(palette.name, [...palette.colors, hex()]);
      });
      const edit = el('button', '', '\u22ef');
      edit.type = 'button';
      edit.title = 'Rename or delete this palette';
      edit.addEventListener('click', () => {
        const rect = edit.getBoundingClientRect();
        showMenu(rect.left, rect.bottom + 4, [
          {
            label: 'Rename',
            run: async () => {
              const name = await ask({ title: 'Rename palette', value: palette.name, check: (value) => (value ? '' : 'Give it a name.') });
              if (name) update(name, palette.colors);
            },
          },
          { label: 'Delete', danger: true, run: () => change(api.deletePalette(palette.id)) },
        ]);
      });
      head.append(el('span', 'palette-name', palette.name), add, edit);
      const row = el('div', 'swatches');
      for (const colour of palette.colors) {
        row.append(swatch(colour, colour, () => update(palette.name, palette.colors.filter((other) => other !== colour))));
      }
      if (!palette.colors.length) row.append(el('span', 'none', 'Press + to add the current colour.'));
      box.append(head, row);
      paletteBox.append(box);
    }
    if (!library.palettes.length) paletteBox.append(el('span', 'none', 'No palettes yet.'));
  }

  function pickOnWheel(event) {
    const rect = wheel.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    // Coming from black, a colour picked on the wheel would still look black, so it starts at full brightness.
    const v = hsv.v < 0.2 ? 1 : hsv.v;
    hsv = { h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, s: Math.min(1, Math.hypot(x, y)), v };
    show();
  }

  wheel.addEventListener('pointerdown', (event) => {
    wheel.setPointerCapture(event.pointerId);
    pickOnWheel(event);
  });
  wheel.addEventListener('pointermove', (event) => {
    if (event.buttons === 1) pickOnWheel(event);
  });
  light.addEventListener('input', () => {
    hsv.v = Number(light.value) / 100;
    show();
  });
  code.addEventListener('input', () => {
    const typed = code.value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(typed)) choose(typed);
  });
  code.addEventListener('blur', () => {
    code.value = hex();
  });
  keep.addEventListener('click', () => change(api.saveColor(hex())));
  more.addEventListener('click', async () => {
    const name = await ask({ title: 'New palette', placeholder: 'Name', ok: 'Create', check: (value) => (value ? '' : 'Give it a name.') });
    if (name) change(api.savePalette(crypto.randomUUID(), name, []));
  });

  const panel = { lists, setColor: (colour) => choose(colour, false) };
  panels.push(panel);
  show(false);
  lists();
  return panel;
}
