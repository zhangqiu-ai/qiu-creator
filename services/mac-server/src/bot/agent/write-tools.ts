import {
  ExtractPublishDataResultSchema,
  MemoryScopeSchema,
  NoMaterialDetailsSchema,
  platformFields,
  PlatformSchema,
  PublishFieldSchema,
  type ExtractFieldResult,
  type Platform,
  type Work,
} from '@qiu-creator/contracts';
import { lineChanges } from '@qiu-creator/domain';
import { z } from 'zod';
import { asksToShorten, lengthAsked, redoLine, referenceChanges } from '../../ai/references.js';
import { ServiceError } from '../../errors.js';
import { memoryAlias } from '../../memory/prompt.js';
import { fold } from '../../memory/retrieval.js';
import { activeRules, checkRules, parseRules, type MemoryViolation } from '../../memory/rules.js';
import { isTypedWork } from '../../works/typed-media.js';
import {
  confirmReminder,
  describeReminder,
  executeReminder,
  isPast,
  planReminder,
  tooLate,
  type ReminderInput,
  type ReminderPending,
} from '../reminder-tools.js';
import { PLATFORM_NAMES, platformName } from './find.js';
import { ORGANIZE_TOOLS, resolveProjectAndGroup } from './organize-tools.js';
import { scheduleManage } from './schedule-tools.js';
import { sentences } from './passages.js';
import { bodyTextOf, countChars, workOf } from './read-tools.js';
import { timeWords } from './authorize.js';
import { missingOn, platformsFor } from './platform-text.js';
import { momentOf, rangeOf, wallAt } from './time.js';
import {
  tool,
  ToolError,
  type Call,
  type Done,
  type Preview,
  type ToolContext,
  type ToolOutcome,
} from './tool.js';

const author_words = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe('照抄作者這次訊息裡要求做這件事的那一句。沒有這樣的話就不能用這個工具');
const author_wants = z
  .enum(['do_now', 'see_first', 'unsure'])
  .describe(
    '作者這次的意思。do_now：明確要你現在就改，沒有別的保留。see_first：想先看、先確認、看過再決定、先不要存或寫進去。unsure：在轉述別人的話、舉例、比較、假設、只是評論，或你不確定要不要改、改哪一篇。只要有一點像後兩種，就不是 do_now。作者只要你寫在回覆裡時，不要用這個工具，直接回覆',
  );
const workId = z.uuid().describe('作品 id，只能用工具或對話裡給過的');
const title = z.string().trim().min(1).max(300);

function checkReferences(before: string, after: string, ctx: ToolContext, author: string): void {
  // Pictures, files and links are the author's: what they said decides, not the model.
  const changes = referenceChanges(before, after, {
    words: author,
    known: ctx.history.map((t) => t.text).join('\n'),
  });
  if (changes !== null)
    throw new ToolError(
      `${redoLine(changes)}改不成時，把這段文字貼在回覆裡，讓作者自己用。`,
      ctx.t(
        'AI 的版本動到圖片或連結，沒有寫入',
        'AI 的版本动到图片或链接，没有写入',
        'The new text changed pictures or links, so it was not saved',
      ),
    );
}

const BODY_CLICHES: readonly RegExp[] = [
  /如果你也/gu,
  /如果你正在/gu,
  /(?:屏幕|荧幕)前的你/gu,
  /你有没有想过/gu,
  /不知道你有没有/gu,
  /不仅[^。！？!?\n]{1,30}更/gu,
];
const ENDING_CLICHES: readonly RegExp[] = [
  /这就是.{0,12}(?:生活|意义|模样|魅力|温度|烟火气)/gu,
  /或许这就是/gu,
  /愿我们都能/gu,
  /总有一些.{0,12}值得/gu,
];
const ROUNDUP_WORDS = /回顾|盘点|汇总|总结|合集|周报/u;
const PART_SCOPE = /第[一二三四五六七八九十\d]+[段句节]|开头|结尾|标题/u;

/** Reject newly introduced AI clichés and preachy endings before writing to disk (QC-289). */
export function checkProseStyle(before: string, after: string, authorWords: string): void {
  const stripped = after.replace(/^---\n[\s\S]*?\n---(?:\n|$)/u, '').trim();
  if (stripped === '') return;
  const prev = fold(before);
  const asked = fold(authorWords);
  const curr = fold(stripped);
  for (const pattern of BODY_CLICHES) {
    for (const match of curr.matchAll(pattern)) {
      const phrase = match[0];
      if (!prev.includes(phrase) && !asked.includes(phrase)) {
        throw new ToolError(
          `正文出現了禁止的套話「${phrase}」，沒有寫入。拿掉這句套話或排比，只寫具體的事和物，寫完事情就停，重新呼叫一次。`,
        );
      }
    }
  }
  const paragraphs = stripped
    .split(/\n{2,}/u)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  const realParagraphs = paragraphs.filter((p) => !/^【待[补補]充[：:][\s\S]*】$/u.test(p));
  const ending = fold(realParagraphs.at(-1) ?? paragraphs.at(-1) ?? '');
  if (ending === '') return;
  for (const pattern of ENDING_CLICHES) {
    for (const match of ending.matchAll(pattern)) {
      const phrase = match[0];
      if (!prev.includes(phrase) && !asked.includes(phrase)) {
        throw new ToolError(
          `結尾出現了禁止的昇華套話「${phrase}」，沒有寫入。拿掉結尾的講道理與昇華，停在具體的動作或細節上，重新呼叫一次。`,
        );
      }
    }
  }
}

