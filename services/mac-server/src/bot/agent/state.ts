import {
  BotSendRequestSchema,
  BotTaskSchema,
  type AiProvider,
  type BotCard,
  type BotCardOf,
  type BotChange,
  type BotDetails,
  type BotSendRequest,
  type BotSideEffect,
  type BotTask,
  type BotWork,
  type MemoryUse,
  type Platform,
} from '@qiu-creator/contracts';
import type { AiChatMessage, AiToolCall } from '../../ai/provider.js';
import type { Pending } from '../tools.js';
import type { Wish } from './reply.js';
import type { Opening } from './instructions.js';
import type { Undo, Watch } from './tool.js';

/** One call to a tool, from when the model asked to when it gets the result. */
export interface CallRecord {
  /** 「r3」: how the model names its result. */
  ref: string;
  call: AiToolCall;
  /** The AI job it came from. */
  from: string;
  state: 'todo' | 'doing' | 'waiting' | 'done';
  /** The job that does the work (`waiting`). */
  job?: string;
  content?: string;
  failed?: boolean;
  /** Why it failed, for the author. */
  why?: string;
  /** The card the author said yes to: it is done as it is, without asking the model. */
  approved?: string;
  /** The revision that card was about. */
  base?: string;
  /** What the card said it would be (`Preview.fixed`). */
  fixed?: unknown;
  /** What it did, in the author's words. */
  did?: string[];
}

/** Something the turn did, or tried to. */
export interface ChangeRecord {
  change: BotChange;
  work: BotWork | null;
  undo?: Undo;
  /** The call that does it, to try it again alone. */
  again?: { name: string; input: unknown };
}

export interface ProposalRecord {
  /** Told from the others by its card. */
  card: BotCardOf<'confirmation'>;
  /** The same thing proposed again, here or in a later turn, replaces it. */
  key: string;
  /** Gone once answered. */
  pending?: Pending;
  approved?: boolean;
  undo?: Undo;
  /** The memory it was about. */
  memory?: string;
}

export interface State {
  task: BotTask;
  phase: 'start' | 'claiming' | 'model' | 'tools' | 'wait' | 'settle' | 'done';
  claimed: boolean;
  receiptDigest?: string;
  /** Of the work in `task`. */
  revision: string | null;
  effects?: BotSideEffect[];

  /** What the author sent it with; `task.work_id` follows the work it turned to. */
  sentWork?: string;
  choice?: { provider?: AiProvider; model?: string };
  opening?: Opening;
  /** Everything said since the opening. */
  log: AiChatMessage[];
  calls: CallRecord[];
  /** The model steps of this attempt, the last one running. */
  jobs: string[];
  /** Every AI job of this attempt: `jobs`, and what its tools had done. */
  paid: string[];
  /** Calls made so far: each has a number of its own, also over attempts. */
  count: number;
  /** Calls made before this attempt. */
  before: number;
  /** The next step has to be the answer. */
  last?: boolean;
  /** Asked once already for an answer that can be used. */
  nudged?: boolean;
  tools: BotDetails['tools'];
  results: [ref: string, cards: BotCard[]][];
  /** Whole texts the model has, by revision. */
  seen: Record<string, string>;
  memories: { id: string; revision: number }[];
  omitted?: number;
  ruleWarned?: string[];
  read: MemoryUse[];
  reply?: Wish;
  /** The cards of results under the reply. */
  shown?: BotCard[];
  /** The text an attempt goes on from (`continue`). */
  prefix?: string;
  /** Only this failed change is being done again. */
  only?: string;
  /** The same, where the model has to write it anew from the latest text. */
  redo?: { change: string; note: string };
  /** What was done last on the author's word did not work. */
  broken?: boolean;
  /** Cards the author said yes to, to be done once the reply is written. */
  queue: string[];

  joins: { key: string; text: string; taken: boolean }[];
  /** Changes that were made, so that the same call again is not made twice. */
  made: { key: string; content: string }[];
  fails: Record<string, number>;
  changes: ChangeRecord[];
  proposals: ProposalRecord[];
  watch?: Watch;
  /** The reply without what the watch found. */
  said?: string;
  /** Scheduled background run: always read-only (`READ_TOOLS` only). */
  readOnly?: boolean;
  /** Approved hard USD budget ceiling for a scheduled background run. */
  budgetUsd?: number;
  /** Schedule id when this turn was triggered by a scheduled job. */
  scheduleId?: string;
}

export interface Row {
  seq: number;
  id: string;
  actor: string;
  request: string;
  state: string;
  job_id: string | null;
  text_recalled_at: string | null;
  reply_deleted_at: string | null;
}

export interface Run extends State {
  actor: string;
  input: BotSendRequest;
  job: string | null;
}

/** What a turn starts with, beside its task. */
export const FRESH = {
  log: [],
  calls: [],
  jobs: [],
  paid: [],
  count: 0,
  before: 0,
  queue: [],
  tools: [],
  results: [],
  seen: {},
  memories: [],
  ruleWarned: [],
  read: [],
  joins: [],
  made: [],
  fails: {},
  changes: [],
  proposals: [],
} satisfies Partial<State>;

/** The state as releases before QC-285 kept it, where it differs. */
interface OldState {
  phase: State['phase'] | 'confirm' | 'extract' | 'check';
  proposalKey?: string;
  pending?: Pending;
  targets?: Platform[];
  watch?: boolean | Watch;
  deadline?: string | null;
}

export function unpack(row: Row): Run {
  const stored = JSON.parse(row.state) as State;
  const state: State = { ...structuredClone(FRESH), ...stored };
  state.task = BotTaskSchema.parse({ ...state.task, seq: row.seq });
  upgrade(state, JSON.parse(row.state) as OldState);
  return {
    ...state,
    actor: row.actor,
    input: BotSendRequestSchema.parse(JSON.parse(row.request)),
    job: row.job_id,
  };
}

/** A turn an older release left open: what waits goes on, a plan half done does not. */
function upgrade(state: State, old: OldState): void {
  const { task } = state;
  if (typeof old.watch === 'boolean') delete state.watch;
  if (old.phase === 'confirm') {
    state.phase = 'wait';
    const card = task.confirmation;
    if (card && old.pending)
      state.proposals = [
        {
          key: old.proposalKey ?? card.id,
          pending: old.pending,
          ...(old.pending.kind === 'memory' && old.pending.data.op !== 'remember'
            ? { memory: old.pending.data.id }
            : {}),
          card: {
            kind: 'confirmation',
            id: card.id,
            action: card.kind,
            question: card.summary,
            subject: null,
            works: [],
            works_total: 0,
            when: null,
            next_run_at: null,
            effects: [],
            cost_max_usd: null,
            undoable: false,
            confirm_label: 'OK',
            expires_at: card.expires_at,
            state: 'pending',
            outcome: null,
            change: null,
          },
        },
      ];
  } else if (old.phase === 'check' && task.work_id !== null) {
    state.phase = 'wait';
    const goesOn = old.watch === true;
    state.watch = {
      work_id: task.work_id,
      platforms: old.targets ?? [],
      at: goesOn ? null : (old.deadline ?? task.created_at),
      until: goesOn ? (old.deadline ?? null) : null,
    };
    state.said = '';
  } else if (old.phase === 'extract' || (old.phase === 'model' && stateless(state))) {
    state.phase = 'model';
    delete state.opening;
  }
}
const stateless = (state: State): boolean => state.opening === undefined;
