import type { WorkAssetRole } from '@qiu-creator/contracts';
import type { Principal } from '../../auth/token-service.js';
import { ServiceError } from '../../errors.js';
import { groupsOf } from '../../projects/project-groups.js';
import type { Services, Undo, WorkLinkEntry } from './tool.js';

const CONFLICT = () =>
  new ServiceError(409, 'revision_conflict', 'Changed since; nothing was overwritten');

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const currentLinks = (workId: string, deps: Services): WorkLinkEntry[] =>
  deps.assets.workAssets(workId).map((x) => ({ asset_id: x.asset.id, role: x.role }));

const sameLinks = (a: readonly WorkLinkEntry[], b: readonly WorkLinkEntry[]): boolean =>
  a.length === b.length &&
  a.every((x, i) => {
    const other = b[i];
    return other !== undefined && x.role === other.role && x.asset_id === other.asset_id;
  });

function projectRow(id: string, deps: Services) {
  return deps.db
    .prepare<[string], { revision: number; deleted_at: string | null }>(
      'SELECT revision, deleted_at FROM projects WHERE id = ?',
    )
    .get(id);
}

function workGroupInProject(workId: string, projectId: string, deps: Services) {
  return deps.db
    .prepare<[string, string], { group_id: string | null }>(
      'SELECT group_id FROM work_projects WHERE work_id = ? AND project_id = ?',
    )
    .get(workId, projectId);
}