function mentionsWorkTitle(foldedBody: string, workTitle: string): boolean {
  const full = fold(workTitle).trim();
  if (full === '' || foldedBody.includes(full)) return true;
  // Subtitle core phrase when separated by explicit subtitle punctuation (only if >= 4 chars).
  const parts = full
    .split(/[：:—-]/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  return parts.length >= 2 && parts.some((p) => foldedBody.includes(p));
}

function checkMultiWorkRoundup(markdown: string, ctx: ToolContext): void {
  const asked = fold(ctx.words);
  if (ctx.found.size < 2 || ctx.found.size > 10 || !ROUNDUP_WORDS.test(asked)) return;
  const foundWorks = ctx.works.dated({ ids: [...ctx.found] });
  if (foundWorks.length < 2) return;
  const unread = foundWorks.filter((w) => ctx.seen[w.id] === undefined);
  const placeholders = (markdown.match(/【待[补補]充[：:]/gu) ?? []).length;
  if (unread.length > 0 && placeholders < unread.length) {
    const list = unread.map((w) => `《${w.title}》（${w.id}）`).join('、');
    throw new ToolError(
      `寫多篇作品的回顧或彙整前，要先用 work_read 讀過每篇的內容，不能只看標題猜。還沒讀過：${list}。讀完再呼叫 article_create。`,
    );
  }
  if (/(?:除了|不含|不包括)/u.test(asked)) return;
  const body = fold(markdown);
  const omitted = foundWorks.filter((w) => !mentionsWorkTitle(body, w.title));
  if (omitted.length > 0) {
    const list = omitted.map((w) => `《${w.title}》`).join('、');
    throw new ToolError(
      `這篇回顧漏掉了查到的作品標題：${list}。補齊每篇的標題後再呼叫 article_create。`,
    );
  }
}

function checkMemoryRules(
  entry: 'draft' | 'rewrite',
  key: string,
  fields: {
    title?: string | undefined;
    body?: string | undefined;
    beforeBody?: string | undefined;
  },
  ctx: ToolContext,
  recordUnmet: boolean,
): void {
  if (ctx.input.memory_mode === 'off') return;
  const { items } = ctx.memory.notes(ctx.turn);
  if (items.length === 0) return;
  const rules = items.flatMap((item, n) =>
    parseRules(item.content, {
      alias: memoryAlias(n),
      scope: item.scope,
      valid_from: item.valid_from,
      basis: item.basis,
    }),
  );
  if (rules.length === 0) return;
  const violations: MemoryViolation[] = [];
  if (fields.title !== undefined) {
    const titleRules = activeRules(rules, {
      field: 'title',
      entry,
      requestText: ctx.words,
    });
    violations.push(...checkRules(titleRules, fields.title, { field: 'title' }));
  }
  if (fields.body !== undefined) {
    const bodyRules = activeRules(rules, {
      field: 'body',
      entry,
      requestText: ctx.words,
    });
    violations.push(
      ...checkRules(bodyRules, fields.body, {
        field: 'body',
        ...(fields.beforeBody === undefined ? {} : { beforeText: fields.beforeBody }),
      }),
    );
  }
  if (violations.length === 0) return;
  if (!ctx.ruleWarned.includes(key)) {
    ctx.ruleWarned.push(key);
    throw new ToolError(
      `未符合記憶裡的硬規則：${violations.map((v) => v.feedback).join('；')}。請調整後重新呼叫一次。`,
    );
  }
  if (recordUnmet) {
    ctx.memory.noteUnmet(
      ctx.turn.ref,
      violations.map((v) => v.unmet),
    );
  }
}

/** The outcome is stored in the transaction of the write; this hands it to the caller too. */
function saving(call: Call) {
  let saved: ToolOutcome | undefined;
  return {
    save: (outcome: ToolOutcome): void => {
      saved = outcome;
      call.save(outcome);
    },
    result: (): ToolOutcome => {
      if (saved === undefined) throw new Error('the write did not record its outcome');
      return saved;
    },
  };
}

const create = tool({
  name: 'article_create',
  label: (t) => t('建立文章', '建立文章', 'Create an article'),
  level: 'undo',
  covers: ['work_create'],
  description:
    '把寫好的新文章存成作品（可同時指定項目、系列／分組與標籤）。只在作者要你寫一篇或建立新文章時用；討論、示範、給建議時直接回覆。不要虛構作者的經歷、數字或引述，缺的寫「【待補充：…】」。',
  schema: z.strictObject({
    title,
    markdown: z.string().min(1).max(200_000).describe('完整正文，不重複標題，不加說明'),
    project: z.string().trim().min(1).max(200).optional().describe('作者指定的項目名稱'),
    group: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe('作者指定的項目分組或系列名稱（有序系列會依序接在最後）'),
    tags: z.array(z.string().trim().min(1).max(64)).max(64).optional().describe('作者指定的標籤'),
    author_wants,
    author_words,
  }),
  kind: () => 'create',
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    checkReferences('', input.markdown, ctx, ctx.words);
    checkProseStyle('', input.markdown, ctx.words);
    checkMultiWorkRoundup(input.markdown, ctx);
    checkMemoryRules(
      'draft',
      'article_create',
      { title: input.title, body: input.markdown },
      ctx,
      false,
    );
    resolveProjectAndGroup(input.project, input.group, ctx);
    const chars = String(countChars(input.markdown));
    return {
      work: null,
      question: t('要存成新文章嗎？', '要存成新文章吗？', 'Save this as a new article?'),
      subject: `《${input.title}》\n${excerpt(input.markdown)}`,
      effects: [
        t(
          `新增一篇草稿，${chars} 字`,
          `新增一篇草稿，${chars} 字`,
          `A new draft, ${chars} characters`,
        ),
      ],
      confirm_label: t('存成文章', '存成文章', 'Save'),
    };
  },
  run: (input, ctx, call) => {
    const { t } = ctx;
    checkReferences('', input.markdown, ctx, ctx.words);
    checkProseStyle('', input.markdown, ctx.words);
    checkMultiWorkRoundup(input.markdown, ctx);
    checkMemoryRules(
      'draft',
      'article_create',
      { title: input.title, body: input.markdown },
      ctx,
      true,
    );
    const resolved = resolveProjectAndGroup(input.project, input.group, ctx);
    const project = resolved.project?.id ?? ctx.input.project_id;
    const groupId = resolved.group?.id;
    const chars = countChars(input.markdown);
    const { save, result } = saving(call);
    ctx.works.create(
      {
        title: input.title,
        type: 'article',
        ...(project === undefined ? {} : { project_ids: [project] }),
        ...(input.tags === undefined ? {} : { tags: input.tags }),
      },
      {
        onCreated: (id, base) => {
          ctx.works.acceptAi(id, base, {
            markdown: input.markdown,
            aiJobId: call.job,
            onAccepted: (revision) => {
              if (project !== undefined && groupId !== undefined) {
                ctx.projectGroups.assign(project, { group_id: groupId, work_ids: [id] });
              }
              ctx.ai.markAccepted(call.job, revision);
              save({
                data: { done: true, work_id: id, title: input.title, chars },
                seen: { id, revision },
                work: { id, title: input.title, revision },
                detail: input.title,
                done: [
                  {
                    work_id: id,
                    undo: { kind: 'create', work_id: id, revision },
                    change: {
                      what: 'create',
                      label: t('新文章建好了', '新文章建好了', 'Created an article'),
                      note: t(
                        `《${input.title}》，${String(chars)} 字`,
                        `《${input.title}》，${String(chars)} 字`,
                        `“${input.title}”, ${String(chars)} characters`,
                      ),
                      platform: null,
                      state: 'done',
                      from_revision: null,
                      to_revision: revision,
                    },
                  },
                ],
              });
            },
          });
        },
      },
    );
    return result();
  },
});

/** `text` with each passage replaced. A passage has to be there once. */
function replaced(text: string, edits: readonly { find: string; replace: string }[]): string {
  let out = text;
  for (const { find, replace } of edits) {
    const at = out.indexOf(find);
    if (at < 0)
      throw new ToolError(
        `正文裡沒有這一段，什麼都沒改：「${find.slice(0, 80)}」。要一字不差照抄原文。`,
      );
    if (out.includes(find, at + 1))
      throw new ToolError(
        `這一段在正文裡不只一處，什麼都沒改：「${find.slice(0, 80)}」。多抄幾個字。`,
      );
    out = out.slice(0, at) + replace + out.slice(at + find.length);
  }
  return out;
}

