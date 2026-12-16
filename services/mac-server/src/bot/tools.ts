import type { QueryPlan } from '../memory/semantic.js';
import {
  WorkTypeSchema,
  type BotSendRequest,
  type BotTask,
  type MemoryScope,
} from '@qiu-creator/contracts';
import { fold } from '../memory/retrieval.js';
import type { MemoryService, Turn } from '../memory/service.js';
import type { WorkService } from '../works/work-service.js';
import type { ProjectService } from '../projects/project-service.js';
import type { ReminderPending } from './reminder-tools.js';
import type { Decision } from './planner.js';
import { ServiceError } from '../errors.js';

export type Pending =
  { kind: 'reminder'; data: ReminderPending } | { kind: 'memory'; data: MemoryChange };
type MemoryChange =
  | { op: 'remember'; scope: MemoryScope; content: string }
  | { op: 'correct'; id: string; revision: number; content: string }
  | { op: 'forget'; id: string; revision: number };
export function language(input: Pick<BotSendRequest, 'language' | 'interface_language'>) {
  return input.language && input.language !== 'follow'
    ? input.language
    : (input.interface_language ?? 'zh-Hant');
}
export function translate(input: Pick<BotSendRequest, 'language' | 'interface_language'>) {
  const lang = language(input);
  return (traditional: string, simplified: string, en: string) =>
    lang === 'en' ? en : lang === 'zh-Hans' ? simplified : traditional;
}
export function library(
  works: WorkService,
  projects: ProjectService,
  input: BotSendRequest,
  d: Decision,
): { reply: string; results?: BotTask['results'] } {
  const t = translate(input);
  const matches = projects
    .list()
    .filter(
      (p) =>
        !p.archived &&
        (!input.project_id || p.id === input.project_id) &&
        (!d.project || fold(p.name) === fold(d.project)),
    );
  const project = input.project_id || d.project ? matches[0] : undefined;
  if ((input.project_id || d.project) && matches.length !== 1)
    return {
      reply: t(
        '請指定完整且唯一的項目名稱。',
        '请指定完整且唯一的项目名称。',
        'Please specify one exact project name.',
      ),
    };
  const filter = { scope: 'active' as const, project_id: project?.id, q: d.query || undefined };
  const counts = works.facets(filter).by_type_status;
  const labels = {
    article: t('文章', '文章', 'Articles'),
    image: t('圖片', '图片', 'Images'),
    video: t('影片', '视频', 'Videos'),
    mixed: t('混合', '混合', 'Mixed'),
  };
  const types = d.work_type ? [d.work_type] : WorkTypeSchema.options;
  const summary = types.map((type) => {
    const byStatus = counts[type] ?? {};
    return {
      label: labels[type],
      n: d.work_status
        ? (byStatus[d.work_status] ?? 0)
        : Object.values(byStatus).reduce((a, b) => a + b, 0),
    };
  });
  const total = summary.reduce((a, b) => a + b.n, 0);
  const status = d.work_status
    ? {
        drafting: t('草稿', '草稿', 'Drafts'),
        in_review: t('審閱中', '审阅中', 'In review'),
        ready: t('就緒', '就绪', 'Ready'),
        published: t('已發布', '已发布', 'Published'),
      }[d.work_status]
    : '';
  const heading = [project?.name, status, d.query].filter(Boolean).join(' · ');
  const n = String(total);
  const reply =
    (heading ? heading + '\n' : '') +
    t('共 ' + n + ' 件作品', '共 ' + n + ' 件作品', n + ' works') +
    '\n' +
    summary.map((x) => x.label + ' ' + String(x.n)).join(' · ');
  if (d.action === 'works_count' || !total) return { reply };
  const results = works
    .list({
      ...filter,
      type: d.work_type || undefined,
      status: d.work_status || undefined,
      limit: 10,
    })
    .items.map(({ id, title, type }) => ({ id, title, type }));
  const more =
    total > results.length
      ? t(
          '顯示前 10 件，可再縮小範圍。',
          '显示前 10 件，可再缩小范围。',
          'Showing the first 10. Narrow your search for more.',
        )
      : '';
  return { reply: more ? reply + '\n' + more : reply, results };
}

