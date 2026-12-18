// Exact reduced fractions. No coercion, property access or dynamic dispatch.
function check(ok) {
  if (!ok) throw new Error('Invalid or out-of-bounds expression');
}
function gcd(a, b) {
  return b ? gcd(b, a % b) : a < 0n ? -a : a;
}
function fraction(n, d = 1n) {
  check(d && n.toString().length <= 80 && d.toString().length <= 80);
  const g = gcd(n, d) * (d < 0n ? -1n : 1n);
  return [n / g, d / g];
}
export function evaluate(source, vars = {}) {
  check(typeof source === 'string' && source.length <= 512);
  const tokens = source.match(/\d+|[A-Za-z]\w*|!=|==|<=|>=|\S/g) ?? [];
  check(tokens.length <= 128);
  let pos = 0;
  function take(value) {
    if (tokens[pos] !== value) return false;
    pos++;
    return true;
  }
  function atom() {
    if (take('-')) {
      const [a, b] = atom();
      return [-a, b];
    }
    if (take('(')) {
      const v = sum();
      check(take(')'));
      return v;
    }
    const key = tokens[pos++];
    check(key);
    if (/^\d+$/.test(key)) return fraction(BigInt(key));
    if (take('(')) {
      const left = sum();
      if (key === 'simplify') {
        check(take(')'));
        return left;
      }
      check(['gcd', 'lcm'].includes(key) && take(','));
      const [a, b] = left,
        [c, d] = sum();
      check(take(')') && b === 1n && d === 1n);
      const g = gcd(a, c);
      return fraction(key === 'gcd' ? g : g ? gcd((a * c) / g, 0n) : 0n);
    }
    check(/^[a-z]\w*$/.test(key) && Object.hasOwn(vars, key) && Number.isSafeInteger(vars[key]));
    return fraction(BigInt(vars[key]));
  }
  function product() {
    let value = atom();
    while (['*', '/'].includes(tokens[pos])) {
      const op = tokens[pos++],
        [a, b] = value,
        [c, d] = atom();
      value = op === '*' ? fraction(a * c, b * d) : fraction(a * d, b * c);
    }
    return value;
  }
  function sum() {
    let value = product();
    while (['+', '-'].includes(tokens[pos])) {
      const op = tokens[pos++],
        [a, b] = value,
        [c, d] = product();
      value = fraction(a * d + (op === '+' ? c : -c) * b, b * d);
    }
    return value;
  }
  const [a, b] = sum();
  if (pos === tokens.length) return b === 1n ? String(a) : a + '/' + b;
  const op = tokens[pos++],
    [c, d] = sum(),
    delta = a * d - b * c;
  check(pos === tokens.length && ['<', '>', '<=', '>=', '==', '!='].includes(op));
  return {
    '<': delta < 0,
    '>': delta > 0,
    '<=': delta <= 0,
    '>=': delta >= 0,
    '==': delta === 0n,
    '!=': delta !== 0n,
  }[op];
}

export function values(range) {
  if (Array.isArray(range)) {
    check(range.length && range.length <= 100 && range.every(Number.isSafeInteger));
    return range;
  }
  const match = typeof range === 'string' && range.match(/^(-?\d{1,6})\.\.(-?\d{1,6})$/);
  check(match && +match[2] >= +match[1] && match[2] - match[1] < 100);
  return Array.from({ length: match[2] - match[1] + 1 }, (_, i) => +match[1] + i);
}

export function validateGenerator(generator) {
  let rows = [{}];
  for (const [name, range] of Object.entries(generator.vars)) {
    const choices = values(range);
    check(/^[a-z]\w*$/.test(name) && rows.length * choices.length <= 4096 && name.length <= 32);
    rows = rows.flatMap((row) => choices.map((n) => ({ ...row, [name]: n })));
  }
  let reachable = false;
  for (const row of rows) {
    const conditions = (generator.where ?? []).map((expr) => evaluate(expr, row));
    check(conditions.every((v) => typeof v === 'boolean'));
    if (!conditions.every(Boolean)) continue;
    reachable = true;
    check(typeof evaluate(generator.answer, row) === 'string');
    for (const line of [generator.prompt, ...(generator.steps ?? [])]) {
      const rest = line.replace(/\{([^{}]+)\}/g, (_, expr) => evaluate(expr, row));
      check(!/[{}]/.test(rest));
    }
  }
  check(reachable);
}