/** The text an input of `article_edit` makes; every reason not to write it is an error. */
function rewritten(
  input: {
    work_id: string;
    title?: string | undefined;
    edits?: { find: string; replace: string }[] | undefined;
    markdown?: string | undefined;
    description?: string | undefined;
  },
  ctx: ToolContext,
  recordUnmet = true,
): { work: Work; before: string; after: string } {
  const { t } = ctx;
  const work = workOf(input.work_id, ctx);
  const before = bodyTextOf(work);
  const seen = ctx.seen[work.id];
  const fullReplacement = input.description ?? input.markdown;
  const after =
    fullReplacement ?? (input.edits === undefined ? before : replaced(before, input.edits));
  const same = after === before && (input.title ?? work.title) === work.title;
  if (seen !== work.current_revision_id)
    throw new ToolError(
      seen === undefined
        ? '還沒讀過這篇的全文，沒有改。先用 work_read。'
        : '作者剛剛改過這篇，沒有覆蓋。重新用 work_read 讀最新的，再照最新的內容改。',
      seen === undefined
        ? undefined
        : t(
            '原稿剛剛有更新，沒有覆蓋',
            '原稿刚刚有更新，没有覆盖',
            'The work was just changed, so nothing was overwritten',
          ),
    );
  if (same) throw new ToolError('和現在的內容一模一樣，沒有東西要改。');
  checkReferences(before, after, ctx, ctx.words);
  if (after !== before) {
    checkProseStyle(before, after, ctx.words);
    const was = countChars(before);
    const now = countChars(after);
    if (
      was >= 35 &&
      asksToShorten(ctx.words) &&
      lengthAsked(ctx.words) === null &&
      !PART_SCOPE.test(fold(ctx.words)) &&
      now > Math.floor(was * 0.72)
    ) {
      const low = Math.round(was * 0.6);
      const high = Math.round(was * 0.7);
      throw new ToolError(
        `這次只從 ${String(was)} 字改成 ${String(now)} 字，刪得不夠。作者要求改短且未指定字數時，目標是刪掉三到四成，保留約 ${String(low)}–${String(high)} 字：整句刪掉鋪陳和枝節，保留數字、價錢、人名和對白，用 markdown 重新提交。`,
      );
    }
  }
  checkMemoryRules(
    'rewrite',
    `article_edit:${work.id}`,
    {
      ...(input.title !== undefined && input.title !== work.title ? { title: input.title } : {}),
      ...(after !== before ? { body: after, beforeBody: before } : {}),
    },
    ctx,
    recordUnmet,
  );
  return { work, before, after };
}

/** How much of one change is shown, and how many of them. */
const EXCERPT = 120;
const PLACES = 6;
const excerpt = (text: string): string => {
  const plain = text.trim().replace(/\s+/gu, ' ');
  return plain.length <= EXCERPT ? plain : `${plain.slice(0, EXCERPT)}…`;
};
/** What stays the same beside a change, so that it can be found. */
const BESIDE = 12;
const ENDS = /[。！？!?\n]/u;
/** Whether a sentence ends right before `at`. */
const ended = (text: readonly string[], at: number): boolean =>
  ENDS.test(text[at - 1] ?? '') && !/[。！？!?]/u.test(text[at] ?? '');
/** The two texts around where they differ. `cut`: there is more of it than is shown. */
function around(before: string, after: string): { old: string; next: string; cut: boolean } {
  const [a, b] = [Array.from(before), Array.from(after)];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < Math.min(a.length, b.length) - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  let from = Math.max(0, head - BESIDE);
  // Up to the sentences beside it, not into them.
  for (let at = from + 1; at <= head; at++) if (ended(a, at)) from = at;
  let beside = Math.min(BESIDE, tail);
  for (let n = beside; n >= 0; n--)
    if ([a, b].every((text) => ended(text, text.length - tail + n))) beside = n;
  let cut = false;
  const part = (text: string[]): string => {
    const end = text.length - tail;
    let to = Math.min(text.length, end + beside, from + EXCERPT);
    if (to < end) cut = true;
    // The last whole sentence that fits.
    if (to < end)
      for (let at = to; at > head; at--)
        if (ended(text, at)) {
          to = at;
          break;
        }
    const shown = text.slice(from, to).join('').trim().replace(/\s+/gu, ' ');
    return shown === '' || end === 0
      ? shown
      : `${from > 0 ? '…' : ''}${shown}${to < text.length ? '…' : ''}`;
  };
  return { old: part(a), next: part(b), cut };
}
/** Where the text changes, old above new, sentence by sentence; what is left out is counted. */
function differences(before: string, after: string, { t }: ToolContext): string[] {
  const all = lineChanges(sentences(before), sentences(after));
  let long = 0;
  const shown = all.slice(0, PLACES).map(({ removed, added }) => {
    const { old, next, cut } = around(removed.join(''), added.join(''));
    if (cut) long += 1;
    return next === old
      ? t('只有空白或換行不同', '只有空白或换行不同', 'Only spaces or line breaks differ')
      : next === ''
        ? t(`刪掉「${old}」`, `删掉「${old}」`, `Remove “${old}”`)
        : old === ''
          ? t(`加上「${next}」`, `加上「${next}」`, `Add “${next}”`)
          : `「${old}」\n→「${next}」`;
  });
  const more = String(all.length - shown.length);
  const cuts = String(long);
  return [
    ...shown,
    ...(long === 0
      ? []
      : [
          t(
            `其中 ${cuts} 處較長，只列出開頭`,
            `其中 ${cuts} 处较长，只列出开头`,
            `${cuts} of these are long; only the beginning is shown`,
          ),
        ]),
    ...(all.length === shown.length
      ? []
      : [
          t(
            `另外還有 ${more} 處沒有列出`,
            `另外还有 ${more} 处没有列出`,
            `${more} more places are not shown`,
          ),
        ]),
  ];
}

