import {
  charCount,
  PlatformSchema,
  platformFields,
  ProjectRulesSchema,
  PublishFieldSchema,
  ruleMax,
  WorkAssetRoleSchema,
  WorkStatusSchema,
  type Platform,
  type PublishField,
  type WorkAssetRole,
  type WorkStatus,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import { fold } from '../../memory/retrieval.js';
import { groupsOf } from '../../projects/project-groups.js';
import { isTypedWork } from '../../works/typed-media.js';
import { PLATFORM_NAMES, platformName, projectOf, rowOf, rowsOf } from './find.js';
import { platformsFor } from './platform-text.js';
import { workOf } from './read-tools.js';
import { unpack, type Row } from './state.js';
import {
  tool,
  ToolError,
  type Done,
  type GroupAssignmentSnapshot,
  type Preview,
  type ProjectSnapshot,
  type ToolContext,
  type ToolOutcome,
  type Undo,
  type WorkLinkEntry,
} from './tool.js';
import { reverse, reversible } from './undo.js';

const BATCH_CONFIRM_THRESHOLD = 5;

const author_words = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe('照抄作者這次訊息裡要求做這件事的那一句。沒有這樣的話就不能用這個工具');
const author_wants = z
  .enum(['do_now', 'see_first', 'unsure'])
  .describe(
    '作者這次的意思。do_now：明確要你現在就改，沒有別的保留。see_first：想先看、先確認、看過再決定。unsure：轉述、舉例、假設，或你不確定要不要改、改哪一篇',
  );
const workId = z.uuid().describe('作品 id，只能用工具或對話裡給過的');
const tagItem = z.string().trim().min(1).max(64);
const shortName = z.string().trim().min(1).max(120);

const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)];

const STATUS_NAMES: Record<WorkStatus, [string, string, string]> = {
  drafting: ['草稿', '草稿', 'draft'],
  in_review: ['審閱中', '审阅中', 'in review'],
  ready: ['待發布', '待发布', 'ready'],
  published: ['已發布', '已发布', 'published'],
};

const FIELD_LABELS: Record<PublishField, [string, string, string]> = {
  title: ['標題', '标题', 'title'],
  tags: ['標籤', '标签', 'tags'],
  summary: ['描述', '描述', 'description'],
  cover: ['封面', '封面', 'cover'],
};

/** Resolves a project and optional group by name (or unique group name across live projects). */
export function resolveProjectAndGroup(
  projectName: string | undefined,
  groupName: string | undefined,
  ctx: ToolContext,
): {
  project: ReturnType<typeof projectOf> | undefined;
  group: ReturnType<typeof groupsOf>[number] | undefined;
} {
  if (projectName !== undefined) {
    const project = projectOf(projectName, ctx);
    if (groupName === undefined) return { project, group: undefined };
    const group = matchGroup(project.id, project.name, groupName, ctx);
    return { project, group };
  }
  if (groupName === undefined) {
    if (ctx.input.project_id === undefined) return { project: undefined, group: undefined };
    const open = ctx.projects.list().find((p) => p.id === ctx.input.project_id);
    return { project: open, group: undefined };
  }
  const wanted = fold(groupName);
  const candidates = ctx.projects
    .list()
    .filter((p) => !p.archived)
    .flatMap((p) => {
      const groups = groupsOf(ctx.db, p.id);
      const exact = groups.find((g) => fold(g.name) === wanted);
      if (exact !== undefined) return [{ project: p, group: exact, exact: true }];
      const partial = groups.filter(
        (g) => fold(g.name).includes(wanted) || wanted.includes(fold(g.name)),
      );
      return partial.length === 1 && partial[0] !== undefined
        ? [{ project: p, group: partial[0], exact: false }]
        : [];
    });
  const inContext =
    ctx.input.project_id === undefined
      ? undefined
      : candidates.find((c) => c.project.id === ctx.input.project_id);
  if (inContext !== undefined) return { project: inContext.project, group: inContext.group };
  const exacts = candidates.filter((c) => c.exact);
  const chosen = exacts.length === 1 ? exacts[0] : candidates.length === 1 ? candidates[0] : null;
  if (chosen !== null && chosen !== undefined) {
    return { project: chosen.project, group: chosen.group };
  }
  if (candidates.length > 1) {
    const names = candidates.map((c) => `「${c.project.name}」`).join('、');
    throw new ToolError(`好幾個項目都有叫「${groupName}」的分組：${names}。請先指定 project。`);
  }
  throw new ToolError(
    `找不到「${groupName}」這個分組。先用 projects_list 核對項目與分組名稱，或先建立分組。`,
  );
}

function matchGroup(
  projectId: string,
  projectTitle: string,
  groupName: string,
  ctx: ToolContext,
): ReturnType<typeof groupsOf>[number] {
  const groups = groupsOf(ctx.db, projectId);
  const wanted = fold(groupName);
  const exact = groups.find((g) => fold(g.name) === wanted);
  if (exact !== undefined) return exact;
  const near = groups.filter((g) => fold(g.name).includes(wanted) || wanted.includes(fold(g.name)));
  if (near.length === 1 && near[0] !== undefined) return near[0];
  const existing = groups.map((g) => g.name).join('、') || '（還沒有分組）';
  throw new ToolError(`項目「${projectTitle}」裡沒有「${groupName}」分組。現有分組：${existing}。`);
}

function currentLinks(workId: string, ctx: ToolContext): WorkLinkEntry[] {
  return ctx.assets.workAssets(workId).map((x) => ({ asset_id: x.asset.id, role: x.role }));
}

function snapshotGroupAssignment(
  projectId: string,
  workIds: readonly string[],
  groupIds: readonly string[],
  ctx: ToolContext,
): GroupAssignmentSnapshot {
  const allGroups = groupsOf(ctx.db, projectId);
  const wantedGroups = new Set(groupIds);
  const groups = allGroups
    .filter((g) => wantedGroups.has(g.id))
    .map((g) => ({ group_id: g.id, work_ids: [...g.work_ids] }));
  const members = workIds.map((id) => {
    const row = ctx.db
      .prepare<[string, string], { group_id: string | null }>(
        'SELECT group_id FROM work_projects WHERE work_id = ? AND project_id = ?',
      )
      .get(id, projectId);
    return { work_id: id, group_id: row?.group_id ?? null };
  });
  return { groups, members };
}

const restoreVersion = tool({
  name: 'work_restore_version',
  label: (t) => t('恢復舊版本', '恢复旧版本', 'Restore a version'),
  level: 'undo',
  covers: ['work_restore_revision'],
  description:
    '把一件作品恢復到先前的某個歷史版本（會保留目前內容為新快照，隨時可再撤銷）。先用 work_history 或 work_read 查 revision_id。如果是撤銷剛才在對話裡做的改動（含標籤、狀態、項目），優先用 last_change_undo。',
  schema: z.strictObject({
    work_id: workId,
    revision_id: z.uuid().describe('要恢復到的歷史版本 id'),
    author_wants,
    author_words,
  }),
  kind: () => 'edit',
  target: ({ work_id }) => ({ work: work_id }),
  preview: ({ work_id, revision_id }, ctx): Preview => {
    const { t } = ctx;
    const work = workOf(work_id, ctx);
    ctx.works.revision(work_id, revision_id);
    return {
      work: work.id,
      base: work.current_revision_id,
      question: t(
        '要恢復到這個舊版本嗎？',
        '要恢复到这个旧版本吗？',
        'Restore this earlier version?',
      ),
      subject: `《${work.title}》`,
      effects: [
        t(
          '目前的內容會先留一份快照，之後仍可復原',
          '目前的内容会先留一份快照，之后仍可恢复',
          'A snapshot of the current version is kept so you can still undo',
        ),
      ],
      confirm_label: t('恢復版本', '恢复版本', 'Restore'),
    };
  },
  run: ({ work_id, revision_id }, ctx) => {
    const { t } = ctx;
    const work = workOf(work_id, ctx);
    if (work.current_revision_id === revision_id) {
      throw new ToolError('現在已經是這個版本，沒有東西要恢復。');
    }
    ctx.works.revision(work_id, revision_id);
    const beforeRev = work.current_revision_id;
    const restored = ctx.works.restore(work_id, revision_id, beforeRev);
    return {
      data: {
        done: true,
        work_id: work.id,
        title: restored.title,
        revision: restored.current_revision_id,
      },
      ...(ctx.seen[work.id] === undefined
        ? {}
        : { seen: { id: work.id, revision: restored.current_revision_id } }),
      work: { id: work.id, title: restored.title, revision: restored.current_revision_id },
      detail: restored.title,
      done: [
        {
          work_id: work.id,
          undo: {
            kind: 'text',
            work_id: work.id,
            before: beforeRev,
            after: restored.current_revision_id,
          },
          change: {
            what: 'body',
            label: t('已恢復到舊版本', '已恢复到旧版本', 'Restored earlier version'),
            note: `《${restored.title}》`,
            platform: null,
            state: 'done',
            from_revision: beforeRev,
            to_revision: restored.current_revision_id,
          },
        },
      ],
    };
  },
});

