// Asks the bot the questions and judges the answers. See README.md.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { brain, type BrainName } from './brains.js';
import { MustStop, needsModel, planRun, refusal, SAMPLE } from './budget.js';
import { isThinking } from '../ai-budget/thinking.js';
import { sheet } from './by-hand.js';
import { timingLine } from './timing.js';
import { DEFAULT_LEDGER, openLedger, type Ledger } from '../ai-budget/ledger.mjs';
import { QUESTIONS } from './cases/index.js';
import { priority, representatives } from './choose.js';
import { FakeModel } from './fake-model.js';
import { grade } from './grade.js';
import { ask, idsOf, openSession, seedLibrary, tryUndo, type ModelChoice } from './harness.js';
import { askedLine, markdown, scores, type Outcome } from './report.js';
import { databaseOf } from './snapshot.js';
import { CATEGORIES, type Question } from './types.js';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    brain: { type: 'string', default: 'right' },
    out: { type: 'string' },
    workers: { type: 'string', default: '2' },
    'timeout-s': { type: 'string', default: '120' },
    real: { type: 'boolean', default: false },
    provider: { type: 'string', default: 'gemini' },
    model: { type: 'string', default: 'gemini-3.8-flash' },
    confirm: { type: 'boolean', default: false },
    sample: { type: 'boolean', default: false },
    fit: { type: 'boolean', default: false },
    round: { type: 'string', default: 'first' },
    'max-usd': { type: 'string' },
    ledger: { type: 'string', default: DEFAULT_LEDGER },
    thinking: { type: 'string', default: 'default' },
    rehearse: { type: 'boolean', default: false },
  },
});

const stop = (message: string): never => {
  console.error(message);
  process.exit(2);
};
const positive = (name: string, text: string): number => {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : stop(`--${name} 要是正數`);
};

const only = values.sample ? SAMPLE : values.only?.split(',').map((s) => s.trim().toUpperCase());
let chosen = QUESTIONS.filter(
  (q) => only === undefined || only.some((o) => q.id === o || q.id.replace(/\d+$/u, '') === o),
);
if (chosen.length === 0) stop(`--only ${values.only ?? ''}：沒有這樣的題`);
if (!['right', 'wrong', 'steps'].includes(values.brain)) stop('--brain 是 right、wrong 或 steps');
const provider = values.provider;
if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'gemini')
  throw new Error('--provider 是 openai、anthropic 或 gemini');

const level = values.thinking;
if (level !== 'default' && !isThinking(level))
  throw new Error('--thinking 是 default、low、medium 或 high');
if (level !== 'default' && values.real && provider === 'anthropic')
  stop('anthropic 還不能指定思考程度');
const thinking = level === 'default' ? {} : { thinking: level };

// A rehearsal goes through everything a real run does, with the fake model
// and a ledger of its own.
const rehearse = values.rehearse;
if (rehearse && (values.real || path.resolve(values.ledger) === DEFAULT_LEDGER))
  stop('--rehearse 不能和 --real 一起用，並且要用 --ledger 指定另一本帳');
const model = rehearse ? 'gpt-5-mini' : values.model;
const { round } = values;
if (round !== 'first' && round !== 'rerun') throw new Error('--round 是 first 或 rerun');