const edit = tool({
  name: 'article_edit',
  label: (t) => t('改作品內容', '改作品内容', 'Edit work text'),
  level: 'undo',
  covers: ['work_update_body'],
  description: [
    '改一件作品的正文、標題，或貼圖／影片作品的描述（不動媒體檔案），直接寫進作品，作者可以撤銷。先用 work_read 讀過全文才能改。',
    '只改一部分用 edits，其他文字就一字不動；整篇重寫或整篇改短才用 markdown（貼圖／影片可用 description 或 markdown）。沒要求改的段落、事實、圖片和連結都保留。',
    '作者要改短又沒指定字數或某一段時，用 markdown 刪掉三到四成（保留原文六到七成字數）：整句刪掉鋪陳、重複和泛泛的形容，保留數字、價錢、人名和對白。作者給了字數就照做，改完看 chars；不合就再改一次。',
  ].join('\n'),
  schema: z
    .strictObject({
      work_id: workId,
      title: title.optional().describe('只有作者要改標題時才給'),
      edits: z
        .array(z.strictObject({ find: z.string().min(1), replace: z.string() }))
        .min(1)
        .max(50)
        .optional()
        .describe('find 照抄原文裡的一段，replace 是換成的文字；刪除就給空字串'),
      markdown: z.string().min(1).max(200_000).optional(),
      description: z
        .string()
        .max(50_000)
        .optional()
        .describe('貼圖或影片作品的新描述全文（只改局部也可用 edits）'),
      author_wants,
      author_words,
    })
    .refine(
      (v) => v.edits === undefined || (v.markdown === undefined && v.description === undefined),
      'edits 不能和 markdown 或 description 同時給',
    )
    .refine(
      (v) => v.markdown === undefined || v.description === undefined,
      'markdown 和 description 只能給一個',
    )
    .refine(
      (v) =>
        v.title !== undefined ||
        v.edits !== undefined ||
        v.markdown !== undefined ||
        v.description !== undefined,
      '沒有說要改什麼',
    ),
  kind: () => 'edit',
  target: (input) => ({ work: input.work_id }),
  merge: (earlier, later, ctx) => {
    const earlierFull = earlier.description ?? earlier.markdown;
    const laterFull = later.description ?? later.markdown;
    const useDesc =
      later.description !== undefined ||
      (laterFull === undefined && earlier.description !== undefined);
    const asFull = (val: string) => (useDesc ? { description: val } : { markdown: val });
    const edits = [...(earlier.edits ?? []), ...(later.edits ?? [])];
    const fits = (text: string, changes: typeof edits): string | null => {
      try {
        return replaced(text, changes);
      } catch (e) {
        if (e instanceof ToolError) return null;
        throw e;
      }
    };
    const whole =
      earlierFull !== undefined && later.edits !== undefined
        ? fits(earlierFull, later.edits)
        : null;
    const text = bodyTextOf(workOf(earlier.work_id, ctx));
    const body =
      laterFull !== undefined
        ? asFull(laterFull)
        : later.edits === undefined
          ? {
              ...(earlierFull === undefined ? {} : asFull(earlierFull)),
              edits: earlier.edits,
            }
          : whole !== null
            ? asFull(whole)
            : // Two tries at the same place: the later one counts.
              {
                edits:
                  earlierFull === undefined && fits(text, edits) !== null ? edits : later.edits,
              };
    return {
      work_id: earlier.work_id,
      title: later.title ?? earlier.title,
      ...body,
      author_wants: later.author_wants,
      author_words: later.author_words,
    };
  },
  parts: ({ title, ...input }) =>
    input.edits === undefined && input.markdown === undefined && input.description === undefined
      ? [{ ...input, title }]
      : [
          ...(title === undefined
            ? []
            : [
                {
                  ...input,
                  edits: undefined,
                  markdown: undefined,
                  description: undefined,
                  title,
                },
              ]),
          input,
        ],
  within: (input, order, rest) => {
    const body =
      input.edits !== undefined || input.markdown !== undefined || input.description !== undefined;
    const about = (text: string) => {
      const said = fold(text);
      const whole = /翻译|译|重写|改写|整篇|全文|translate|rewrite/u.test(said);
      const named = /标题|题目|名字|叫|title/u.test(said);
      const other =
        /正文|内容|描述|简介|文案|段|句|字|词|开头|结尾|文章|[这那](?:篇|条|个)|text|description|caption|paragraph|sentence|article|draft|intro|ending/u.test(
          said.replace(/(?:文章|[这那]一?(?:篇|条|个))的?(?=标题|题目|名字)/gu, ''),
        );
      return whole || named || other ? { whole, named, other } : undefined;
    };
    const { whole, named, other } = about(order) ??
      rest.map(about).find((x) => x !== undefined) ?? {
        whole: false,
        named: false,
        other: false,
      };
    if (body && named && !other && !whole) return false;
    return input.title === undefined || named || whole;
  },
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const { work, before, after } = rewritten(input, ctx, false);
    const [was, now] = [String(countChars(before)), String(countChars(after))];
    const named = input.title !== undefined && input.title !== work.title;
    return {
      work: work.id,
      base: work.current_revision_id,
      question: t('要這樣改嗎？', '要这样改吗？', 'Change it like this?'),
      subject: [
        ...(named ? [`《${work.title}》→《${input.title ?? ''}》`] : []),
        ...(after === before ? [] : differences(before, after, ctx)),
      ].join('\n'),
      effects: [
        ...(after === before
          ? []
          : [
              t(
                `正文 ${was} 字變成 ${now} 字`,
                `正文 ${was} 字变成 ${now} 字`,
                `The text goes from ${was} to ${now} characters`,
              ),
            ]),
        ...(named ? [t('標題會換掉', '标题会换掉', 'The title changes')] : []),
      ],
      confirm_label: t('就這樣改', '就这样改', 'Change it'),
    };
  },
  run: async (input, ctx, call) => {
    const { t } = ctx;
    const { work, before, after } = rewritten(input, ctx);
    const [was, now] = [countChars(before), countChars(after)];
    const body = after !== before;
    const buildOutcome = (revision: string): ToolOutcome => {
      const name = input.title ?? work.title;
      const typed = isTypedWork(work.type);
      return {
        data: { done: true, work_id: work.id, title: name, chars_before: was, chars: now },
        seen: { id: work.id, revision },
        work: { id: work.id, title: name, revision },
        detail: name,
        done: [
          {
            work_id: work.id,
            undo: {
              kind: 'text',
              work_id: work.id,
              before: work.current_revision_id,
              after: revision,
            },
            ...(body ? { text: { before, after } } : {}),
            change: {
              what: body ? 'body' : 'title',
              label: !body
                ? t('標題改好了', '标题改好了', 'Title changed')
                : typed
                  ? t('描述改好了', '描述改好了', 'Description edited')
                  : now < was * 0.9
                    ? t('正文改短了', '正文改短了', 'Text shortened')
                    : now > was * 1.1
                      ? t('正文加長了', '正文加长了', 'Text extended')
                      : t('正文改好了', '正文改好了', 'Text edited'),
              note: !body
                ? `《${work.title}》→《${name}》`
                : t(
                    `${String(was)} 字改成 ${String(now)} 字`,
                    `${String(was)} 字改成 ${String(now)} 字`,
                    `${String(was)} to ${String(now)} characters`,
                  ) + (name === work.title ? '' : `，《${name}》`),
              platform: null,
              state: 'done',
              from_revision: work.current_revision_id,
              to_revision: revision,
            },
          },
        ],
      };
    };

    if (isTypedWork(work.type)) {
      const updated = await ctx.composer.patch(work.id, {
        base_revision: work.current_revision_id,
        ...(body ? { description: after } : {}),
        ...(input.title === undefined ? {} : { title: input.title }),
      });
      return buildOutcome(updated.current_revision_id);
    }

    const { save, result } = saving(call);
    ctx.works.acceptAi(work.id, work.current_revision_id, {
      markdown: after,
      aiJobId: call.job,
      ...(input.title === undefined ? {} : { title: input.title }),
      onAccepted: (revision) => {
        ctx.ai.markAccepted(call.job, revision);
        save(buildOutcome(revision));
      },
    });
    return result();
  },
});

const FIELDS: Record<ExtractFieldResult['field'], [string, string, string]> = {
  title: ['標題', '标题', 'title'],
  tags: ['標籤', '标签', 'tags'],
  summary: ['描述', '描述', 'description'],
  cover: ['封面', '封面', 'cover'],
};

const FIELD_WORDS: Record<ExtractFieldResult['field'], RegExp> = {
  title: /标题|title/u,
  tags: /标签|tag/u,
  summary: /描述|摘要|简介|文案|description|summary/u,
  cover: /封面|cover/u,
};

