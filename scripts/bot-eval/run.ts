// Asks the bot the questions and judges the answers. See README.md.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { brain, type BrainName } from './brains.js';
import { LimitReached, mayCall, needsModel, planRun, Wallet } from './budget.js';
import { QUESTIONS } from './cases/index.js';
import { FakeModel } from './fake-model.js';
import { grade } from './grade.js';
import {
  ask,
  idsOf,
  openSession,
  seedLibrary,
  spent,
  tryUndo,
  type ModelChoice,
} from './harness.js';
import { markdown, scores, type Outcome } from './report.js';
import type { Question } from './types.js';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    brain: { type: 'string', default: 'right' },
    out: { type: 'string' },
    workers: { type: 'string', default: '2' },
    'timeout-s': { type: 'string', default: '120' },
    real: { type: 'boolean', default: false },
    provider: { type: 'string', default: 'gemini' },
    model: { type: 'string', default: 'gemini-3.5-flash-lite' },
    confirm: { type: 'boolean', default: false },
    'max-usd': { type: 'string' },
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

const only = values.only?.split(',').map((s) => s.trim().toUpperCase());
const chosen = QUESTIONS.filter(
  (q) => only === undefined || only.some((o) => q.id === o || q.id.replace(/\d+$/u, '') === o),
);
if (chosen.length === 0) stop(`--only ${values.only ?? ''}：沒有這樣的題`);
if (!['right', 'wrong', 'planner'].includes(values.brain))
  stop('--brain 是 right、wrong 或 planner');
const provider = values.provider;
if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'gemini')
  throw new Error('--provider 是 openai、anthropic 或 gemini');

let wallet: Wallet | null = null;
if (values.real) {
  const plan = planRun(chosen, values.model, 1);
  console.log(
    [
      '真實模型（內容會送到第三方，會產生費用）：',
      `  模型        ${provider} / ${plan.model}`,
      `  題數與輪數  ${String(plan.questions)} 題、${String(plan.turns)} 輪`,
      `  最多呼叫    ${String(plan.maxCalls)} 次`,
      `  最高費用    US$${plan.maxUsd.toFixed(2)}（每輪最多 US$${plan.turnUsd.toFixed(4)}）`,
      '  送出的內容  合成作品庫與考題，沒有使用者資料',
    ].join('\n'),
  );
  const maxUsd = values['max-usd'] === undefined ? null : positive('max-usd', values['max-usd']);
  const gate = mayCall({ real: true, confirm: values.confirm, maxUsd }, plan);
  if (!gate.ok) {
    console.log(gate.why);
    process.exit(values.confirm ? 2 : 0);
  }
  wallet = new Wallet(maxUsd ?? 0, plan.turnUsd);
}

const timeoutMs = positive('timeout-s', values['timeout-s']) * 1000;
// One at a time with real calls, so the money limit is checked before every turn.
const workers = wallet === null ? Math.round(positive('workers', values.workers)) : 1;

console.log('建立合成作品庫…');
const seeded = await seedLibrary();
const ids = idsOf(seeded);
const outcomes: Outcome[] = [];
const ended: { early: string | null } = { early: null };

async function one(question: Question, fake: FakeModel): Promise<Outcome> {
  fake.reset();
  fake.fault = question.fault ?? null;
  const paid = wallet !== null && needsModel(question);
  const choice: ModelChoice = paid
    ? {
        provider: provider as ModelChoice['provider'],
        model: values.model,
        fakeUrl: null,
        budgetUsd: wallet?.limitUsd ?? null,
      }
    : { provider: 'openai', model: 'gpt-5-mini', fakeUrl: fake.url, budgetUsd: null };
  const session = await openSession(seeded, choice);
  try {
    const turns = await ask(question, session, seeded, {
      choice,
      timeoutMs,
      beforeTurn: async () => {
        if (paid) wallet?.check(await spent(session.client));
      },
      onTurn: (turn) => {
        fake.brain = brain(values.brain as BrainName, turn, ids);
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
      calls: paid ? null : fake.calls,
    };
  } finally {
    if (paid && wallet !== null)
      wallet.add(await spent(session.client).catch(() => wallet.turnUsd));
    await session.close();
  }
}

const queue = [...chosen];
async function worker(): Promise<void> {
  const fake = new FakeModel();
  await fake.start();
  try {
    for (let q = queue.shift(); q !== undefined; q = queue.shift()) {
      let outcome: Outcome;
      try {
        outcome = await one(q, fake);
      } catch (err) {
        if (err instanceof LimitReached) {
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
  seeded.remove();
}

const order = new Map(chosen.map((q, i) => [q.id, i]));
outcomes.sort((a, b) => (order.get(a.question.id) ?? 0) - (order.get(b.question.id) ?? 0));
const title =
  wallet === null
    ? `假模型（${values.brain}）：只證明執行器與判分可用，不代表 Bot 的能力`
    : `真實模型 ${provider} / ${values.model}，實際費用 US$${wallet.spentUsd.toFixed(4)}`;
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
if (ended.early !== null) console.log(`提早停止：${ended.early}`);
if (values.out !== undefined) {
  fs.mkdirSync(values.out, { recursive: true });
  fs.writeFileSync(
    path.join(values.out, 'report.md'),
    markdown(outcomes, { title, stopped: ended.early, asked: chosen.length }),
  );
  const rows = outcomes.map((o) => ({
    id: o.question.id,
    ...o.grade,
    calls: o.calls,
    turns: o.turns.map((t) => ({ ...t, before: undefined, after: undefined })),
  }));
  fs.writeFileSync(path.join(values.out, 'results.json'), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`報告：${path.join(values.out, 'report.md')}`);
}