/** Whether it can be taken back (`redo`: done again) now, with nothing newer lost. */
export function reversible(undo: Undo, undone: boolean, deps: Services, actor: Principal): boolean {
  switch (undo.kind) {
    case 'inverted':
      return reversible(undo.inner, !undone, deps, actor);
    case 'text': {
      const [work] = deps.works.dated({ ids: [undo.work_id] });
      return work !== undefined && deps.works.get(undo.work_id).current_revision_id === undo.after;
    }
    case 'create': {
      const [work] = deps.works.dated({
        ids: [undo.work_id],
        scope: undone ? 'trash' : 'active',
      });
      return (
        work !== undefined &&
        (undone || deps.works.get(undo.work_id).current_revision_id === undo.revision)
      );
    }
    case 'platform':
      return (
        !undone &&
        deps.works.dated({ ids: [undo.work_id] }).length > 0 &&
        deps.variants.currentRevision(undo.work_id, undo.platform) === undo.after
      );
    case 'variant_write':
      return (
        deps.works.dated({ ids: [undo.work_id] }).length > 0 &&
        undo.items.every(
          (i) => deps.variants.currentRevision(undo.work_id, i.platform) === i.revision,
        )
      );
    case 'reminder': {
      const { rules, goals } = deps.reminders.list(actor);
      // A newer rule of the same reminder, or one switched since, is the author's.
      const on = (id: string | null): boolean => rules.some((r) => r.id === id && r.authorized);
      const there = (id: string | null): boolean => id === null || rules.some((r) => r.id === id);
      const [now, then] = undone ? [undo.before, undo.after] : [undo.after, undo.before];
      const others = rules.filter(
        (r) => r.goal_id === undo.goal_id && r.authorized && r.id !== now,
      );
      return (
        goals.some((g) => g.id === undo.goal_id) &&
        there(then) &&
        (now === null || on(now)) &&
        others.length === 0
      );
    }
    case 'memory':
      return !undone && deps.memory.revision(undo.id) === undo.revision;
    case 'meta':
      return undo.items.every((item) => {
        if (deps.works.dated({ ids: [item.work_id] }).length === 0) return false;
        const w = deps.works.get(item.work_id);
        const statusOk = item.after.status === undefined || w.status === item.after.status;
        const tagsOk = item.after.tags === undefined || sameList(w.tags, item.after.tags);
        return statusOk && tagsOk;
      });
    case 'trash':
    case 'restore_trash': {
      const inTrash = undo.kind === 'trash' ? !undone : undone;
      const scope = inTrash ? 'trash' : 'active';
      return undo.items.every((item) => {
        const [found] = deps.works.dated({ ids: [item.work_id], scope });
        if (found === undefined) return false;
        const rev = inTrash
          ? deps.works.trashedTarget(item.work_id).currentRevision
          : deps.works.get(item.work_id).current_revision_id;
        return rev === item.revision;
      });
    }
    case 'project_create': {
      const row = projectRow(undo.project_id, deps);
      return (
        row !== undefined &&
        (row.deleted_at !== null) === undone &&
        row.revision === undo.revision &&
        (undone || groupsOf(deps.db, undo.project_id).length === 0)
      );
    }
    case 'project_trash': {
      const row = projectRow(undo.project_id, deps);
      const currentlyDeleted = undone ? !undo.deleted : undo.deleted;
      return (
        row !== undefined &&
        (row.deleted_at !== null) === currentlyDeleted &&
        row.revision === undo.revision
      );
    }
    case 'project_update': {
      const row = projectRow(undo.project_id, deps);
      return row !== undefined && row.deleted_at === null && row.revision === undo.revision;
    }
    case 'work_projects': {
      const liveProjects = new Set(deps.projects.list().map((p) => p.id));
      return undo.items.every((item) => {
        const [work] = deps.works.dated({ ids: [item.work_id] });
        if (work === undefined) return false;
        const allProjects = [...item.before_added, ...item.before_removed];
        if (!allProjects.every((pid) => liveProjects.has(pid))) return false;
        const has = new Set(work.project_ids);
        return undone
          ? item.before_added.every((p) => !has.has(p)) &&
              item.before_removed.every((p) => has.has(p))
          : item.before_added.every((p) => has.has(p)) &&
              item.before_removed.every((p) => !has.has(p));
      });
    }
    case 'group_create': {
      const row = projectRow(undo.project_id, deps);
      if (row === undefined || row.deleted_at !== null) return false;
      const groups = groupsOf(deps.db, undo.project_id);
      if (undone) return !groups.some((g) => g.name === undo.name);
      const found = groups.find((g) => g.id === undo.group_id);
      return found !== undefined && found.revision === undo.revision && found.work_ids.length === 0;
    }
    case 'group_update': {
      const row = projectRow(undo.project_id, deps);
      if (row === undefined || row.deleted_at !== null) return false;
      const found = groupsOf(deps.db, undo.project_id).find((g) => g.id === undo.group_id);
      return found !== undefined && found.revision === undo.revision;
    }
    case 'group_delete': {
      const row = projectRow(undo.project_id, deps);
      if (row === undefined || row.deleted_at !== null) return false;
      const groups = groupsOf(deps.db, undo.project_id);
      return undone
        ? groups.some((g) => g.id === undo.group_id)
        : !groups.some((g) => g.name === undo.name);
    }
    case 'group_assign': {
      const row = projectRow(undo.project_id, deps);
      if (row === undefined || row.deleted_at !== null) return false;
      const liveGroups = new Set(groupsOf(deps.db, undo.project_id).map((g) => g.id));
      const target = undone ? undo.after : undo.before;
      if (!target.groups.every((g) => liveGroups.has(g.group_id))) return false;
      const expected = undone ? undo.before : undo.after;
      for (const workId of undo.added_to_project) {
        const membership = workGroupInProject(workId, undo.project_id, deps);
        if (undone ? membership !== undefined : membership === undefined) return false;
      }
      return expected.members.every((m) => {
        if (deps.works.dated({ ids: [m.work_id] }).length === 0) return false;
        const membership = workGroupInProject(m.work_id, undo.project_id, deps);
        if (undone && undo.added_to_project.includes(m.work_id)) return membership === undefined;
        return membership !== undefined && membership.group_id === m.group_id;
      });
    }
    case 'work_assets': {
      if (deps.works.dated({ ids: [undo.work_id] }).length === 0) return false;
      const work = deps.works.get(undo.work_id);
      return (
        work.current_revision_id === undo.after_revision &&
        sameLinks(currentLinks(undo.work_id, deps), undo.after_links)
      );
    }
    case 'schedule_pause': {
      try {
        const cur = deps.briefSchedules.getSchedule(undo.schedule_id);
        return cur.paused === (undone ? undo.before : undo.after);
      } catch {
        return false;
      }
    }
  }
}

