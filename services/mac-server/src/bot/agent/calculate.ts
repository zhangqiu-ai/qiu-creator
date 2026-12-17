/** Arithmetic for the model, which is not to do it in its head (QC-285). */

const FUNCTIONS: Record<string, (...n: number[]) => number> = {
  sum: (...n) => n.reduce((a, b) => a + b, 0),
  avg: (...n) => n.reduce((a, b) => a + b, 0) / n.length,
  min: (...n) => Math.min(...n),
  max: (...n) => Math.max(...n),
  abs: (n = NaN) => Math.abs(n),
  round: (n = NaN, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits,
  floor: (n = NaN) => Math.floor(n),
  ceil: (n = NaN) => Math.ceil(n),
};

/** The value of an expression of numbers, `+ - * / ^ ( )` and the functions above; null if it is not one. */
export function calculate(expression: string): number | null {
  const tokens = expression.match(/\d+(?:\.\d+)?|[a-z]+|[-+*/^(),]|\S/gu) ?? [];
  let at = 0;
  let depth = 0;
  const bad = (): never => {
    throw new SyntaxError('not an expression');
  };
  const take = (token: string): boolean => {
    if (tokens[at] !== token) return false;
    at += 1;
    return true;
  };
  const atom = (): number => {
    if ((depth += 1) > 200) return bad();
    const token = tokens[at] ?? bad();
    at += 1;
    if (token === '-') return -power();
    if (token === '(') {
      const n = add();
      return take(')') ? n : bad();
    }
    if (/^\d/u.test(token)) return Number(token);
    const run = Object.hasOwn(FUNCTIONS, token) ? FUNCTIONS[token] : undefined;
    if (!run || !take('(')) return bad();
    const args = [add()];
    while (take(',')) args.push(add());
    return take(')') ? run(...args) : bad();
  };
  const power = (): number => {
    const base = atom();
    return take('^') ? base ** power() : base;
  };
  const multiply = (): number => {
    let n = power();
    for (;;) {
      if (take('*')) n *= power();
      else if (take('/')) n /= power();
      else return n;
    }
  };
  const add = (): number => {
    let n = multiply();
    for (;;) {
      if (take('+')) n += multiply();
      else if (take('-')) n -= multiply();
      else return n;
    }
  };
  try {
    const n = add();
    // 0.1 + 0.2 reads 0.3.
    return at === tokens.length && Number.isFinite(n) ? Number(n.toPrecision(12)) : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}