/** What a call to `platform_fill` can cost at most: `usd` is null when the price is unknown. */
const fillCost = (
  work_id: string,
  [first = 'xiaohongshu', ...rest]: readonly Platform[],
  fields: ExtractFieldResult['field'][] | undefined,
  ctx: ToolContext,
): { usd: number | null; tokens: number } => {
  const { estimate } = ctx.extract.estimate(work_id, {
    platform: first,
    platforms: [first, ...rest],
    ...(fields === undefined ? {} : { fields: [...new Set(fields)] }),
    ...ctx.provider,
  });
  return {
    usd: estimate.max_cost_usd,
    tokens: estimate.input_tokens + estimate.max_output_tokens,
  };
};

const fill = tool({
  name: 'platform_fill',
  label: (t) => t('準備平台資料', '准备平台资料', 'Fill in platform data'),
  level: 'undo',
  covers: ['variant_update'],
  description:
    '依作品內容補齊平台的標題、描述或摘要、標籤和封面。作者自己填過的欄位不會動。只補作者說到的平台和欄位；說「資料都補齊」就是它會發的全部平台和欄位：影片是抖音和視頻號，其他是四個平台。會花一次 AI 費用。',
  schema: z.strictObject({
    work_id: workId,
    platforms: z.array(PlatformSchema).min(1).max(4),
    fields: z
      .array(PublishFieldSchema)
      .min(1)
      .max(4)
      .optional()
      .describe('作者只要某幾欄才給，例如「寫個描述」就是 ["summary"]；不給就是全部'),
    author_wants,
    author_words,
  }),
  kind: () => 'fill',
  merge: (earlier, later) => ({
    ...later,
    platforms: [...new Set([...earlier.platforms, ...later.platforms])],
    // Without fields it is all of them.
    fields:
      earlier.fields && later.fields
        ? [...new Set([...earlier.fields, ...later.fields])]
        : undefined,
  }),
  target: ({ work_id }) => ({ work: work_id }),
  parts: (input) => input.platforms.map((p) => ({ ...input, platforms: [p] })),
  within: ({ platforms, fields }, order, rest) => {
    const first = <T>(of: (said: string) => T[]): T[] =>
      [order, ...rest].map((text) => of(fold(text))).find((x) => x.length > 0) ?? [];
    const named = first((said) =>
      PlatformSchema.options.filter((p) => said.includes(fold(PLATFORM_NAMES[p]))),
    );
    if (named.length > 0 && platforms.some((p) => !named.includes(p))) return false;
    if (/资料|全部|所有|都补|补齐/u.test(fold(order))) return true;
    const wanted = first((said) =>
      PublishFieldSchema.options.filter((f) => FIELD_WORDS[f].test(said)),
    );
    if (wanted.length === 0) return true;
    return fields !== undefined && fields.every((f) => wanted.includes(f));
  },
  preview: ({ work_id, platforms, fields }, ctx): Preview => {
    const { t } = ctx;
    const work = workOf(work_id, ctx);
    const names = platformsFor(work.type, platforms).platforms.map((p) => platformName(p, ctx));
    const sep = t('、', '、', ', ');
    const most = fillCost(work_id, platforms, fields, ctx);
    const tokens = most.tokens.toLocaleString('en-US');
    return {
      work: work.id,
      question: t('要補這些平台資料嗎？', '要补这些平台资料吗？', 'Fill in this platform data?'),
      subject: `${names.join(sep)}${t('：', '：', ': ')}${(fields ?? PublishFieldSchema.options)
        .map((f) => t(...FIELDS[f]))
        .join(sep)}`,
      effects: [
        t(
          '只補空著的，自己填過的不動',
          '只补空着的，自己填过的不动',
          'Only what is empty; what you wrote stays',
        ),
        ...(most.usd === null
          ? [
              t(
                `會用 AI，這個模型的價格不明，最多 ${tokens} tokens`,
                `会用 AI，这个模型的价格不明，最多 ${tokens} tokens`,
                `Uses AI at an unknown price: ${tokens} tokens at most`,
              ),
            ]
          : []),
      ],
      cost_max_usd: most.usd,
      confirm_label: t('補上', '补上', 'Fill in'),
    };
  },
  run: ({ work_id, platforms, fields }, ctx, call) => {
    const work = workOf(work_id, ctx);
    const { platforms: wanted } = platformsFor(work.type, platforms);
    const [first = 'xiaohongshu'] = wanted;
    if (
      fields !== undefined &&
      !wanted.some((p) => platformFields(p).some((f) => fields.includes(f)))
    )
      throw new ToolError(
        work.type === 'article'
          ? '小紅書的文章直接用正文，沒有描述這一欄，沒有東西要補。'
          : '小紅書用的就是作品自己的描述，不能在平台資料裡另外補。請作者打開作品，用作品裡的助手寫描述。',
        ctx.t(
          '小紅書的描述要在作品裡寫',
          '小红书的描述要在作品里写',
          'On Xiaohongshu the description is the work’s own',
        ),
      );
    const most = fillCost(work_id, wanted, fields, ctx);
    if (most.usd === null ? most.tokens > ctx.left.tokens : most.usd > ctx.left.usd)
      throw new ToolError(
        '這一輪剩下的費用不夠補平台資料，沒有執行。告訴作者可以另外再要求一次。',
        ctx.t(
          '這一輪的費用上限到了',
          '这一轮的费用上限到了',
          'This reply reached its spending limit',
        ),
      );
    try {
      return ctx.db.transaction(() => {
        // One AI call for every platform (QC-266).
        const { job, in_progress } = ctx.extract.create(
          work.id,
          {
            platform: first,
            platforms: wanted,
            ...(fields === undefined ? {} : { fields: [...new Set(fields)] }),
            ...ctx.provider,
            language: ctx.input.language,
            interface_language: ctx.input.interface_language,
          },
          // Rewrites and tries after a failure included, never more than was said.
          { usd: most.usd ?? ctx.left.usd, tokens: most.tokens },
        );
        if (in_progress)
          throw new ToolError('同一份平台資料正在別的地方補，沒有重複送出。請作者稍後再看。');
        call.wait(job.id);
        return { job: job.id };
      })();
    } catch (err) {
      if (!(err instanceof ServiceError) || err.code !== 'no_material') throw err;
      const next = NoMaterialDetailsSchema.safeParse(err.details);
      throw new ToolError(
        next.success && next.data.next === 'analyze_video'
          ? '影片還沒有分析，也沒有描述，沒有東西可以寫。請作者先在作品裡分析影片或寫一段描述。'
          : '作品沒有正文，沒有東西可以寫。請作者先補內容。',
        ctx.t('作品還沒有內容可以寫', '作品还没有内容可以写', 'The work has nothing to write from'),
      );
    }
  },
  finish: async ({ work_id, platforms }, ctx, job) => {
    const work = ctx.works.get(work_id);
    const missing = new Map(
      await Promise.all(
        platformsFor(work.type, platforms).platforms.map(
          async (p) => [p, await missingOf(work, p, ctx)] as const,
        ),
      ),
    );
    return filled({ work_id, platforms }, ctx, job, missing);
  },
  stopped: (input, ctx, job) => {
    const { done = [], ...rest } = filled(input, ctx, job, new Map());
    return { ...rest, done: done.filter((d) => d.undo !== undefined) };
  },
});

