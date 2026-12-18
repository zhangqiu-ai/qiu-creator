import { suggestionsOf, type CreatorHubClient } from '@qiu-creator/api-client';
import {
  charCount,
  PLATFORM_LIMITS,
  type AiJobRecord,
  type AiModelChoice,
  type MemoryUnmet,
  type Platform,
  type SuggestionField,
  type TitleDirection,
  type WritingMemoryMode,
} from '@qiu-creator/contracts';
import { interfaceLanguage } from '../ai-library.js';
import { blockOf, JobWatch, messageOf, type AiBlock, type AiProviders } from '../ai-session.js';
import { t } from '../i18n.js';

/**
 * AI 候選 and 建議 on the 發布資料 cards (QC-138): title candidates (點一下換上),
 * and faint suggestions for a 摘要 or tags the person changed (the extraction
 * leaves those alone). One platform at a time; nothing is written until a
 * candidate is used. Each field keeps its own results, so 換一批 of titles
 * leaves the tag suggestions as they are.
 */

export interface TitleCandidate {
  text: string;
  chars: number;
  /** Over this platform's title limit: shown, never blocked. */
  over: boolean;
  memoryUnmet?: readonly MemoryUnmet[];
}

export interface SuggestState {
  platform: Platform | null;
  /** Fields being asked for now. */
  loading: SuggestionField[];
  titles: TitleCandidate[];
  summaries: string[];
  /** Tags suggested, in order, without repeats. */
  tags: string[];
  block: AiBlock | null;
  failure: { field: SuggestionField[]; code: string | null; message: string } | null;
}

const INITIAL: SuggestState = {
  platform: null,
  loading: [],
  titles: [],
  summaries: [],
  tags: [],
  block: null,
  failure: null,
};

/** Candidates per field one run asks for (the card shows three titles). */
export const SUGGEST_COUNT = 3;

/** What a finished suggestions job gives `platform`, by field. */
export function suggestionsFor(
  job: AiJobRecord,
  platform: Platform,
): { titles: TitleCandidate[]; summaries: string[]; tags: string[] } | null {
  const result = suggestionsOf(job);
  if (result === null) return null;
  const mine = result.platforms.find((p) => p.platform === platform);
  const limit = PLATFORM_LIMITS[platform].titleMaxChars;
  const titles = (mine?.titles ?? [])
    .map((c) => ({ text: c.text.trim(), memoryUnmet: c.memory_unmet }))
    .filter((c) => c.text !== '')
    .map((c) => ({
      text: c.text,
      chars: charCount(c.text),
      over: limit !== null && charCount(c.text) > limit,
      ...(c.memoryUnmet?.length ? { memoryUnmet: c.memoryUnmet } : {}),
    }));
  const summaries = (mine?.summaries ?? []).map((c) => c.text.trim()).filter((s) => s !== '');
  const tags = [...new Set((mine?.tags ?? []).flatMap((c) => c.tags))];
  return { titles, summaries, tags };
}

export class SuggestSession {
  private state: SuggestState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly watches = new Map<string, { watch: JobWatch; fields: SuggestionField[] }>();
  private disposed = false;

  constructor(
    private readonly client: CreatorHubClient,
    private readonly workId: string,
    private readonly providers: AiProviders,
    private readonly pollMs = 3000,
  ) {}

  get snapshot(): SuggestState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<SuggestState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Another platform: what was suggested for the last one goes. */
  show(platform: Platform): void {
    if (this.state.platform === platform) return;
    this.stopAll();
    this.set({ ...INITIAL, platform });
  }

  /**
   * Ask for `fields` of `platform` (換一批 for titles, 建議 for a 摘要 or tags);
   * `direction` steers the titles (更口語, 帶數字, 提問式).
   */
  async generate(
    platform: Platform,
    fields: SuggestionField[],
    model: AiModelChoice | null,
    direction?: TitleDirection,
    memoryMode?: WritingMemoryMode,
  ): Promise<void> {
    this.show(platform);
    const asking = fields.filter((f) => !this.state.loading.includes(f));
    if (asking.length === 0) return;
    this.set({
      loading: [...this.state.loading, ...asking],
      failure: null,
      block: null,
      ...(asking.includes('title') ? { titles: [] } : {}),
    });
    const done = (patch: Partial<SuggestState>) => {
      this.set({ ...patch, loading: this.state.loading.filter((f) => !asking.includes(f)) });
    };
    let picked: Awaited<ReturnType<AiProviders['pick']>>;
    try {
      picked = await this.providers.pick(model?.provider ?? null);
    } catch (err) {
      done({ failure: { field: asking, code: null, message: messageOf(err) } });
      return;
    }
    if (picked.provider === null) {
      done({ block: picked.block });
      return;
    }
    const chosen =
      model != null && model.provider === picked.provider.provider && model.model !== ''
        ? model.model
        : null;
    try {
      const { job } = await this.client.ai.suggest(this.workId, {
        provider: picked.provider.provider,
        ...(chosen === null ? {} : { model: chosen }),
        interface_language: interfaceLanguage(),
        platforms: [platform],
        fields: asking,
        count: SUGGEST_COUNT,
        ...(direction === undefined ? {} : { direction }),
        ...(memoryMode === undefined ? {} : { memory_mode: memoryMode }),
      });
      if (this.state.platform !== platform) return;
      const watch = JobWatch.begin(
        this.client,
        job.id,
        (j) => {
          this.onJob(j, platform);
        },
        this.pollMs,
      );
      this.watches.set(job.id, { watch, fields: asking });
    } catch (err) {
      const block = blockOf(err);
      if (block !== null) this.providers.invalidate();
      done(
        block === null
          ? { failure: { field: asking, code: null, message: messageOf(err) } }
          : { block },
      );
    }
  }

  /** SSE `ai_job.*`. */
  jobChanged(jobId: string): Promise<void> {
    return this.watches.get(jobId)?.watch.check() ?? Promise.resolve();
  }

  private onJob(job: AiJobRecord, platform: Platform): void {
    const entry = this.watches.get(job.id);
    if (entry === undefined || job.status === 'queued' || job.status === 'running') return;
    this.watches.delete(job.id);
    entry.watch.stop();
    if (this.state.platform !== platform) return;
    const fields = entry.fields;
    const loading = this.state.loading.filter((f) => !fields.includes(f));
    if (job.status === 'cancelled') {
      this.set({ loading });
      return;
    }
    if (job.status === 'failed') {
      this.set({
        loading,
        failure: { field: fields, code: job.error_code, message: t('ai.generateFailed') },
      });
      return;
    }
    const got = suggestionsFor(job, platform);
    if (got === null) {
      this.set({
        loading,
        failure: { field: fields, code: 'invalid_output', message: t('ai.failInvalidOutput') },
      });
      return;
    }
    this.set({
      loading,
      ...(fields.includes('title') ? { titles: got.titles } : {}),
      ...(fields.includes('summary') ? { summaries: got.summaries } : {}),
      ...(fields.includes('tags') ? { tags: got.tags } : {}),
    });
  }

  /** A candidate was used: it leaves the list. */
  used(field: SuggestionField, value: string): void {
    if (field === 'title') this.set({ titles: this.state.titles.filter((c) => c.text !== value) });
    else if (field === 'summary')
      this.set({ summaries: this.state.summaries.filter((s) => s !== value) });
    else this.set({ tags: this.state.tags.filter((s) => s !== value) });
  }

  private stopAll(): void {
    for (const { watch } of this.watches.values()) watch.stop();
    this.watches.clear();
  }

  dispose(): void {
    this.stopAll();
    this.disposed = true;
    this.listeners.clear();
  }
}
