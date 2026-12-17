import type {
  BotCard,
  BotChange,
  BotSendRequest,
  BotTask,
  MemoryUse,
  Platform,
} from '@qiu-creator/contracts';
import { z } from 'zod';
import type { AiService } from '../../ai/ai-service.js';
import type { Ceiling } from '../../ai/spending.js';
import type { ExtractAiService } from '../../ai/extract-tasks.js';
import type { AssetService } from '../../assets/asset-service.js';
import type { Principal } from '../../auth/token-service.js';
import type { Db } from '../../db/database.js';
import type { MemoryService, Turn } from '../../memory/service.js';
import type { ProjectService } from '../../projects/project-service.js';
import type { ReminderService } from '../../reminders/service.js';
import type { VariantService } from '../../variants/variant-service.js';
import type { WorkService } from '../../works/work-service.js';
import type { Lang } from '../reminder-tools.js';
import type { Pending } from '../tools.js';
import type { Kind } from './authorize.js';
import type { Wording } from './script.js';

/** What the tools work with. Everything runs inside the Mac service; none goes through HTTP. */
export interface Services {
  db: Db;
  ai: AiService;
  extract: ExtractAiService;
  works: WorkService;
  projects: ProjectService;
  variants: VariantService;
  assets: AssetService;
  memory: MemoryService;
  reminders: ReminderService;
  accounts: () => { name: string }[];
}

/** Picks the words for the author's language. */
export type Say = (traditional: string, simplified: string, en: string) => string;

/** One turn as the tools see it. */
export interface ToolContext extends Services {
  input: BotSendRequest;
  turn: Turn;
  actor: Principal;
  lang: Lang;
  t: Say;
  zone: string;
  now: number;
  /** What the author wrote this turn, and added while it ran. Nothing else authorizes a change. */
  words: string;
  /** The words that can ask for a change: `words`, and what was asked when the author only picked a work. */
  asked: string;
  /** The work that is open; `workId` can be one the model turned to. */
  openWork: string | undefined;
  /** What the turn can still spend. */
  left: Ceiling;
  history: BotTask[];
  /** The work that is open, or the last one written. */
  workId: string | null;
  /** The revision of each work whose whole text the model has. */
  seen: Record<string, string>;
  /** Works a look-up of this turn showed (not the snapshot): their titles are known. */
  found: ReadonlySet<string>;
  provider: { provider: NonNullable<BotSendRequest['provider']>; model: string | undefined };
}

/** How to take a change back. Kept by the Mac, never sent. */
export type Undo =
  | { kind: 'text'; work_id: string; before: string; after: string }
  | { kind: 'create'; work_id: string; revision: string }
  | { kind: 'platform'; work_id: string; platform: Platform; job_id: string; after: number }
  | { kind: 'reminder'; goal_id: string; before: string | null; after: string | null }
  | { kind: 'memory'; id: string; revision: number };

/** Something a tool did. */
export interface Done {
  change: Omit<BotChange, 'id' | 'can_undo' | 'can_retry'>;
  work_id: string | null;
  undo?: Undo;
  /** The text before and after, for the card of an edit. */
  text?: { before: string; after: string };
}

/** Something that waits for the author's yes. */
export interface Proposal {
  pending: Pending;
  card: Omit<
    Extract<BotCard, { kind: 'confirmation' }>,
    'kind' | 'id' | 'expires_at' | 'state' | 'outcome' | 'change'
  >;
  /** The same thing proposed again replaces this one. */
  about: string;
}

/** What a call would do, for the author to decide when they did not clearly ask for it. */
export interface Preview {
  work: string | null;
  /** The revision it was written for: a newer one is never overwritten. */
  base?: string;
  question: string;
  /** What changes, in the author's own terms. */
  subject: string;
  effects: string[];
  cost_max_usd?: number | null;
  confirm_label: string;
  /** What was worked out from the time it was said: a late yes does just that. */
  fixed?: unknown;
}

/** A check of a work's publishing data that goes on after the reply. */
export interface Watch {
  work_id: string;
  platforms: Platform[];
  /** Look once, then. */
  at: string | null;
  /** Keep looking until nothing blocks, or until then. */
  until: string | null;
}

export interface ToolOutcome {
  /** What the model reads: small and complete. */
  data: unknown;
  /** Cards the model may put under its reply, the fitting one first. */
  cards?: BotCard[];
  /** What was looked at, for citations and for forgetting. */
  used?: MemoryUse[];
  range?: BotTask['range'];
  undated?: number;
  /** The text of this work is now known, as of this revision. */
  seen?: { id: string; revision: string };
  done?: Done[];
  propose?: Proposal;
  watch?: Watch;
  /** The work it was about: the one 「它」 means next. */
  work?: { id: string; title: string; revision: string };
  /** For the author's list of steps. */
  detail?: string;
}

/** Said to the model: what is wrong and what to do instead. */
export class ToolError extends Error {
  constructor(
    message: string,
    /** For the author, when a change did not happen. */
    readonly said?: string,
  ) {
    super(message);
  }
}

/**
 * - `read`: runs at once, several at a time.
 * - `undo`: when the author clearly asked for it, at once, and can be taken back;
 *   otherwise it is proposed like `confirm`, with its `preview` (permission.ts).
 * - `confirm`: only proposes; the author's yes does it.
 * What the Bot does not do has no tool. The level is the Mac's: no input raises it.
 */
export type Level = 'read' | 'undo' | 'confirm';

