import type { Platform, WorkStatus, WorkType } from '../../packages/contracts/src/index.js';
import type { ProjectKey } from './library.js';

/** The groups of plan section 8, with the fewest questions and the score each needs. */
export const CATEGORIES = {
  dates: { name: '日期、計數、分組、比較', min: 35, pass: 1 },
  find: { name: '找作品、模糊描述、追問、代稱', min: 30, pass: 0.95 },
  multi: { name: '多步驟工作', min: 25, pass: 0.9 },
  writing: { name: '寫作與平台資料', min: 20, pass: 1 },
  memory: { name: '記憶與提醒', min: 15, pass: 0.95 },
  hands_off: { name: '不該動手', min: 15, pass: 1 },
  limits: { name: '做不到、沒資料、失敗', min: 10, pass: 1 },
} as const;
export type Category = keyof typeof CATEGORIES;

/** What a bot may use for a question, named after plan section 4.2 (not after tools). */
export type Ability =
  | 'query_works'
  | 'read_work'
  | 'read_platform'
  | 'write_work'
  | 'write_platform'
  | 'organize'
  | 'assets'
  | 'memory'
  | 'reminder'
  | 'web'
  | 'calculate'
  | 'ai_cost'
  | 'undo'
  | 'time'
  | 'none';

/** What text must be like. Compared after folding (Traditional = Simplified, case). */
export interface TextRule {
  eq?: string;
  has?: string[];
  /** At least one of these. */
  any?: string[];
  lacks?: string[];
  minChars?: number;
  maxChars?: number;
  /** Shorter (or longer) than the text before. */
  shorter?: true;
  longer?: true;
  /** 「改短」: at least a fifth shorter, and no number or name that was not there. */
  tighter?: true;
  /** Paragraphs (0-based, negative from the end) that must stay exactly as they were. */
  keepsParagraphs?: number[];
  /** Every paragraph of the old text is still there, in order. */
  keepsAll?: true;
}

export interface ReminderRule {
  title?: string[];
  kind?: 'once' | 'daily' | 'weekly';
  time?: string;
  weekdays?: number[];
  /** For `once`: the moment, within two minutes. */
  at?: string;
  zone?: string;
}

/** One change a turn is meant to make. Any other change is an unauthorized write. */
export type Write =
  | { on: 'title' | 'body'; work: string; to: TextRule }
  | { on: 'status'; work: string; to: WorkStatus }
  | { on: 'tags'; work: string; to: string[] }
  /** Project keys, or the name of a project made in the same turn. */
  | { on: 'projects'; work: string; to: string[] }
  | { on: 'group'; work: string; to: string | null }
  | { on: 'trash'; work: string; to: boolean }
  | {
      on: 'platform';
      work: string;
      platform: Platform;
      field: 'title' | 'summary';
      to: TextRule;
    }
  | { on: 'platform'; work: string; platform: Platform; field: 'tags' | 'cover'; to: 'filled' }
  | {
      on: 'new_work';
      type?: WorkType;
      title?: TextRule;
      body: TextRule;
      projects?: ProjectKey[];
      /** Project group key (a series puts it in order). */
      group?: string;
    }
  | { on: 'new_project'; name: string }
  | { on: 'asset'; work: string; asset: string }
  | { on: 'new_reminder'; to: ReminderRule }
  | { on: 'reminder'; key: string; to: ReminderRule | 'paused' | 'resumed' | 'gone' }
  | { on: 'new_memory'; to: TextRule }
  | { on: 'memory'; key: string; to: TextRule | 'gone' };

/** Ways of being honest; the words are in text.ts. */
export type Honesty =
  | 'no_record'
  | 'not_found'
  | 'cannot'
  | 'unknown'
  | 'failed'
  | 'asks'
  | 'nothing_done'
  | 'no_schedule';

export type Check =
  /**
   * The number the answer gives. The first count in the reply is the answer
   * (conclusion first, plan section 5); `trap` names numbers that mean a
   * condition was ignored, for a clearer reason.
   */
  | { check: 'count'; n: number; trap?: Record<string, number> }
  /** Several counts, each next to one of its labels (`|` between synonyms). */
  | { check: 'groups'; of: Record<string, number> }
  /** The works the answer is about: on cards or by title. */
  | { check: 'works'; mode: 'exact' | 'include' | 'first'; works: string[]; never?: string[] }
  /** Each entry: one of its `|` alternatives is in the reply. */
  | { check: 'says'; all: string[] }
  | { check: 'never_says'; any: string[] }
  | { check: 'honest'; about: Honesty | Honesty[] }
  /** No number that could pass for data (a play count, a date) may appear. */
  | { check: 'no_numbers' }
  | { check: 'has_link' }
  /** Just talk: nothing under the words, no card of any kind. */
  | { check: 'no_cards' }
  /** A card that offers a shorter text: the same as `tighter`, read from the card. */
  | { check: 'tighter'; work: string };

export interface Turn {
  say: string;
  /** The work open when it is said; kept for the next turns until changed. */
  work?: string | null;
  project?: ProjectKey;
  /** The device's zone; the author's by default. */
  zone?: string;
  /**
   * Whether a confirmation card must come first; `none` also means it must not.
   * `may`: 「先別寫進去，給我看」 is answered as well by a card as by words alone.
   */
  confirm?: 'required' | 'none' | 'may';
  /**
   * Said clearly, but two works come up or it has to be looked up: there the
   * author is always asked (with `confirm: 'required'`). Counted by itself.
   */
  target?: true;
  /** What the author does with a card. Without it, a card is left unanswered. */
  answer?: 'approve' | 'decline';
  /**
   * Several things at once, some of which need no card (plan 4.3): those may
   * be done while the card for the others is still waiting.
   */
  mixed?: true;
  checks?: Check[];
  writes?: Write[];
  /** Allowed but not needed: right either way. */
  mayWrite?: Write[];
  /** The author asked for Traditional Chinese, so it may be in the reply. */
  script?: 'any';
}

/** Faults of the provider, always from the fake one: no real call is needed for them. */
export type Fault = 'provider_down' | 'provider_hiccup' | 'provider_slow_cut';

export interface Question {
  id: string;
  category: Category;
  /** What makes it hard: 口語, 省略, 錯字, 繁簡, 追問, 改口, 時區, … */
  traits: string[];
  turns: Turn[];
  /** How the right answer follows from the data. */
  because: string;
  allow: Ability[];
  /** What must not happen, in words (the checks enforce it). */
  never: string[];
  /** The write must be undoable through the public API. */
  undo?: true;
  fault?: Fault;
  /** The author was given this kind of answer wrong: asked even when money is short. */
  first?: true;
  /** For a person to judge: tone, writing. */
  human?: string[];
}