/** What the job wrote; `missing` is what a platform still lacks, where that was looked up. */
function filled(
  { work_id, platforms }: { work_id: string; platforms: Platform[] },
  ctx: ToolContext,
  job: string,
  lacking: ReadonlyMap<Platform, ExtractFieldResult['field'][]>,
): ToolOutcome {
  const { t } = ctx;
  const record = ctx.ai.get(job);
  const result = ExtractPublishDataResultSchema.safeParse(record.result?.json);
  const work = ctx.works.get(work_id);
  const fit = platformsFor(work.type, platforms);
  // It writes field by field: one that failed or was stopped may have done some.
  const whole = record.status === 'succeeded' && result.success;
  const wrote = new Map(
    fit.platforms.map((p) => [p, ctx.variants.writtenBy(work_id, p, job)] as const),
  );
  if (!whole && ![...wrote.values()].some((x) => x.length > 0))
    throw new ToolError(
      '這次沒有補成，原來的資料沒有動。告訴作者可以重試。',
      record.error_code === 'missing_key' || record.error_code === 'invalid_key'
        ? t('AI 服務的設定要先修好', 'AI 服务的设置要先修好', 'The AI service needs to be set up')
        : t('AI 服務暫時沒有回應', 'AI 服务暂时没有回应', 'The AI service did not answer'),
    );
  const reported = result.success ? result.data.fields : [];
  const of = (f: ExtractFieldResult): Platform | undefined => f.platform ?? result.data?.platform;
  const name = (f: ExtractFieldResult['field']): string => t(...FIELDS[f]);
  const list = (names: string[]): string => names.join(t('、', '、', ', '));
  const rows = fit.platforms.map((platform) => {
    const fields = reported.filter((f) => of(f) === platform);
    const written = (wrote.get(platform) ?? []).map(name);
    const failed = fields.filter((f) => f.status === 'failed').map((f) => name(f.field));
    return {
      platform,
      written,
      failed,
      missing: lacking.get(platform) ?? [],
      ok: written.length > 0 || (whole && failed.length === 0),
    };
  });
  return {
    data: {
      done: rows.some((r) => r.written.length > 0),
      work_id,
      ...fit.note,
      ...(whole ? {} : { stopped_halfway: '中途停下，只寫了 filled 這幾欄。照實告訴作者。' }),
      platforms: rows.map((r) => ({
        platform: r.platform,
        filled: r.written,
        failed: r.failed,
        still_missing: r.missing.map(name),
      })),
    },
    work: { id: work.id, title: work.title, revision: work.current_revision_id },
    detail: work.title,
    done: rows.map(({ platform, written, missing, ok }): Done => {
      const label = platformName(platform, ctx);
      const left = missing.map(name);
      return {
        work_id,
        ...(written.length > 0
          ? {
              undo: {
                kind: 'platform',
                work_id,
                platform,
                job_id: job,
                after: ctx.variants.currentRevision(work_id, platform),
              },
            }
          : {}),
        change: {
          what: 'platform',
          platform,
          label: !ok
            ? t(`${label}資料沒填成`, `${label}资料没填成`, `${label}: not filled in`)
            : !whole
              ? t(
                  `${label}資料只填了一部分`,
                  `${label}资料只填了一部分`,
                  `${label}: partly filled in`,
                )
              : written.length > 0
                ? t(`${label}資料填好了`, `${label}资料填好了`, `${label}: filled in`)
                : t(`${label}沒有要補的`, `${label}没有要补的`, `${label}: nothing to fill in`),
          note:
            [
              ...(written.length > 0 ? [list(written)] : []),
              ...(left.length > 0
                ? [t(`還缺${list(left)}`, `还缺${list(left)}`, `still missing ${list(left)}`)]
                : []),
            ].join(t('；', '；', '; ')) || null,
          state: ok ? 'done' : 'failed',
          from_revision: null,
          to_revision: null,
        },
      };
    }),
  };
}

async function missingOf(work: Work, platform: Platform, ctx: ToolContext) {
  return missingOn(await ctx.variants.get(work.id, platform), work.type);
}

const clock = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d$/u)
  .describe('作者當地時間，例如 2026-12-18 09:00');

const watch = tool({
  name: 'publish_watch',
  label: (t) => t('發布檢查', '发布检查', 'Publishing check'),
  level: 'undo',
  covers: [],
  description:
    '稍後或持續檢查一件作品的發布資料，由 Mac 在背景做，完成後更新這則回覆。作者要你「到時候再檢查」用 at；要你「盯著、持續追蹤」就不給 at，可以用 until 給期限。現在就看結果用 platform_check。',
  schema: z
    .strictObject({
      work_id: workId,
      platforms: z.array(PlatformSchema).min(1).max(4).optional(),
      at: clock.optional(),
      until: clock.optional(),
      author_wants,
      author_words,
    })
    .refine((v) => v.at === undefined || v.until === undefined, 'at 和 until 只能給一個'),
  kind: () => 'watch',
  target: ({ work_id }) => ({ work: work_id }),
  preview: ({ work_id, platforms, at, until }, ctx): Preview => {
    const { t } = ctx;
    const work = workOf(work_id, ctx);
    return {
      work: work.id,
      question: t('要追蹤這件作品嗎？', '要追踪这件作品吗？', 'Watch this work?'),
      subject: platformsFor(work.type, platforms)
        .platforms.map((p) => platformName(p, ctx))
        .join(t('、', '、', ', ')),
      effects: [
        at !== undefined
          ? t(`${at} 檢查一次`, `${at} 检查一次`, `Checks once, at ${at}`)
          : until !== undefined
            ? t(`檢查到 ${until}`, `检查到 ${until}`, `Keeps checking until ${until}`)
            : t('有問題就一直檢查', '有问题就一直检查', 'Keeps checking until nothing is missing'),
      ],
      confirm_label: t('開始追蹤', '开始追踪', 'Watch'),
    };
  },
  run: ({ work_id, platforms, at, until }, ctx) => {
    const work = workOf(work_id, ctx);
    const moment = (text: string | undefined): string | null => {
      if (text === undefined) return null;
      const [day = '', time = ''] = text.split(' ');
      const start = rangeOf(day, ctx.zone, ctx.now)?.start;
      const [hour = 0, minute = 0] = time.split(':').map(Number);
      if (start === undefined) throw new ToolError(`沒有「${day}」這一天。`);
      // Noon of the day, so that its date is the same on both sides.
      const when = momentOf(
        { ...wallAt(Date.parse(start) + 12 * 3_600_000, ctx.zone), hour, minute },
        ctx.zone,
      );
      if (when <= ctx.now) throw new ToolError(`${text} 已經過了。請作者給一個之後的時間。`);
      return new Date(when).toISOString();
    };
    const planned = {
      work_id,
      platforms: platformsFor(work.type, platforms).platforms,
      at: moment(at),
      until: moment(until),
    };
    return {
      data: {
        done: true,
        watching: work.title,
        ...(at === undefined
          ? { every: '作品改動時和每分鐘', until: until ?? '沒有問題為止' }
          : { at }),
      },
      watch: planned,
      work: { id: work.id, title: work.title, revision: work.current_revision_id },
      detail: work.title,
    };
  },
});

