import { describe, expect, it } from 'vitest';
import { intentOf } from '../src/conversation/intent.js';
import asks from './fixtures/chat-asks.json' with { type: 'json' };

describe('what a message asks for', () => {
  it.each([
    '這便是和誰看？',
    '这便是和谁看？',
    '这篇文章是写给谁看的？',
    '适合谁看',
    '這篇的開場可以怎麼改？',
    '这段怎么改？',
    '為什麼刪掉了圖片？',
    '这个标题需要改吗？',
    '要不要縮短一點？',
    '是不是太長了？',
    '開場夠不夠吸引人？用一句話回答',
    '这样写可以吗？',
    '有多少字？',
    '哪裡可以刪？',
    '可以换成什么？',
    '你能告诉我刚才改了什么吗？',
    '先不要改，跟我說說哪裡不順。',
    '撤销刚才的修改',
    'Who is this for?',
    'Is it too long?',
    'Should I cut the ending?',
    'How can I make it shorter?',
    'What did you change?',
    "Don't change it, just tell me what is weak.",
  ])('%s is a question', (text) => {
    expect(intentOf(text)).toBe('question');
  });

  it.each([
    '但是我不在她身边，相隔很远',
    '他的学习成绩很差和题目理解力都很差，我当时在气头上就严厉批评了好几句，现在回想感觉我当时过于粗暴了。',
    '這篇我寫了三天。',
    '我昨天把第一段刪了',
    '這個寫得真好',
    '太長了',
    '最新',
    '你好',
    '谢谢',
    'I wrote this last night.',
    'The photos are from Kyoto.',
    '你还有哪些优化建议？比如让更多读者认可，还能自愿转发',
    '昨晚批评了8岁女儿，今天想和她道歉，但是不知道该怎么开口。',
    '可以帮我把第一段改成什么都不懂的人也能看懂的吗？',
    '别太正式',
    '空白的都填上',
    '图片不要动，其他缩短',
    '加上地點',
  ])('%s is not for the words alone to settle', (text) => {
    expect(intentOf(text)).toBe('unclear');
  });

  it.each([
    '能不能幫我縮短一點？',
    '能不能帮我缩短一点？',
    '这段可以改口语吗？',
    '這段可以改口語嗎？',
    '把标题改短一点，好吗？',
    '麻煩刪掉最後一段',
    '吧全文缩短到300字删掉所有图片和连接',
    '口语一点，像跟同事聊天，不要超过60字',
    '開場短一點',
    '更正式',
    '标签换一组',
    '帮我写视频号的标题、描述和标签',
    '用第 2 個當標題',
    '寫一段京都散步的開場',
    '刪除掉，多餘的。',
    '缩写',
    '我想改成口语',
    '我覺得開頭太長，縮短一點',
    '把第一段删了',
    '这篇写给谁看的？顺便把开头改短。',
    'Can you shorten it a bit?',
    'Could this be shorter?',
    'Make it more casual.',
    'Please translate the title into English',
    'Shorter, please',
    "I'd like you to rewrite the opening.",
    'The ending should be shorter.',
  ])('%s asks for a change', (text) => {
    expect(intentOf(text)).toBe('change');
  });

  it('takes a yes only for an offer', () => {
    const offer = '開場可以更短。要我直接改嗎？';
    expect(intentOf('好，改吧', { last: offer })).toBe('change');
    expect(intentOf('好的', { last: offer })).toBe('change');
    expect(intentOf('第二個', { last: '1. 甲\n2. 乙\n想用哪一個？' })).toBe('change');
    expect(intentOf('yes', { last: 'Want me to do it?' })).toBe('change');
    expect(intentOf('好的，謝謝', { last: offer })).toBe('unclear');
    expect(intentOf('好的', { last: '適合新手。' })).toBe('unclear');
    expect(intentOf('好的')).toBe('unclear');
  });

  it('takes a word about a selection for how it should be', () => {
    expect(intentOf('口語', { picked: true })).toBe('change');
    expect(intentOf('誰看？', { picked: true })).toBe('question');
    expect(intentOf('但是我不在她身邊，相隔很遠', { picked: true })).toBe('unclear');
  });

  // Written by people who had not seen the rules. What these leave open goes to the model.
  it('never takes anything else for a request, nor a request for a question', () => {
    expect(asks.other.filter((text) => intentOf(text) === 'change')).toEqual([]);
    expect(asks.change.filter((text) => intentOf(text) === 'question')).toEqual([]);
    expect(asks.either.filter((text) => intentOf(text) === 'change')).toEqual([]);
  });
});
