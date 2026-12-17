import { needsModel } from './budget.js';
import { CATEGORIES, type Category, type Question } from './types.js';

/**
 * When every question would cost too much: which to ask first. No question is
 * dropped; the rest wait for money. In turn, each kind gives the question that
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
  const worth = (q: Question): number =>
    features(q).filter((f) => !seen.has(f)).length / q.turns.length;
  for (;;) {
    const room = maxTurns - turns;
    // The kind with the smallest part of its questions asked so far is next.
    const open = [...left].filter(([, list]) => list.some((q) => q.turns.length <= room));
    const next = open.sort((a, b) => share(a[0]) - share(b[0]))[0];
    if (next === undefined) break;
    const [category, list] = next;
    const fits = list.filter((q) => q.turns.length <= room);
    const best = fits.reduce((a, b) => (worth(b) > worth(a) ? b : a));
    chosen.push(best);
    turns += best.turns.length;
    for (const f of features(best)) seen.add(f);
    left.set(
      category,
      list.filter((q) => q !== best),
    );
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
