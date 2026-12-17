// Preloaded (node --import) into the service a question runs against: the
// process believes it is BOT_EVAL_NOW, and time goes on from there. Answers to
// 「今天」 and 「上周」 then never depend on the day the questions are run.
// The seeder moves the same clock through the library's past.
const RealDate = Date;
let offset = 0;
const now = () => RealDate.now() + offset;

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, newTarget) =>
    Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
  apply: () => new RealDate(now()).toString(),
  get: (target, key, receiver) => (key === 'now' ? now : Reflect.get(target, key, receiver)),
});

/** Say what time it is now (epoch milliseconds). */
export function setClock(ms) {
  offset = ms - RealDate.now();
}

const start = process.env.BOT_EVAL_NOW;
if (start !== undefined && start !== '') {
  const ms = RealDate.parse(start);
  if (Number.isNaN(ms)) throw new Error(`BOT_EVAL_NOW is not a time: ${start}`);
  setClock(ms);
}