function syncWorkAssetTable(
  workId: string,
  wanted: readonly WorkLinkEntry[],
  deps: Services,
): void {
  const roles: readonly WorkAssetRole[] = ['body', 'cover', 'video'];
  const current = currentLinks(workId, deps);
  for (const role of roles) {
    const have = current.filter((x) => x.role === role).map((x) => x.asset_id);
    const need = wanted.filter((x) => x.role === role).map((x) => x.asset_id);
    for (const id of have) if (!need.includes(id)) deps.assets.unlink(workId, id, role);
    for (let i = 0; i < need.length; i += 1) {
      const id = need[i];
      if (id !== undefined && !have.includes(id)) deps.assets.link(workId, id, role, i);
    }
    if (need.length > 1 && !sameList(have, need)) deps.assets.reorder(workId, role, need);
  }
}

/** Takes it back, or does it again; returns what it takes to turn that around. */
export async function reverse(
  undo: Undo,
  undone: boolean,
  deps: Services,
  actor: Principal,
): Promise<Undo> {
  if (!reversible(undo, undone, deps, actor)) throw CONFLICT();
  switch (undo.kind) {
    case 'inverted':
      return { kind: 'inverted', inner: await reverse(undo.inner, !undone, deps, actor) };
    case 'text': {
      const work = deps.works.restore(undo.work_id, undo.before, undo.after);
      return { ...undo, before: undo.after, after: work.current_revision_id };
    }
    case 'create': {
      if (undone) deps.trash.restore(undo.work_id, undo.revision);
      else await deps.trash.trash(undo.work_id, undo.revision);
      return undo;
    }
    case 'platform': {
      const { items } = await deps.variants.undo(undo.work_id, {
        changes: [{ platform: undo.platform, base_revision: undo.after, ai_job_id: undo.job_id }],
      });
      if (items.some((i) => i.error !== null)) throw CONFLICT();
      return undo;
    }
    case 'variant_write': {
      const { items } = await deps.variants.undo(undo.work_id, {
        changes: undo.items.map((i) => ({
          platform: i.platform,
          base_revision: i.revision,
          write_revision: i.revision,
        })),
      });
      if (items.some((i) => i.error !== null || i.written_revision === null)) throw CONFLICT();
      return {
        ...undo,
        items: items.map((i) => ({ platform: i.platform, revision: i.written_revision ?? 0 })),
      };
    }
    case 'reminder': {
      const [now, then] = undone ? [undo.before, undo.after] : [undo.after, undo.before];
      deps.db.transaction(() => {
        for (const [id, authorized] of [
          [now, false],
          [then, true],
        ] as const)
          if (id !== null)
            deps.reminders.apply({ type: 'authorize', rule_id: id, authorized }, actor);
      })();
      return undo;
    }
    case 'memory':
      deps.memory.apply({ op: 'forget', id: undo.id, revision: undo.revision });
      return undo;
    case 'meta': {
      for (const item of undo.items) {
        const w = deps.works.get(item.work_id);
        await deps.composer.patch(item.work_id, {
          base_revision: w.current_revision_id,
          ...(item.before.status === undefined ? {} : { status: item.before.status }),
          ...(item.before.tags === undefined ? {} : { tags: item.before.tags }),
        });
      }
      return {
        kind: 'meta',
        items: undo.items.map((item) => ({
          work_id: item.work_id,
          before: item.after,
          after: item.before,
        })),
      };
    }
    case 'trash':
    case 'restore_trash': {
      const currentlyInTrash = undo.kind === 'trash' ? !undone : undone;
      for (const item of undo.items) {
        if (currentlyInTrash) deps.trash.restore(item.work_id, item.revision);
        else await deps.trash.trash(item.work_id, item.revision);
      }
      return undo;
    }
    case 'project_create': {
      const p = undone
        ? deps.projects.restore(undo.project_id)
        : deps.projects.remove(undo.project_id);
      return { ...undo, revision: p.revision };
    }
    case 'project_trash': {
      const currentlyDeleted = undone ? !undo.deleted : undo.deleted;
      const p = currentlyDeleted
        ? deps.projects.restore(undo.project_id)
        : deps.projects.remove(undo.project_id);
      return { ...undo, revision: p.revision };
    }
    case 'project_update': {
      const p = deps.projects.patch(
        undo.project_id,
        { base_revision: undo.revision, ...undo.before },
        undefined,
      );
      return { ...undo, revision: p.revision, before: undo.after, after: undo.before };
    }
    case 'work_projects': {
      const liveGroups = new Map(
        deps.projects.list().map((p) => [p.id, new Set(groupsOf(deps.db, p.id).map((g) => g.id))]),
      );
      for (const item of undo.items) {
        const add = undone ? item.before_added : item.before_removed;
        const remove = undone ? item.before_removed : item.before_added;
        if (add.length + remove.length > 0)
          deps.projects.batch({ work_ids: [item.work_id], add, remove });
        if (!undone) {
          for (const g of item.removed_groups) {
            if (liveGroups.get(g.project_id)?.has(g.group_id)) {
              deps.projectGroups.assign(g.project_id, {
                group_id: g.group_id,
                work_ids: [item.work_id],
                ...(g.position === null ? {} : { position: g.position }),
              });
            }
          }
        }
      }
      return undo;
    }
    case 'group_create': {
      if (!undone) {
        deps.projectGroups.remove(undo.project_id, undo.group_id);
        return undo;
      }
      const created = deps.projectGroups.create(undo.project_id, {
        name: undo.name,
        ordered: undo.ordered,
      });
      return { ...undo, group_id: created.id, revision: created.revision };
    }
    case 'group_update': {
      const updated = deps.projectGroups.patch(
        undo.project_id,
        undo.group_id,
        { base_revision: undo.revision, ...undo.before },
        undefined,
      );
      return { ...undo, revision: updated.revision, before: undo.after, after: undo.before };
    }
    case 'group_delete': {
      if (undone) {
        deps.projectGroups.remove(undo.project_id, undo.group_id);
        return undo;
      }
      const created = deps.projectGroups.create(undo.project_id, {
        name: undo.name,
        ordered: undo.ordered,
      });
      const placed =
        created.sort_order === undo.sort_order
          ? created
          : deps.projectGroups.patch(
              undo.project_id,
              created.id,
              { base_revision: created.revision, sort_order: undo.sort_order },
              undefined,
            );
      const eligible = undo.work_ids.filter((id) => {
        if (deps.works.dated({ ids: [id] }).length === 0) return false;
        const m = workGroupInProject(id, undo.project_id, deps);
        return m !== undefined && m.group_id === null;
      });
      if (eligible.length > 0)
        deps.projectGroups.assign(undo.project_id, { group_id: placed.id, work_ids: eligible });
      return { ...undo, group_id: placed.id };
    }
    case 'group_assign': {
      const target = undone ? undo.after : undo.before;
      deps.db.transaction(() => {
        if (undone && undo.added_to_project.length > 0) {
          deps.projects.batch({
            work_ids: undo.added_to_project,
            add: [undo.project_id],
            remove: [],
          });
        }
        const toClear = target.members
          .filter(
            (m) =>
              m.group_id === null &&
              (undone || !undo.added_to_project.includes(m.work_id)) &&
              workGroupInProject(m.work_id, undo.project_id, deps) !== undefined,
          )
          .map((m) => m.work_id);
        if (toClear.length > 0)
          deps.projectGroups.assign(undo.project_id, { group_id: null, work_ids: toClear });
        for (const g of target.groups) {
          const present = g.work_ids.filter(
            (id) =>
              deps.works.dated({ ids: [id] }).length > 0 &&
              workGroupInProject(id, undo.project_id, deps) !== undefined,
          );
          if (present.length > 0) {
            deps.projectGroups.assign(undo.project_id, {
              group_id: g.group_id,
              work_ids: present,
              position: 1,
            });
          }
        }
        if (!undone && undo.added_to_project.length > 0) {
          deps.projects.batch({
            work_ids: undo.added_to_project,
            add: [],
            remove: [undo.project_id],
          });
        }
      })();
      return undo;
    }
    case 'work_assets': {
      syncWorkAssetTable(undo.work_id, undo.before_links, deps);
      if (undo.before_revision !== undo.after_revision) {
        const restored = deps.works.restore(
          undo.work_id,
          undo.before_revision,
          undo.after_revision,
        );
        return {
          ...undo,
          before_revision: undo.after_revision,
          after_revision: restored.current_revision_id,
          before_links: undo.after_links,
          after_links: undo.before_links,
        };
      }
      return {
        ...undo,
        before_links: undo.after_links,
        after_links: undo.before_links,
      };
    }
    case 'schedule_pause': {
      const targetPaused = undone ? undo.after : undo.before;
      deps.briefSchedules.patchSchedule(undo.schedule_id, { paused: targetPaused });
      return undo;
    }
  }
}