export async function planMemory(
  m: MemoryService,
  turn: Turn,
  input: BotSendRequest,
  d: Decision,
  job: string | undefined,
  readPlan?: QueryPlan | null,
): Promise<{ reply: string; pending?: Pending }> {
  const t = translate(input);
  if (
    turn.memory_mode === 'off' ||
    (turn.memory_mode === 'read_only' && d.action !== 'memory_list')
  )
    return {
      reply: t(
        '本次未允許此記憶操作。',
        '本次未允许此记忆操作。',
        'This memory operation is disabled for this turn.',
      ),
    };
  const need = t(
    '請指定要記住的內容和適用範圍。',
    '请指定要记住的内容和适用范围。',
    'Specify the content and scope of the memory.',
  );
  const labels = {
    personal: t('個人', '个人', 'Personal'),
    project: t('項目', '项目', 'Project'),
    work: t('作品', '作品', 'Work'),
    session: t('本次對話', '本次对话', 'Conversation'),
  };
  if (d.action === 'memory_remember') {
    const scope = d.scope || (turn.project_id ? 'project' : turn.work_id ? 'work' : 'personal');
    if (
      !d.content ||
      (scope === 'project' && !turn.project_id) ||
      (scope === 'work' && !turn.work_id) ||
      (scope === 'session' && !turn.session_id)
    )
      return { reply: need };
    return {
      reply: t('記住', '记住', 'Remember') + ' · ' + labels[scope] + '\n' + d.content,
      pending: { kind: 'memory', data: { op: 'remember', scope, content: d.content } },
    };
  }
  const selection = d.query
    ? await m.pipeline.search(
        turn,
        {
          memory: 'lookup',
          query: d.query,
          attribute: readPlan?.attribute ?? '',
          summary: false,
          platform: readPlan?.platform ?? null,
          history: false,
          documents: null,
          deny: readPlan?.deny ?? [],
        },
        d.scope || undefined,
      )
    : null;
  if (selection?.decision === 'unavailable')
    return {
      reply: t(
        '語意檢索暫時無法使用，請從記憶設定核對。',
        '语义检索暂时无法使用，请从记忆设置核对。',
        'Semantic search unavailable. Review memory settings.',
      ),
    };
  if (selection?.decision === 'conflict')
    return {
      reply: t(
        '記憶條件互相衝突，請指定要處理的項目。',
        '记忆条件互相冲突，请指定要处理的项目。',
        'Please clarify the conflicting memories.',
      ),
    };
  const rows = selection?.items ?? m.eligible(turn).filter((i) => !d.scope || d.scope === i.scope);
  const shown = rows.slice(0, 10);
  if (!shown.length)
    return {
      reply: t(
        '目前範圍沒有符合的記憶。',
        '当前范围没有符合的记忆。',
        'No matching memories in this scope.',
      ),
    };
  m.track(
    turn.ref,
    [
      ...m.used(turn.ref),
      ...shown.map((i) => ({
        id: i.id,
        revision: String(i.revision),
        kind: 'memory' as const,
        title: '',
      })),
    ],
    job,
  );
  m.pipeline.reviews.recordUse(
    turn.ref,
    'cited',
    m.used(turn.ref).filter((u) => shown.some((i) => i.id === u.id)),
  );
  const list = shown.map((i) => labels[i.scope] + ' · ' + i.content).join('\n');
  if (d.action === 'memory_list') return { reply: list };
  const item = shown[0];
  if (!d.query || rows.length !== 1 || !item)
    return {
      reply: t('請指定其中一條記憶。', '请指定其中一条记忆。', 'Specify one memory.') + '\n' + list,
    };
  const { id, revision } = item;
  if (d.action === 'memory_forget')
    return {
      reply: t('忘記', '忘记', 'Forget') + ' · ' + list,
      pending: { kind: 'memory', data: { op: 'forget', id, revision } },
    };
  if (!d.content) return { reply: need };
  return {
    reply: list + '\n→ ' + d.content,
    pending: { kind: 'memory', data: { op: 'correct', id, revision, content: d.content } },
  };
}

export function confirmMemory(
  m: MemoryService,
  turn: Turn,
  input: BotSendRequest,
  change: MemoryChange,
) {
  const t = translate(input);
  const stale = () => new ServiceError(409, 'revision_conflict', 'Memory or scope changed');
  if (turn.memory_mode === 'read_only' || turn.memory_mode === 'off') throw stale();
  let id: string;
  if (change.op === 'remember') id = m.rememberBot(turn, change.scope, change.content);
  else {
    id = change.id;
    if (!m.eligible(turn).some((i) => i.id === id && i.revision === change.revision)) throw stale();
    m.apply(change);
  }
  const current = m.eligible(turn).find((i) => i.id === id);
  if (change.op === 'forget') {
    if (current) throw stale();
    return t('已忘記這條記憶。', '已忘记这条记忆。', 'Memory forgotten.');
  }
  if (!current || current.content !== change.content) throw stale();
  return change.op === 'correct'
    ? t('已更正記憶。', '已更正记忆。', 'Memory corrected.')
    : t('已記住。', '已记住。', 'Memory saved.');
}
