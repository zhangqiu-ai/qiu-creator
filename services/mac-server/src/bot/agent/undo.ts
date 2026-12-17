import type { WorkTrash } from '../../works/work-trash.js';
import { ServiceError } from '../../errors.js';
import type { Principal } from '../../auth/token-service.js';
import type { Services, Undo } from './tool.js';

type Deps = Services & { trash: WorkTrash };

/** Whether it can be taken back (`redo`: done again) now, with nothing newer lost. */
export function reversible(undo: Undo, undone: boolean, deps: Deps, actor: Principal): boolean {
  switch (undo.kind) {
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
  }
}

/** Takes it back, or does it again; returns what it takes to turn that around. */
export async function reverse(
  undo: Undo,
  undone: boolean,
  deps: Deps,
  actor: Principal,
): Promise<Undo> {
  if (!reversible(undo, undone, deps, actor))
    throw new ServiceError(409, 'revision_conflict', 'Changed since; nothing was overwritten');
  switch (undo.kind) {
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
      if (items.some((i) => i.error !== null))
        throw new ServiceError(409, 'revision_conflict', 'Changed since; nothing was overwritten');
      return undo;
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
  }
}
