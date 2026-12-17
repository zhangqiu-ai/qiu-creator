import { ApiError, createClient, type CreatorHubBotApi } from '@qiu-creator/api-client';
import type { BotPage, BotTask } from '@qiu-creator/contracts';
import { botReplies, botStream } from '@qiu-creator/contracts/fixtures/bot';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotTurn, timeBetween } from '../src/renderer/bot/BotTurn.js';
import { passagesOf } from '../src/renderer/bot/ChangeParts.js';
import { citations, closeMarks, nextCut, PACE_MS, wordEnds } from '../src/renderer/bot/pace.js';
import { proposed, refined } from '../src/renderer/bot/proposed.js';
import { clock, dayAndTime, nextRun } from '../src/renderer/bot/when.js';
import { platformTexts } from '../src/renderer/bot/WorkPlatforms.js';
import { onlyStepFailed, CreatorBotSession, mergeTasks } from '../src/renderer/creator-bot.js';
import { formatDateTime } from '../src/renderer/i18n.js';

function api(items: BotTask[] = []) {
  const page: BotPage = { items, has_more: false, engine: 'local' };
  const mocks = {
    list: vi.fn<CreatorHubBotApi['list']>(() => Promise.resolve(page)),
    get: vi.fn<CreatorHubBotApi['get']>(),
    send: vi.fn<CreatorHubBotApi['send']>(),
    retry: vi.fn<CreatorHubBotApi['retry']>(),
    join: vi.fn<CreatorHubBotApi['join']>(),
    undo: vi.fn<CreatorHubBotApi['undo']>(),
    cancel: vi.fn<CreatorHubBotApi['cancel']>(),
    resolve: vi.fn<CreatorHubBotApi['resolve']>(),
    recall: vi.fn<CreatorHubBotApi['recall']>(),
    deleteReply: vi.fn<CreatorHubBotApi['deleteReply']>(),
  };
  return { ...mocks, session: new CreatorBotSession(mocks) };
}
const conflict = () => new ApiError(409, null, 'conflict');
const client = createClient({ baseUrl: 'http://127.0.0.1:1', token: '' });
const turn = (task: BotTask, newest = true) =>
  renderToStaticMarkup(
    createElement(BotTurn, {
      task,
      newest,
      ready: true,
      host: { client, openWork: vi.fn(), openHistory: vi.fn() },
      actions: {
        undo: vi.fn(),
        retryStep: vi.fn(),
        changed: false,
        resolve: vi.fn(),
        edit: vi.fn(),
        again: vi.fn(),
        pick: vi.fn(),
        retrying: undefined,
      },
      onStop: vi.fn(),
      onRetry: vi.fn(),
      onReview: vi.fn(),
      onAsk: vi.fn(),
      onOpenServices: vi.fn(),
    }),
  );

describe('words as they come', () => {
  const text = '今天发布了 2 件，都是视频[12]。再看看 iPhone 的标题。';

  it('cuts at words, keeping marks and citations with the word before', () => {
    const ends = wordEnds(text);
    const words = ends.map((end, i) => text.slice(ends[i - 1] ?? 0, end));
    expect(words.join('')).toBe(text);
    expect(words).toContain('视频[12]。');
    expect(words.some((word) => word.startsWith('iPhone'))).toBe(true);
    expect(wordEnds('')).toEqual([]);
    expect(wordEnds('[1]')).toEqual([3]);
  });

  it('goes one word at a time, breathes after a sentence and hurries when much waits', () => {
    const ends = wordEnds(text);
    expect(nextCut(ends, 0, text)).toEqual({ cut: ends[0], wait: PACE_MS });
    const sentence = text.indexOf('再');
    const before = ends.filter((end) => end < sentence).at(-1) ?? 0;
    expect(nextCut(ends, before, text)).toEqual({ cut: sentence, wait: PACE_MS * 4 });
    const long = '一件作品。'.repeat(200);
    expect(nextCut(wordEnds(long), 0, long).cut).toBeGreaterThan(50);
    expect(nextCut(ends, text.length, text).cut).toBe(text.length);
  });

  it('never shows half of a Markdown sign', () => {
    expect(closeMarks('先看 **重')).toBe('先看 **重**');
    expect(closeMarks('先看 **')).toBe('先看 ');
    expect(closeMarks('用 `na')).toBe('用 `na`');
    expect(closeMarks('一句 [1')).toBe('一句 ');
    expect(closeMarks('**好**。\n\n再 **看')).toBe('**好**。\n\n再 **看**');
    expect(citations('长[1][2]。')).toEqual(['长', 1, 2, '。']);
  });
});

