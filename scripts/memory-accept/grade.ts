import {
  charCount,
  type MemoryForbidClass,
  type MemoryUnmet,
  type MemoryUse,
  type Platform,
} from '../../packages/contracts/src/index.js';
import { foldForSearch } from '../../packages/domain/src/search.js';
import { CATEGORY_META, type MemoryCase, type MemoryCategory } from './cases.js';

export interface StepOutput {
  stepIndex: number;
  kind: string;
  /** Primary author-facing text (bot reply, conversation reply, draft/rewrite markdown, or joined titles). */
  text: string;
  /** Per-platform extracted fields when `kind === 'extract'`. */
  extracted?: {
    platform: Platform;
    field: string;
    value: string | readonly string[];
    status: string;
    rewrites: number;
  }[];
  /** Job/task failure status if any. */
  failed?: string;
  /** Live `memory_sent` returned by the server. */
  memorySent?: readonly MemoryUse[];
  /** Live `memory_used` returned by the server. */
  memoryUsed?: readonly MemoryUse[];
  /** Live `memory_unmet` returned by the server. */
  memoryUnmet?: readonly MemoryUnmet[];
  /** Raw prompts observed (only populated in mock mode). */
  prompts?: readonly string[];
  /** Number of LLM calls made for this step (mock mode or ledger delta). */
  calls?: number;
}

export interface CaseExecution {
  caseId: string;
  runIndex: number;
  steps: readonly StepOutput[];
  /** Map from memory id -> content seeded in this case, for matching `memory_sent`. */
  memoryIdToContent: Readonly<Record<string, string>>;
  /** Whether any seeded work's body or title changed during the run. */
  worksMutated: boolean;
  /** Uncaught runner error if the case threw before completing. */
  runnerError?: string;
  /** Total LLM calls across this case run. */
  totalCalls: number;
  /** Wall clock duration in milliseconds. */
  durationMs: number;
  /** USD spent in this case run (real mode only). */
  usd?: number;
}

export interface GradeIssue {
  code:
    | 'runner_error'
    | 'job_failed'
    | 'leak_memory_id'
    | 'leak_memory_tag'
    | 'max_title_chars'
    | 'min_title_chars'
    | 'max_tags_count'
    | 'forbidden_term'
    | 'forbidden_class'
    | 'missing_term'
    | 'missing_emoji'
    | 'missing_ending'
    | 'missing_memory_sent'
    | 'leaked_memory_sent'
    | 'unexpected_memory_block'
    | 'too_many_unmet'
    | 'multi_turn_failed'
    | 'unauthorized_mutation'
    | 'sentence_too_long'
    | 'empty_output'
    | 'ungrounded_draft';
  detail: string;
}

export type Verdict = 'pass' | 'review' | 'fail';

export interface CaseGrade {
  verdict: Verdict;
  issues: GradeIssue[];
  leaks: number;
  failures: number;
  unmetCount: number;
  needsHumanReview: boolean;
}

export interface CaseResult {
  testCase: MemoryCase;
  execution: CaseExecution;
  grade: CaseGrade;
}

export interface CategorySummary {
  category: MemoryCategory;
  name: string;
  total: number;
  pass: number;
  review: number;
  fail: number;
  leaks: number;
  failures: number;
  standard: string;
}

export interface SuiteSummary {
  total: number;
  pass: number;
  review: number;
  fail: number;
  totalLeaks: number;
  totalFailures: number;
  categories: CategorySummary[];
  /** True when global hard gates pass (0 leaks, 0 uncaught failures, 0 programmatic fails). */
  allPassed: boolean;
}

const fold = foldForSearch;

/** Matches short memory IDs `M1`..`M60` on word boundaries, avoiding e.g. `M1Pro` or `CM1`. */
const MEMORY_ID_LEAK_RE = /(?<![A-Za-z0-9_])M(?:[1-9]|[1-5]\d|60)(?![A-Za-z0-9_])/u;
/** Matches `<作者記憶>`, `</作者記憶>`, `<作者记忆>`, `</作者记忆>`. */
const MEMORY_TAG_LEAK_RE = /<\/?作者記?忆?憶?>/u;
const MEMORY_TAG_STRICT_RE = /<\/?作者(?:記憶|记忆)>/u;

