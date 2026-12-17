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
  history: BotTask[];
  /** The work that is open, or the last one written. */
  workId: string | null;
  /** The revision of each work whose whole text the model has. */
  seen: Record<string, string>;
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
 * - `undo`: on the author's request, and can be taken back.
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
  /** Whether this input only stops something: 「不要再提醒我」 is a request then. */
  stops?: (input: z.output<S>) => boolean;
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
}

export interface Call {
  /** The AI job the call came from. */
  job: string;
  /** Records the outcome; call it inside the transaction that makes the change. */
  save: (outcome: ToolOutcome) => void;
  /** Records the job that does the work; call it in the transaction that queues it. */
  wait: (job: string) => void;
}

/** Keeps the input's type between `schema` and `run`; from outside, any input is checked first. */
export function tool<S extends z.ZodType>(definition: Tool<S>): Tool {
  const { finish, run, stops, ...rest } = definition;
  return {
    ...rest,
    ...(stops === undefined ? {} : { stops: (input) => stops(definition.schema.parse(input)) }),
    run: (input, ctx, call) => run(definition.schema.parse(input), ctx, call),
    ...(finish === undefined
      ? {}
      : { finish: (input, ctx, job) => finish(definition.schema.parse(input), ctx, job) }),
  };
}

/** JSON Schema for the model. */
export function schemaOf(t: Tool): Record<string, unknown> {
  const schema: Record<string, unknown> = z.toJSONSchema(t.schema, { io: 'input' });
  delete schema.$schema;
  return schema;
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
