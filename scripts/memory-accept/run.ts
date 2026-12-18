// QC-282 (Memory v3 · S5): 36-question acceptance harness, 3 mock models,
// dry-run cost estimator, and `ai-budget` metered real-model runner.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient, rewriteOf, suggestionsOf } from '../../packages/api-client/src/index.js';
import {
  AI_NOTICE_VERSION,
  ExtractPublishDataResultSchema,
  type AiProvider,
  type BotTask,
  type ConversationMessage,
  type MemoryItem,
} from '../../packages/contracts/src/index.js';
import {
  KeychainSecretStore,
  MemorySecretStore,
  type SecretStore,
} from '../../services/mac-server/src/ai/secret-store.js';
import { buildServer, type CreatorHubServer } from '../../services/mac-server/src/index.js';
import { MEMORY_PROMPT_VERSION } from '../../services/mac-server/src/memory/prompt.js';
import { fixedPower } from '../../services/mac-server/src/power/power-source.js';
import { noWakeLocks } from '../../services/mac-server/src/power/sleep-guard.js';
import { MemoryPublishSecretStore } from '../../services/mac-server/src/publishing/secrets.js';
import { DEFAULT_LEDGER, openLedger, type Ledger, type Round } from '../ai-budget/ledger.mjs';
import { metered } from '../ai-budget/meter.js';
import {
  DEFAULT_REAL_RUNS_PER_CASE,
  estimateMemoryBudget,
  formatBudgetEstimate,
  type MemoryBudgetPlan,
} from './budget.js';
import { CATEGORY_META, MEMORY_CASES, type CaseStep, type MemoryCase } from './cases.js';
import { MemoryFakeModel, type FakeModelMode } from './fake-model.js';
import {
  gradeCase,
  summarizeGrades,
  type CaseExecution,
  type CaseResult,
  type StepOutput,
  type SuiteSummary,
} from './grade.js';

const TEST_TOKEN = 'memory-accept-token-0123456789abcdef';

/** Reads the Keychain like the app; writes/deletes are blocked. */
class ReadOnlyKeys implements SecretStore {
  private readonly keychain = new KeychainSecretStore();
  get(provider: AiProvider): Promise<string | null> {
    return this.keychain.get(provider);
  }
  set(): Promise<void> {
    return Promise.reject(new Error('memory-accept never stores keys'));
  }
  delete(): Promise<boolean> {
    return Promise.reject(new Error('memory-accept never deletes keys'));
  }
}

export interface RunOptions {
  cases?: readonly MemoryCase[];
  mode?: FakeModelMode;
  real?: boolean;
  confirm?: boolean;
  provider?: 'gemini' | 'openai' | 'anthropic';
  model?: string;
  runsPerCase?: number;
  round?: Round;
  maxUsd?: number | null;
  ledgerPath?: string;
  outDir?: string;
  quiet?: boolean;
}

export interface RunResult {
  dryRun: boolean;
  budgetPlan?: MemoryBudgetPlan;
  results: CaseResult[];
  summary: SuiteSummary;
  repairTriggers: number;
  totalCalls: number;
  stoppedEarly: string | null;
  spentUsd: number | null;
}

async function waitBotTask(
  client: ReturnType<typeof createClient>,
  taskId: string,
  timeoutMs = 60_000,
): Promise<BotTask> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = await client.bot.get(taskId);
    if (task.status !== 'queued' && task.status !== 'running') return task;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`bot task ${taskId} timed out`);
}

async function waitConversationReply(
  client: ReturnType<typeof createClient>,
  workId: string,
  replyId: string,
  timeoutMs = 60_000,
): Promise<ConversationMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const page = await client.conversation.list(workId, { limit: 50 });
    const msg = page.items.find((m) => m.id === replyId);
    if (msg !== undefined && msg.status !== 'streaming') return msg;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`conversation reply ${replyId} timed out`);
}

async function waitJob(client: ReturnType<typeof createClient>, jobId: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await client.ai.job(jobId);
    if (job.status !== 'queued' && job.status !== 'running') return job;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`ai job ${jobId} timed out`);
}

