import { api, fileUrl, hosted } from './api.js';
import { toast } from './ui.js';

const section = document.getElementById('reader');
const note = document.getElementById('reader-note');
const name = document.getElementById('reader-name');

// The PDF that is open: { id, address, frame }.
let shown = null;

function say(words) {
  note.textContent = words;
  note.hidden = false;
}

// Shows a PDF with the viewer that is part of the browser inside the app, so no other program is needed.
export async function open(id, node) {
  close();
  const mine = { id, address: '', frame: null };
  shown = mine;
  name.textContent = node.name || node.title || '';
  // A phone has no PDF viewer of its own, and a page served by a shared server may not show one in a frame.
  if (!navigator.pdfViewerEnabled || (await hosted)) {
    if (shown === mine) say('This PDF cannot be shown here. Use the button above to get the file.');
    return;
  }
  try {
    const file = await api.fileBlob(fileUrl(node));
    if (shown !== mine) return;
    // The file is given to the frame as a PDF whatever it claims to be, so nothing else can run in it.
    mine.address = URL.createObjectURL(new Blob([file], { type: 'application/pdf' }));
    // Each PDF gets a frame of its own. Loading a second file into a used frame would add a step to Back.
    mine.frame = document.createElement('iframe');
    mine.frame.id = 'reader-frame';
    mine.frame.setAttribute('aria-label', 'PDF');
    mine.frame.src = mine.address;
    section.append(mine.frame);
  } catch {
    if (shown === mine) say('This PDF could not be opened. The file may be missing.');
  }
}

export function close() {
  shown?.frame?.remove();
  if (shown?.address) URL.revokeObjectURL(shown.address);
  shown = null;
  note.hidden = true;
}

document.getElementById('reader-outside').addEventListener('click', () => {
  if (shown) api.openFile(shown.id, 'default').catch((error) => toast(error.message));
});
