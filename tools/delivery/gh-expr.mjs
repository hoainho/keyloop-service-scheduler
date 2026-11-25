// Minimal evaluator for the GitHub Actions expression subset used by workflow `if:` guards,
// following the documented semantics (docs.github.com "Evaluate expressions in workflows"):
//  - missing context properties evaluate to null
//  - `==` coerces operands of different types to numbers (null -> 0, false -> 0, true -> 1,
//    string -> number, NaN never equal), so `null == false` is TRUE: a loose guard is unsafe
//  - strings compare case-insensitively
//  - toJSON(v) serializes (false -> "false", null -> "null", "false" -> "\"false\"")
//  - `&&` / `||` return operand values; falsy = false, 0, -0, "", null
const isDigit = (c) => c >= '0' && c <= '9';
const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdPart = (c) => isIdStart(c) || isDigit(c) || c === '.' || c === '-';

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src.charAt(i);
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i += 1;
    } else if (c === "'") {
      let value = '';
      i += 1;
      for (;;) {
        if (i >= src.length) throw new Error('unterminated string literal');
        if (src.charAt(i) === "'") {
          if (src.charAt(i + 1) === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += src.charAt(i);
        i += 1;
      }
      tokens.push({ t: 'str', v: value });
    } else if (isDigit(c)) {
      let j = i;
      while (j < src.length && (isDigit(src.charAt(j)) || src.charAt(j) === '.')) j += 1;
      tokens.push({ t: 'num', v: Number(src.slice(i, j)) });
      i = j;
    } else if (isIdStart(c)) {
      let j = i;
      while (j < src.length && isIdPart(src.charAt(j))) j += 1;
      tokens.push({ t: 'id', v: src.slice(i, j) });
      i = j;
    } else {
      const two = src.slice(i, i + 2);
      if (['==', '!=', '&&', '||'].includes(two)) {
        tokens.push({ t: 'op', v: two });
        i += 2;
      } else if ('!(),'.includes(c)) {
        tokens.push({ t: 'op', v: c });
        i += 1;
      } else {
        throw new Error(`unsupported expression syntax at ${JSON.stringify(src.slice(i))}`);
      }
    }
  }
  return tokens;
}

const truthy = (v) => !(v === false || v === 0 || v === '' || v === null || Number.isNaN(v));

function toNumber(v) {
  if (v === null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return v.trim() === '' ? 0 : Number(v);
  return Number.NaN; // objects/arrays
}

export function looseEquals(a, b) {
  if (a !== null && b !== null && typeof a === typeof b && typeof a !== 'object') {
    return typeof a === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
  if (a === null && b === null) return true;
  const x = toNumber(a);
  const y = toNumber(b);
  return !Number.isNaN(x) && !Number.isNaN(y) && x === y;
}

export function evaluate(expression, context) {
  let src = expression.trim();
  const wrapped = /^\$\{\{([\s\S]*)\}\}$/.exec(src);
  if (wrapped) src = (wrapped[1] ?? '').trim();
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens.at(pos);
  const take = () => tokens.at(pos++);
  const isOp = (v) => peek()?.t === 'op' && peek()?.v === v;

  function lookup(path) {
    let cur = context;
    for (const part of path.split('.')) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return null;
      const entry = Object.entries(cur).find(([key]) => key === part);
      if (entry === undefined) return null;
      cur = entry[1];
    }
    return cur === undefined ? null : cur;
  }

  function primary() {
    const tok = take();
    if (!tok) throw new Error('unexpected end of expression');
    if (tok.t === 'str' || tok.t === 'num') return tok.v;
    if (tok.t === 'op' && tok.v === '(') {
      const v = or();
      if (!isOp(')')) throw new Error('missing )');
      take();
      return v;
    }
    if (tok.t === 'op' && tok.v === '!') return !truthy(primary());
    if (tok.t === 'id') {
      if (tok.v === 'true') return true;
      if (tok.v === 'false') return false;
      if (tok.v === 'null') return null;
      if (isOp('(')) {
        take();
        const arg = or();
        if (!isOp(')')) throw new Error('missing ) after function argument');
        take();
        if (tok.v === 'toJSON') return JSON.stringify(arg === undefined ? null : arg);
        throw new Error(`unsupported function ${tok.v}`);
      }
      return lookup(tok.v);
    }
    throw new Error(`unexpected token ${JSON.stringify(tok.v)}`);
  }
  function equality() {
    let left = primary();
    while (isOp('==') || isOp('!=')) {
      const op = take().v;
      const right = primary();
      const eq = looseEquals(left, right);
      left = op === '==' ? eq : !eq;
    }
    return left;
  }
  function and() {
    let left = equality();
    while (isOp('&&')) {
      take();
      const right = equality();
      left = truthy(left) ? right : left;
    }
    return left;
  }
  function or() {
    let left = and();
    while (isOp('||')) {
      take();
      const right = and();
      left = truthy(left) ? left : right;
    }
    return left;
  }
  const value = or();
  if (pos !== tokens.length) throw new Error('trailing tokens in expression');
  return value;
}

/** Job runs when its `if` evaluates truthy. */
export function jobRuns(ifExpression, context) {
  if (ifExpression === undefined) return true;
  if (typeof ifExpression === 'boolean') return ifExpression;
  try {
    return truthy(evaluate(String(ifExpression), context));
  } catch {
    return false; // unparseable guard fails closed
  }
}
