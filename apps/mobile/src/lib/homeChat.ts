import type { AiModelChoice, AiOutputLanguage, CreateAiJobRequest } from '@qiu-creator/contracts';

export interface HomeTurn {
  query: string;
  reply: string;
}
export interface HomeRequest {
  text: string;
  key: string;
  jobId?: string;
  input: CreateAiJobRequest;
}

// Only discussion turns enter this prompt. Never include a bound work, library result or Bot task.
export function homeRequest(
  text: string,
  history: readonly HomeTurn[],
  model: AiModelChoice,
  language: AiOutputLanguage,
  key: string,
): HomeRequest {
  const prompt = JSON.stringify({
    history: history
      .slice(-6)
      .map(({ query, reply }) => ({ query: query.slice(0, 1200), reply: reply.slice(0, 3000) })),
    current: text,
  });
  return {
    text,
    key,
    input: {
      provider: model.provider,
      model: model.model,
      action: 'conversation',
      input: {
        system: [
          '你是秋哥創作台的對話助手。回覆 current，history 僅作對話參考。可以討論、構思、撰文或給出範例。',
          '目前只在對話中回答。無法查閱文件、寫入作品、執行任務或對外傳送，不能聲稱已做過。若需要存成作品，請作者使用起草或選擇作品；跨端追蹤請用 Bot。',
          language === 'follow' ? '跟隨作者要求及使用的語言。' : 'Output language: ' + language,
        ].join('\n'),
        prompt,
        max_output_tokens: 4096,
      },
    },
  };
}
