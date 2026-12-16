import { ApiError, promptSuggestionOf, type CreatorHubClient } from '@qiu-creator/api-client';
import type {
  AiJobRecord,
  Prompt,
  PromptScene,
  PromptSuggestionResult,
} from '@qiu-creator/contracts';
import { currentModel, type AiLibrary } from './ai-library.js';
import { AiProviders, JobWatch, type AiBlock } from './ai-session.js';
import type { PromptDraft } from './prompts-page.js';

/**
 * AI on the Prompt page (QC-144): what it writes goes straight into the prompt
 * (DESIGN.md Prompt 頁), against the revision it was asked about, and can be
 * taken back. It lives outside the page, so leaving the page while it writes
 * loses nothing. The history is the service's own record of the AI jobs: each
 * keeps the prompt as it was before the rewrite.
 */

/** Which editor a request writes into: a prompt's id, or a new draft's key. */
export type PromptTarget = string;

export interface PromptSnapshot {
  name: string;
  content: string;
  scene: PromptScene;
}

export interface PromptWrite {
  /** AI wrote it, or the history restored an earlier version. */
  kind: 'ai' | 'restore';
  /** The prompt as it is now. */
  after: Prompt;
  before: PromptSnapshot;
  /** The model that wrote it; null for a restore. */
  model: string | null;
  /** The prompt did not exist before: 撤銷 removes it and brings this draft back. */
  createdFrom: { target: PromptTarget; draft: PromptDraft } | null;
}

export type PromptProblemKind = 'failed' | 'conflict' | 'undo_conflict';

/** What an editor should show now: the prompt as written, or the draft brought back. */
export type PromptEditorUpdate = { seq: number; from: PromptTarget } & (
  { prompt: Prompt } | { draft: PromptDraft; target: PromptTarget }
);

export interface PromptAiState {
  /** The editor being written, or null. One request at a time. */
  running: PromptTarget | null;
  /** The latest write that can still be taken back. */
  write: PromptWrite | null;
  problem: { target: PromptTarget; kind: PromptProblemKind; detail: string | null } | null;
  /** Published together with `running: null`, so text and lock change at once. */
  editor: PromptEditorUpdate | null;
}

export interface PromptRequest {
  target: PromptTarget;
  /** The saved prompt to write into, as it is now; null to create one. */
  against: Prompt | null;
  /** The editor's fields when asked, used for a new prompt. */
  draft: PromptDraft;
  /** The person's own words. */
  description: string;
  /** The name of `against` was made up so it could be saved: take the AI's. */
  placeholderName: boolean;
}

/** One earlier version of a prompt: what a rewrite replaced. */
export interface PromptHistoryEntry {
  jobId: string;
  at: string;
  model: string;
  before: PromptSnapshot;
}

const IDLE: PromptAiState = { running: null, write: null, problem: null, editor: null };

const snapshot = (p: Prompt | PromptDraft): PromptSnapshot => ({
  name: p.name,
  content: p.content,
  scene: p.scene,
});