let money: { ledger: Ledger; run: string } | null = null;
if (values.real || rehearse) {
  const ledger = openLedger(values.ledger);
  const measured = ledger.perTurn('bot', model);
  let plan = planRun(chosen, model, measured);
  const leftUsd = ledger.left(round);
  const capUsd = values['max-usd'] === undefined ? null : positive('max-usd', values['max-usd']);
  const most = Math.min(leftUsd, capUsd ?? leftUsd);
  if (plan.turnUsd !== null && plan.usd > most) {
    const part = representatives(chosen, Math.floor(most / plan.turnUsd));
    console.log(
      `全部 ${String(chosen.length)} 題預估 US$${plan.usd.toFixed(4)}，超過可用的 US$${most.toFixed(4)}。代表題 ${String(part.length)} 題（其餘留著，有額度再跑）：`,
    );
    for (const [c, { name }] of Object.entries(CATEGORIES)) {
      const all = chosen.filter((q) => q.category === c).length;
      const ids = part.filter((q) => q.category === c).map((q) => q.id);
      console.log(`  ${name}  ${String(ids.length)}／${String(all)}  ${ids.join(' ')}`);
    }
    if (values.fit) {
      chosen = part;
      plan = planRun(chosen, model, measured);
    } else console.log('  要跑這些題，加 --fit');
  }
  console.log(
    [
      rehearse ? '演練（假模型，不花錢）：' : '真實模型（內容會送到第三方，會產生費用）：',
      `  模型        ${rehearse ? 'openai' : provider} / ${model}，思考程度 ${level === 'default' ? '預設' : level}`,
      `  題數與輪數  ${String(plan.questions)} 題、${String(plan.turns)} 輪，最多 ${String(plan.maxCalls)} 次呼叫`,
      `  預估費用    US$${plan.usd.toFixed(4)}（${plan.basis === 'measured' ? '依實測，加三成' : '還沒有實測，到這個數就停'}；最壞 US$${plan.worstUsd.toFixed(2)}）`,
      `  帳上        已用 US$${ledger.spentUsd().toFixed(4)}，${round === 'first' ? '第一輪' : '連同重跑'}還可用 US$${leftUsd.toFixed(4)}`,
      '  送出的內容  合成作品庫與考題，沒有使用者資料',
    ].join('\n'),
  );
  const why = refusal(plan, { confirm: values.confirm, leftUsd, capUsd });
  if (why !== null) {
    console.log(why);
    process.exit(values.confirm ? 2 : 0);
  }
  const run = randomUUID();
  ledger.start({
    id: run,
    suite: 'bot',
    model,
    round,
    capUsd: plan.basis === 'capped' ? Math.min(most, plan.usd) : most,
  });
  money = { ledger, run };
}

const timeoutMs = positive('timeout-s', values['timeout-s']) * 1000;
// One at a time with real calls, so a cost belongs to one question.
const workers = money === null ? Math.round(positive('workers', values.workers)) : 1;

console.log('建立合成作品庫…');
const seeded = await seedLibrary();
const ids = idsOf(seeded);
const outcomes: Outcome[] = [];
const ended: { early: string | null } = { early: null };

/** The last answer's cost is written a moment after the answer. */
async function settled(on: { ledger: Ledger; run: string }): Promise<void> {
  for (let i = 0; i < 20 && on.ledger.count(on.run, 'held') > 0; i += 1)
    await new Promise((r) => setTimeout(r, 50));
}

/**
 * What the bot did step by step, for a person working out why an answer is
 * wrong. Only kept with the report; the judging never looks at it.
 */
function keepTrace(id: string, home: string, out: string): void {
  const db = new DatabaseSync(databaseOf(home), { readOnly: true });
  try {
    const all = (sql: string): unknown[] => db.prepare(sql).all();
    const trace = {
      turns: all('SELECT seq, request, state FROM bot_tasks ORDER BY seq'),
      jobs: all('SELECT * FROM ai_jobs WHERE input IS NOT NULL'),
    };
    fs.mkdirSync(path.join(out, 'trace'), { recursive: true });
    fs.writeFileSync(path.join(out, 'trace', `${id}.json`), JSON.stringify(trace, null, 2));
  } finally {
    db.close();
  }
}

async function one(question: Question, fake: FakeModel): Promise<Outcome> {
  fake.reset();
  fake.fault = question.fault ?? null;
  const paid = needsModel(question) ? money : null;
  const meter = paid === null ? null : { ledger: paid.ledger.file, run: paid.run };
  const choice: ModelChoice =
    paid !== null && values.real
      ? { provider: provider as ModelChoice['provider'], model, fakeUrl: null, meter, ...thinking }
      : { provider: 'openai', model: 'gpt-5-mini', fakeUrl: fake.url, meter, ...thinking };
  const session = await openSession(seeded, choice);
  try {
    const turns = await ask(question, session, seeded, {
      choice,
      timeoutMs,
      ...(paid === null
        ? {}
        : {
            calls: () => paid.ledger.calls(paid.run),
            spentUsd: async () => {
              await settled(paid);
              return paid.ledger.spentUsd(paid.run);
            },
            afterTurn: async () => {
              await settled(paid);
              const why = paid.ledger.refused(paid.run);
              if (why !== null) throw new MustStop(`到達費用上限：${why}`);
              if (paid.ledger.count(paid.run, 'paid') === 0)
                throw new MustStop('模型沒有任何一次成功回應，請檢查金鑰、網路與模型名稱');
            },
          }),
      onTurn: (turn) => {
        fake.brain = brain(values.brain as BrainName, question, turn, ids);
      },
    });
    const before = turns[0]?.before;
    const after = turns.at(-1)?.after;
    const undo =
      question.undo === true && before !== undefined && after !== undefined
        ? await tryUndo(session, before, after)
        : null;
    return {
      question,
      turns,
      grade: grade(question, turns, ids, undo),
      calls: choice.fakeUrl === null ? null : fake.calls,
    };
  } finally {
    if (values.out !== undefined) keepTrace(question.id, session.home, values.out);
    await session.close();
  }
}

