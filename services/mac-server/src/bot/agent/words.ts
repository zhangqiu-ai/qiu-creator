import type { BotErrorCode } from '@qiu-creator/contracts';
import type { AiJobRecord } from '@qiu-creator/contracts';
import { TOOLS_REFUSED } from '../../ai/provider.js';
import { SPEND_LIMIT } from '../../ai/spending.js';
import { fold } from '../../memory/retrieval.js';
import type { Say } from './tool.js';

/** What the Mac says itself, in the language of the request. Technical words go in the details. */
export class Failure extends Error {
  constructor(
    readonly code: BotErrorCode,
    /** Instead of the usual words for the code. */
    readonly say?: (t: Say) => string,
    readonly detail: string | null = null,
  ) {
    super(code);
  }
}

/** Why the provider did not answer, in words that say what helps. */
const NOT_ANSWERED: Readonly<Record<string, (t: Say) => string>> = {
  provider_unavailable: (t) =>
    t(
      '連線斷了，AI 服務沒有回應。再試一次就好。',
      '连线断了，AI 服务没有回应。再试一次就好。',
      'The connection to the AI service dropped. Just try again.',
    ),
  timeout: (t) =>
    t(
      'AI 服務太久沒有回應，先停下了。再試一次；常常這樣的話，可以把要求拆小一點。',
      'AI 服务太久没有回应，先停下了。再试一次；常常这样的话，可以把要求拆小一点。',
      'The AI service took too long, so this stopped. Try again; if it keeps happening, ask for less at a time.',
    ),
  rate_limited: (t) =>
    t(
      'AI 服務說這個帳號的用量或額度到上限了。等一下再試，或在「設定 → AI 服務」換一個模型。',
      'AI 服务说这个账号的用量或额度到上限了。等一下再试，或在“设置 → AI 服务”换一个模型。',
      'The AI service says this account reached its usage limit. Try again later, or pick another model in Settings → AI services.',
    ),
};

export function failureOf(job: AiJobRecord): Failure {
  const detail = job.error_detail ?? job.error;
  if (job.error_detail === SPEND_LIMIT) return new Failure('budget');
  switch (job.error_code) {
    case 'rate_limited':
    case 'timeout':
    case 'provider_unavailable':
      return new Failure('unavailable', NOT_ANSWERED[job.error_code], detail);
    case 'missing_key':
    case 'invalid_key':
    case 'consent_required':
    case 'credential_changed':
      return new Failure('setup_needed', undefined, detail);
    case 'content_blocked':
      return new Failure('refused', undefined, detail);
    case 'bad_request':
      if (job.error_detail?.includes(TOOLS_REFUSED) === true)
        return new Failure('tools_unsupported', undefined, detail);
      // The provider would not take the request: mostly the model or an option of it.
      return new Failure(
        'unknown',
        (t) =>
          t(
            'AI 服務不接受這次的請求，多半是目前的模型不支援。可以在「設定 → AI 服務」換一個模型再試。',
            'AI 服务不接受这次的请求，多半是目前的模型不支援。可以在“设置 → AI 服务”换一个模型再试。',
            'The AI service did not accept this request, most likely because of the model. Pick another one in Settings → AI services and try again.',
          ),
        detail,
      );
    default:
      return new Failure(
        job.error_detail?.includes(TOOLS_REFUSED) ? 'tools_unsupported' : 'unknown',
        undefined,
        detail,
      );
  }
}

