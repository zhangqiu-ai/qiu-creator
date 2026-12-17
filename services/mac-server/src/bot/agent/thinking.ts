import type { AiEffort } from '../../ai/provider.js';
import { fold } from '../../memory/retrieval.js';

/**
 * How long the model thinks before a step (QC-289). Looking something up and
 * telling what was found needs little; writing needs more. `null` leaves it to
 * the provider. Set with CREATORHUB_BOT_THINKING=<look>,<write>, each `low`,
 * `medium`, `high` or `default`, to compare settings without a new build.
 * Whether a step writes also decides how long its answer may be (limit.ts).
 */
export interface Thinking {
  look: AiEffort | null;
  write: AiEffort | null;
}
/** Low for both: in the second real sample writing was as good, and much quicker (QC-289). */
export const THINKING: Thinking = { look: 'low', write: 'low' };

const LEVELS: Readonly<Record<string, AiEffort | null>> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  default: null,
};

export function thinkingFrom(setting: string | undefined): Thinking {
  if (setting === undefined || setting.trim() === '') return THINKING;
  const [look, write, ...more] = setting.split(',').map((s) => LEVELS[s.trim()]);
  if (look === undefined || write === undefined || more.length > 0)
    throw new Error(
      'CREATORHUB_BOT_THINKING is <look>,<write>, each low, medium, high or default: low,low',
    );
  return { look, write };
}

/** The author wants text. Being wrong costs some seconds or some care, never a change. */
const NEW_TEXT =
  /写(?![了的过着在得])|拟|起草|续|扩|(?:起|想|取|给我|来)[一两三四五\d]?[个几].{0,4}(?:标题|名字|开头|结尾|选题)|[起想取].{0,3}标题|大纲|文案|\b(?:write|draft|outline|title ideas)\b/u;
const OTHER_TEXT =
  /改(?![了的过动])|润色|翻译|译成|缩|精简|简化|[太更](?:长|短|啰嗦)|短一?[点些]|长一?[点些]|删|去掉|砍|加(?:上|一[句段])|换成|轻松|口语|\b(?:rewrite|edit|shorten|expand|translate|polish|change|cut|trim)\b/u;
/** To be reminded of writing is not to write. */
const ELSE = /提醒|记住|记一下|记得|\b(?:remind|remember)\b/u;

/**
 * Whether the next step is one that writes. A text is changed only after it
 * was read, so until then a step of an edit looks up; and once something was
 * written, what is left is to say so.
 */
export function writes(words: string, has: { read: boolean; written: boolean }): boolean {
  const text = fold(words);
  if (has.written || ELSE.test(text)) return false;
  return NEW_TEXT.test(text) || (has.read && OTHER_TEXT.test(text));
}