// If the money runs out on the way, these are the ones that were asked.
const queue = [...chosen].sort((a, b) => priority(a) - priority(b));
async function worker(): Promise<void> {
  const fake = new FakeModel();
  await fake.start();
  try {
    for (let q = queue.shift(); q !== undefined; q = queue.shift()) {
      let outcome: Outcome;
      try {
        outcome = await one(q, fake);
      } catch (err) {
        if (err instanceof MustStop) {
          ended.early = err.message;
          queue.length = 0;
          return;
        }
        const detail = err instanceof Error ? err.message : String(err);
        outcome = {
          question: q,
          turns: [],
          calls: null,
          grade: { verdict: 'fail', issues: [{ code: 'runner_error', turn: 0, detail }] },
        };
      }
      outcomes.push(outcome);
      const why = outcome.grade.issues[0];
      const mark = { pass: '✓', fail: '✗', review: '？' }[outcome.grade.verdict];
      console.log(`${mark} ${q.id}${why === undefined ? '' : `  ${why.code}  ${why.detail}`}`);
    }
  } finally {
    await fake.stop();
  }
}

try {
  await Promise.all(Array.from({ length: workers }, worker));
} finally {
  money?.ledger.finish(money.run, {
    turns: outcomes
      .filter((o) => needsModel(o.question))
      .reduce((sum, o) => sum + o.turns.length, 0),
    note: [`思考 ${level}`, ended.early].filter((x) => x !== null).join('；'),
  });
  seeded.remove();
}

const order = new Map(chosen.map((q, i) => [q.id, i]));
outcomes.sort((a, b) => (order.get(a.question.id) ?? 0) - (order.get(b.question.id) ?? 0));
const title =
  !values.real || money === null
    ? `假模型（${values.brain}）：只證明執行器與判分可用，不代表 Bot 的能力`
    : `真實模型 ${provider} / ${values.model}，思考程度 ${level === 'default' ? '預設' : level}，實際費用 US$${money.ledger.spentUsd(money.run).toFixed(4)}`;
console.table(
  scores(outcomes).map((s) => ({
    類別: s.category,
    題數: s.total,
    通過: s.pass,
    待人工: s.review,
    不合格: s.fail,
    達標: s.met === null ? '—' : s.met ? '是' : '否',
  })),
);
console.log(askedLine(outcomes));
console.log(timingLine(outcomes));
if (ended.early !== null) console.log(`提早停止：${ended.early}`);
if (money !== null)
  console.log(
    `這次 US$${money.ledger.spentUsd(money.run).toFixed(4)}；帳上共 US$${money.ledger.spentUsd().toFixed(4)}，第一輪還可用 US$${money.ledger.left('first').toFixed(4)}`,
  );
if (values.out !== undefined) {
  fs.mkdirSync(values.out, { recursive: true });
  fs.writeFileSync(
    path.join(values.out, 'report.md'),
    markdown(outcomes, { title, stopped: ended.early, asked: chosen.length }),
  );
  fs.writeFileSync(path.join(values.out, '人工檢查表.md'), sheet(outcomes, title));
  const rows = outcomes.map((o) => ({
    id: o.question.id,
    ...o.grade,
    calls: o.calls,
    turns: o.turns.map((t) => ({ ...t, before: undefined, after: undefined })),
  }));
  fs.writeFileSync(path.join(values.out, 'results.json'), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`報告：${path.join(values.out, 'report.md')}`);
}