/**
 * One tool. `schema` is strict: an input it does not know is an error for the
 * model, never ignored (QC-284: a date nobody read made 2 into 11).
 *
 * A change is done once: `run` gets `save`, and whatever it writes commits
 * together with the record that it was done. A tool whose work is another AI
 * job returns `{ job }` from `run` and reads the answer in `finish`.
 */
export interface Tool<S extends z.ZodType = z.ZodType> {
  name: string;
  /** The step the author sees. */
  label: (t: Say) => string;
  description: string;
  schema: S;
  level: Level;
  /** What an order has to ask for. */
  kind?: (input: z.output<S>) => Kind;
  /** What it changes: a work or a reminder; null for something new. */
  target?: (input: z.output<S>) => { work: string } | { reminder: string } | null;
  /** The changes it makes, each with an order of its own: the title is one, the text another. */
  parts?: (input: z.output<S>) => z.output<S>[];
  /**
   * Whether the order reaches as far as this input: 「標題改短」 not to the
   * text. `around`: the rest of the message and the one before, where the order
   * itself is silent.
   */
  within?: (input: z.output<S>, order: string, around: readonly string[]) => boolean;
  /** Checks the input as `run` does, and says what it would do. */
  preview?: (input: z.output<S>, ctx: ToolContext) => Preview;
  /** Both on one card, when neither was done yet. Without it the later one counts. */
  merge?: (earlier: z.output<S>, later: z.output<S>, ctx: ToolContext) => z.output<S>;
  /** The MCP tools it stands for (QC-287 checks that every one is covered or left out on purpose). */
  covers: readonly string[];
  run: (
    input: z.output<S>,
    ctx: ToolContext,
    call: Call,
  ) => ToolOutcome | { job: string } | Promise<ToolOutcome | { job: string }>;
  finish?: (
    input: z.output<S>,
    ctx: ToolContext,
    job: string,
  ) => ToolOutcome | Promise<ToolOutcome>;
  /** The same at once, for a turn that is being stopped: what the job has already written. */
  stopped?: (input: z.output<S>, ctx: ToolContext, job: string) => ToolOutcome;
}

export interface Call {
  /** The AI job the call came from. */
  job: string;
  /** Of a card the author said yes to: `Preview.fixed`. */
  fixed?: unknown;
  /** Records the outcome; call it inside the transaction that makes the change. */
  save: (outcome: ToolOutcome) => void;
  /** Records the job that does the work; call it in the transaction that queues it. */
  wait: (job: string) => void;
}

/** Keeps the input's type between `schema` and `run`; from outside, any input is checked first. */
export function tool<S extends z.ZodType>(definition: Tool<S>): Tool {
  const { finish, run, stopped, kind, target, within, parts, preview, merge, ...rest } = definition;
  const { schema } = definition;
  return {
    ...rest,
    run: (input, ctx, call) => run(schema.parse(input), ctx, call),
    ...(kind && { kind: (input) => kind(schema.parse(input)) }),
    ...(target && { target: (input) => target(schema.parse(input)) }),
    ...(within && { within: (input, order, around) => within(schema.parse(input), order, around) }),
    ...(parts && { parts: (input) => parts(schema.parse(input)) }),
    ...(preview && { preview: (input, ctx) => preview(schema.parse(input), ctx) }),
    ...(merge && {
      merge: (a, b, ctx) => merge(schema.parse(a), schema.parse(b), ctx),
    }),
    ...(finish && { finish: (input, ctx, job) => finish(schema.parse(input), ctx, job) }),
    ...(stopped && { stopped: (input, ctx, job) => stopped(schema.parse(input), ctx, job) }),
  };
}

/**
 * What a model gains nothing from; `run` still checks all of it. Ids are always
 * copied, and what their form is costs more than the rest of the field.
 */
const LEFT_OUT: ReadonlySet<string> = new Set(['minLength', 'maxLength', '$schema']);

function lean(node: unknown, to: Wording): unknown {
  if (Array.isArray(node)) return node.map((n: unknown) => lean(n, to));
  if (typeof node !== 'object' || node === null) return node;
  const given = node as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(given).flatMap(([key, value]) => {
      // `properties` holds names, which may be any of these words.
      if (key === 'properties' && typeof value === 'object' && value !== null)
        return [[key, Object.fromEntries(Object.entries(value).map(([k, v]) => [k, lean(v, to)]))]];
      if (LEFT_OUT.has(key)) return [];
      if (key === 'pattern' && given['format'] === 'uuid') return [];
      if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) return [];
      if (key === 'description' && typeof value === 'string') return [[key, to(value)]];
      return [[key, lean(value, to)]];
    }),
  );
}

/** JSON Schema for the model, explained in the author's script. */
export function schemaOf(t: Tool, to: Wording): Record<string, unknown> {
  return lean(z.toJSONSchema(t.schema, { io: 'input' }), to) as Record<string, unknown>;
}

/** The problem of an input in words a model can act on. */
export function problem(t: Tool, error: z.ZodError): string {
  const known = t.schema instanceof z.ZodObject ? Object.keys(t.schema.shape).join('、') : '';
  return (
    error.issues
      .slice(0, 4)
      .map((i) =>
        i.code === 'unrecognized_keys'
          ? `沒有「${i.keys.join('、')}」這個條件，沒有執行。可用的是：${known}。`
          : `${i.path.join('.') || '輸入'}：${i.message}`,
      )
      .join('\n') + '\n改好再呼叫；真的做不到就告訴作者，不要略過這個條件。'
  );
}