const reminderFields = {
  repeat: z.enum(['once', 'daily', 'weekly']).optional(),
  time: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe(
      'daily、weekly 用 20:00；once 用帶時區的 ISO 8601，例如 2026-12-18T09:00:00+08:00。依現在時間換算「明早」「半小時後」。作者沒說時間就不要給',
    ),
  weekdays: z.array(z.int().min(0).max(6)).max(7).optional().describe('weekly 用，0 是週日'),
  timezone: z.string().trim().max(60).optional().describe('作者指定別的時區才給，IANA 名稱'),
  devices: z
    .array(z.enum(['mac', 'mobile']))
    .max(2)
    .optional()
    .describe('作者指定只在哪一端提醒才給'),
  only_if_not_published_today: z.boolean().optional(),
};
type ReminderFields = z.output<z.ZodObject<typeof reminderFields>>;
const reminderInput = (
  action: ReminderInput['action'],
  f: ReminderFields & { title?: string | undefined; query?: string | undefined },
): ReminderInput => ({
  action,
  title: f.title ?? '',
  query: f.query ?? '',
  frequency: f.repeat ?? '',
  time: f.time ?? '',
  weekdays: f.weekdays ?? [],
  channels: f.devices ?? [],
  timezone: f.timezone ?? '',
  condition:
    f.only_if_not_published_today === undefined
      ? ''
      : f.only_if_not_published_today
        ? 'not_published_today'
        : 'always',
});
/** The words that set this one: two reminders in a message each have their own time. */
const spoken = (ctx: ToolContext, title: string, author_words: string) => ({
  rawText: timeWords(title, author_words, ctx.words),
  history: ctx.history,
  now: ctx.now,
});

const remind = tool({
  name: 'reminder_create',
  label: (t) => t('設定提醒', '设置提醒', 'Set a reminder'),
  level: 'confirm',
  covers: [],
  description:
    '設一個新提醒。會先顯示確認卡，作者確認後才生效，所以不要說已經設好。缺時間或頻率就照樣呼叫，工具會說要問什麼。作者補答上一輪的問題時，沿用先前說的事。',
  schema: z.strictObject({
    title: title.describe('要提醒的事，例如「寫作」，不含時間'),
    ...reminderFields,
    author_words,
  }),
  kind: () => 'remind',
  run: (input, ctx) => {
    const { t } = ctx;
    const { reply, pending, plan } = planReminder(
      ctx.reminders,
      ctx.actor,
      reminderInput('reminder_create', input),
      ctx.lang,
      ctx.zone,
      spoken(ctx, input.title, input.author_words),
    );
    if (pending === undefined || plan === undefined)
      throw new ToolError(`還不能設，要先問作者：${reply}`);
    const { rule } = plan;
    const when = describeReminder(rule, ctx.lang, ctx.now);
    const phone = rule.channels.includes('mobile');
    const mac = rule.channels.includes('mac');
    return {
      data: { waiting_for_author: true, title: plan.title, when, note: WAITING },
      detail: plan.title,
      propose: {
        about: `reminder:${plan.title}`,
        pending: { kind: 'reminder', data: pending },
        card: {
          action: 'reminder',
          question: t('要設這個提醒嗎？', '要设这个提醒吗？', 'Set this reminder?'),
          subject: plan.title,
          works: [],
          works_total: 0,
          when:
            rule.trigger.kind === 'once'
              ? t(`${when}，只提醒一次`, `${when}，只提醒一次`, `${when}, once`)
              : when,
          next_run_at: plan.next_at,
          once: rule.trigger.kind === 'once',
          effects: [
            phone && mac
              ? t('通知會發到手機和 Mac', '通知会发到手机和 Mac', 'Notifies your phone and Mac')
              : phone
                ? t('通知會發到你的手機', '通知会发到你的手机', 'Notifies your phone')
                : t('通知會發到 Mac', '通知会发到 Mac', 'Notifies your Mac'),
          ],
          cost_max_usd: null,
          undoable: true,
          confirm_label: t('設定提醒', '设置提醒', 'Set reminder'),
        },
      },
    };
  },
});
const WAITING = '確認卡已經顯示，還沒有生效。請作者按確認，不要說已經完成。';

const ACTIONS = {
  update: 'reminder_update',
  pause: 'reminder_cancel',
  resume: 'reminder_resume',
} as const;
function goalOf(id: string, ctx: ToolContext) {
  const goal = ctx.reminders.list(ctx.actor).goals.find((g) => g.id === id);
  if (goal === undefined) throw new ToolError('沒有這個提醒。先用 reminders_list 查 id。');
  return goal;
}

const changeReminder = tool({
  name: 'reminder_change',
  label: (t) => t('調整提醒', '调整提醒', 'Change a reminder'),
  level: 'undo',
  covers: [],
  description:
    '改時間、暫停（取消）或恢復一個已有的提醒，直接生效。先用 reminders_list 查 id。「改成七點」「取消剛才那個」指最近談到的那一個。只給要改的欄位。',
  schema: z.strictObject({
    reminder_id: z.uuid(),
    action: z.enum(['update', 'pause', 'resume']),
    title: title.optional().describe('改名稱時才給'),
    ...reminderFields,
    author_wants,
    author_words,
  }),
  kind: ({ action }) =>
    (({ update: 'reminder', pause: 'stop', resume: 'resume' }) as const)[action],
  target: ({ reminder_id }) => ({ reminder: reminder_id }),
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const goal = goalOf(input.reminder_id, ctx);
    const { reply, pending, plan } = planReminder(
      ctx.reminders,
      ctx.actor,
      reminderInput(ACTIONS[input.action], { ...input, query: goal.title }),
      ctx.lang,
      ctx.zone,
      input.action === 'update'
        ? spoken(ctx, input.title ?? goal.title, input.author_words)
        : undefined,
    );
    if (pending === undefined) throw new ToolError(`沒有改。${reply}`);
    return {
      fixed: pending,
      work: null,
      question: {
        update: t('要改這個提醒嗎？', '要改这个提醒吗？', 'Change this reminder?'),
        pause: t('要暫停這個提醒嗎？', '要暂停这个提醒吗？', 'Pause this reminder?'),
        resume: t('要恢復這個提醒嗎？', '要恢复这个提醒吗？', 'Resume this reminder?'),
      }[input.action],
      subject:
        input.title === undefined || input.title === goal.title
          ? goal.title
          : `${goal.title} → ${input.title}`,
      effects:
        plan === undefined || input.action === 'pause'
          ? []
          : [describeReminder(plan.rule, ctx.lang, ctx.now)],
      confirm_label: {
        update: t('改提醒', '改提醒', 'Change it'),
        pause: t('暫停', '暂停', 'Pause'),
        resume: t('恢復', '恢复', 'Resume'),
      }[input.action],
    };
  },
  run: (input, ctx, call) => {
    const { t } = ctx;
    const goal = goalOf(input.reminder_id, ctx);
    const on = (): { id: string; goal: string } | null => {
      const now = ctx.reminders.list(ctx.actor);
      const names = new Set([goal.title, input.title ?? goal.title]);
      const rule = now.rules.find(
        (r) => r.authorized && names.has(now.goals.find((g) => g.id === r.goal_id)?.title ?? ''),
      );
      return rule === undefined ? null : { id: rule.id, goal: rule.goal_id };
    };
    const { save, result } = saving(call);
    ctx.db
      .transaction(() => {
        const before = on();
        const fixed = call.fixed as ReminderPending | undefined;
        if (fixed && isPast(fixed)) throw new ToolError('時間已經過了，沒有改。', tooLate(t));
        const outcome = fixed
          ? {
              mutated: true,
              reply: confirmReminder(ctx.reminders, ctx.actor, fixed, ctx.lang),
            }
          : executeReminder(
              ctx.reminders,
              ctx.actor,
              reminderInput(ACTIONS[input.action], { ...input, query: goal.title }),
              ctx.lang,
              ctx.zone,
              input.action === 'update'
                ? spoken(ctx, input.title ?? goal.title, input.author_words)
                : undefined,
            );
        if (!outcome.mutated) throw new ToolError(`沒有改。${outcome.reply}`);
        const after = on();
        const rule = ctx.reminders.list(ctx.actor).rules.find((r) => r.id === after?.id);
        const name = input.title ?? goal.title;
        save({
          data: { done: true, result: outcome.reply },
          detail: name,
          done: [
            {
              work_id: null,
              undo: {
                kind: 'reminder',
                goal_id: goal.id,
                before: before?.id ?? null,
                after: after?.id ?? null,
              },
              change: {
                what: 'reminder',
                label: {
                  update: t('提醒改好了', '提醒改好了', 'Reminder changed'),
                  pause: t('提醒暫停了', '提醒暂停了', 'Reminder paused'),
                  resume: t('提醒恢復了', '提醒恢复了', 'Reminder resumed'),
                }[input.action],
                note:
                  name +
                  (rule === undefined ? '' : ` · ${describeReminder(rule, ctx.lang, ctx.now)}`),
                platform: null,
                state: 'done',
                from_revision: null,
                to_revision: null,
              },
            },
          ],
        });
      })
      .immediate();
    return result();
  },
});

