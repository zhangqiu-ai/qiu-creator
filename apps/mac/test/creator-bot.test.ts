import { ApiError, type CreatorHubBotApi } from '@qiu-creator/api-client';
import { BotSendRequestSchema, type BotPage, type BotTask } from '@qiu-creator/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BotTaskRow } from '../src/renderer/CreatorBot.js';
import { describe, expect, it, vi } from 'vitest';
import {
  activeTask,
  botRequest,
  botWorkIssue,
  CreatorBotSession,
  watchBot,
} from '../src/renderer/creator-bot.js';

function task(seq: number, status: BotTask['status'] = 'succeeded'): BotTask {
  return {
    seq,
    id: crypto.randomUUID(),
    text: '檢查文章',
    reply: '',
    status,
    work_id: null,
    work_title: null,
    steps: [],
    engine: 'local',
    next_run_at: null,
    created_at: '2026-12-10T12:00:00Z',
    updated_at: '2026-12-10T12:00:00Z',
  };
}

function fixture(items: BotTask[] = []) {
  const list = vi.fn<CreatorHubBotApi['list']>(({ before, limit = 40 } = {}) => {
    const page = items.filter((item) => before === undefined || item.seq < before);
    return Promise.resolve({
      items: page.slice(-limit),
      has_more: page.length > limit,
      engine: 'loopx',
    });
  });
  const send = vi.fn<CreatorHubBotApi['send']>();
  const cancel = vi.fn<CreatorHubBotApi['cancel']>();
  const session = new CreatorBotSession({ list, send, cancel });
  return { session, list, send, cancel };
}