const updateMeta = tool({
  name: 'works_update_meta',
  label: (t) => t('更新狀態或標籤', '更新状态或标签', 'Update status or tags'),
  level: 'undo',
  covers: ['work_update_meta', 'works_batch'],
  description:
    '修改 1 件或多件作品的狀態（drafting 草稿、in_review 審閱中／待審核、ready 待發布、published 已發布）與標籤（add_tags 新增、remove_tags 移除、set_tags 整組替換）。少於 5 件且作者明確要求時直接生效；5 件以上會先顯示批次確認卡。',
  schema: z
    .strictObject({
      work_ids: z.array(workId).min(1).max(200),
      status: WorkStatusSchema.optional().describe(
        'drafting 草稿、in_review 審閱中（待審核）、ready 待發布、published 已發布',
      ),
      add_tags: z.array(tagItem).min(1).max(64).optional().describe('要加上的標籤（保留原有標籤）'),
      remove_tags: z.array(tagItem).min(1).max(64).optional().describe('要拿掉的標籤'),
      set_tags: z
        .array(tagItem)
        .max(64)
        .optional()
        .describe('只有作者要求把標籤整組換成這幾個時才給；一般加減標籤用 add_tags / remove_tags'),
      author_wants,
      author_words,
    })
    .refine(
      (v) =>
        v.status !== undefined ||
        v.add_tags !== undefined ||
        v.remove_tags !== undefined ||
        v.set_tags !== undefined,
      '至少要指定 status、add_tags、remove_tags 或 set_tags 之一',
    )
    .refine(
      (v) => v.set_tags === undefined || (v.add_tags === undefined && v.remove_tags === undefined),
      'set_tags 不能和 add_tags 或 remove_tags 同時給',
    ),
  kind: () => 'organize',
  target: ({ work_ids }) => {
    const ids = uniqueIds(work_ids);
    return ids.length === 1 && ids[0] !== undefined ? { work: ids[0] } : null;
  },
  needsConfirm: ({ work_ids }) => uniqueIds(work_ids).length >= BATCH_CONFIRM_THRESHOLD,
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const ids = uniqueIds(input.work_ids);
    const works = ids.map((id) => workOf(id, ctx));
    const dated = ctx.works.dated({ ids });
    const rows = rowsOf(dated, ctx);
    const parts: string[] = [];
    if (input.status !== undefined) {
      parts.push(
        t(
          `狀態改為「${t(...STATUS_NAMES[input.status])}」`,
          `状态改为「${t(...STATUS_NAMES[input.status])}」`,
          `Set status to ${t(...STATUS_NAMES[input.status])}`,
        ),
      );
    }
    if (input.add_tags !== undefined) {
      parts.push(
        t(
          `加上標籤：${input.add_tags.join('、')}`,
          `加上标签：${input.add_tags.join('、')}`,
          `Add tags: ${input.add_tags.join(', ')}`,
        ),
      );
    }
    if (input.remove_tags !== undefined) {
      parts.push(
        t(
          `移除標籤：${input.remove_tags.join('、')}`,
          `移除标签：${input.remove_tags.join('、')}`,
          `Remove tags: ${input.remove_tags.join(', ')}`,
        ),
      );
    }
    if (input.set_tags !== undefined) {
      parts.push(
        t(
          `標籤設為：${input.set_tags.join('、') || '（無）'}`,
          `标签设为：${input.set_tags.join('、') || '（无）'}`,
          `Set tags to: ${input.set_tags.join(', ') || '(none)'}`,
        ),
      );
    }
    const batch = ids.length >= BATCH_CONFIRM_THRESHOLD;
    return {
      work: ids.length === 1 ? (ids[0] ?? null) : null,
      action: batch ? 'batch' : 'other',
      works: rows,
      works_total: works.length,
      question: batch
        ? t(
            `要一次修改這 ${String(works.length)} 件作品嗎？`,
            `要一次修改这 ${String(works.length)} 件作品吗？`,
            `Update all ${String(works.length)} works?`,
          )
        : t('要更新狀態或標籤嗎？', '要更新状态或标签吗？', 'Update status or tags?'),
      subject: parts.join(t('；', '；', '; ')),
      effects: [
        t(
          `共 ${String(works.length)} 件作品，之後仍可撤銷`,
          `共 ${String(works.length)} 件作品，之后仍可撤销`,
          `${String(works.length)} work(s); can be undone`,
        ),
      ],
      confirm_label: t('確認修改', '确认修改', 'Update'),
    };
  },
  run: async (input, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const ids = uniqueIds(input.work_ids);
    const works = ids.map((id) => workOf(id, ctx));
    const undoItems: Extract<Undo, { kind: 'meta' }>['items'] = [];
    let lastUpdated: { id: string; title: string; revision: string } | undefined;

    for (const current of works) {
      const wantTags =
        input.set_tags !== undefined ||
        input.add_tags !== undefined ||
        input.remove_tags !== undefined;
      let nextTags: string[] | undefined;
      if (input.set_tags !== undefined) {
        nextTags = [...new Set(input.set_tags)];
      } else if (wantTags) {
        const removeSet = new Set((input.remove_tags ?? []).map(fold));
        const kept = current.tags.filter((tag) => !removeSet.has(fold(tag)));
        const existingFolded = new Set(kept.map(fold));
        const added = (input.add_tags ?? []).filter((tag) => {
          const f = fold(tag);
          if (existingFolded.has(f)) return false;
          existingFolded.add(f);
          return true;
        });
        nextTags = [...kept, ...added];
      }
      if (nextTags !== undefined && nextTags.length > 64) {
        throw new ToolError(`《${current.title}》的標籤會超過 64 個上限，沒有修改。`);
      }
      const statusChanged = input.status !== undefined && input.status !== current.status;
      const tagsChanged =
        nextTags !== undefined && JSON.stringify(nextTags) !== JSON.stringify(current.tags);
      if (!statusChanged && !tagsChanged) {
        lastUpdated = {
          id: current.id,
          title: current.title,
          revision: current.current_revision_id,
        };
        continue;
      }
      const updated = await ctx.composer.patch(current.id, {
        base_revision: current.current_revision_id,
        ...(statusChanged && input.status !== undefined ? { status: input.status } : {}),
        ...(tagsChanged && nextTags !== undefined ? { tags: nextTags } : {}),
      });
      undoItems.push({
        work_id: current.id,
        before: {
          ...(statusChanged ? { status: current.status } : {}),
          ...(tagsChanged ? { tags: [...current.tags] } : {}),
        },
        after: {
          ...(statusChanged ? { status: updated.status } : {}),
          ...(tagsChanged ? { tags: [...updated.tags] } : {}),
        },
      });
      lastUpdated = {
        id: updated.id,
        title: updated.title,
        revision: updated.current_revision_id,
      };
    }

    const single = ids.length === 1 && lastUpdated !== undefined ? lastUpdated : undefined;
    const summaryParts: string[] = [];
    if (input.status !== undefined) summaryParts.push(t(...STATUS_NAMES[input.status]));
    if (input.add_tags !== undefined) summaryParts.push(`+${input.add_tags.join('、')}`);
    if (input.remove_tags !== undefined) summaryParts.push(`-${input.remove_tags.join('、')}`);
    if (input.set_tags !== undefined) summaryParts.push(input.set_tags.join('、') || '無標籤');

    return {
      data: {
        done: undoItems.length > 0,
        updated: undoItems.length,
        total: ids.length,
        ...(input.status === undefined ? {} : { status: input.status }),
      },
      ...(single !== undefined && ctx.seen[single.id] !== undefined
        ? { seen: { id: single.id, revision: single.revision } }
        : {}),
      ...(single === undefined ? {} : { work: single }),
      detail: single?.title ?? `${String(undoItems.length)} 件`,
      ...(undoItems.length === 0
        ? {}
        : {
            done: [
              {
                work_id: single?.id ?? null,
                undo: { kind: 'meta', items: undoItems },
                change: {
                  what: 'other',
                  label:
                    input.status !== undefined &&
                    input.add_tags === undefined &&
                    input.remove_tags === undefined &&
                    input.set_tags === undefined
                      ? t('狀態改好了', '状态改好了', 'Status updated')
                      : input.status === undefined
                        ? t('標籤改好了', '标签改好了', 'Tags updated')
                        : t('狀態和標籤改好了', '状态和标签改好了', 'Status and tags updated'),
                  note:
                    (single !== undefined
                      ? `《${single.title}》`
                      : `${String(undoItems.length)} 件`) +
                    (summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ''),
                  platform: null,
                  state: 'done',
                  from_revision: null,
                  to_revision: null,
                },
              },
            ],
          }),
    };
  },
});

