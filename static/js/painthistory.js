// The steps of a drawing that can be undone and redone.
// A step is plain data saying what changed, with a rough count of the bytes it holds:
//   patch: { layer, box, before, after }   pixels of one layer inside one rectangle
//   doc: { before, after }                 the whole set of layers, for add, delete, reorder, merge, crop and resize
//   prop: { layer, key, before, after }    a layer's name, opacity or visibility
//   selection: { before, after }           the selected area, always present
// The drawing page knows how to put a step on the screen.

export const MAX_STEPS = 60;
export const MAX_BYTES = 256 * 1024 * 1024;

let done = [];
let undone = [];
const watchers = [];

// Calls back after every new step.
export function watchSteps(callback) {
  watchers.push(callback);
}

function tell() {
  for (const watcher of watchers) watcher();
}

// Old steps are dropped when there are too many or they hold too much memory. The newest always stays.
function trim() {
  let bytes = 0;
  for (const step of done) bytes += step.bytes || 0;
  while (done.length > 1 && (done.length > MAX_STEPS || bytes > MAX_BYTES)) bytes -= done.shift().bytes || 0;
}

export function record(step) {
  done.push(step);
  undone = [];
  trim();
  tell();
}

// A step that only grew, such as one more nudge with an arrow key, is told about without adding a step.
export function grew() {
  tell();
}

export const lastStep = () => done[done.length - 1] || null;
export const canUndo = () => done.length > 0;
export const canRedo = () => undone.length > 0;

// Takes the newest step to undo it, or null when there is none.
export function stepBack() {
  const step = done.pop();
  if (step) undone.push(step);
  return step || null;
}

// Takes the last undone step to redo it, or null when there is none.
export function stepForth() {
  const step = undone.pop();
  if (step) done.push(step);
  return step || null;
}

export function forgetSteps() {
  done = [];
  undone = [];
}