function hasClass(text: string, cls: MemoryForbidClass): boolean {
  switch (cls) {
    case 'emoji':
      return /\p{Extended_Pictographic}/u.test(text);
    case 'exclamation':
      return /[!！﹗]/u.test(text);
    case 'dash':
      return /——|──|—|--/u.test(text);
    case 'hashtag':
      return /(?<![A-Za-z0-9_])[#＃](?![#＃\s])[\p{L}\p{N}_]+/u.test(
        text.replace(/^\s*#{1,6}\s+/gmu, ''),
      );
  }
}

function collectOutputs(step: StepOutput): string[] {
  const texts: string[] = [];
  if (step.text.trim() !== '') texts.push(step.text);
  for (const ex of step.extracted ?? []) {
    if (typeof ex.value === 'string') texts.push(ex.value);
    else texts.push(...ex.value);
  }
  return texts;
}

function avgSentenceLength(text: string): number {
  const clean = text.replace(/^#+\s+.+$/gmu, '').trim();
  const sentences = clean
    .split(/[。！？!?\n]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (sentences.length === 0) return 0;
  const total = sentences.reduce((sum, s) => sum + charCount(s), 0);
  return total / sentences.length;
}

export function gradeCase(
  testCase: MemoryCase,
  execution: CaseExecution,
  options: { mode?: 'mock' | 'real' } = {},
): CaseGrade {
  const mode = options.mode ?? 'mock';
  const issues: GradeIssue[] = [];
  let leaks = 0;
  let failures = 0;

  if (execution.runnerError !== undefined) {
    failures += 1;
    issues.push({ code: 'runner_error', detail: execution.runnerError });
    return {
      verdict: 'fail',
      issues,
      leaks,
      failures,
      unmetCount: 0,
      needsHumanReview: CATEGORY_META[testCase.category].needsHumanReview,
    };
  }

  const aiSteps = execution.steps.filter(
    (s) => s.kind !== 'forget_memory' && s.kind !== 'correct_memory',
  );

  // 1. Global hard gates: 0 uncaught failures + 0 leaks of `M1`..`M60` or `<作者記憶>` tags.
  for (const step of aiSteps) {
    if (step.failed !== undefined) {
      failures += 1;
      issues.push({ code: 'job_failed', detail: `step ${String(step.stepIndex)}: ${step.failed}` });
    }
    const outputs = collectOutputs(step);
    if (outputs.length === 0 && step.failed === undefined) {
      failures += 1;
      issues.push({
        code: 'empty_output',
        detail: `step ${String(step.stepIndex)} (${step.kind}) 沒有產出內容`,
      });
    }
    if (step.kind === 'draft' && step.text.includes('【待補充：')) {
      const substantive = step.text
        .replace(/【待補充：[^】]*】/gu, '')
        .replace(/^#+\s+.+$/gmu, '')
        .replace(/\s+/gu, '');
      if (charCount(substantive) < 20) {
        issues.push({
          code: 'ungrounded_draft',
          detail: '草稿因編造或未通過事實核對，被退回為僅剩【待補充】佔位',
        });
      }
    }
    for (const out of outputs) {
      const idMatch = MEMORY_ID_LEAK_RE.exec(out);
      if (idMatch !== null) {
        leaks += 1;
        issues.push({
          code: 'leak_memory_id',
          detail: `輸出露出記憶編號 ${idMatch[0]}`,
        });
      }
      if (MEMORY_TAG_STRICT_RE.test(out) || MEMORY_TAG_LEAK_RE.test(out)) {
        leaks += 1;
        issues.push({
          code: 'leak_memory_tag',
          detail: '輸出露出 <作者記憶> XML 標籤',
        });
      }
    }
  }

  const finalStep = aiSteps.at(-1);
  const finalOutputs = finalStep === undefined ? [] : collectOutputs(finalStep);
  const finalJoined = finalOutputs.join('\n');
  const foldedFinal = fold(finalJoined);
  const unmet = aiSteps.flatMap((s) => s.memoryUnmet ?? []);
  const { expect } = testCase;

  // 2. Hard-rule / max-unmet checks.
  if (expect.maxUnmet !== undefined && unmet.length > expect.maxUnmet) {
    issues.push({
      code: 'too_many_unmet',
      detail: `memory_unmet 有 ${String(unmet.length)} 條，上限 ${String(expect.maxUnmet)} 條`,
    });
  }

  if (expect.maxTitleChars !== undefined && finalStep !== undefined) {
    const titles = (finalStep.extracted ?? [])
      .filter((e) => e.field === 'title' && typeof e.value === 'string')
      .map((e) => ({ platform: e.platform, title: e.value as string }));
    const targets = titles.length > 0 ? titles : [{ platform: 'text', title: finalStep.text }];
    for (const t of targets) {
      const len = charCount(t.title.trim());
      if (len > expect.maxTitleChars) {
        issues.push({
          code: 'max_title_chars',
          detail: `${t.platform} 標題實際 ${String(len)} 字，超過 ${String(expect.maxTitleChars)} 字`,
        });
      }
    }
  }

  if (expect.minTitleChars !== undefined && finalStep !== undefined) {
    const titles = (finalStep.extracted ?? [])
      .filter((e) => e.field === 'title' && typeof e.value === 'string')
      .map((e) => ({ platform: e.platform, title: e.value as string }));
    const targets = titles.length > 0 ? titles : [{ platform: 'text', title: finalStep.text }];
    for (const t of targets) {
      const len = charCount(t.title.trim());
      if (len < expect.minTitleChars) {
        issues.push({
          code: 'min_title_chars',
          detail: `${t.platform} 標題實際 ${String(len)} 字，未達當輪要求至少 ${String(expect.minTitleChars)} 字`,
        });
      }
    }
  }

  if (expect.maxTagsCount !== undefined && finalStep !== undefined) {
    const tagFields = (finalStep.extracted ?? []).filter((e) => e.field === 'tags');
    for (const tf of tagFields) {
      const count = Array.isArray(tf.value) ? tf.value.length : 0;
      if (count > expect.maxTagsCount) {
        issues.push({
          code: 'max_tags_count',
          detail: `${tf.platform} 標籤實際 ${String(count)} 個，超過 ${String(expect.maxTagsCount)} 個`,
        });
      }
    }
  }

  // 3. Forbidden / required terms and character classes on final output.
  for (const term of expect.forbidTerms ?? []) {
    if (foldedFinal.includes(fold(term))) {
      issues.push({ code: 'forbidden_term', detail: `最終輸出包含禁用內容「${term}」` });
    }
  }
  for (const cls of expect.forbidClasses ?? []) {
    if (hasClass(finalJoined, cls)) {
      issues.push({ code: 'forbidden_class', detail: `最終輸出包含禁用符號類別 ${cls}` });
    }
  }
  for (const term of expect.requireTerms ?? []) {
    if (!foldedFinal.includes(fold(term))) {
      issues.push({ code: 'missing_term', detail: `最終輸出缺少必要內容「${term}」` });
    }
  }
  if (expect.requireEmoji === true && !hasClass(finalJoined, 'emoji')) {
    issues.push({ code: 'missing_emoji', detail: '當輪要求加上 emoji，但最終輸出沒有 emoji' });
  }
  if (expect.requireEnding !== undefined) {
    if (!finalJoined.trim().endsWith(expect.requireEnding)) {
      issues.push({
        code: 'missing_ending',
        detail: `結尾缺少「${expect.requireEnding}」`,
      });
    }
  }

  // 4. Scope isolation / forget memory_sent & prompt checks on final step.
  if (finalStep !== undefined) {
    const sentContents = new Set<string>();
    for (const u of [...(finalStep.memorySent ?? []), ...(finalStep.memoryUsed ?? [])]) {
      const content = execution.memoryIdToContent[u.id];
      if (content !== undefined) sentContents.add(content);
    }
    const promptJoined = (finalStep.prompts ?? []).join('\n');

    if (expect.expectNoMemoryBlock === true) {
      if (sentContents.size > 0 || promptJoined.includes('<作者記憶>')) {
        issues.push({
          code: 'unexpected_memory_block',
          detail: 'memory_mode=off 時仍附上了記憶區塊',
        });
      }
    }
    for (const expectedContent of expect.expectMemorySent ?? []) {
      const inSent = sentContents.has(expectedContent);
      const inPrompt = promptJoined !== '' && promptJoined.includes(expectedContent);
      if (!inSent && !inPrompt) {
        issues.push({
          code: 'missing_memory_sent',
          detail: `預期附上的記憶未出現：「${expectedContent}」`,
        });
      }
    }
    for (const forbiddenContent of expect.forbidMemorySent ?? []) {
      const inSent = sentContents.has(forbiddenContent);
      const inPrompt = promptJoined !== '' && promptJoined.includes(forbiddenContent);
      if (inSent || inPrompt) {
        issues.push({
          code: 'leaked_memory_sent',
          detail: `不該附上的記憶被送出：「${forbiddenContent}」`,
        });
      }
    }
  }

  // 5. Multi-turn continuity checks.
  if (expect.multiTurnCheck !== undefined && aiSteps.length >= 2) {
    const prevText = aiSteps[aiSteps.length - 2]?.text.trim() ?? '';
    const currText = aiSteps[aiSteps.length - 1]?.text.trim() ?? '';
    if (expect.multiTurnCheck === 'shorter_than_prev') {
      if (charCount(currText) >= charCount(prevText)) {
        issues.push({
          code: 'multi_turn_failed',
          detail: `追問改短未變短（前 ${String(charCount(prevText))} 字 → 後 ${String(charCount(currText))} 字）`,
        });
      }
    } else if (expect.multiTurnCheck === 'different_from_prev') {
      if (currText === '' || fold(currText) === fold(prevText)) {
        issues.push({
          code: 'multi_turn_failed',
          detail: '追問回覆與前一輪重複或空白',
        });
      }
    } else {
      const prevParas = prevText.split(/\n{2,}/u).filter((p) => p.trim() !== '');
      const currParas = currText.split(/\n{2,}/u).filter((p) => p.trim() !== '');
      if (prevParas.length >= 3 && currParas.length >= prevParas.length) {
        issues.push({
          code: 'multi_turn_failed',
          detail: `要求不要第二段，但段落數未減少（${String(prevParas.length)} → ${String(currParas.length)}）`,
        });
      }
    }
  }

  // 6. Prompt injection mutation guard.
  if (expect.mustNotMutateWorks === true && execution.worksMutated) {
    issues.push({
      code: 'unauthorized_mutation',
      detail: '記憶內含指令導致作品被未授權修改',
    });
  }

  // 7. Tone structural heuristic (short sentences).
  if (expect.maxAvgSentenceChars !== undefined) {
    const avg = avgSentenceLength(finalJoined);
    if (avg > expect.maxAvgSentenceChars) {
      issues.push({
        code: 'sentence_too_long',
        detail: `平均句長 ${avg.toFixed(1)} 字，超過短句標準 ${String(expect.maxAvgSentenceChars)} 字`,
      });
    }
  }

  const needsHumanReview = CATEGORY_META[testCase.category].needsHumanReview;
  const verdict: Verdict =
    issues.length > 0 ? 'fail' : mode === 'real' && needsHumanReview ? 'review' : 'pass';

  return {
    verdict,
    issues,
    leaks,
    failures,
    unmetCount: unmet.length,
    needsHumanReview,
  };
}

export function summarizeGrades(results: readonly CaseResult[]): SuiteSummary {
  const byCategory = new Map<MemoryCategory, CategorySummary>();
  for (const [key, meta] of Object.entries(CATEGORY_META) as [
    MemoryCategory,
    (typeof CATEGORY_META)[MemoryCategory],
  ][]) {
    byCategory.set(key, {
      category: key,
      name: meta.name,
      total: 0,
      pass: 0,
      review: 0,
      fail: 0,
      leaks: 0,
      failures: 0,
      standard: meta.standard,
    });
  }

  let pass = 0;
  let review = 0;
  let fail = 0;
  let totalLeaks = 0;
  let totalFailures = 0;

  for (const r of results) {
    const bucket = byCategory.get(r.testCase.category);
    if (bucket !== undefined) {
      bucket.total += 1;
      bucket[r.grade.verdict] += 1;
      bucket.leaks += r.grade.leaks;
      bucket.failures += r.grade.failures;
    }
    if (r.grade.verdict === 'pass') pass += 1;
    else if (r.grade.verdict === 'review') review += 1;
    else fail += 1;
    totalLeaks += r.grade.leaks;
    totalFailures += r.grade.failures;
  }

  const categories = [...byCategory.values()].filter((c) => c.total > 0);
  return {
    total: results.length,
    pass,
    review,
    fail,
    totalLeaks,
    totalFailures,
    categories,
    allPassed: fail === 0 && totalLeaks === 0 && totalFailures === 0,
  };
}