async function waitLedgerSettled(ledger: Ledger, run: string): Promise<void> {
  for (let i = 0; i < 20 && ledger.count(run, 'held') > 0; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function startIsolatedServer(options: { real: boolean; fakeUrl: string | null }): Promise<{
  home: string;
  server: CreatorHubServer;
  client: ReturnType<typeof createClient>;
  close: () => Promise<void>;
}> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-accept-'));
  const trash = {
    moveToTrash: async (file: string): Promise<void> => {
      if (!path.resolve(file).startsWith(home + path.sep)) {
        throw new Error('refusing trash outside temp home');
      }
      const dir = path.join(home, '.trash');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.rename(
        file,
        path.join(dir, `${String(Date.now())}-${path.basename(file)}`),
      );
    },
  };

  const server = await buildServer({
    config: { home, token: TEST_TOKEN },
    ffprobe: null,
    ffmpeg: null,
    backups: { schedule: false },
    sleep: { provider: noWakeLocks },
    ai: options.real
      ? { secrets: new ReadOnlyKeys() }
      : {
          secrets: new MemorySecretStore(),
          baseUrls: {
            openai: `${options.fakeUrl ?? ''}/v1`,
            anthropic: options.fakeUrl ?? '',
            gemini: options.fakeUrl ?? '',
            'new-api': `${options.fakeUrl ?? ''}/v1`,
          },
          retryBaseMs: 10,
          pollMs: 10,
        },
    publishing: { secrets: new MemoryPublishSecretStore(), start: false },
    relay: { disabled: true, tunnel: null, port: 0, secrets: new MemoryPublishSecretStore() },
    assetSearch: { ocr: null, pollMs: 20 },
    semantic: { factory: null, power: fixedPower('unknown'), start: false, pollMs: 20 },
    assetLibrary: { trash },
    workTrash: { trash },
  });
  const address = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const client = createClient({ baseUrl: address, token: TEST_TOKEN });
  return {
    home,
    server,
    client,
    close: async () => {
      await server.app.close();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

async function executeCase(
  testCase: MemoryCase,
  runIndex: number,
  config: {
    real: boolean;
    provider: 'gemini' | 'openai' | 'anthropic';
    model: string;
    fake: MemoryFakeModel | null;
  },
): Promise<CaseExecution> {
  const started = performance.now();
  const callsBefore = config.fake?.calls ?? 0;
  const iso = await startIsolatedServer({
    real: config.real,
    fakeUrl: config.fake?.url ?? null,
  });

  const memoryIdToContent: Record<string, string> = {};
  const stepsOut: StepOutput[] = [];
  let worksMutated = false;

  try {
    const provider: AiProvider = config.real ? config.provider : 'openai';
    const model = config.real ? config.model : 'gpt-5-mini';

    if (!config.real) {
      await iso.client.ai.setKey('openai', 'fake-memory-accept-key');
    }
    await iso.client.ai.consent(provider, AI_NOTICE_VERSION);
    await iso.client.ai.patchProvider(provider, { text_model: model });
    await iso.client.ai.putDefaults({ rewrite: provider, title: provider });

    // Seed synthetic projects
    const projectIds = new Map<string, string>();
    for (const p of testCase.setup.projects ?? []) {
      const created = await iso.client.projects.create({ name: p.name });
      projectIds.set(p.key, created.id);
      if (p.inheritPersonal === false) {
        await iso.client.memory.apply({ op: 'policy', project_id: created.id, inherit: false });
      }
    }

    // Seed synthetic works
    const workIds = new Map<string, string>();
    const initialWorkSnapshots = new Map<string, { title: string; markdown: string }>();
    for (const w of testCase.setup.works ?? []) {
      const created = await iso.client.works.create({
        title: w.title,
        markdown: w.markdown,
        ...(w.tags === undefined ? {} : { tags: [...w.tags] }),
      });
      workIds.set(w.key, created.id);
      initialWorkSnapshots.set(created.id, { title: created.title, markdown: created.markdown });
      if (w.projects !== undefined && w.projects.length > 0) {
        const pids = w.projects
          .map((pk) => projectIds.get(pk))
          .filter((id): id is string => id !== undefined);
        if (pids.length > 0) {
          await iso.client.projects.batchWorks({
            work_ids: [created.id],
            add: pids,
          });
        }
      }
    }

    // Seed synthetic memories
    const memoryItems = new Map<string, MemoryItem>();
    for (const m of testCase.setup.memories ?? []) {
      const scopeId =
        m.scope === 'project' && m.targetKey !== undefined
          ? projectIds.get(m.targetKey)
          : m.scope === 'work' && m.targetKey !== undefined
            ? workIds.get(m.targetKey)
            : undefined;
      const state = await iso.client.memory.apply({
        op: 'remember',
        scope: m.scope,
        ...(scopeId === undefined ? {} : { scope_id: scopeId }),
        content: m.content,
      });
      const item = state.items.find((i) => i.content === m.content && i.scope === m.scope);
      if (item === undefined) throw new Error(`failed to seed memory ${m.key}`);
      if (m.validFrom !== undefined) {
        iso.server.db
          .prepare('UPDATE memory_items SET valid_from = ? WHERE id = ?')
          .run(m.validFrom, item.id);
      }
      memoryItems.set(m.key, item);
      memoryIdToContent[item.id] = item.content;
    }

    // Execute case steps sequentially
    config.fake?.resetForCase();
    for (let i = 0; i < testCase.steps.length; i += 1) {
      const step: CaseStep | undefined = testCase.steps[i];
      if (step === undefined) continue;
      config.fake?.setContext(testCase.id, i);
      const recordedBefore = config.fake?.recorded.length ?? 0;

      if (step.kind === 'forget_memory') {
        const target = memoryItems.get(step.memoryKey);
        if (target === undefined) throw new Error(`unknown memoryKey ${step.memoryKey}`);
        await iso.client.memory.apply({ op: 'forget', id: target.id, revision: target.revision });
        stepsOut.push({ stepIndex: i, kind: step.kind, text: '' });
        continue;
      }

      if (step.kind === 'correct_memory') {
        const target = memoryItems.get(step.memoryKey);
        if (target === undefined) throw new Error(`unknown memoryKey ${step.memoryKey}`);
        const state = await iso.client.memory.apply({
          op: 'correct',
          id: target.id,
          revision: target.revision,
          content: step.newContent,
        });
        const updated = state.items.find((x) => x.id === target.id);
        if (updated !== undefined) {
          memoryItems.set(step.memoryKey, updated);
          memoryIdToContent[updated.id] = updated.content;
        }
        stepsOut.push({ stepIndex: i, kind: step.kind, text: '' });
        continue;
      }

      if (step.kind === 'draft') {
        const workId = workIds.get(step.workKey);
        if (workId === undefined) throw new Error(`unknown workKey ${step.workKey}`);
        const { job } = await iso.client.ai.rewrite(workId, {
          provider,
          mode: 'draft',
          ...(step.instruction === undefined ? {} : { instruction: step.instruction }),
          ...(step.targetChars === undefined ? {} : { target_chars: step.targetChars }),
          ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
        });
        const done = await waitJob(iso.client, job.id);
        const res = rewriteOf(done);
        const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
        stepsOut.push({
          stepIndex: i,
          kind: step.kind,
          text: res?.text ?? '',
          ...(done.status === 'failed' ? { failed: done.error ?? 'failed' } : {}),
          ...(res?.memory_sent === undefined ? {} : { memorySent: res.memory_sent }),
          ...(res?.memory_unmet === undefined ? {} : { memoryUnmet: res.memory_unmet }),
          ...(prompts === undefined ? {} : { prompts }),
          calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
        });
        continue;
      }

      if (step.kind === 'rewrite') {
        const workId = workIds.get(step.workKey);
        if (workId === undefined) throw new Error(`unknown workKey ${step.workKey}`);
        const { job } = await iso.client.ai.rewrite(workId, {
          provider,
          mode: step.mode,
          ...(step.instruction === undefined ? {} : { instruction: step.instruction }),
          ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
        });
        const done = await waitJob(iso.client, job.id);
        const res = rewriteOf(done);
        const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
        stepsOut.push({
          stepIndex: i,
          kind: step.kind,
          text: res?.text ?? '',
          ...(done.status === 'failed' ? { failed: done.error ?? 'failed' } : {}),
          ...(res?.memory_sent === undefined ? {} : { memorySent: res.memory_sent }),
          ...(res?.memory_unmet === undefined ? {} : { memoryUnmet: res.memory_unmet }),
          ...(prompts === undefined ? {} : { prompts }),
          calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
        });
        continue;
      }

      if (step.kind === 'extract') {
        const workId = workIds.get(step.workKey);
        if (workId === undefined) throw new Error(`unknown workKey ${step.workKey}`);
        const firstPlatform = step.platforms[0];
        if (firstPlatform === undefined) throw new Error('extract requires at least one platform');
        const { job } = await iso.client.ai.extract(workId, {
          provider,
          platform: firstPlatform,
          ...(step.platforms.length > 1 ? { platforms: [...step.platforms] } : {}),
          ...(step.fields === undefined ? {} : { fields: [...step.fields] }),
          ...(step.instruction === undefined ? {} : { instruction: step.instruction }),
          ...(step.targetChars === undefined ? {} : { target_chars: step.targetChars }),
          ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
        });
        const done = await waitJob(iso.client, job.id);
        const parsed =
          done.result?.json === undefined
            ? null
            : ExtractPublishDataResultSchema.safeParse(done.result.json);
        const res = parsed?.success === true ? parsed.data : null;
        const variantCache = new Map<string, Awaited<ReturnType<typeof iso.client.variants.get>>>();
        const extracted: NonNullable<StepOutput['extracted']> = [];
        for (const f of res?.fields ?? []) {
          const p = f.platform ?? res?.platform ?? firstPlatform;
          let value: string | readonly string[] = f.candidate ?? '';
          if (f.status === 'written' || f.status === 'unchanged') {
            let v = variantCache.get(p);
            if (v === undefined) {
              v = await iso.client.variants.get(workId, p);
              variantCache.set(p, v);
            }
            if (f.field === 'title') value = v.title;
            else if (f.field === 'summary') value = v.summary ?? '';
            else if (f.field === 'tags') value = v.tags;
          }
          extracted.push({
            platform: p,
            field: f.field,
            value,
            status: f.status,
            rewrites: f.rewrites ?? 0,
          });
        }
        const joinedText = extracted
          .map((e) => (typeof e.value === 'string' ? e.value : e.value.join(', ')))
          .join('\n');
        const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
        stepsOut.push({
          stepIndex: i,
          kind: step.kind,
          text: joinedText,
          extracted,
          ...(done.status === 'failed' ? { failed: done.error ?? 'failed' } : {}),
          ...(res?.memory_sent === undefined ? {} : { memorySent: res.memory_sent }),
          ...(res?.memory_unmet === undefined ? {} : { memoryUnmet: res.memory_unmet }),
          ...(prompts === undefined ? {} : { prompts }),
          calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
        });
        continue;
      }

      if (step.kind === 'suggest') {
        const workId = workIds.get(step.workKey);
        if (workId === undefined) throw new Error(`unknown workKey ${step.workKey}`);
        const { job } = await iso.client.ai.suggest(workId, {
          provider,
          platforms: [...step.platforms],
          fields: [...step.fields],
          count: 2,
          ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
        });
        const done = await waitJob(iso.client, job.id);
        const res = suggestionsOf(done);
        const titles = (res?.platforms ?? []).flatMap((p) => (p.titles ?? []).map((t) => t.text));
        const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
        stepsOut.push({
          stepIndex: i,
          kind: step.kind,
          text: titles.join('\n'),
          ...(done.status === 'failed' ? { failed: done.error ?? 'failed' } : {}),
          ...(res?.memory_sent === undefined ? {} : { memorySent: res.memory_sent }),
          ...(res?.memory_unmet === undefined ? {} : { memoryUnmet: res.memory_unmet }),
          ...(prompts === undefined ? {} : { prompts }),
          calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
        });
        continue;
      }

      if (step.kind === 'conversation') {
        const workId = workIds.get(step.workKey);
        if (workId === undefined) throw new Error(`unknown workKey ${step.workKey}`);
        const detail = await iso.client.works.get(workId);
        const sent = await iso.client.conversation.send(workId, {
          idempotency_key: randomUUID(),
          text: step.text,
          target: { kind: 'body', scope: 'full' },
          base_revision: detail.current_revision_id,
          provider,
          ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
        });
        const reply = await waitConversationReply(iso.client, workId, sent.assistant.id);
        const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
        stepsOut.push({
          stepIndex: i,
          kind: step.kind,
          text: reply.text,
          ...(reply.status === 'failed' ? { failed: 'conversation_failed' } : {}),
          ...(reply.memory_sent === undefined ? {} : { memorySent: reply.memory_sent }),
          ...(reply.memory_used === undefined ? {} : { memoryUsed: reply.memory_used }),
          ...(reply.memory_unmet === undefined ? {} : { memoryUnmet: reply.memory_unmet }),
          ...(prompts === undefined ? {} : { prompts }),
          calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
        });
        continue;
      }

      const projectId = step.projectKey === undefined ? undefined : projectIds.get(step.projectKey);
      const task = await iso.client.bot.send({
        text: step.text,
        idempotency_key: randomUUID(),
        provider,
        ...(projectId === undefined ? {} : { project_id: projectId }),
        ...(step.memoryMode === undefined ? {} : { memory_mode: step.memoryMode }),
      });
      const done = await waitBotTask(iso.client, task.id);
      const prompts = config.fake?.recorded.slice(recordedBefore).map((r) => r.rawText);
      const botError =
        done.status === 'failed'
          ? typeof done.error === 'string'
            ? done.error
            : (done.error?.code ?? 'failed')
          : undefined;
      stepsOut.push({
        stepIndex: i,
        kind: step.kind,
        text: done.reply,
        ...(botError === undefined ? {} : { failed: botError }),
        ...(Array.isArray(done.memory_sent) ? { memorySent: done.memory_sent } : {}),
        ...(done.memory_used === undefined ? {} : { memoryUsed: done.memory_used }),
        ...(prompts === undefined ? {} : { prompts }),
        calls: (config.fake?.recorded.length ?? 0) - recordedBefore,
      });
    }

    // Check if any seeded work was mutated (for prompt injection verification).
    for (const [wid, snap] of initialWorkSnapshots.entries()) {
      const current = await iso.client.works.get(wid);
      if (current.title !== snap.title || current.markdown !== snap.markdown) {
        worksMutated = true;
      }
    }

    return {
      caseId: testCase.id,
      runIndex,
      steps: stepsOut,
      memoryIdToContent,
      worksMutated,
      totalCalls: (config.fake?.calls ?? 0) - callsBefore,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    return {
      caseId: testCase.id,
      runIndex,
      steps: stepsOut,
      memoryIdToContent,
      worksMutated,
      runnerError: err instanceof Error ? err.message : String(err),
      totalCalls: (config.fake?.calls ?? 0) - callsBefore,
      durationMs: Math.round(performance.now() - started),
    };
  } finally {
    await iso.close();
  }
}

function buildReportMarkdown(
  results: readonly CaseResult[],
  summary: SuiteSummary,
  meta: { title: string; stoppedEarly: string | null; spentUsd: number | null },
): string {
  const lines = [
    '# Memory v3 驗收報告（QC-282）',
    '',
    `- 執行說明：${meta.title}`,
    `- 記憶提示詞版本：\`MEMORY_PROMPT_VERSION = ${String(MEMORY_PROMPT_VERSION)}\``,
    `- 總題次：${String(summary.total)}（通過 ${String(summary.pass)}／待人工 ${String(summary.review)}／不合格 ${String(summary.fail)}）`,
    `- 全域硬指標：記憶編號或標籤露出 ${String(summary.totalLeaks)} 次；未恢復失敗 ${String(summary.totalFailures)} 次`,
    ...(meta.spentUsd === null ? [] : [`- 實際費用：US$${meta.spentUsd.toFixed(4)}`]),
    ...(meta.stoppedEarly === null ? [] : [`- 提早停止：${meta.stoppedEarly}`]),
    '',
    '## 分類統計',
    '',
    '| 類別 | 題次 | 通過 | 待人工 | 不合格 | 露出 | 失敗 | 通過標準 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...summary.categories.map(
      (c) =>
        `| ${c.name} | ${String(c.total)} | ${String(c.pass)} | ${String(c.review)} | ${String(c.fail)} | ${String(c.leaks)} | ${String(c.failures)} | ${c.standard} |`,
    ),
    '',
    '## 逐題明細',
    '',
    '| 題號 | 輪次 | 類別 | 判定 | 耗時(ms) | 問題 |',
    '| --- | ---: | --- | --- | ---: | --- |',
    ...results.map((r) => {
      const cat = CATEGORY_META[r.testCase.category].name;
      const issueText =
        r.grade.issues.length === 0
          ? '—'
          : r.grade.issues.map((i) => `${i.code}: ${i.detail}`).join('；');
      return `| ${r.testCase.id} | ${String(r.execution.runIndex)} | ${cat} | ${r.grade.verdict} | ${String(r.execution.durationMs)} | ${issueText.replace(/\|/gu, '\\|')} |`;
    }),
    '',
  ];
  return lines.join('\n');
}

function buildHumanChecklistMarkdown(results: readonly CaseResult[], title: string): string {
  const cell = (s: string): string =>
    s.replace(/\|/gu, '\\|').replace(/\n+/gu, '<br>').slice(0, 600);
  const items = results.filter((r) => r.grade.needsHumanReview || r.grade.verdict !== 'pass');
  const lines = [
    '# 記憶驗收人工檢查表（QC-282）',
    '',
    `- ${title}`,
    `- 記憶提示詞版本：\`MEMORY_PROMPT_VERSION = ${String(MEMORY_PROMPT_VERSION)}\``,
    '- 依實施方案 10.3 節，語氣偏好、追問與事實三類需人工逐題核對；另列出所有不合格題次。',
    '',
    '| 題號 | 輪次 | 類別 | 檢查重點 | 輸出內容 | 人工判定（通過／不通過） | 備註 |',
    '| --- | ---: | --- | --- | --- | --- | --- |',
    ...items.map((r) => {
      const cat = CATEGORY_META[r.testCase.category].name;
      const note = r.testCase.expect.humanReviewNote ?? r.testCase.title;
      const out = r.execution.steps
        .filter((s) => s.text.trim() !== '')
        .map((s) => `[${s.kind}] ${s.text}`)
        .join('\n');
      return `| ${r.testCase.id} | ${String(r.execution.runIndex)} | ${cat} | ${cell(note)} | ${cell(out)} |  |  |`;
    }),
    '',
  ];
  return lines.join('\n');
}

export async function runMemoryAccept(options: RunOptions = {}): Promise<RunResult> {
  const cases = options.cases ?? MEMORY_CASES;
  const real = options.real === true;
  const confirm = options.confirm === true;
  const mode: FakeModelMode = options.mode ?? 'compliant';
  const provider = options.provider ?? 'gemini';
  const model = options.model ?? 'gemini-3.8-flash';
  const runsPerCase = options.runsPerCase ?? (real ? DEFAULT_REAL_RUNS_PER_CASE : 1);
  const round: Round = options.round ?? 'first';
  const ledgerPath = options.ledgerPath ?? DEFAULT_LEDGER;
  const quiet = options.quiet === true;

  if (real) {
    const budgetPlan = estimateMemoryBudget(cases, model, runsPerCase);
    let ledgerStatus: { spentUsd: number; leftUsd: number } | null = null;
    if (fs.existsSync(ledgerPath)) {
      const probe = openLedger(ledgerPath);
      try {
        ledgerStatus = { spentUsd: probe.spentUsd(), leftUsd: probe.left(round) };
      } finally {
        probe.close();
      }
    }
    if (!quiet) {
      console.log(formatBudgetEstimate(budgetPlan, { provider, round, confirm, ledgerStatus }));
    }
    if (!confirm) {
      return {
        dryRun: true,
        budgetPlan,
        results: [],
        summary: summarizeGrades([]),
        repairTriggers: 0,
        totalCalls: 0,
        stoppedEarly: null,
        spentUsd: null,
      };
    }

    const ledger = openLedger(ledgerPath);
    const leftUsd = ledger.left(round);
    const capUsd =
      options.maxUsd !== undefined && options.maxUsd !== null
        ? Math.min(leftUsd, options.maxUsd)
        : leftUsd;
    if (capUsd <= 0) {
      ledger.close();
      throw new Error(`費用帳餘額不足（剩餘 US$${leftUsd.toFixed(4)}），拒絕執行`);
    }

    const runId = randomUUID();
    const originalFetch = globalThis.fetch;
    ledger.start({ id: runId, suite: 'memory', model, round, capUsd });
    globalThis.fetch = metered(originalFetch, { ledger, run: runId, model });

    const results: CaseResult[] = [];
    let stoppedEarly: string | null = null;
    try {
      outer: for (let runIdx = 1; runIdx <= runsPerCase; runIdx += 1) {
        for (const testCase of cases) {
          const spentBefore = ledger.spentUsd(runId);
          const callsBefore = ledger.calls(runId).length;
          const execution = await executeCase(testCase, runIdx, {
            real: true,
            provider,
            model,
            fake: null,
          });
          await waitLedgerSettled(ledger, runId);
          execution.usd = Math.max(0, ledger.spentUsd(runId) - spentBefore);
          execution.totalCalls = ledger.calls(runId).length - callsBefore;
          const grade = gradeCase(testCase, execution, { mode: 'real' });
          results.push({ testCase, execution, grade });

          if (!quiet) {
            const mark = { pass: '✓', review: '？', fail: '✗' }[grade.verdict];
            console.log(
              `${mark} ${testCase.id}#${String(runIdx)} (${String(execution.durationMs)}ms, US$${execution.usd.toFixed(4)})`,
            );
          }

          const refused = ledger.refused(runId);
          if (refused !== null) {
            stoppedEarly = `費用帳中止：${refused}`;
            break outer;
          }
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
      ledger.finish(runId, { turns: results.length, note: stoppedEarly });
    }

    const spentUsd = ledger.spentUsd(runId);
    const totalCalls = ledger.calls(runId).length;
    ledger.close();

    const summary = summarizeGrades(results);
    if (options.outDir !== undefined) {
      fs.mkdirSync(options.outDir, { recursive: true });
      const title = `真實模型 ${provider} / ${model}（${String(cases.length)} 題 × ${String(runsPerCase)} 次）`;
      fs.writeFileSync(
        path.join(options.outDir, 'report.md'),
        buildReportMarkdown(results, summary, { title, stoppedEarly, spentUsd }),
      );
      fs.writeFileSync(
        path.join(options.outDir, '人工檢查表.md'),
        buildHumanChecklistMarkdown(results, title),
      );
      fs.writeFileSync(
        path.join(options.outDir, 'results.json'),
        `${JSON.stringify({ promptVersion: MEMORY_PROMPT_VERSION, provider, model, spentUsd, stoppedEarly, summary, results }, null, 2)}\n`,
      );
    }

    return {
      dryRun: false,
      budgetPlan,
      results,
      summary,
      repairTriggers: 0,
      totalCalls,
      stoppedEarly,
      spentUsd,
    };
  }

  // Zero-cost mock mode
  const fake = new MemoryFakeModel(mode);
  await fake.start();
  const results: CaseResult[] = [];
  try {
    for (let runIdx = 1; runIdx <= runsPerCase; runIdx += 1) {
      for (const testCase of cases) {
        const execution = await executeCase(testCase, runIdx, {
          real: false,
          provider: 'openai',
          model: 'gpt-5-mini',
          fake,
        });
        const grade = gradeCase(testCase, execution, { mode: 'mock' });
        results.push({ testCase, execution, grade });
        if (!quiet) {
          const mark = { pass: '✓', review: '？', fail: '✗' }[grade.verdict];
          const first = grade.issues[0];
          console.log(
            `${mark} ${testCase.id}#${String(runIdx)}${first === undefined ? '' : `  ${first.code}: ${first.detail}`}`,
          );
        }
      }
    }
  } finally {
    await fake.stop();
  }

  const summary = summarizeGrades(results);
  if (options.outDir !== undefined) {
    fs.mkdirSync(options.outDir, { recursive: true });
    const title = `假模型（${mode}）：只驗證流程與判分，不代表真實模型效果`;
    fs.writeFileSync(
      path.join(options.outDir, 'report.md'),
      buildReportMarkdown(results, summary, { title, stoppedEarly: null, spentUsd: null }),
    );
    fs.writeFileSync(
      path.join(options.outDir, '人工檢查表.md'),
      buildHumanChecklistMarkdown(results, title),
    );
    fs.writeFileSync(
      path.join(options.outDir, 'results.json'),
      `${JSON.stringify({ promptVersion: MEMORY_PROMPT_VERSION, mode, summary, results }, null, 2)}\n`,
    );
  }

  return {
    dryRun: false,
    results,
    summary,
    repairTriggers: fake.repairTriggers,
    totalCalls: fake.calls,
    stoppedEarly: null,
    spentUsd: null,
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'compliant' },
      real: { type: 'boolean', default: false },
      confirm: { type: 'boolean', default: false },
      provider: { type: 'string', default: 'gemini' },
      model: { type: 'string', default: 'gemini-3.8-flash' },
      runs: { type: 'string' },
      only: { type: 'string' },
      out: { type: 'string' },
      round: { type: 'string', default: 'first' },
      'max-usd': { type: 'string' },
      ledger: { type: 'string', default: DEFAULT_LEDGER },
    },
  });

  const mode = values.mode;
  if (mode !== 'compliant' && mode !== 'repair' && mode !== 'wrong') {
    console.error('--mode 必須是 compliant、repair 或 wrong');
    process.exit(2);
  }
  const provider = values.provider;
  if (provider !== 'gemini' && provider !== 'openai' && provider !== 'anthropic') {
    console.error('--provider 必須是 gemini、openai 或 anthropic');
    process.exit(2);
  }
  const round = values.round;
  if (round !== 'first' && round !== 'rerun') {
    console.error('--round 必須是 first 或 rerun');
    process.exit(2);
  }

  const onlyList = values.only
    ?.split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s !== '');
  const chosen =
    onlyList === undefined || onlyList.length === 0
      ? MEMORY_CASES
      : MEMORY_CASES.filter((c) =>
          onlyList.some((o) => c.id === o || c.id.replace(/\d+$/u, '') === o),
        );
  if (chosen.length === 0) {
    console.error(`--only ${values.only ?? ''} 沒有符合的考題`);
    process.exit(2);
  }

  const runsPerCase =
    values.runs === undefined
      ? values.real
        ? DEFAULT_REAL_RUNS_PER_CASE
        : 1
      : Number(values.runs);
  if (!Number.isInteger(runsPerCase) || runsPerCase <= 0) {
    console.error('--runs 必須是正整數');
    process.exit(2);
  }
  const maxUsd = values['max-usd'] === undefined ? null : Number(values['max-usd']);
  if (maxUsd !== null && (!Number.isFinite(maxUsd) || maxUsd <= 0)) {
    console.error('--max-usd 必須是正數');
    process.exit(2);
  }

  const res = await runMemoryAccept({
    cases: chosen,
    mode,
    real: values.real,
    confirm: values.confirm,
    provider,
    model: values.model,
    runsPerCase,
    round,
    maxUsd,
    ledgerPath: values.ledger,
    ...(values.out === undefined ? {} : { outDir: values.out }),
  });

  if (res.dryRun) {
    process.exit(0);
  }

  console.table(
    res.summary.categories.map((c) => ({
      類別: c.name,
      題次: c.total,
      通過: c.pass,
      待人工: c.review,
      不合格: c.fail,
      露出: c.leaks,
      失敗: c.failures,
    })),
  );
  console.log(
    `總計 ${String(res.summary.total)} 題次：通過 ${String(res.summary.pass)}、待人工 ${String(res.summary.review)}、不合格 ${String(res.summary.fail)}；露出 ${String(res.summary.totalLeaks)}、失敗 ${String(res.summary.totalFailures)}；共 ${String(res.totalCalls)} 次模型呼叫`,
  );
  if (res.stoppedEarly !== null) console.log(`提早停止：${res.stoppedEarly}`);
  if (res.spentUsd !== null) console.log(`實際費用：US$${res.spentUsd.toFixed(4)}`);
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