export function failureText(failure: Failure, t: Say): string {
  if (failure.say) return failure.say(t);
  switch (failure.code) {
    case 'unavailable':
      return t(
        '這次沒能完成，AI 服務暫時沒有回應。',
        '这次没能完成，AI 服务暂时没有回应。',
        'This did not work: the AI service is not answering right now.',
      );
    case 'setup_needed':
      return t(
        '請先在 Mac 的「設定 → AI 服務」連接一個模型，並同意傳送內容。',
        '请先在 Mac 的“设置 → AI 服务”连接一个模型，并同意发送内容。',
        'First connect a model in Settings → AI services on the Mac, and agree to sending content.',
      );
    case 'tools_unsupported':
      return t(
        '目前的模型不能使用工具，查不到作品也改不了東西。請換一個模型再試。',
        '目前的模型不能使用工具，查不到作品也改不了东西。请换一个模型再试。',
        'This model cannot use tools, so it can neither look up nor change works. Pick another model.',
      );
    case 'refused':
      return t(
        'AI 服務拒絕了這次的內容。換個說法，或換一個模型試試。',
        'AI 服务拒绝了这次的内容。换个说法，或换一个模型试试。',
        'The AI service refused this content. Try other words or another model.',
      );
    case 'budget':
      return t(
        '這一則用到單次回覆的費用上限了，先停在這裡。要繼續就按重試，或把要做的事分開說。',
        '这一则用到单次回复的费用上限了，先停在这里。要继续就按重试，或把要做的事分开说。',
        'This reply reached its spending limit, so it stopped here. Try again to go on, or ask for one thing at a time.',
      );
    case 'changed':
      return t(
        '內容或記憶剛剛有更新，這次先停下來。再試一次就會用最新的。',
        '内容或记忆刚刚有更新，这次先停下来。再试一次就会用最新的。',
        'The content or a memory just changed, so this stopped. Try again to use the latest.',
      );
    case 'interrupted':
      return t(
        '服務中途停下來，這次沒有做完。可以再試一次。',
        '服务中途停下来，这次没有做完。可以再试一次。',
        'The service stopped in the middle, so this was not finished. You can try again.',
      );
    default:
      return t(
        '這次沒能完成。可以再試一次。',
        '这次没能完成。可以再试一次。',
        'This did not work. Try again.',
      );
  }
}

/**
 * Whether a reply says that something was changed. Only asked when nothing was:
 * then the model is told so, and what it still claims is put right.
 */
export function claimsChange(text: string): boolean {
  return /(?:已经?|我|都|帮你|为你|刚刚?)[^，。！？\n]{0,12}(?:改好|改完|改短|改成|改为|写好|建好|建立好|存好|存进|设好|设定好|设置好|记住|记下|补齐|补好|填好|填上|更新好|更新了|暂停了|取消了|恢复了|删除了|删掉)|\bi(?:'ve| have)? (?:just )?(?:updated|changed|created|saved|set|rewrote|shortened|added|filled|remembered|paused|deleted)\b/u.test(
    fold(text),
  );
}

const CONCRETE_ENDING_CLAIM =
  /结尾[^。！？!?\n]{0,20}(?:收在|停在|落在|留在|定格|没有升华|不升华|没升华|没有讲道理|不讲道理|具体细节|具体动作|具体画面|事情本身)/u;
const QUESTION_OR_CLICHE_ENDING =
  /[?？][”"」』）)]*\s*$|如果你也|如果你正在|(?:屏幕|荧幕)前的你|你有没有想过|不知道你有没有|这就是.{0,12}(?:生活|意义|模样|魅力|温度|烟火气)|或许这就是|愿我们都能|总有一些.{0,12}值得|你怎么看|欢迎在评论区/u;

/**
 * Whether a reply claims its written ending rests on a concrete detail while
 * the actual written ending ends with a question or elevation cliché (QC-289).
 */
export function contradictsWrite(replyText: string, writtenMarkdown: string): boolean {
  const reply = fold(replyText);
  if (!CONCRETE_ENDING_CLAIM.test(reply)) return false;
  const body = writtenMarkdown.replace(/^---\n[\s\S]*?\n---(?:\n|$)/u, '').trim();
  if (body === '') return false;
  const paragraphs = body
    .split(/\n{2,}/u)
    .map((p) => p.trim())
    .filter((p) => p !== '' && !/^【待[补補]充[：:][\s\S]*】$/u.test(p));
  const last = fold(paragraphs.at(-1) ?? '');
  return last !== '' && QUESTION_OR_CLICHE_ENDING.test(last);
}
