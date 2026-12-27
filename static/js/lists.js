const ITEM = /^(\s*)(\u2022|-|\*|\d+\.)(\s+)(.*)$/;
const STEP = '    ';

const isNumbered = (marker) => /\d/.test(marker);

function block(text, start, end) {
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const found = text.indexOf('\n', last);
  return { from, to: found === -1 ? text.length : found };
}

// Numbers each list 1, 2, 3 again. A deeper indent starts its own count, and a line that is not a list item ends the list.
export function renumber(text) {
  const levels = [];
  const lines = text.split('\n').map((line) => {
    const item = ITEM.exec(line);
    if (!item) {
      levels.length = 0;
      return line;
    }
    const indent = item[1].replace(/\t/g, STEP).length;
    while (levels.length && levels[levels.length - 1].indent > indent) levels.pop();
    let level = levels[levels.length - 1];
    if (!level || level.indent < indent) {
      level = { indent, count: 0 };
      levels.push(level);
    }
    if (!isNumbered(item[2])) {
      level.count = 0;
      return line;
    }
    level.count += 1;
    return `${item[1]}${level.count}.${item[3]}${item[4]}`;
  });
  return lines.join('\n');
}

// Turns the selected lines into a bullet or numbered list, or back into plain lines if they already are one.
export function toggleList(text, start, end, numbered) {
  const { from, to } = block(text, start, end);
  const lines = text.slice(from, to).split('\n');
  const written = lines.filter((line) => line.trim());
  const already = written.length > 0 && written.every((line) => {
    const item = ITEM.exec(line);
    return item && isNumbered(item[2]) === numbered;
  });
  const changed = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    const item = ITEM.exec(line);
    const indent = item ? item[1] : line.match(/^\s*/)[0];
    const words = item ? item[4] : line.slice(indent.length);
    if (already) return indent + words;
    return `${indent}${numbered ? '1.' : '\u2022'} ${words}`;
  });
  const joined = changed.join('\n');
  const result = renumber(text.slice(0, from) + joined + text.slice(to));
  return { text: result, start: from, end: from + result.length - (text.length - (to - from)) };
}

// What Enter does inside a list: a new item, or the end of the list when the item is empty. Null outside a list.
export function continueList(text, at) {
  const { from, to } = block(text, at, at);
  const item = ITEM.exec(text.slice(from, to));
  if (!item || at < from + item[1].length + item[2].length) return null;
  if (!item[4].trim()) {
    return { text: renumber(text.slice(0, from) + text.slice(to)), at: from };
  }
  const marker = isNumbered(item[2]) ? '1.' : item[2];
  const added = `\n${item[1]}${marker} `;
  const result = renumber(text.slice(0, at) + added + text.slice(at).replace(/^[ \t]+/, ''));
  const next = result.indexOf('\n', at) + 1;
  const start = ITEM.exec(result.slice(next, result.indexOf('\n', next) === -1 ? result.length : result.indexOf('\n', next)));
  return { text: result, at: next + start[1].length + start[2].length + start[3].length };
}

// Moves the selected lines one level in (Tab) or out (Shift + Tab).
export function shiftLines(text, start, end, out) {
  const { from, to } = block(text, start, end);
  const lines = text.slice(from, to).split('\n');
  const moved = lines.map((line) => {
    if (!out) return line.trim() || lines.length === 1 ? STEP + line : line;
    return line.replace(/^( {1,4}|\t)/, '');
  });
  const first = moved[0].length - lines[0].length;
  const joined = moved.join('\n');
  const result = renumber(text.slice(0, from) + joined + text.slice(to));
  const grown = result.length - text.length;
  return { text: result, start: Math.max(from, start + first), end: Math.max(from, end + grown) };
}