describe('Creator Bot', () => {
  it('keeps progress, stop, retry and results on the applicable message', () => {
    const { session } = fixture();
    const row = (item: BotTask) =>
      renderToStaticMarkup(
        createElement(BotTaskRow, {
          session,
          task: item,
          onRetry: vi.fn(),
          canRetry: true,
          onOpen: vi.fn(),
        }),
      );
    const waiting = row({
      ...task(1, 'waiting'),
      next_run_at: '2026-12-11T00:00:00Z',
      steps: [{ label: '發布檢查', status: 'waiting', detail: '缺少封面' }],
    });
    for (const label of ['等待中', '下次執行', '發布檢查', '缺少封面', '停止'])
      expect(waiting).toContain(label);
    expect(waiting).not.toContain('重試');
    const failed = row(task(2, 'failed'));
    expect(failed).toContain('重試');
    expect(failed).not.toContain('停止');
    const result = row({
      ...task(3),
      reply: '<script>text</script>',
      work_id: crypto.randomUUID(),
      work_title: '河岸',
    });
    for (const label of ['已完成', '複製回覆', '河岸', '開啟作品', '&lt;script&gt;'])
      expect(result).toContain(label);
  });

  it('refuses deleted or mismatched retry targets and work results', () => {
    const id = crypto.randomUUID();
    expect(botWorkIssue(id, { id })).toBeNull();
    expect(botWorkIssue(id, { id: crypto.randomUUID() })).toBe('errors.not_found');
    expect(botWorkIssue(id, { id, deleted_at: '2026-12-01T00:00:00Z' })).toBe(
      'errors.work_in_trash',
    );
  });

  it('binds the selected revision and preferences, clears the target and gives confirmed retries a new identity', () => {
    const target = {
      id: crypto.randomUUID(),
      title: '文章',
      current_revision_id: crypto.randomUUID(),
    };
    const first = botRequest('  潤色  ', target, {
      provider: 'gemini',
      model: 'test',
      language: 'zh-Hant',
      interface_language: 'en',
    });
    expect(BotSendRequestSchema.parse(first)).toMatchObject({
      work_id: target.id,
      base_revision: target.current_revision_id,
      text: '潤色',
      language: 'zh-Hant',
      model: 'test',
      provider: 'gemini',
      interface_language: 'en',
    });
    const latest = { ...target, current_revision_id: crypto.randomUUID() };
    const retry = botRequest(first.text, latest, {});
    expect(retry.idempotency_key).not.toBe(first.idempotency_key);
    expect(retry.base_revision).toBe(latest.current_revision_id);
    const free = botRequest('有幾篇文章', null, {});
    expect(free).not.toHaveProperty('work_id');
    expect(free).not.toHaveProperty('base_revision');
  });

  it('replays the original request after lost acknowledgement, even if polling already found the reply', async () => {
    const reply = task(1);
    const { session, send } = fixture([reply]);
    const message = botRequest('有幾篇文章', null, { language: 'follow' });
    send.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(reply);
    expect(await session.send(message)).toBe(false);
    await session.refresh();
    const pending = session.snapshot.unsent;
    if (!pending) throw new Error('missing pending request');
    expect(await session.send(botRequest(message.text, null, {}))).toBe(false);
    expect(await session.send(pending)).toBe(true);
    expect(send.mock.calls).toEqual([[message], [message]]);
    expect(session.snapshot.tasks).toEqual([reply]);
    expect(session.snapshot.unsent).toBeNull();
  });

  it('does not replay a rejected version or submit twice while sending', async () => {
    const { session, send } = fixture();
    const request = botRequest(
      '潤色',
      { id: crypto.randomUUID(), title: 'A', current_revision_id: crypto.randomUUID() },
      {},
    );
    const conflict = new ApiError(409, null, 'conflict');
    send.mockRejectedValueOnce(conflict);
    const result = session.send(request);
    expect(await session.send(request)).toBe(false);
    expect(await result).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(session.snapshot.sendError).toBe(conflict);
    expect(session.snapshot.unsent).toBeNull();
  });

  it('accepts a new message while waiting, and a stale poll cannot undo a stop', async () => {
    const watch = task(1, 'waiting');
    const { session, send, cancel, list } = fixture([watch]);
    await session.refresh();
    const next = task(2, 'queued');
    send.mockResolvedValueOnce(next);
    expect(await session.send(botRequest('新任務', null, {}))).toBe(true);
    expect(session.snapshot.tasks.every(activeTask)).toBe(true);
    let finish: ((page: BotPage) => void) | undefined;
    list.mockReturnValueOnce(
      new Promise<BotPage>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = session.refresh();
    const stopped = { ...watch, status: 'cancelled' as const };
    cancel.mockResolvedValueOnce(stopped);
    await session.stop(watch.id);
    finish?.({ items: [watch], has_more: false, engine: 'local' });
    await pending;
    expect(cancel).toHaveBeenCalledWith(watch.id);
    expect(session.snapshot.tasks).toEqual([stopped, next]);
    expect(activeTask(stopped)).toBe(false);
  });

  it('paginates, catches up across multiple pages and refreshes an old active task without losing history', async () => {
    const watch = task(1, 'waiting');
    const items = [watch, ...Array.from({ length: 44 }, (_, i) => task(i + 2))];
    const { session, list } = fixture(items);
    await session.refresh();
    expect(session.snapshot.more).toBe(true);
    expect(session.snapshot.tasks[0]?.seq).toBe(6);
    list.mockRejectedValueOnce(new Error('offline'));
    await session.loadOlder();
    expect(session.snapshot.olderError).toBeInstanceOf(Error);
    await session.loadOlder();
    expect(session.snapshot.tasks).toEqual(items);
    expect(session.snapshot.more).toBe(false);
    items.push(...Array.from({ length: 85 }, (_, i) => task(46 + i)));
    items[0] = { ...watch, status: 'succeeded', reply: '已通過檢查' };
    await session.refresh();
    expect(session.snapshot.tasks).toEqual(items);
    expect(session.snapshot.more).toBe(false);
    list.mockRejectedValueOnce(new Error('offline'));
    await session.refresh();
    expect(session.snapshot.listError).toBeInstanceOf(Error);
    expect(session.snapshot.tasks).toEqual(items);
    await session.refresh();
    expect(session.snapshot.listError).toBeNull();
  });

  it('polls only in the foreground, refreshes on wake and reconnect, and detaches when closed', async () => {
    vi.useFakeTimers();
    const { session, list } = fixture();
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const win = new EventTarget();
    const stop = watchBot(session, doc, win);
    try {
      await vi.advanceTimersByTimeAsync(3000);
      expect(list).toHaveBeenCalledTimes(2);
      doc.hidden = true;
      await vi.advanceTimersByTimeAsync(9000);
      expect(list).toHaveBeenCalledTimes(2);
      doc.hidden = false;
      doc.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      win.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(0);
      win.dispatchEvent(new Event('online'));
      expect(list).toHaveBeenCalledTimes(5);
      stop();
      await vi.advanceTimersByTimeAsync(6000);
      win.dispatchEvent(new Event('focus'));
      expect(list).toHaveBeenCalledTimes(5);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });
});