export class PromptAi {
  private state = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly providers: AiProviders;
  private watch: JobWatch | null = null;
  private updates = 0;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly library: AiLibrary,
    private readonly pollMs = 3000,
  ) {
    this.providers = new AiProviders(client);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PromptAiState => this.state;

  private set(patch: Partial<PromptAiState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /**
   * Ask for a new prompt, or a change to the saved one. Returns why no AI can be
   * asked; errors of the request itself are thrown.
   */
  async ask(request: PromptRequest): Promise<AiBlock | null> {
    if (this.state.running !== null) return null;
    this.set({ running: request.target, problem: null });
    try {
      const remembered = currentModel(this.library.getSnapshot(), 'prompt');
      this.providers.invalidate();
      const picked = await this.providers.pick(remembered?.provider ?? null);
      if (picked.provider === null) {
        this.set({ running: null });
        return picked.block;
      }
      const provider = picked.provider.provider;
      const model = remembered?.provider === provider ? remembered.model : undefined;
      const { against, draft } = request;
      const { job } = await this.client.ai.prompts.suggest({
        provider,
        ...(model === undefined ? {} : { model }),
        description: request.description,
        ...(against === null ? { scene: draft.scene } : { base_prompt_id: against.id }),
      });
      this.watch = JobWatch.begin(
        this.client,
        job.id,
        (record) => this.onJob(record, request),
        this.pollMs,
      );
      return null;
    } catch (err) {
      this.set({ running: null });
      throw err;
    }
  }

  /** The service says the job changed: look now instead of at the next poll. */
  jobChanged(id: string): void {
    if (this.watch?.id === id) void this.watch.check();
  }

  private async onJob(job: AiJobRecord, request: PromptRequest): Promise<void> {
    if (job.status === 'queued' || job.status === 'running') return;
    this.watch?.stop();
    this.watch = null;
    if (job.status === 'cancelled') {
      this.set({ running: null });
      return;
    }
    const result = job.status === 'succeeded' ? promptSuggestionOf(job) : null;
    if (result === null) {
      this.fail(request.target, 'failed', job.error_detail ?? null);
      return;
    }
    try {
      const write = await this.apply(request, result, job.model);
      await this.library.loadPrompts();
      this.written(request.target, write);
    } catch (err) {
      await this.library.loadPrompts();
      if (err instanceof ApiError && err.status === 409) this.fail(request.target, 'conflict');
      else this.fail(request.target, 'failed', err instanceof Error ? err.message : null);
    }
  }

  private fail(target: PromptTarget, kind: PromptProblemKind, detail: string | null = null): void {
    this.set({ running: null, problem: { target, kind, detail } });
  }

  /** One change: the editor takes the new text as it is unlocked. */
  private written(from: PromptTarget, write: PromptWrite): void {
    const seq = (this.updates += 1);
    this.set({ running: null, write, editor: { seq, from, prompt: write.after } });
  }

  private async apply(
    request: PromptRequest,
    result: PromptSuggestionResult,
    model: string,
  ): Promise<PromptWrite> {
    const { against, draft, target } = request;
    const { candidate } = result;
    if (against === null) {
      const group = draft.group.trim();
      const after = await this.client.ai.prompts.create({
        name: draft.name.trim() === '' ? candidate.name : draft.name,
        content: candidate.content,
        scene: candidate.scene,
        group: group === '' ? null : group,
        model: draft.model,
        language: draft.language,
      });
      return {
        kind: 'ai',
        after,
        before: snapshot(draft),
        model,
        createdFrom: { target, draft },
      };
    }
    const after = await this.client.ai.prompts.patch(against.id, {
      base_revision: against.revision,
      content: candidate.content,
      scene: candidate.scene,
      ...(request.placeholderName ? { name: candidate.name } : {}),
    });
    return { kind: 'ai', after, before: snapshot(against), model, createdFrom: null };
  }

  /**
   * 撤銷 the latest write. A prompt the AI created is removed again and its draft
   * comes back. Nothing happens to a prompt changed since.
   */
  async undo(): Promise<void> {
    const write = this.state.write;
    if (write === null || this.state.running !== null) return;
    const { after, createdFrom } = write;
    this.set({ running: after.id, problem: null });
    const changedSince = async () => {
      await this.library.loadPrompts();
      this.state = { ...this.state, write: null };
      this.fail(after.id, 'undo_conflict');
    };
    try {
      if (createdFrom === null) {
        const back = await this.client.ai.prompts.patch(after.id, {
          base_revision: after.revision,
          ...write.before,
        });
        await this.library.loadPrompts();
        const seq = (this.updates += 1);
        this.set({ running: null, write: null, editor: { seq, from: after.id, prompt: back } });
        return;
      }
      const now = (await this.client.ai.prompts.list()).items.find((p) => p.id === after.id);
      if (now !== undefined && now.revision !== after.revision) {
        await changedSince();
        return;
      }
      if (now !== undefined) await this.client.ai.prompts.remove(after.id);
      await this.library.loadPrompts();
      const seq = (this.updates += 1);
      const { draft, target } = createdFrom;
      this.set({
        running: null,
        write: null,
        editor: { seq, from: after.id, draft, target },
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await changedSince();
        return;
      }
      this.set({ running: null });
      throw err;
    }
  }

  /** Write an earlier version back (from the history), itself undoable. */
  async restore(prompt: Prompt, before: PromptSnapshot): Promise<void> {
    if (this.state.running !== null) return;
    this.set({ running: prompt.id, problem: null });
    try {
      const after = await this.client.ai.prompts.patch(prompt.id, {
        base_revision: prompt.revision,
        ...before,
      });
      await this.library.loadPrompts();
      this.written(prompt.id, {
        kind: 'restore',
        after,
        before: snapshot(prompt),
        model: null,
        createdFrom: null,
      });
    } catch (err) {
      await this.library.loadPrompts();
      if (!(err instanceof ApiError && err.status === 409)) {
        this.set({ running: null });
        throw err;
      }
      this.fail(prompt.id, 'conflict');
    }
  }
}

const PAGE = 200;
/** How far back the history looks through the AI jobs. */
const LOOK_BACK = 1000;

/** The versions AI rewrites replaced, newest first. */
export async function promptHistory(
  client: CreatorHubClient,
  promptId: string,
): Promise<PromptHistoryEntry[]> {
  const entries: PromptHistoryEntry[] = [];
  for (let offset = 0; offset < LOOK_BACK; offset += PAGE) {
    const page = await client.ai.jobs({ status: 'succeeded', limit: PAGE, offset });
    for (const job of page.items) {
      const task = job.task;
      if (task?.type !== 'prompt_suggestion' || task.base_prompt_id !== promptId) continue;
      if (task.original === null) continue;
      entries.push({
        jobId: job.id,
        at: job.finished_at ?? job.created_at,
        model: job.model,
        before: task.original,
      });
    }
    if (offset + PAGE >= page.total) break;
  }
  return entries;
}

const sessions = new WeakMap<AiLibrary, PromptAi>();

/** The window's one session, kept with the library it writes into. */
export function promptAiFor(client: CreatorHubClient, library: AiLibrary): PromptAi {
  let found = sessions.get(library);
  if (found === undefined) {
    found = new PromptAi(client, library);
    sessions.set(library, found);
  }
  return found;
}