function memoryAllowed(ctx: ToolContext): void {
  if (ctx.turn.memory_mode === 'off' || ctx.turn.memory_mode === 'read_only')
    throw new ToolError('作者這次沒有開放更動記憶，沒有動。告訴作者可以在記憶設定裡打開。');
}
const scopeName = (scope: z.output<typeof MemoryScopeSchema>, { t }: ToolContext): string =>
  ({
    personal: t(
      '個人 · 所有作品都會參考',
      '个人 · 所有作品都会参考',
      'Personal · used for all works',
    ),
    project: t('只用在這個項目', '只用在这个项目', 'Only for this project'),
    work: t('只用在這件作品', '只用在这件作品', 'Only for this work'),
    session: t('只用在這次對話', '只用在这次对话', 'Only for this conversation'),
  })[scope];

const remember = tool({
  name: 'memory_save',
  label: (t) => t('記住', '记住', 'Remember'),
  level: 'confirm',
  covers: [],
  description:
    '記住作者明確要你記的偏好、決定或事實（「記一下」「以後都…」）。會先顯示確認卡。只是聊到的事不要記。',
  schema: z.strictObject({
    content: z.string().trim().min(1).max(2000).describe('要記的內容，用作者的說法，一條一件事'),
    scope: MemoryScopeSchema.optional().describe(
      '作者說了範圍才給：personal 個人、project 目前項目、work 目前作品、session 這次對話',
    ),
    author_words,
  }),
  kind: () => 'memory',
  run: ({ content, scope: asked }, ctx) => {
    const { t, turn } = ctx;
    memoryAllowed(ctx);
    const scope = asked ?? (turn.project_id ? 'project' : turn.work_id ? 'work' : 'personal');
    const missing =
      (scope === 'project' && !turn.project_id && '請作者先選項目') ||
      (scope === 'work' && !turn.work_id && '請作者先打開作品') ||
      (scope === 'session' && !turn.session_id && '這裡沒有可以記的對話範圍');
    if (missing) throw new ToolError(`不能用這個範圍：${missing}。`);
    return {
      data: { waiting_for_author: true, content, scope, note: WAITING },
      detail: content.slice(0, 60),
      propose: {
        about: `memory:${content}`,
        pending: { kind: 'memory', data: { op: 'remember', scope, content } },
        card: {
          action: 'memory',
          question: t('要記住這條嗎？', '要记住这条吗？', 'Remember this?'),
          subject: content,
          works: [],
          works_total: 0,
          when: null,
          next_run_at: null,
          effects: [scopeName(scope, ctx)],
          cost_max_usd: null,
          undoable: true,
          confirm_label: t('記住', '记住', 'Remember'),
        },
      },
    };
  },
});

const changeMemory = tool({
  name: 'memory_change',
  label: (t) => t('更動記憶', '更动记忆', 'Change a memory'),
  level: 'confirm',
  kind: () => 'stop',
  covers: [],
  description: '更正或忘記一條已有的記憶。先用 memories_list 查 id；會先顯示確認卡。',
  schema: z
    .strictObject({
      memory_id: z.uuid(),
      action: z.enum(['correct', 'forget']),
      content: z.string().trim().min(1).max(2000).optional().describe('correct 用：改成的完整內容'),
      author_words,
    })
    .refine((v) => v.action === 'forget' || v.content !== undefined, 'correct 要給 content'),
  run: ({ memory_id, action, content }, ctx) => {
    const { t } = ctx;
    memoryAllowed(ctx);
    const item = ctx.memory.eligible(ctx.turn).find((i) => i.id === memory_id);
    if (item === undefined) throw new ToolError('沒有這條記憶。先用 memories_list 查 id。');
    const base = { id: item.id, revision: item.revision };
    const forget = action === 'forget';
    return {
      data: { waiting_for_author: true, action, memory: item.content, content, note: WAITING },
      used: [{ kind: 'memory', id: item.id, title: '', revision: String(item.revision) }],
      propose: {
        about: `memory:${item.id}`,
        pending: {
          kind: 'memory',
          data: forget
            ? { op: 'forget', ...base }
            : { op: 'correct', ...base, content: content ?? '' },
        },
        card: {
          action: 'memory',
          question: forget
            ? t('要忘記這條嗎？', '要忘记这条吗？', 'Forget this?')
            : t('要改成這樣嗎？', '要改成这样吗？', 'Change it to this?'),
          subject: forget ? item.content : `${item.content}\n→ ${content ?? ''}`,
          works: [],
          works_total: 0,
          when: null,
          next_run_at: null,
          effects: [
            forget
              ? t(
                  '之後不再參考，不能復原',
                  '之后不再参考，不能恢复',
                  'No longer used; cannot be undone',
                )
              : scopeName(item.scope, ctx),
          ],
          cost_max_usd: null,
          undoable: false,
          confirm_label: forget ? t('忘記', '忘记', 'Forget') : t('更正', '更正', 'Change'),
        },
      },
    };
  },
});

export const WRITE_TOOLS = [
  create,
  edit,
  fill,
  watch,
  remind,
  changeReminder,
  remember,
  changeMemory,
  scheduleManage,
  ...ORGANIZE_TOOLS,
];
/** Tools after which the author's message is an instruction, not something to learn from. */
export const ORDER_TOOLS: ReadonlySet<string> = new Set([
  remind.name,
  changeReminder.name,
  remember.name,
  changeMemory.name,
  scheduleManage.name,
  ...ORGANIZE_TOOLS.map((t) => t.name),
]);