const trashWorks = tool({
  name: 'works_trash',
  label: (t) => t('移到回收站', '移到回收站', 'Move to trash'),
  level: 'confirm',
  covers: ['work_trash'],
  description:
    '把 1 件或多件作品移到回收站（最近刪除，保留 30 天可還原）。一律先顯示確認卡，等作者按確認才執行，所以不要在回覆裡說已經刪掉。注意：這裡不提供永久刪除或清空回收站；如果作者要求永久刪除，不要呼叫這個工具，直接說明不能永久刪除。',
  schema: z.strictObject({
    work_ids: z.array(workId).min(1).max(200),
    author_words,
  }),
  kind: () => 'organize',
  target: ({ work_ids }) => {
    const ids = uniqueIds(work_ids);
    return ids.length === 1 && ids[0] !== undefined ? { work: ids[0] } : null;
  },
  preview: ({ work_ids }, ctx): Preview => {
    const { t } = ctx;
    if (/永久删|彻底删|清空回收站|permanently delete|empty trash/iu.test(fold(ctx.words))) {
      throw new ToolError(
        '不能永久刪除或清空回收站，也沒有把原稿移到回收站代替。請直接告訴作者永久刪除需要自己到回收站處理。',
      );
    }
    const ids = uniqueIds(work_ids);
    const works = ids.map((id) => workOf(id, ctx));
    const rows = rowsOf(ctx.works.dated({ ids }), ctx);
    return {
      work: ids.length === 1 ? (ids[0] ?? null) : null,
      action: 'trash',
      works: rows,
      works_total: works.length,
      question:
        works.length === 1
          ? t(
              `要把《${works[0]?.title ?? ''}》移到回收站嗎？`,
              `要把《${works[0]?.title ?? ''}》移到回收站吗？`,
              `Move “${works[0]?.title ?? ''}” to Recently Deleted?`,
            )
          : t(
              `要把這 ${String(works.length)} 件作品移到回收站嗎？`,
              `要把这 ${String(works.length)} 件作品移到回收站吗？`,
              `Move these ${String(works.length)} works to Recently Deleted?`,
            ),
      subject: works.map((w) => `《${w.title}》`).join('、'),
      effects: [
        t(
          '在最近刪除保留 30 天，隨時可以還原，不會永久刪除',
          '在最近删除保留 30 天，随时可以还原，不会永久删除',
          'Kept in Recently Deleted for 30 days and can be restored anytime',
        ),
      ],
      confirm_label: t('移到回收站', '移到回收站', 'Move to Trash'),
    };
  },
  run: async ({ work_ids }, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const ids = uniqueIds(work_ids);
    const targets = ids.map((id) => {
      const w = workOf(id, ctx);
      return { id: w.id, title: w.title, revision: w.current_revision_id };
    });
    if (targets.length === 1 && targets[0] !== undefined) {
      await ctx.trash.trash(targets[0].id, targets[0].revision);
    } else {
      const res = await ctx.trash.batch({
        action: 'trash',
        items: targets.map((x) => ({ id: x.id, base_revision: x.revision })),
      });
      if (res.failed > 0) {
        throw new ToolError('部分作品狀態剛才有變動，移到回收站時未全部完成。');
      }
    }
    return {
      data: { done: true, trashed: targets.length },
      detail: targets.length === 1 ? (targets[0]?.title ?? '') : `${String(targets.length)} 件`,
      done: [
        {
          work_id: targets.length === 1 ? (targets[0]?.id ?? null) : null,
          undo: {
            kind: 'trash',
            items: targets.map((x) => ({ work_id: x.id, revision: x.revision })),
          },
          change: {
            what: 'other',
            label: t('已移到回收站', '已移到回收站', 'Moved to Recently Deleted'),
            note:
              targets.length === 1
                ? `《${targets[0]?.title ?? ''}》`
                : `${String(targets.length)} 件`,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

const restoreWorks = tool({
  name: 'works_restore',
  label: (t) => t('從回收站還原', '从回收站还原', 'Restore from trash'),
  level: 'undo',
  covers: ['work_restore'],
  description:
    '把回收站裡的作品還原回作品庫。先用 works_find（trash=true）查回收站裡的作品 id。少於 5 件直接還原；5 件以上會先顯示確認卡。',
  schema: z.strictObject({
    work_ids: z.array(workId).min(1).max(200),
    author_wants,
    author_words,
  }),
  kind: () => 'organize',
  needsConfirm: ({ work_ids }) => uniqueIds(work_ids).length >= BATCH_CONFIRM_THRESHOLD,
  preview: ({ work_ids }, ctx): Preview => {
    const { t } = ctx;
    const ids = uniqueIds(work_ids);
    const trashed = ctx.works.dated({ ids, scope: 'trash' });
    if (trashed.length !== ids.length) {
      throw new ToolError('有些作品不在回收站裡。先用 works_find（trash=true）確認 id。');
    }
    const rows = rowsOf(trashed, ctx);
    const batch = ids.length >= BATCH_CONFIRM_THRESHOLD;
    return {
      work: null,
      action: batch ? 'batch' : 'other',
      works: rows,
      works_total: trashed.length,
      question: t(
        `要從回收站還原這 ${String(trashed.length)} 件作品嗎？`,
        `要从回收站还原这 ${String(trashed.length)} 件作品吗？`,
        `Restore ${String(trashed.length)} work(s) from Recently Deleted?`,
      ),
      subject: trashed.map((w) => `《${w.title}》`).join('、'),
      effects: [
        t(
          '還原後回到原本的狀態、項目與版本歷史',
          '还原后回到原本的状态、项目与版本历史',
          'Restores original status, projects, and revision history',
        ),
      ],
      confirm_label: t('還原作品', '还原作品', 'Restore'),
    };
  },
  run: async ({ work_ids }, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const ids = uniqueIds(work_ids);
    const trashed = ctx.works.dated({ ids, scope: 'trash' });
    if (trashed.length !== ids.length) {
      throw new ToolError('有些作品不在回收站裡。先用 works_find（trash=true）確認 id。');
    }
    const targets = ids.map((id) => {
      const target = ctx.works.trashedTarget(id);
      return {
        id,
        title: trashed.find((w) => w.id === id)?.title ?? '',
        revision: target.currentRevision,
      };
    });
    if (targets.length === 1 && targets[0] !== undefined) {
      ctx.trash.restore(targets[0].id, targets[0].revision);
    } else {
      const res = await ctx.trash.batch({
        action: 'restore',
        items: targets.map((x) => ({ id: x.id, base_revision: x.revision })),
      });
      if (res.failed > 0) throw new ToolError('還原作品時有部分失敗，請重試。');
    }
    const single = targets.length === 1 ? targets[0] : undefined;
    return {
      data: {
        done: true,
        restored: targets.length,
        work_ids: targets.map((x) => x.id),
      },
      ...(single === undefined
        ? {}
        : { work: { id: single.id, title: single.title, revision: single.revision } }),
      detail: single?.title ?? `${String(targets.length)} 件`,
      done: [
        {
          work_id: single?.id ?? null,
          undo: {
            kind: 'restore_trash',
            items: targets.map((x) => ({ work_id: x.id, revision: x.revision })),
          },
          change: {
            what: 'other',
            label: t('已從回收站還原', '已从回收站还原', 'Restored from Recently Deleted'),
            note: single !== undefined ? `《${single.title}》` : `${String(targets.length)} 件`,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

const createProject = tool({
  name: 'project_create',
  label: (t) => t('建立項目', '建立项目', 'Create a project'),
  level: 'undo',
  covers: ['project_create'],
  description:
    '建立一個新項目，並可選擇順便把幾件作品加進這個新項目（不會把作品移出原本所在的項目）。少於 5 件作品直接生效；5 件以上先顯示確認卡。',
  schema: z.strictObject({
    name: shortName.describe('新項目的名稱'),
    description: z.string().trim().max(500).optional(),
    color: z.int().min(0).max(11).optional(),
    rules: ProjectRulesSchema.optional(),
    work_ids: z
      .array(workId)
      .min(1)
      .max(200)
      .optional()
      .describe('建立後順便加進這個項目的作品 id（保留作品原本的其他項目）'),
    author_wants,
    author_words,
  }),
  kind: () => 'organize',
  needsConfirm: ({ work_ids }) => uniqueIds(work_ids ?? []).length >= BATCH_CONFIRM_THRESHOLD,
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    if (ctx.projects.list().some((p) => fold(p.name) === fold(input.name))) {
      throw new ToolError(`已經有叫「${input.name}」的項目了，可以直接用 works_assign_projects。`);
    }
    const ids = uniqueIds(input.work_ids ?? []);
    ids.forEach((id) => workOf(id, ctx));
    const rows = ids.length === 0 ? [] : rowsOf(ctx.works.dated({ ids }), ctx);
    const batch = ids.length >= BATCH_CONFIRM_THRESHOLD;
    return {
      work: null,
      action: batch ? 'batch' : 'other',
      works: rows,
      works_total: rows.length,
      question: t(
        `要建立項目「${input.name}」嗎？`,
        `要建立项目「${input.name}」吗？`,
        `Create project “${input.name}”?`,
      ),
      subject: input.name,
      effects: [
        ids.length === 0
          ? t('新增一個空白項目', '新增一个空白项目', 'Creates an empty project')
          : t(
              `建立項目並加入 ${String(ids.length)} 件作品（不影響原有項目）`,
              `建立项目并加入 ${String(ids.length)} 件作品（不影响原有项目）`,
              `Creates project and adds ${String(ids.length)} work(s) without removing existing projects`,
            ),
      ],
      confirm_label: t('建立項目', '建立项目', 'Create'),
    };
  },
  run: (input, ctx): ToolOutcome => {
    const { t } = ctx;
    if (ctx.projects.list().some((p) => fold(p.name) === fold(input.name))) {
      throw new ToolError(`已經有叫「${input.name}」的項目了，可以直接用 works_assign_projects。`);
    }
    const ids = uniqueIds(input.work_ids ?? []);
    ids.forEach((id) => workOf(id, ctx));
    const created = ctx.db.transaction(() => {
      const project = ctx.projects.create({
        name: input.name,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.color === undefined ? {} : { color: input.color }),
        ...(input.rules === undefined ? {} : { rules: input.rules }),
      });
      if (ids.length > 0) {
        ctx.projects.batch({ work_ids: ids, add: [project.id], remove: [] });
      }
      return project;
    })();
    return {
      data: {
        done: true,
        project_id: created.id,
        name: created.name,
        added_works: ids.length,
      },
      detail: created.name,
      done: [
        {
          work_id: null,
          undo: { kind: 'project_create', project_id: created.id, revision: created.revision },
          change: {
            what: 'other',
            label: t('新項目建好了', '新项目建好了', 'Created project'),
            note:
              `「${created.name}」` +
              (ids.length > 0
                ? t(
                    `，已放入 ${String(ids.length)} 件作品`,
                    `，已放入 ${String(ids.length)} 件作品`,
                    `, added ${String(ids.length)} work(s)`,
                  )
                : ''),
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

function deletedProjectOf(nameOrId: string, ctx: ToolContext): { id: string; name: string } {
  const rows = ctx.db
    .prepare<[], { id: string; name: string }>(
      'SELECT id, name FROM projects WHERE deleted_at IS NOT NULL ORDER BY updated_at DESC',
    )
    .all();
  const wanted = fold(nameOrId);
  const exact = rows.find((r) => r.id === nameOrId || fold(r.name) === wanted);
  if (exact !== undefined) return exact;
  const partial = rows.filter((r) => fold(r.name).includes(wanted));
  if (partial.length === 1 && partial[0] !== undefined) return partial[0];
  throw new ToolError(`最近刪除的項目裡找不到「${nameOrId}」。`);
}

const manageProject = tool({
  name: 'project_manage',
  label: (t) => t('管理項目', '管理项目', 'Manage a project'),
  level: 'undo',
  covers: ['project_update', 'project_delete', 'project_restore'],
  description:
    '修改、封存、刪除或還原一個既有項目（改名、改簡介、封存／取消封存、設定規則、移到最近刪除、從最近刪除還原）。修改或刪除既有項目會先顯示確認卡（刪除項目不會刪掉裡面的作品）；還原已刪除的項目直接執行。',
  schema: z
    .strictObject({
      project: shortName.describe('既有項目的名稱（還原時填被刪除項目的名稱）'),
      action: z.enum(['update', 'delete', 'restore']),
      new_name: shortName.optional().describe('update 改名時給'),
      description: z.string().trim().max(500).optional(),
      color: z.int().min(0).max(11).optional(),
      archived: z.boolean().optional().describe('true 封存項目，false 取消封存'),
      rules: ProjectRulesSchema.optional(),
      author_wants,
      author_words,
    })
    .refine(
      (v) =>
        v.action !== 'update' ||
        v.new_name !== undefined ||
        v.description !== undefined ||
        v.color !== undefined ||
        v.archived !== undefined ||
        v.rules !== undefined,
      'update 至少要給一個要修改的欄位',
    ),
  kind: () => 'organize',
  needsConfirm: ({ action }) => action !== 'restore',
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    if (input.action === 'restore') {
      const target = deletedProjectOf(input.project, ctx);
      return {
        work: null,
        question: t(
          `要還原項目「${target.name}」嗎？`,
          `要还原项目「${target.name}」吗？`,
          `Restore project “${target.name}”?`,
        ),
        subject: target.name,
        effects: [
          t(
            '項目與原本的作品歸類會一併回來',
            '项目与原本的作品归类会一并回来',
            'Restores the project and its work memberships',
          ),
        ],
        confirm_label: t('還原項目', '还原项目', 'Restore'),
      };
    }
    const p = projectOf(input.project, ctx);
    if (input.action === 'delete') {
      return {
        work: null,
        action: 'trash',
        question: t(
          `要刪除項目「${p.name}」嗎？`,
          `要删除项目「${p.name}」吗？`,
          `Delete project “${p.name}”?`,
        ),
        subject: p.name,
        effects: [
          t(
            '項目裡的作品不會被刪除，30 天內可還原此項目',
            '项目里的作品不会被删除，30 天内可还原此项目',
            'Works inside are kept; the project can be restored for 30 days',
          ),
        ],
        confirm_label: t('刪除項目', '删除项目', 'Delete'),
      };
    }
    const changes: string[] = [];
    if (input.new_name !== undefined && input.new_name !== p.name)
      changes.push(`${p.name} → ${input.new_name}`);
    if (input.archived !== undefined)
      changes.push(
        input.archived
          ? t('封存項目', '封存项目', 'Archive project')
          : t('取消封存', '取消封存', 'Unarchive project'),
      );
    if (input.description !== undefined)
      changes.push(t('更新項目簡介', '更新项目简介', 'Update description'));
    if (input.rules !== undefined)
      changes.push(t('更新自動歸類規則', '更新自动归类规则', 'Update project rules'));
    return {
      work: null,
      question: t(
        `要修改項目「${p.name}」嗎？`,
        `要修改项目「${p.name}」吗？`,
        `Update project “${p.name}”?`,
      ),
      subject: changes.join(' · ') || p.name,
      effects: [t('修改後仍可撤銷', '修改后仍可撤销', 'Can be undone')],
      confirm_label: t('修改項目', '修改项目', 'Update'),
    };
  },
  run: (input, ctx): ToolOutcome => {
    const { t } = ctx;
    if (input.action === 'restore') {
      const target = deletedProjectOf(input.project, ctx);
      const restored = ctx.projects.restore(target.id);
      return {
        data: { done: true, project_id: restored.id, name: restored.name },
        detail: restored.name,
        done: [
          {
            work_id: null,
            undo: {
              kind: 'project_trash',
              project_id: restored.id,
              revision: restored.revision,
              deleted: false,
            },
            change: {
              what: 'other',
              label: t('項目已還原', '项目已还原', 'Project restored'),
              note: `「${restored.name}」`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }
    const p = ctx.projects.get(projectOf(input.project, ctx).id);
    if (input.action === 'delete') {
      const removed = ctx.projects.remove(p.id);
      return {
        data: { done: true, project_id: p.id, name: p.name, deleted: true },
        detail: p.name,
        done: [
          {
            work_id: null,
            undo: {
              kind: 'project_trash',
              project_id: p.id,
              revision: removed.revision,
              deleted: true,
            },
            change: {
              what: 'other',
              label: t('項目已移到最近刪除', '项目已移到最近删除', 'Project deleted'),
              note: `「${p.name}」`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }
    const emptyRules = ProjectRulesSchema.parse({});
    const before: ProjectSnapshot = {
      name: p.name,
      color: p.color,
      description: p.description ?? '',
      archived: p.archived,
      rules: p.rules ?? emptyRules,
    };
    const updated = ctx.projects.patch(
      p.id,
      {
        base_revision: p.revision,
        ...(input.new_name === undefined ? {} : { name: input.new_name }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.color === undefined ? {} : { color: input.color }),
        ...(input.archived === undefined ? {} : { archived: input.archived }),
        ...(input.rules === undefined ? {} : { rules: input.rules }),
      },
      undefined,
    );
    const after: ProjectSnapshot = {
      name: updated.name,
      color: updated.color,
      description: updated.description ?? '',
      archived: updated.archived,
      rules: updated.rules ?? emptyRules,
    };
    return {
      data: { done: true, project_id: updated.id, name: updated.name, archived: updated.archived },
      detail: updated.name,
      done: [
        {
          work_id: null,
          undo: {
            kind: 'project_update',
            project_id: updated.id,
            revision: updated.revision,
            before,
            after,
          },
          change: {
            what: 'other',
            label: t('項目改好了', '项目改好了', 'Project updated'),
            note:
              p.name === updated.name ? `「${updated.name}」` : `「${p.name}」→「${updated.name}」`,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

const assignProjects = tool({
  name: 'works_assign_projects',
  label: (t) => t('歸類到項目', '归类到项目', 'Assign to projects'),
  level: 'undo',
  covers: ['works_assign_projects'],
  description:
    '把 1 件或多件作品加進項目，或從項目移出。一件作品可以同時屬於多個項目，所以把作品「放進／歸到／挪到」某項目時只給 add_projects，除非作者明說要從舊項目移除才給 remove_projects。少於 5 件直接生效；5 件以上先出批次確認卡。',
  schema: z
    .strictObject({
      work_ids: z.array(workId).min(1).max(200),
      add_projects: z
        .array(shortName)
        .min(1)
        .max(20)
        .optional()
        .describe('要加入的項目名稱（保留作品原本的其他項目）'),
      remove_projects: z
        .array(shortName)
        .min(1)
        .max(20)
        .optional()
        .describe('只有作者明說要從某個項目移出時才給'),
      author_wants,
      author_words,
    })
    .refine(
      (v) => (v.add_projects?.length ?? 0) + (v.remove_projects?.length ?? 0) > 0,
      '至少要給 add_projects 或 remove_projects',
    ),
  kind: () => 'organize',
  target: ({ work_ids }) => {
    const ids = uniqueIds(work_ids);
    return ids.length === 1 && ids[0] !== undefined ? { work: ids[0] } : null;
  },
  needsConfirm: ({ work_ids }) => uniqueIds(work_ids).length >= BATCH_CONFIRM_THRESHOLD,
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const ids = uniqueIds(input.work_ids);
    const works = ids.map((id) => workOf(id, ctx));
    const add = (input.add_projects ?? []).map((n) => projectOf(n, ctx));
    const remove = (input.remove_projects ?? []).map((n) => projectOf(n, ctx));
    const rows = rowsOf(ctx.works.dated({ ids }), ctx);
    const batch = ids.length >= BATCH_CONFIRM_THRESHOLD;
    const parts = [
      ...(add.length > 0
        ? [
            t(
              `加入「${add.map((p) => p.name).join('、')}」`,
              `加入「${add.map((p) => p.name).join('、')}」`,
              `Add to ${add.map((p) => p.name).join(', ')}`,
            ),
          ]
        : []),
      ...(remove.length > 0
        ? [
            t(
              `移出「${remove.map((p) => p.name).join('、')}」`,
              `移出「${remove.map((p) => p.name).join('、')}」`,
              `Remove from ${remove.map((p) => p.name).join(', ')}`,
            ),
          ]
        : []),
    ];
    return {
      work: ids.length === 1 ? (ids[0] ?? null) : null,
      action: batch ? 'batch' : 'other',
      works: rows,
      works_total: works.length,
      question: batch
        ? t(
            `要調整這 ${String(works.length)} 件作品的項目歸類嗎？`,
            `要调整这 ${String(works.length)} 件作品的项目归类吗？`,
            `Update projects for ${String(works.length)} works?`,
          )
        : t('要更新作品的項目歸類嗎？', '要更新作品的项目归类吗？', 'Update work projects?'),
      subject: parts.join(t('；', '；', '; ')),
      effects: [
        t(
          `共 ${String(works.length)} 件作品，之後仍可撤銷`,
          `共 ${String(works.length)} 件作品，之后仍可撤销`,
          `${String(works.length)} work(s); can be undone`,
        ),
      ],
      confirm_label: t('確認歸類', '确认归类', 'Assign'),
    };
  },
  run: (input, ctx): ToolOutcome => {
    const { t } = ctx;
    const ids = uniqueIds(input.work_ids);
    const works = ids.map((id) => workOf(id, ctx));
    const addProjects = uniqueIds((input.add_projects ?? []).map((n) => projectOf(n, ctx).id));
    const removeProjects = uniqueIds(
      (input.remove_projects ?? [])
        .map((n) => projectOf(n, ctx).id)
        .filter((id) => !addProjects.includes(id)),
    );
    const undoItems: Extract<Undo, { kind: 'work_projects' }>['items'] = works.map((w) => {
      const currentSet = new Set(w.project_ids);
      const before_added = addProjects.filter((pid) => !currentSet.has(pid));
      const before_removed = removeProjects.filter((pid) => currentSet.has(pid));
      const removed_groups = before_removed.flatMap((pid) => {
        const row = ctx.db
          .prepare<[string, string], { group_id: string | null; position: number | null }>(
            'SELECT group_id, position FROM work_projects WHERE work_id = ? AND project_id = ?',
          )
          .get(w.id, pid);
        return row?.group_id != null
          ? [{ project_id: pid, group_id: row.group_id, position: row.position }]
          : [];
      });
      return { work_id: w.id, before_added, before_removed, removed_groups };
    });

    ctx.projects.batch({ work_ids: ids, add: addProjects, remove: removeProjects });
    const changed = undoItems.filter((i) => i.before_added.length + i.before_removed.length > 0);
    const single = works.length === 1 ? works[0] : undefined;
    const names = new Map(ctx.projects.list().map((p) => [p.id, p.name]));
    const addedNames = addProjects.map((id) => names.get(id) ?? id).join('、');

    return {
      data: {
        done: changed.length > 0,
        updated: changed.length,
        total: ids.length,
      },
      ...(single === undefined
        ? {}
        : { work: { id: single.id, title: single.title, revision: single.current_revision_id } }),
      detail: single?.title ?? `${String(changed.length)} 件`,
      ...(changed.length === 0
        ? {}
        : {
            done: [
              {
                work_id: single?.id ?? null,
                undo: { kind: 'work_projects', items: changed },
                change: {
                  what: 'other',
                  label: t('項目歸類改好了', '项目归类改好了', 'Updated project assignment'),
                  note:
                    (single !== undefined
                      ? `《${single.title}》`
                      : `${String(changed.length)} 件`) +
                    (addedNames !== '' ? ` → ${addedNames}` : ''),
                  platform: null,
                  state: 'done',
                  from_revision: null,
                  to_revision: null,
                },
              },
            ],
          }),
    };
  },
});

const manageGroups = tool({
  name: 'project_groups_manage',
  label: (t) => t('整理項目分組', '整理项目分组', 'Manage project groups'),
  level: 'undo',
  covers: [
    'works_assign_group',
    'project_group_create',
    'project_group_update',
    'project_group_delete',
  ],
  description:
    '管理項目內的分組或有順序的系列：assign_works 把作品放進分組／系列（尚未在該項目裡的作品會自動一併加入該項目，clear_group=true 移回未分組）、create_group 建立新分組或系列、update_group 改名或切換系列順序、delete_group 刪除分組（作品留在項目裡）。刪除分組或一次調整 5 件以上作品會先顯示確認卡。',
  schema: z
    .strictObject({
      action: z.enum(['assign_works', 'create_group', 'update_group', 'delete_group']),
      project: shortName.optional().describe('項目名稱；若現有分組名稱在所有項目中唯一可省略'),
      group: shortName.optional().describe('分組或系列名稱'),
      clear_group: z
        .boolean()
        .optional()
        .describe('assign_works 時設 true 把作品移出分組、回到項目未分組'),
      new_name: shortName.optional().describe('update_group 改名時給'),
      ordered: z.boolean().optional().describe('true 為有集數順序的系列，false 為一般分組'),
      sort_order: z.int().min(0).max(200).optional(),
      work_ids: z
        .array(workId)
        .min(1)
        .max(200)
        .optional()
        .describe('assign_works 要放入或排序的作品 id'),
      position: z
        .int()
        .min(1)
        .max(10_000)
        .optional()
        .describe('assign_works 插入位置（1 起算）；不給就接在系列最後'),
      author_wants,
      author_words,
    })
    .refine(
      (v) => v.action !== 'assign_works' || (v.work_ids?.length ?? 0) > 0,
      'assign_works 需要 work_ids',
    )
    .refine(
      (v) => v.action !== 'assign_works' || v.clear_group === true || v.group !== undefined,
      'assign_works 需要指定 group，或設 clear_group=true',
    )
    .refine(
      (v) => v.action !== 'create_group' || (v.project !== undefined && v.group !== undefined),
      'create_group 需要 project 與 group',
    )
    .refine(
      (v) => (v.action !== 'update_group' && v.action !== 'delete_group') || v.group !== undefined,
      'update_group 與 delete_group 需要 group',
    ),
  kind: () => 'organize',
  target: ({ action, work_ids }) => {
    if (action !== 'assign_works') return null;
    const ids = uniqueIds(work_ids ?? []);
    return ids.length === 1 && ids[0] !== undefined ? { work: ids[0] } : null;
  },
  needsConfirm: ({ action, work_ids }) =>
    action === 'delete_group' || uniqueIds(work_ids ?? []).length >= BATCH_CONFIRM_THRESHOLD,
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    if (input.action === 'create_group') {
      const p = projectOf(input.project ?? '', ctx);
      return {
        work: null,
        question: t(
          `要在「${p.name}」建立分組「${input.group ?? ''}」嗎？`,
          `要在「${p.name}」建立分组「${input.group ?? ''}」吗？`,
          `Create group “${input.group ?? ''}” in “${p.name}”?`,
        ),
        subject: `${p.name} / ${input.group ?? ''}`,
        effects: [
          input.ordered
            ? t('建立有順序的系列', '建立有顺序的系列', 'Ordered series')
            : t('建立一般分組', '建立一般分组', 'Group'),
        ],
        confirm_label: t('建立分組', '建立分组', 'Create'),
      };
    }
    const { project, group } = resolveProjectAndGroup(
      input.project,
      input.clear_group ? undefined : input.group,
      ctx,
    );
    if (project === undefined) throw new ToolError('請指定 project（項目名稱）。');
    if (input.action === 'delete_group') {
      if (group === undefined) throw new ToolError('找不到要刪除的分組。');
      return {
        work: null,
        action: 'trash',
        question: t(
          `要刪除「${project.name}」的分組「${group.name}」嗎？`,
          `要删除「${project.name}」的分组「${group.name}」吗？`,
          `Delete group “${group.name}” in “${project.name}”?`,
        ),
        subject: `${project.name} / ${group.name}`,
        effects: [
          t(
            '分組裡的作品不會刪除，只會回到此項目的未分組',
            '分组里的作品不会删除，只会回到此项目的未分组',
            'Works stay in the project as ungrouped',
          ),
        ],
        confirm_label: t('刪除分組', '删除分组', 'Delete group'),
      };
    }
    if (input.action === 'update_group') {
      if (group === undefined) throw new ToolError('找不到要修改的分組。');
      return {
        work: null,
        question: t(
          `要修改分組「${group.name}」嗎？`,
          `要修改分组「${group.name}」吗？`,
          `Update group “${group.name}”?`,
        ),
        subject:
          input.new_name !== undefined && input.new_name !== group.name
            ? `${group.name} → ${input.new_name}`
            : group.name,
        effects: [t('修改後仍可撤銷', '修改后仍可撤销', 'Can be undone')],
        confirm_label: t('修改分組', '修改分组', 'Update'),
      };
    }
    const ids = uniqueIds(input.work_ids ?? []);
    ids.forEach((id) => workOf(id, ctx));
    const rows = rowsOf(ctx.works.dated({ ids }), ctx);
    const batch = ids.length >= BATCH_CONFIRM_THRESHOLD;
    const targetName = input.clear_group ? t('未分組', '未分组', 'Ungrouped') : (group?.name ?? '');
    return {
      work: ids.length === 1 ? (ids[0] ?? null) : null,
      action: batch ? 'batch' : 'other',
      works: rows,
      works_total: rows.length,
      question: t(
        `要把作品歸到「${targetName}」嗎？`,
        `要把作品归到「${targetName}」吗？`,
        `Assign work(s) to “${targetName}”?`,
      ),
      subject: `${project.name} / ${targetName}`,
      effects: [
        t(
          `共 ${String(rows.length)} 件作品，之後仍可撤銷`,
          `共 ${String(rows.length)} 件作品，之后仍可撤销`,
          `${String(rows.length)} work(s); can be undone`,
        ),
      ],
      confirm_label: t('確認分組', '确认分组', 'Assign'),
    };
  },
  run: (input, ctx): ToolOutcome => {
    const { t } = ctx;
    if (input.action === 'create_group') {
      const p = projectOf(input.project ?? '', ctx);
      const created = ctx.projectGroups.create(p.id, {
        name: input.group ?? '',
        ordered: input.ordered ?? false,
      });
      return {
        data: { done: true, project: p.name, group_id: created.id, name: created.name },
        detail: `${p.name} / ${created.name}`,
        done: [
          {
            work_id: null,
            undo: {
              kind: 'group_create',
              project_id: p.id,
              group_id: created.id,
              name: created.name,
              ordered: created.ordered,
              revision: created.revision,
            },
            change: {
              what: 'other',
              label: t('分組建好了', '分组建好了', 'Created group'),
              note: `${p.name} · ${created.name}`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }

    const { project, group } = resolveProjectAndGroup(
      input.project,
      input.clear_group ? undefined : input.group,
      ctx,
    );
    if (project === undefined) throw new ToolError('請指定 project（項目名稱）。');

    if (input.action === 'delete_group') {
      if (group === undefined) throw new ToolError('找不到要刪除的分組。');
      const snapshot = {
        group_id: group.id,
        name: group.name,
        ordered: group.ordered,
        sort_order: group.sort_order,
        work_ids: [...group.work_ids],
      };
      ctx.projectGroups.remove(project.id, group.id);
      return {
        data: { done: true, project: project.name, deleted_group: snapshot.name },
        detail: snapshot.name,
        done: [
          {
            work_id: null,
            undo: { kind: 'group_delete', project_id: project.id, ...snapshot },
            change: {
              what: 'other',
              label: t('分組已刪除', '分组已删除', 'Deleted group'),
              note: `${project.name} · ${snapshot.name}`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }

    if (input.action === 'update_group') {
      if (group === undefined) throw new ToolError('找不到要修改的分組。');
      const before = {
        name: group.name,
        ordered: group.ordered,
        sort_order: group.sort_order,
      };
      const updated = ctx.projectGroups.patch(
        project.id,
        group.id,
        {
          base_revision: group.revision,
          ...(input.new_name === undefined ? {} : { name: input.new_name }),
          ...(input.ordered === undefined ? {} : { ordered: input.ordered }),
          ...(input.sort_order === undefined ? {} : { sort_order: input.sort_order }),
        },
        undefined,
      );
      const after = {
        name: updated.name,
        ordered: updated.ordered,
        sort_order: updated.sort_order,
      };
      return {
        data: { done: true, project: project.name, group_id: updated.id, name: updated.name },
        detail: updated.name,
        done: [
          {
            work_id: null,
            undo: {
              kind: 'group_update',
              project_id: project.id,
              group_id: updated.id,
              revision: updated.revision,
              before,
              after,
            },
            change: {
              what: 'other',
              label: t('分組改好了', '分组改好了', 'Updated group'),
              note:
                before.name === updated.name
                  ? `${project.name} · ${updated.name}`
                  : `${project.name} · ${before.name} → ${updated.name}`,
              platform: null,
              state: 'done',
              from_revision: null,
              to_revision: null,
            },
          },
        ],
      };
    }

    const ids = uniqueIds(input.work_ids ?? []);
    const works = ids.map((id) => workOf(id, ctx));
    const targetGroupId = input.clear_group ? null : (group?.id ?? null);
    if (!input.clear_group && targetGroupId === null) {
      throw new ToolError('找不到指定的分組。');
    }

    const addedToProject = works
      .filter((w) => !(w.project_ids ?? []).includes(project.id))
      .map((w) => w.id);
    const previousGroupIds = works.flatMap((w) => {
      const row = ctx.db
        .prepare<[string, string], { group_id: string | null }>(
          'SELECT group_id FROM work_projects WHERE work_id = ? AND project_id = ?',
        )
        .get(w.id, project.id);
      return row?.group_id != null ? [row.group_id] : [];
    });
    const affectedGroupIds = uniqueIds([
      ...previousGroupIds,
      ...(targetGroupId === null ? [] : [targetGroupId]),
    ]);
    const before = snapshotGroupAssignment(project.id, ids, affectedGroupIds, ctx);

    ctx.db.transaction(() => {
      if (addedToProject.length > 0) {
        ctx.projects.batch({ work_ids: addedToProject, add: [project.id], remove: [] });
      }
      ctx.projectGroups.assign(project.id, {
        group_id: targetGroupId,
        work_ids: ids,
        ...(input.position === undefined ? {} : { position: input.position }),
      });
    })();

    const after = snapshotGroupAssignment(project.id, ids, affectedGroupIds, ctx);
    const single = works.length === 1 ? works[0] : undefined;
    const labelTarget = input.clear_group
      ? t('未分組', '未分组', 'Ungrouped')
      : (group?.name ?? '');

    return {
      data: {
        done: true,
        project: project.name,
        group: input.clear_group ? null : (group?.name ?? null),
        updated: ids.length,
      },
      ...(single === undefined
        ? {}
        : { work: { id: single.id, title: single.title, revision: single.current_revision_id } }),
      detail: single?.title ?? labelTarget,
      done: [
        {
          work_id: single?.id ?? null,
          undo: {
            kind: 'group_assign',
            project_id: project.id,
            added_to_project: addedToProject,
            before,
            after,
          },
          change: {
            what: 'other',
            label: t('分組改好了', '分组改好了', 'Updated group assignment'),
            note:
              (single !== undefined ? `《${single.title}》` : `${String(ids.length)} 件`) +
              ` → ${project.name} · ${labelTarget}`,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

const manageWorkAssets = tool({
  name: 'work_assets_manage',
  label: (t) => t('調整作品素材', '调整作品素材', 'Manage work assets'),
  level: 'undo',
  covers: ['work_attach_asset', 'work_detach_asset', 'work_reorder_assets'],
  description:
    '把素材庫的圖片或影片加到作品裡（attach，文章會一併複製檔案並寫入圖片語法）、從作品移除素材連結（detach），或調整作品素材順序（reorder）。先用 assets_find 查 asset_id。如果是設定某個平台的發布封面，請用 platform_set。',
  schema: z
    .strictObject({
      work_id: workId,
      action: z.enum(['attach', 'detach', 'reorder']),
      asset_id: z.uuid().optional().describe('attach 或 detach 的素材 id'),
      asset_ids: z
        .array(z.uuid())
        .min(1)
        .max(100)
        .optional()
        .describe('reorder 時該 role 的完整素材 id 順序'),
      role: WorkAssetRoleSchema.optional().describe(
        'body（正文配圖／貼圖）、cover（作品主封面）、video（影片作品主影片）；不給時依素材類型自動選',
      ),
      position: z.int().min(0).max(200).optional().describe('attach 插入位置（0 起算）'),
      alt: z.string().trim().max(200).optional().describe('文章插入圖片時的替代文字'),
      author_wants,
      author_words,
    })
    .refine(
      (v) => (v.action === 'reorder' ? (v.asset_ids?.length ?? 0) > 0 : v.asset_id !== undefined),
      'attach / detach 需要 asset_id；reorder 需要 asset_ids',
    ),
  kind: () => 'organize',
  target: ({ work_id }) => ({ work: work_id }),
  needsConfirm: ({ action }) => action === 'detach',
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const work = workOf(input.work_id, ctx);
    const assetName =
      input.asset_id === undefined
        ? ''
        : (() => {
            const a = ctx.assets.get(input.asset_id);
            return a.display_name || a.original_name || a.kind;
          })();
    return {
      work: work.id,
      base: work.current_revision_id,
      question:
        input.action === 'detach'
          ? t(
              `要從《${work.title}》移除素材「${assetName}」嗎？`,
              `要从《${work.title}》移除素材「${assetName}」吗？`,
              `Remove asset “${assetName}” from “${work.title}”?`,
            )
          : input.action === 'reorder'
            ? t(
                `要調整《${work.title}》的素材順序嗎？`,
                `要调整《${work.title}》的素材顺序吗？`,
                `Reorder assets on “${work.title}”?`,
              )
            : t(
                `要把「${assetName}」加到《${work.title}》嗎？`,
                `要把「${assetName}」加到《${work.title}》吗？`,
                `Add “${assetName}” to “${work.title}”?`,
              ),
      subject: assetName ? `《${work.title}》 · ${assetName}` : `《${work.title}》`,
      effects: [
        input.action === 'detach'
          ? t(
              '只從這件作品移除，素材庫裡的原檔保留',
              '只从这件作品移除，素材库里的原档保留',
              'Unlinks from this work only; the library asset is kept',
            )
          : t('之後仍可撤銷', '之后仍可撤销', 'Can be undone'),
      ],
      confirm_label:
        input.action === 'detach'
          ? t('移除素材', '移除素材', 'Remove')
          : t('確認調整', '确认调整', 'Apply'),
    };
  },
  run: async (input, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const work = workOf(input.work_id, ctx);
    const beforeRev = work.current_revision_id;
    const beforeLinks = currentLinks(work.id, ctx);
    let assetLabel = '';

    if (input.action === 'attach') {
      const asset = ctx.assets.get(input.asset_id ?? '');
      assetLabel = asset.display_name || asset.original_name || asset.kind;
      const role: WorkAssetRole =
        input.role ?? (asset.kind === 'video' ? 'video' : work.type === 'video' ? 'cover' : 'body');
      if (!isTypedWork(work.type)) {
        if (role === 'body' && work.storage_mode === 'managed') {
          const attached = await ctx.assetLinks.attach(work.id, asset.id);
          const fresh = ctx.works.get(work.id);
          if (asset.kind === 'image' && !fresh.markdown.includes(`(${attached.src})`)) {
            const defaultAlt = (asset.display_name || asset.original_name || '')
              .replace(/\.[^.]+$/u, '')
              .replace(/[[\]\r\n]/gu, '');
            const alt = (input.alt ?? defaultAlt).replace(/[[\]\r\n]/gu, '');
            const trimmed = fresh.markdown.replace(/\s+$/u, '');
            const nextMd =
              trimmed === ''
                ? `![${alt}](${attached.src})`
                : `${trimmed}\n\n![${alt}](${attached.src})`;
            await ctx.composer.patch(work.id, {
              base_revision: fresh.current_revision_id,
              markdown: nextMd,
            });
          }
        } else {
          await ctx.assetLinks.link(work.id, {
            asset_id: asset.id,
            role,
            ...(input.position === undefined ? {} : { position: input.position }),
          });
        }
      } else {
        await ctx.assetLinks.link(work.id, {
          asset_id: asset.id,
          role,
          ...(input.position === undefined ? {} : { position: input.position }),
        });
      }
    } else if (input.action === 'detach') {
      const assetId = input.asset_id ?? '';
      const existing = beforeLinks.find(
        (l) => l.asset_id === assetId && (input.role === undefined || l.role === input.role),
      );
      const role: WorkAssetRole = input.role ?? existing?.role ?? 'body';
      const asset = ctx.assets.get(assetId);
      assetLabel = asset.display_name || asset.original_name || asset.kind;
      ctx.assetLinks.unlink(work.id, assetId, role);
    } else {
      const role: WorkAssetRole = input.role ?? 'body';
      ctx.assetLinks.reorder(work.id, { role, asset_ids: input.asset_ids ?? [] });
    }

    const latest = ctx.works.get(work.id);
    const afterRev = latest.current_revision_id;
    const afterLinks = currentLinks(work.id, ctx);

    return {
      data: {
        done: true,
        work_id: work.id,
        action: input.action,
        ...(assetLabel === '' ? {} : { asset: assetLabel }),
      },
      ...(ctx.seen[work.id] === undefined ? {} : { seen: { id: work.id, revision: afterRev } }),
      work: { id: work.id, title: latest.title, revision: afterRev },
      detail: latest.title,
      done: [
        {
          work_id: work.id,
          undo: {
            kind: 'work_assets',
            work_id: work.id,
            before_revision: beforeRev,
            after_revision: afterRev,
            before_links: beforeLinks,
            after_links: afterLinks,
          },
          change: {
            what: 'other',
            label:
              input.action === 'attach'
                ? t('素材加好了', '素材加好了', 'Attached asset')
                : input.action === 'detach'
                  ? t('素材移除了', '素材移除了', 'Removed asset')
                  : t('素材順序改好了', '素材顺序改好了', 'Reordered assets'),
            note: assetLabel ? `《${latest.title}》 · ${assetLabel}` : `《${latest.title}》`,
            platform: null,
            state: 'done',
            from_revision: beforeRev === afterRev ? null : beforeRev,
            to_revision: beforeRev === afterRev ? null : afterRev,
          },
        },
      ],
    };
  },
});

const setPlatform = tool({
  name: 'platform_set',
  label: (t) => t('設定平台欄位', '设置平台字段', 'Set platform fields'),
  level: 'undo',
  covers: ['variant_update', 'variant_revert', 'variants_apply', 'variants_undo'],
  description:
    '直接把作者指定的標題、描述／摘要、標籤或封面圖片（cover_asset_id）寫進某個或幾個平台（不額外花 AI 改寫費，一字不差保留作者給的字，並檢查平台字數上限）；也可以把某平台的欄位同步到其他平台（action=sync）、把欄位重設回跟隨原稿（action=revert），或撤銷某平台的欄位改動（action=undo）。若作者沒指定內容、要 AI 依作品內容自動撰寫描述或補齊缺漏，請用 platform_fill。',
  schema: z
    .strictObject({
      work_id: workId,
      action: z.enum(['set', 'sync', 'revert', 'undo']).default('set'),
      platforms: z
        .array(PlatformSchema)
        .min(1)
        .max(4)
        .describe('目標平台：xiaohongshu、wechat_mp、douyin、wechat_channels'),
      title: z
        .string()
        .trim()
        .min(1)
        .max(300)
        .nullable()
        .optional()
        .describe('平台專屬標題；給 null 恢復跟隨作品標題'),
      summary: z
        .string()
        .trim()
        .max(2000)
        .nullable()
        .optional()
        .describe('公眾號摘要，或抖音／視頻號描述；給 null 清空'),
      tags: z
        .array(tagItem)
        .max(30)
        .nullable()
        .optional()
        .describe('平台專屬標籤；給 null 恢復跟隨作品標籤'),
      cover_asset_id: z
        .uuid()
        .nullable()
        .optional()
        .describe('設為該平台封面的素材 id（先用 assets_find 查）；給 null 恢復跟隨作品封面'),
      from_platform: PlatformSchema.optional().describe('action=sync 時的來源平台'),
      fields: z
        .array(PublishFieldSchema)
        .min(1)
        .max(4)
        .optional()
        .describe('action=sync、revert 或 undo 時指定的欄位；不給就是全部發布欄位'),
      sync_mode: z
        .enum(['fill_empty', 'replace_all'])
        .optional()
        .describe('action=sync 時：fill_empty 只補空白欄位，replace_all 覆蓋目標平台欄位'),
      to_revision: z
        .int()
        .min(0)
        .optional()
        .describe('action=revert 時恢復到的版本號（0 為恢復跟隨原稿）'),
      write_revision: z
        .int()
        .min(1)
        .optional()
        .describe('action=undo 時要撤銷的版本號；不給就撤銷最新一版'),
      author_wants,
      author_words,
    })
    .refine(
      (v) =>
        v.action !== 'set' ||
        v.title !== undefined ||
        v.summary !== undefined ||
        v.tags !== undefined ||
        v.cover_asset_id !== undefined,
      'action=set 至少要給 title、summary、tags 或 cover_asset_id 之一',
    )
    .refine(
      (v) => v.action !== 'sync' || v.from_platform !== undefined,
      'action=sync 需要給 from_platform',
    ),
  kind: () => 'fill',
  target: ({ work_id }) => ({ work: work_id }),
  within: ({ platforms }, order, rest) => {
    const named = [order, ...rest]
      .map((text) =>
        PlatformSchema.options.filter((p) => fold(text).includes(fold(PLATFORM_NAMES[p]))),
      )
      .find((x) => x.length > 0);
    return named === undefined || platforms.every((p) => named.includes(p));
  },
  preview: (input, ctx): Preview => {
    const { t } = ctx;
    const work = workOf(input.work_id, ctx);
    const { platforms: fit } = platformsFor(work.type, input.platforms);
    if (fit.length === 0) {
      throw new ToolError('這件作品不適用所選的平台（影片只發抖音和視頻號）。');
    }
    validatePlatformSetLengths(work.type, fit, input);
    if (input.cover_asset_id != null) ctx.assets.get(input.cover_asset_id);
    const names = fit.map((p) => platformName(p, ctx)).join(t('、', '、', ', '));
    return {
      work: work.id,
      question: t(
        '要這樣設定平台欄位嗎？',
        '要这样设置平台字段吗？',
        'Update these platform fields?',
      ),
      subject: `《${work.title}》 · ${names}`,
      effects: [
        t(
          '直接寫入指定內容，可隨時撤銷',
          '直接写入指定内容，可随时撤销',
          'Writes exact values; can be undone',
        ),
      ],
      confirm_label: t('確認設定', '确认设置', 'Apply'),
    };
  },
  run: async (input, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const work = workOf(input.work_id, ctx);
    const { platforms: fit, note } = platformsFor(work.type, input.platforms);
    if (fit.length === 0) {
      throw new ToolError('這件作品不適用所選的平台（影片只發抖音和視頻號）。');
    }
    const writtenItems: { platform: Platform; revision: number }[] = [];

    if (input.action === 'set') {
      validatePlatformSetLengths(work.type, fit, input);
      if (input.cover_asset_id != null) {
        const asset = ctx.assets.get(input.cover_asset_id);
        if (asset.kind !== 'image') {
          throw new ToolError('平台封面必須是圖片素材。');
        }
      }
      for (const platform of fit) {
        if (input.summary !== undefined && !platformFields(platform).includes('summary')) {
          throw new ToolError(
            work.type === 'article'
              ? '小紅書的文章直接用正文，沒有獨立的描述或摘要欄位。'
              : '小紅書使用的是作品本身的描述，請用 article_edit 修改作品描述。',
          );
        }
        const beforeRev = ctx.variants.currentRevision(work.id, platform);
        const updated = await ctx.variants.patch(work.id, platform, String(beforeRev), {
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.tags === undefined ? {} : { tags: input.tags }),
          ...(input.cover_asset_id === undefined
            ? {}
            : {
                cover: input.cover_asset_id === null ? null : { asset_id: input.cover_asset_id },
              }),
        });
        if (updated.revision !== beforeRev) {
          writtenItems.push({ platform, revision: updated.revision });
        }
      }
    } else if (input.action === 'sync') {
      const from = input.from_platform ?? 'xiaohongshu';
      const targets = fit
        .filter((p) => p !== from)
        .map((p) => ({
          platform: p,
          base_revision: ctx.variants.currentRevision(work.id, p),
        }));
      if (targets.length === 0) {
        throw new ToolError('目標平台不能只有來源平台自己。');
      }
      const applied = await ctx.variants.apply(work.id, {
        from,
        targets,
        fields: input.fields ?? [...PublishFieldSchema.options],
        ...(input.sync_mode === 'fill_empty' ? { mode: 'fill_empty' as const } : {}),
      });
      for (const item of applied.items) {
        if (item.written_revision != null) {
          writtenItems.push({ platform: item.platform, revision: item.written_revision });
        }
      }
    } else if (input.action === 'revert') {
      for (const platform of fit) {
        const beforeRev = ctx.variants.currentRevision(work.id, platform);
        if (beforeRev === 0) continue;
        const reverted = await ctx.variants.revert(work.id, platform, String(beforeRev), {
          to_revision: input.to_revision ?? 0,
          ...(input.fields === undefined ? {} : { fields: input.fields }),
        });
        if (reverted.revision !== beforeRev) {
          writtenItems.push({ platform, revision: reverted.revision });
        }
      }
    } else {
      for (const platform of fit) {
        const beforeRev = ctx.variants.currentRevision(work.id, platform);
        if (beforeRev === 0) continue;
        const res = await ctx.variants.undo(work.id, {
          changes: [
            {
              platform,
              base_revision: beforeRev,
              write_revision: input.write_revision ?? beforeRev,
              ...(input.fields === undefined ? {} : { fields: input.fields }),
            },
          ],
        });
        for (const item of res.items) {
          if (item.written_revision != null) {
            writtenItems.push({ platform: item.platform, revision: item.written_revision });
          }
        }
      }
    }

    const touchedFields: PublishField[] = [
      ...(input.title !== undefined ? (['title'] as const) : []),
      ...(input.summary !== undefined ? (['summary'] as const) : []),
      ...(input.tags !== undefined ? (['tags'] as const) : []),
      ...(input.cover_asset_id !== undefined ? (['cover'] as const) : []),
    ];
    const fieldNote =
      touchedFields.length > 0
        ? touchedFields.map((f) => t(...FIELD_LABELS[f])).join(t('、', '、', ', '))
        : (input.fields ?? []).map((f) => t(...FIELD_LABELS[f])).join(t('、', '、', ', '));

    return {
      data: {
        done: writtenItems.length > 0,
        work_id: work.id,
        ...note,
        platforms: writtenItems.map((x) => x.platform),
      },
      work: { id: work.id, title: work.title, revision: work.current_revision_id },
      detail: work.title,
      ...(writtenItems.length === 0
        ? {}
        : {
            done: writtenItems.map((item): Done => ({
              work_id: work.id,
              undo: { kind: 'variant_write', work_id: work.id, items: [item] },
              change: {
                what: 'platform',
                platform: item.platform,
                label: t(
                  `${platformName(item.platform, ctx)}資料已更新`,
                  `${platformName(item.platform, ctx)}资料已更新`,
                  `${platformName(item.platform, ctx)} updated`,
                ),
                note: fieldNote || null,
                state: 'done',
                from_revision: null,
                to_revision: null,
              },
            })),
          }),
    };
  },
});

function validatePlatformSetLengths(
  workType: 'article' | 'image' | 'video' | 'mixed',
  platforms: readonly Platform[],
  input: { title?: string | null; summary?: string | null },
): void {
  for (const platform of platforms) {
    if (typeof input.title === 'string') {
      const limit = ruleMax(platform, 'title', { workType });
      const actual = charCount(input.title);
      if (limit !== null && actual > limit) {
        throw new ToolError(
          `${PLATFORM_NAMES[platform]}標題最多 ${String(limit)} 字，目前有 ${String(actual)} 字，沒有寫入。請縮短到 ${String(limit)} 字以內再呼叫。`,
        );
      }
    }
    if (typeof input.summary === 'string') {
      const limit = ruleMax(platform, 'summary', { workType });
      const actual = charCount(input.summary);
      if (limit !== null && actual > limit) {
        throw new ToolError(
          `${PLATFORM_NAMES[platform]}描述／摘要最多 ${String(limit)} 字，目前有 ${String(actual)} 字，沒有寫入。請縮短到 ${String(limit)} 字以內再呼叫。`,
        );
      }
    }
  }
}

interface FoundHistoryChange {
  taskId: string;
  changeId: string;
  label: string;
  workId: string | null;
  undo: Undo;
}

function undoMatchesWork(undo: Undo, workId: string): boolean {
  switch (undo.kind) {
    case 'inverted':
      return undoMatchesWork(undo.inner, workId);
    case 'text':
    case 'create':
    case 'platform':
    case 'variant_write':
    case 'work_assets':
      return undo.work_id === workId;
    case 'meta':
    case 'trash':
    case 'restore_trash':
    case 'work_projects':
      return undo.items.some((i) => i.work_id === workId);
    case 'group_assign':
      return undo.before.members.some((m) => m.work_id === workId);
    default:
      return false;
  }
}

function findLatestUndoableChange(
  filterWorkId: string | undefined,
  ctx: ToolContext,
): FoundHistoryChange {
  let sawStale = false;
  for (const turn of [...ctx.history].reverse()) {
    const row = ctx.db.prepare<[string], Row>('SELECT * FROM bot_tasks WHERE id = ?').get(turn.id);
    if (row === undefined) continue;
    const past = unpack(row);
    const candidates: { changeId: string; label: string; workId: string | null; undo: Undo }[] = [
      ...past.changes.flatMap((c) =>
        c.change.state === 'done' && c.undo !== undefined
          ? [
              {
                changeId: c.change.id,
                label: c.change.note ? `${c.change.label}（${c.change.note}）` : c.change.label,
                workId: c.work?.id ?? null,
                undo: c.undo,
              },
            ]
          : [],
      ),
      ...past.proposals.flatMap((p) =>
        p.card.change?.state === 'done' && p.undo !== undefined
          ? [
              {
                changeId: p.card.change.id,
                label: p.card.change.label,
                workId: p.card.works[0]?.id ?? null,
                undo: p.undo,
              },
            ]
          : [],
      ),
    ];
    for (const item of candidates.reverse()) {
      if (
        filterWorkId !== undefined &&
        item.workId !== filterWorkId &&
        !undoMatchesWork(item.undo, filterWorkId)
      ) {
        continue;
      }
      if (reversible(item.undo, false, ctx, ctx.actor)) {
        return { taskId: turn.id, ...item };
      }
      sawStale = true;
    }
  }
  if (sawStale) {
    throw new ToolError(
      '剛才那筆改動之後作品或設定又被改動過，為了不覆蓋後來的修改，沒有自動撤銷。請先核對目前狀態再指定怎麼改。',
    );
  }
  throw new ToolError(
    '這次對話裡沒有找到可以撤銷的上一筆改動。如果要把作品恢復到更早的歷史版本，請先用 work_history 查版本再用 work_restore_version。',
  );
}

const undoLast = tool({
  name: 'last_change_undo',
  label: (t) => t('撤銷剛才的改動', '撤销刚才的改动', 'Undo last change'),
  level: 'undo',
  covers: [],
  description:
    '撤銷這次對話裡剛才做過的上一筆改動（包含正文、標題、貼圖／影片描述、狀態、標籤、項目、分組、素材、回收站還原或移入、平台資料、提醒等）。作者說「撤回剛才那個」「改回去」「恢復原來的狀態」時用這個工具。',
  schema: z.strictObject({
    work_id: workId
      .optional()
      .describe('作者指定只撤銷某一件作品剛才的改動時才給；不給就撤銷對話裡最近一筆改動'),
    author_wants,
    author_words,
  }),
  kind: () => 'organize',
  preview: ({ work_id }, ctx): Preview => {
    const { t } = ctx;
    const target = findLatestUndoableChange(work_id, ctx);
    return {
      work: target.workId,
      question: t('要撤銷剛才這筆改動嗎？', '要撤销刚才这笔改动吗？', 'Undo that last change?'),
      subject: target.label,
      effects: [t('恢復到改動之前的狀態', '恢复到改动之前的状态', 'Restores the previous state')],
      confirm_label: t('撤銷改動', '撤销改动', 'Undo'),
    };
  },
  run: async ({ work_id }, ctx): Promise<ToolOutcome> => {
    const { t } = ctx;
    const target = findLatestUndoableChange(work_id, ctx);
    const nextUndo = await reverse(target.undo, false, ctx, ctx.actor);

    ctx.db.transaction(() => {
      const latestRow = ctx.db
        .prepare<[string], Row>('SELECT * FROM bot_tasks WHERE id = ?')
        .get(target.taskId);
      if (latestRow === undefined) return;
      const now = unpack(latestRow);
      const changeRec = now.changes.find((c) => c.change.id === target.changeId);
      if (changeRec !== undefined) {
        changeRec.change.state = 'undone';
        changeRec.undo = nextUndo;
      }
      const propRec = now.proposals.find((p) => p.card.change?.id === target.changeId);
      if (propRec?.card.change != null) {
        propRec.card.change.state = 'undone';
        propRec.undo = nextUndo;
      }
      for (const card of now.task.cards ?? []) {
        if (card.kind === 'edit' && card.change.id === target.changeId) {
          card.change.state = 'undone';
        } else if (card.kind === 'done') {
          for (const step of card.steps) {
            if (step.id === target.changeId) step.state = 'undone';
          }
        } else if (card.kind === 'confirmation' && card.change?.id === target.changeId) {
          card.change.state = 'undone';
        }
      }
      if (nextUndo.kind === 'text') {
        for (const c of now.changes) {
          if (c.work?.id === nextUndo.work_id) c.work = rowOf(nextUndo.work_id, ctx);
        }
        if (now.task.work_id === nextUndo.work_id) {
          now.revision = nextUndo.after;
          now.seen = Object.fromEntries(
            Object.entries(now.seen).filter(([id]) => id !== nextUndo.work_id),
          );
        }
      }
      now.task.updated_at = new Date().toISOString();
      const state = { ...now, actor: undefined, input: undefined, job: undefined };
      ctx.db
        .prepare('UPDATE bot_tasks SET state = ? WHERE id = ?')
        .run(JSON.stringify(state), target.taskId);
    })();

    const activeWork =
      target.workId !== null && ctx.works.dated({ ids: [target.workId] }).length > 0
        ? ctx.works.get(target.workId)
        : null;

    return {
      data: {
        done: true,
        undid: target.label,
        ...(activeWork === null ? {} : { work_id: activeWork.id, title: activeWork.title }),
      },
      ...(activeWork !== null && ctx.seen[activeWork.id] !== undefined
        ? { seen: { id: activeWork.id, revision: activeWork.current_revision_id } }
        : {}),
      ...(activeWork === null
        ? {}
        : {
            work: {
              id: activeWork.id,
              title: activeWork.title,
              revision: activeWork.current_revision_id,
            },
          }),
      detail: activeWork?.title ?? target.label,
      done: [
        {
          work_id: activeWork?.id ?? null,
          undo: { kind: 'inverted', inner: nextUndo },
          change: {
            what: 'other',
            label: t('已撤銷剛才的改動', '已撤销刚才的改动', 'Undid last change'),
            note: target.label,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

const retryJob = tool({
  name: 'job_retry',
  label: (t) => t('重試匯入任務', '重试导入任务', 'Retry import job'),
  level: 'undo',
  covers: ['job_retry'],
  description: '重新執行一筆失敗的素材匯入任務。先用 jobs_list（status=failed）查匯入任務 id。',
  schema: z.strictObject({
    job_id: z.uuid().describe('失敗的匯入任務 id（jobs_list 的 imports[].id）'),
    author_wants,
    author_words,
  }),
  kind: () => 'organize',
  preview: ({ job_id }, ctx): Preview => {
    const { t } = ctx;
    const job = ctx.imports.get(job_id);
    if (job.status !== 'failed') {
      throw new ToolError(`這筆匯入任務目前是 ${job.status}，只有 failed 的任務才能重試。`);
    }
    return {
      work: null,
      question: t(
        '要重新執行這筆匯入任務嗎？',
        '要重新执行这笔导入任务吗？',
        'Retry this failed import job?',
      ),
      subject: job.url ?? job.filename ?? job.id,
      effects: [
        t('重新排入背景佇列下載匯入', '重新排入背景队列下载导入', 'Re-queues the import job'),
      ],
      confirm_label: t('重試匯入', '重试导入', 'Retry'),
    };
  },
  run: ({ job_id }, ctx): ToolOutcome => {
    const { t } = ctx;
    const retried = ctx.imports.retry(job_id);
    const subject = retried.url ?? retried.filename ?? retried.id;
    return {
      data: { done: true, job_id: retried.id, status: retried.status },
      detail: subject,
      done: [
        {
          work_id: null,
          change: {
            what: 'other',
            label: t('已重新排入匯入任務', '已重新排入导入任务', 'Retried import job'),
            note: subject,
            platform: null,
            state: 'done',
            from_revision: null,
            to_revision: null,
          },
        },
      ],
    };
  },
});

export const ORGANIZE_TOOLS = [
  restoreVersion,
  updateMeta,
  trashWorks,
  restoreWorks,
  createProject,
  manageProject,
  assignProjects,
  manageGroups,
  manageWorkAssets,
  setPlatform,
  undoLast,
  retryJob,
];
