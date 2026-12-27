// The parts of the extension that need no browser: the list of picked colours and how they reach Dharana.
// A pick is { id, hex, source, time, sent }. The list is kept newest first.

// The ports Dharana tries when it starts, in the same order. Keep KNOWN_PORTS in main.py the same.
export const PORTS = [8765, 8766, 8767, 8768, 8769];
const KEEP = 24;
const WAIT = 3000;

export function cleanHex(value) {
  const hex = String(value).trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

// Dharana shows this name on screen and only takes plain characters, so anything else is dropped.
export function cleanSource(host) {
  const name = String(host || '').toLowerCase().replace(/[^a-z0-9._:[\]-]/g, '').slice(-100);
  return name || 'a local page';
}

export function makePick(hex, host) {
  return { id: crypto.randomUUID(), hex, source: cleanSource(host), time: Date.now(), sent: false };
}

// A colour picked again takes the place of the older pick, so the list never shows it twice.
export function addPick(picks, pick) {
  const all = [pick, ...picks.filter((old) => old.hex !== pick.hex)];
  // Old colours drop off the end of the list, but never one that is still waiting to be sent.
  return all.filter((old, index) => index < KEEP || !old.sent);
}

// The colours not yet sent, oldest first, so they arrive in the order they were picked.
export function waiting(picks) {
  return picks.filter((pick) => !pick.sent).reverse();
}

function markSent(picks, id) {
  return picks.map((pick) => (pick.id === id ? { ...pick, sent: true } : pick));
}

// Another program may be using the port, so only an answer that names Dharana counts.
async function isDharana(request, port) {
  try {
    const answer = await request(`http://127.0.0.1:${port}/api/hello`, { signal: AbortSignal.timeout(WAIT) });
    if (!answer.ok) return false;
    return (await answer.json()).app === 'dharana';
  } catch {
    return false;
  }
}

// Gives the address of the running app, or null when it is closed. request is the browser's fetch.
export async function findDharana(request) {
  for (const port of PORTS) {
    if (await isDharana(request, port)) return `http://127.0.0.1:${port}`;
  }
  return null;
}

async function sendPick(request, address, pick) {
  try {
    const answer = await request(`${address}/api/colors/picked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: pick.id, hex: pick.hex, source: pick.source }),
      signal: AbortSignal.timeout(WAIT),
    });
    return answer.ok;
  } catch {
    return false;
  }
}

// Sends every waiting colour to Dharana if it is open. save(picks) is called after each one,
// so a colour that has arrived is never sent again, even if the browser stops halfway.
export async function sendWaiting(picks, request, save) {
  const address = await findDharana(request);
  if (!address) return { open: false, picks };
  for (const pick of waiting(picks)) {
    if (await sendPick(request, address, pick)) {
      picks = markSent(picks, pick.id);
      await save(picks);
    }
  }
  return { open: true, picks };
}

// What to tell the person who has just picked hex.
export function pickNote(result, hex) {
  const pick = result.picks.find((one) => one.hex === hex);
  if (pick && pick.sent) return `Saved ${hex} in Dharana.`;
  if (!result.open) return `Dharana is closed. ${hex} is kept here and will be sent when you open Dharana.`;
  return `Dharana could not save ${hex} yet. It is kept here and will be tried again.`;
}