describe('the Bot session', () => {
  it('follows the stream to what the service has at the end', async () => {
    const { session, list } = api();
    await session.refresh();
    const [first] = botStream;
    if (first?.type !== 'task') throw new Error('fixture');
    list.mockResolvedValue({ items: [first.task], has_more: false, engine: 'local' });
    // A turn it does not know yet is looked up in the list, not taken from the stream.
    session.onStream(first);
    await vi.waitFor(() => {
      expect(session.snapshot.tasks).toHaveLength(1);
    });
    for (const event of botStream) session.onStream(event);
    const end = botStream.findLast((event) => event.type === 'task');
    expect(session.snapshot.tasks[0]).toEqual(end?.task);
  });

  it('reads the turn again when something was missed', async () => {
    const { session, get } = api([botReplies.running]);
    await session.refresh();
    get.mockResolvedValue({ ...botReplies.running, reply: '今天发布了' });
    session.onStream({
      type: 'delta',
      task_id: botReplies.running.id,
      attempt: 1,
      offset: 3,
      text: '了',
    });
    await vi.waitFor(() => {
      expect(session.snapshot.tasks[0]?.reply).toBe('今天发布了');
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('retries in place: the larger attempt wins over the ended one', async () => {
    const { failed } = botReplies;
    const { session, retry } = api([failed]);
    await session.refresh();
    retry.mockResolvedValue({ ...failed, attempt: 2, status: 'running', reply: '' });
    await session.retry(failed, { mode: 'retry' });
    expect(retry).toHaveBeenCalledWith(failed.id, { attempt: 1, mode: 'retry' });
    expect(session.snapshot.tasks).toMatchObject([{ attempt: 2, status: 'running' }]);
    // A poll that started before it must not bring the failure back.
    await session.refresh();
    expect(session.snapshot.tasks).toMatchObject([{ attempt: 2, status: 'running' }]);
  });

  it('keeps what the stream wrote when a poll read less', () => {
    const base: BotTask = { ...botReplies.running, reply: '今天发布' };
    expect(mergeTasks([base], [{ ...base, reply: '今天' }])[0]?.reply).toBe('今天发布');
    expect(mergeTasks([base], [{ ...base, reply: '今天发布了' }])[0]?.reply).toBe('今天发布了');
  });

  it('marks the one step that is tried again until it ends', async () => {
    const { partial } = botReplies;
    const { session, retry } = api([partial]);
    await session.refresh();
    retry.mockResolvedValue({ ...partial, attempt: 2, status: 'running' });
    await session.retry(partial, { change_id: 'step' });
    expect(session.snapshot.steps.get(partial.id)).toBe('step');
    session.onStream({
      type: 'task',
      task_id: partial.id,
      attempt: 2,
      task: { ...partial, attempt: 2 },
    });
    expect(session.snapshot.steps.size).toBe(0);
  });

  it('joins a wish while there is time, and says when it is too late', async () => {
    const { running } = botReplies;
    const { session, join } = api([running]);
    await session.refresh();
    join.mockResolvedValueOnce({
      ...running,
      joined: [{ text: '口语一点', at: running.created_at }],
    });
    await expect(session.join(running.id, '口语一点')).resolves.toBe(true);
    expect(session.snapshot.tasks[0]?.joined).toHaveLength(1);
    join.mockRejectedValueOnce(conflict());
    await expect(session.join(running.id, '再短一点')).resolves.toBe(false);
    expect(session.snapshot.sendError).toBeNull();
  });

  it('leaves everything as it is when a change can no longer be undone', async () => {
    const { edit, editLater } = botReplies;
    const { session, undo, get } = api([edit]);
    await session.refresh();
    undo.mockRejectedValue(conflict());
    get.mockResolvedValue({
      ...editLater,
      id: edit.id,
      seq: edit.seq,
      updated_at: edit.updated_at,
    });
    await expect(session.undo(edit.id, 'change', false)).rejects.toBeInstanceOf(ApiError);
    await vi.waitFor(() => {
      expect(session.snapshot.tasks[0]?.cards).toEqual(editLater.cards);
    });
  });

  it('answers the confirmation card that was pressed, not another', async () => {
    const { confirmTrash } = botReplies;
    const { session, resolve } = api([confirmTrash]);
    vi.setSystemTime('2026-12-17T12:10:00Z');
    await session.refresh();
    await session.resolve(confirmTrash.id, 'another', true);
    expect(resolve).not.toHaveBeenCalled();
    const [card] = confirmTrash.cards ?? [];
    if (card?.kind !== 'confirmation') throw new Error('fixture');
    resolve.mockResolvedValue(confirmTrash);
    await session.resolve(confirmTrash.id, card.id, true);
    expect(resolve).toHaveBeenCalledWith(confirmTrash.id, {
      confirmation_id: card.id,
      approve: true,
    });
    vi.useRealTimers();
  });
});

describe('the Bot replies', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-17T12:10:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws every reply the service can send, and no technical words by themselves', () => {
    for (const [name, reply] of Object.entries(botReplies)) {
      const html = turn(reply);
      expect(html, name).toContain('<article');
      expect(html, name).not.toMatch(/undefined|NaN|\[object|HTTP 503|example-model/);
    }
  });

  it('shows at most five works first, then offers the rest', () => {
    const html = turn(botReplies.manyWorks);
    expect(html.match(/class="bx-cover"/g)).toHaveLength(5);
    expect(html).toContain('看全部 12 件');
  });

  it('fails in one sentence with a way on', () => {
    const html = turn(botReplies.failed);
    expect(html).toContain('重試');
    expect(html).toContain('AI 服务暂时没有回应');
    expect(turn(botReplies.setupNeeded)).toContain('打開 AI 設定');
  });

  it('offers to go on from where it was cut, and nothing after a declined card', () => {
    expect(turn(botReplies.stoppedText)).toContain('繼續');
    const nothing = turn({ ...botReplies.stoppedText, reply: '', cut_at: null });
    expect(nothing).toContain('重新問');
    expect(turn(botReplies.declined)).toContain('好，这次不做。');
    expect(turn(botReplies.declined)).not.toContain('已停止');
  });

  it('turns a confirmation that ran out into one line, even before the service says so', () => {
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    const html = turn(botReplies.confirmReminder);
    expect(html).toContain('這個確認過期了');
    expect(html).not.toContain('取消本次');
  });

  it('marks what each proposed change takes out and puts in', () => {
    const [title, small, whole, left] = proposed(
      [
        '《旧》→《新》',
        '「摊子慢慢收起来了，灯还亮着」',
        '→「摊子收起来了，灯还亮着」',
        '「今天没有开门」',
        '→「她说明年春天再回来看看这条街」',
        '另外还有 3 处没有列出',
      ].join('\n'),
    );
    expect(title).toEqual([{ op: 'same', text: '《旧》→《新》' }]);
    expect(small).toEqual([
      { op: 'same', text: '「摊子' },
      { op: 'removed', text: '慢慢' },
      { op: 'same', text: '收起来了，灯还亮着」' },
    ]);
    expect(whole).toEqual([
      { op: 'removed', text: '「今天没有开门」' },
      { op: 'added', text: '「她说明年春天再回来看看这条街」' },
    ]);
    expect(left).toEqual([{ op: 'same', text: '另外还有 3 处没有列出' }]);
  });

  it('marks one changed word in a long sentence, in what was done too', () => {
    const long = '路过的人都要放慢脚步闻一闻，'.repeat(20);
    expect(
      refined([
        { op: 'same', text: '开头。' },
        { op: 'removed', text: `${long}早点店。` },
        { op: 'added', text: `${long}早点铺。` },
      ]),
    ).toEqual([
      { op: 'same', text: '开头。' },
      { op: 'same', text: `${long}早点` },
      { op: 'removed', text: '店' },
      { op: 'added', text: '铺' },
      { op: 'same', text: '。' },
    ]);
  });

  it('tells a confirmed or failed change once, and a retry is offered once', () => {
    const asked = botReplies.partial;
    const did = asked.cards?.[0];
    const base = botReplies.confirmTrash.cards?.find((item) => item.kind === 'confirmation');
    if (did?.kind !== 'done' || !did.work || base?.kind !== 'confirmation')
      throw new Error('fixture');
    const card = { ...base, action: 'other' as const, works: [did.work], works_total: 1 };
    const confirmed = turn({
      ...asked,
      cards: [did, { ...card, state: 'confirmed', outcome: '照你说的做了' }],
    });
    expect(confirmed).not.toContain('照你说的做了');
    const broken = turn({
      ...asked,
      status: 'failed',
      error: { code: 'unknown' },
      cards: [did, { ...card, state: 'failed', outcome: '原稿刚刚有更新，没有覆盖' }],
    });
    expect(broken).not.toContain('原稿刚刚有更新');
    expect(broken).toContain(asked.reply);
    expect(broken.match(/重試/g)).toHaveLength(1);
  });

  it('offers the whole reply again when it broke off, also if a step had failed before', () => {
    const { details, ...asked } = botReplies.partial;
    const off = {
      ...asked,
      status: 'failed' as const,
      error: { code: 'unknown' as const },
      retry: { can_retry: true, target_changed: false },
      reply: '这次没能完成。',
    };
    const wanted = botReplies.failed.details;
    if (!wanted) throw new Error('fixture');
    const undone = {
      ...off,
      steps: [{ label: '处理交办', detail: '', status: 'failed' as const }],
    };
    // Tried again as a whole there is no such step: the provider's error is what tells.
    const again = { ...off, details: { ...wanted, error: 'HTTP 400' } };
    for (const task of [undone, again]) {
      expect(onlyStepFailed(task)).toBe(false);
      const html = turn(task);
      expect(html).toMatch(/role="alert"><span>这次没能完成。/);
      expect(html.match(/重試/g)).toHaveLength(1);
      expect(html).toContain('供应商暂时没有回应');
    }
    expect(onlyStepFailed({ ...off, details: { ...wanted, error: null } })).toBe(true);
    expect(onlyStepFailed({ ...off, cards: [] })).toBe(false);
    expect(details?.error ?? null).toBeNull();
    // Nothing else to offer: the step keeps its own.
    const stuck = turn({ ...undone, retry: { can_retry: false, target_changed: false } });
    expect(stuck.match(/重試/g)).toHaveLength(1);
  });

  it('folds even a single change away once it is settled, and says which work it was', () => {
    const asked = botReplies.confirmTrash;
    const card = asked.cards?.find((item) => item.kind === 'confirmation');
    if (card?.kind !== 'confirmation') throw new Error('fixture');
    const [work] = card.works;
    if (!work) throw new Error('fixture');
    const settled = (state: typeof card.state) =>
      turn({
        ...asked,
        cards: [
          {
            ...card,
            action: 'other',
            subject: '删掉「最后一段」',
            works: [work],
            works_total: 1,
            state,
          },
        ],
      });
    vi.setSystemTime(new Date(card.expires_at).getTime() - 60_000);
    expect(settled('pending')).toContain('删掉「最后一段」');
    for (const state of ['confirmed', 'expired', 'failed'] as const) {
      const html = settled(state);
      expect(html).not.toContain('删掉「最后一段」');
      expect(html).toContain('看改動');
      expect(html).toContain(work.title);
    }
  });

  it('does not repeat what is only there for older apps', () => {
    expect(turn(botReplies.confirmMemory).match(/bx-ask/g)).toHaveLength(1);
    expect(turn(botReplies.works)).not.toContain('相關作品');
  });

  it('offers what to ask next only under the newest reply', () => {
    const [next = ''] = botReplies.works.next ?? [];
    expect(turn(botReplies.works)).toContain(next);
    expect(turn(botReplies.works, false)).not.toContain(next);
  });

  it('separates days and pauses, not every message', () => {
    const now = new Date(2026, 11, 17, 20, 0);
    const at = (day: number, hour: number, minute: number) =>
      new Date(2026, 11, day, hour, minute).toISOString();
    expect(timeBetween(at(17, 9, 10), at(17, 9, 0), now)).toBe('');
    expect(timeBetween(at(17, 9, 30), at(17, 9, 0), now)).toBe('09:30');
    expect(timeBetween(at(16, 20, 0), undefined, now)).toBe('昨天 20:00');
    expect(timeBetween(at(14, 8, 5), undefined, now)).toBe('12/14 08:05');
    expect(dayAndTime(at(17, 21, 0), now)).toBe('21:00');
    expect(dayAndTime(at(18, 9, 16), now)).toBe(formatDateTime(new Date(at(18, 9, 16))));
  });

  it('says the time of a work published yesterday', () => {
    const now = new Date(2026, 11, 17, 20, 0);
    expect(clock(new Date(2026, 11, 17, 14, 30).toISOString(), now)).toBe('今天 14:30');
    expect(clock(new Date(2026, 11, 16, 22, 30).toISOString(), now)).toBe('昨天 22:30');
    expect(clock(new Date(2026, 11, 14, 8, 5).toISOString(), now)).toBe('12/14');
  });

  it('gives the next time only of a reminder that repeats', () => {
    const next = '2026-12-18T01:00:00.000Z';
    expect(nextRun(false, next)).toContain('下次');
    expect(nextRun(true, next)).toBe('');
    expect(nextRun(undefined, next)).toBe('');
    expect(nextRun(false, null)).toBe('');
    expect(turn(botReplies.reminders)).toContain('下次');
    expect(turn(botReplies.done)).not.toContain('下次');
  });

  it("takes a picture post's 小紅書 text from the work's own description", () => {
    const view = {
      platform: 'xiaohongshu' as const,
      title: '番茄',
      summary: null,
      tags: [],
      completion: { filled: 1, total: 3, missing: ['tags' as const], over: [] },
    };
    expect(platformTexts({ type: 'image', description: '第一批红果。' }, view)).toMatchObject({
      summary: '第一批红果。',
      missing: ['tags'],
    });
    expect(platformTexts({ type: 'image', description: ' ' }, view).missing).toEqual([
      'summary',
      'tags',
    ]);
    expect(platformTexts({ type: 'article', description: null }, view)).toMatchObject({
      summary: null,
      missing: ['tags'],
    });
  });

  it('cuts long kept text in a comparison of two versions', () => {
    const kept = '没有改过的一句话。'.repeat(40);
    const passages = passagesOf(`旧的开头。${kept}`, `新的开头。${kept}`);
    expect(passages.some(({ op, text }) => op === 'removed' && text.includes('旧'))).toBe(true);
    expect(passages.some(({ op, text }) => op === 'added' && text.includes('新'))).toBe(true);
    expect(passages.map(({ text }) => text).join('').length).toBeLessThan(120);
  });
});
