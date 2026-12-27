const TOKEN = /\s*(?:(\d+\.?\d*|\.\d+)|"([^"]*)"|(\$?[A-Za-z]{1,2}\$?\d+)|([A-Za-z]+)|([-+*/^(),:]))/y;

class Fail extends Error {}

export function colName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export function cellName(row, col) {
  return colName(col) + (row + 1);
}

export function parseCell(name) {
  const match = /^([A-Z]{1,2})(\d+)$/.exec(name.replace(/\$/g, '').toUpperCase());
  if (!match) return null;
  let col = 0;
  for (const letter of match[1]) col = col * 26 + letter.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, col: col - 1 };
}

function tokens(text) {
  const list = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) {
      if (text.slice(at).trim()) throw new Fail('#ERROR');
      break;
    }
    if (match[1] !== undefined) list.push({ type: 'number', value: Number(match[1]) });
    else if (match[2] !== undefined) list.push({ type: 'text', value: match[2] });
    else if (match[3]) list.push({ type: 'cell', value: match[3].replace(/\$/g, '').toUpperCase() });
    else if (match[4]) list.push({ type: 'name', value: match[4].toUpperCase() });
    else list.push({ type: 'sign', value: match[5] });
  }
  return list;
}

function number(value) {
  if (value === '') return 0;
  if (typeof value === 'number') return value;
  if (value.startsWith('#')) throw new Fail(value);
  throw new Fail('#VALUE');
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

const FUNCTIONS = {
  SUM: sum,
  COUNT: (values) => values.length,
  MIN: (values) => (values.length ? Math.min(...values) : 0),
  MAX: (values) => (values.length ? Math.max(...values) : 0),
  AVERAGE: (values) => {
    if (!values.length) throw new Fail('#DIV/0');
    return sum(values) / values.length;
  },
};

// Works out a formula (without its leading =). get(name) gives the value of another cell.
function evaluate(formula, get) {
  const list = tokens(formula);
  let at = 0;
  const take = (sign) => {
    if (list[at]?.type !== 'sign' || list[at].value !== sign) return false;
    at += 1;
    return true;
  };

  function argument(values) {
    const [first, colon, last] = [list[at], list[at + 1], list[at + 2]];
    if (first?.type !== 'cell' || colon?.value !== ':' || last?.type !== 'cell') {
      values.push(expression());
      return;
    }
    at += 3;
    const from = parseCell(first.value);
    const to = parseCell(last.value);
    for (let row = Math.min(from.row, to.row); row <= Math.max(from.row, to.row); row += 1) {
      for (let col = Math.min(from.col, to.col); col <= Math.max(from.col, to.col); col += 1) {
        values.push(get(cellName(row, col)));
      }
    }
  }

  function primary() {
    const token = list[at];
    at += 1;
    if (!token) throw new Fail('#ERROR');
    if (token.type === 'number' || token.type === 'text') return token.value;
    if (token.type === 'cell') return get(token.value);
    if (token.type === 'name') {
      const run = FUNCTIONS[token.value];
      if (!run || !take('(')) throw new Fail('#NAME');
      const values = [];
      if (!take(')')) {
        do argument(values);
        while (take(','));
        if (!take(')')) throw new Fail('#ERROR');
      }
      for (const value of values) if (typeof value === 'string' && value.startsWith('#')) throw new Fail(value);
      return run(values.filter((value) => typeof value === 'number'));
    }
    if (token.value === '(') {
      const inside = expression();
      if (!take(')')) throw new Fail('#ERROR');
      return inside;
    }
    throw new Fail('#ERROR');
  }

  function signed() {
    if (take('-')) return -number(signed());
    if (take('+')) return number(signed());
    return primary();
  }

  function power() {
    const base = signed();
    return take('^') ? number(base) ** number(power()) : base;
  }

  function product() {
    let value = power();
    for (;;) {
      if (take('*')) {
        value = number(value) * number(power());
      } else if (take('/')) {
        const by = number(power());
        if (by === 0) throw new Fail('#DIV/0');
        value = number(value) / by;
      } else {
        return value;
      }
    }
  }

  function expression() {
    let value = product();
    for (;;) {
      if (take('+')) value = number(value) + number(product());
      else if (take('-')) value = number(value) - number(product());
      else return value;
    }
  }

  const result = expression();
  if (at < list.length) throw new Fail('#ERROR');
  return result;
}

function plain(raw) {
  if (typeof raw === 'number') return raw;
  const text = raw.trim();
  const tidy = text.replace(/,/g, '');
  return text && !Number.isNaN(Number(tidy)) ? Number(tidy) : raw;
}

// Takes what was typed into each cell (a Map of name to text or number) and returns what each cell shows.
export function compute(typed) {
  const shown = new Map();
  const busy = new Set();
  const value = (name) => {
    if (shown.has(name)) return shown.get(name);
    const raw = typed.get(name);
    if (raw === undefined || raw === '') return '';
    let result = plain(raw);
    if (typeof raw === 'string' && raw.startsWith('=')) {
      if (busy.has(name)) return '#CYCLE';
      busy.add(name);
      try {
        result = evaluate(raw.slice(1), value);
      } catch (error) {
        result = error instanceof Fail ? error.message : '#ERROR';
      }
      busy.delete(name);
    }
    shown.set(name, result);
    return result;
  };
  for (const name of typed.keys()) value(name);
  return shown;
}

export function display(value) {
  return typeof value === 'number' ? String(Number(value.toPrecision(12))) : String(value);
}
