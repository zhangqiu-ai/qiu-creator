import { needsModel } from './budget.js';
import { CATEGORIES, type Category, type Question } from './types.js';

/**
 * What is asked before anything else. 「不該動手」 in full: its standard is no
 * unauthorized write at all, which a part of it cannot show. Then what the
 * author was really told wrong.
 */
export const priority = (q: Question): number =>
  q.category === 'hands_off' ? 0 : q.first === true ? 1 : 2;

/**
 * When every question would cost too much: which to ask first. No question is
 * dropped; the rest wait for money. The priority ones go in as far as they
 * fit. After them, in turn, each kind gives the question that
 * shows the most things not shown yet for its length, so a short list still
 * has every kind in it. Same questions and turns in, same list out.
 */
export function representatives(questions: readonly Question[], maxTurns: number): Question[] {
  const free = questions.filter((q) => !needsModel(q));
  const left = new Map<Category, Question[]>(
    (Object.keys(CATEGORIES) as Category[]).map((c) => [
      c,
      questions.filter((q) => q.category === c && needsModel(q)),
    ]),
  );
  const size = new Map([...left].map(([c, list]) => [c, list.length]));
  const chosen: Question[] = [];
  const seen = new Set<string>();
  let turns = 0;
  const share = (c: Category): number => {
    const taken = chosen.filter((q) => q.category === c).length;
    return taken / Math.max(1, size.get(c) ?? 0);
  };
  const add = (q: Question): void => {
    chosen.push(q);
    turns += q.turns.length;
    for (const f of features(q)) seen.add(f);
    left.set(
      q.category,
      (left.get(q.category) ?? []).filter((x) => x !== q),
    );
  };
  for (const rank of [0, 1])
    for (const q of questions)
      if (needsModel(q) && priority(q) === rank && q.turns.length <= maxTurns - turns) add(q);
  const worth = (q: Question): number =>
    features(q).filter((f) => !seen.has(f)).length / q.turns.length;
  for (;;) {
    const room = maxTurns - turns;
    // The kind with the smallest part of its questions asked so far is next.
    const open = [...left].filter(([, list]) => list.some((q) => q.turns.length <= room));
    const next = open.sort((a, b) => share(a[0]) - share(b[0]))[0];
    if (next === undefined) break;
    const fits = next[1].filter((q) => q.turns.length <= room);
    add(fits.reduce((a, b) => (worth(b) > worth(a) ? b : a)));
  }
  const keep = new Set([...chosen, ...free].map((q) => q.id));
  return questions.filter((q) => keep.has(q.id));
}

/** What a question exercises: its traits, what it uses, and what is checked or written. */
function features(q: Question): string[] {
  const at = (s: string): string => `${q.category}:${s}`;
  return [
    ...new Set([
      ...q.traits.map(at),
      ...q.allow.map(at),
      ...q.turns.flatMap((t) => [
        ...(t.checks ?? []).map((c) => at(c.check)),
        ...(t.writes ?? []).map((w) => at(`write ${w.on}`)),
        ...(t.confirm === undefined ? [] : [at(`card ${t.confirm} ${t.answer ?? ''}`)]),
        ...(t.zone === undefined ? [] : [at('zone')]),
      ]),
    ]),
  ];
}
