import { ApiError, createClient, type CreatorHubBotApi } from '@qiu-creator/api-client';
import { BotSendRequestSchema, type BotPage, type BotTask } from '@qiu-creator/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../src/renderer/i18n.js';
import { displayText, noticeText, term } from '../src/renderer/memory/messages.js';
import { BotTurn, type BotTurnProps } from '../src/renderer/bot/BotTurn.js';
import { describe, expect, it, vi } from 'vitest';
import {
  activeTask,
  botRequest,
  botStepText,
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
  const resolve = vi.fn<CreatorHubBotApi['resolve']>();
  const recall = vi.fn<CreatorHubBotApi['recall']>();
  const deleteReply = vi.fn<CreatorHubBotApi['deleteReply']>();
  const get = vi.fn<CreatorHubBotApi['get']>();
  const retry = vi.fn<CreatorHubBotApi['retry']>();
  const join = vi.fn<CreatorHubBotApi['join']>();
  const undo = vi.fn<CreatorHubBotApi['undo']>();
  const session = new CreatorBotSession({
    list,
    send,
    cancel,
    resolve,
    recall,
    deleteReply,
    get,
    retry,
    join,
    undo,
  });
  return { session, list, send, cancel, resolve, get, retry, join, undo };
}

const client = createClient({ baseUrl: 'http://127.0.0.1:1', token: '' });
function renderTurn(item: BotTask, more: Partial<BotTurnProps> = {}): string {
  return renderToStaticMarkup(
    createElement(BotTurn, {
      task: item,
      newest: true,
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
      ready: true,
      onAsk: vi.fn(),
      onOpenServices: vi.fn(),
      ...more,
    }),
  );
}

describe('Creator Bot', () => {
  it('shows replies from before the cards: waiting, sources, retry and the work', () => {
    const row = renderTurn;
    const waiting = row({
      ...task(1, 'waiting'),
      next_run_at: '2026-12-11T00:00:00Z',
      steps: [{ label: '發布檢查', status: 'waiting', detail: '缺少封面' }],
    });
    for (const label of ['等待中', '下次執行', '停止']) expect(waiting).toContain(label);
    // Steps are technical details: there for who asks.
    expect(waiting).not.toContain('缺少封面');
    expect(waiting).not.toContain('重試');
    const sourced = row({
      ...task(4),
      reply: '回覆',
      memory_used: [
        { id: crypto.randomUUID(), revision: '4', kind: 'memory', title: '偏好短句' },
        { id: crypto.randomUUID(), revision: '2', kind: 'work', title: '花園' },
      ],
    });
    expect(sourced).toContain('用了 1 條記憶');
    expect(sourced).toContain('文件來源 1 筆');
    expect(waiting).not.toContain('用了 1 條記憶');
    const failed = row(task(2, 'failed'));
    expect(failed).toContain('重試');
    expect(failed).not.toContain('停止');
    const result = row({
      ...task(3),
      reply: '<script>text</script>',
      work_id: crypto.randomUUID(),
      work_title: '河岸',
    });
    for (const label of ['訊息選項', '河岸', '開啟作品', '&lt;script&gt;'])
      expect(result).toContain(label);
    const proactive = row({
      ...task(5),
      origin: 'proactive_reminder',
      text: '',
      reply: '到點啦～之前約好這個時候提醒你「練習寫作」，現在方便開始嗎？',
    });
    expect(proactive).toContain('到點啦');
    expect(proactive).not.toContain('bx-me');
  });

  it('renders friendly source names without internal IDs or unknown status codes', () => {
    expect(
      ['bot', 'home', 'conversation', 'tool_result', 'user_statement', 'human_correction'].map(
        term,
      ),
    ).toEqual(['創作 Bot', '首頁', '作品助手', '工具結果', '使用者指定', '手動更正']);
    expect(term('unknown_code')).toBe('其他');
    expect(displayText('河岸 ' + crypto.randomUUID())).toBe('河岸');
  });

  it('localizes tool names and older task steps without altering titles', () => {
    try {
      const step = { status: 'succeeded' as const, label: 'works_search', detail: '全部項目' };
      setLocale('en');
      expect(botStepText(step)).toEqual({ label: 'Search library', detail: 'All projects' });
      expect(botStepText({ ...step, label: '建立原稿' })).toEqual({
        label: 'Create draft',
        detail: step.detail,
      });
      setLocale('zh-Hans');
      expect(botStepText({ ...step, label: 'reminder_resume' }).label).toBe('恢复提醒');
    } finally {
      setLocale('zh-Hant');
    }
  });

  it('translates notification framing and delivery errors without rewriting author text', () => {
    const title = '請查看 BOT 任務進度。';
    const message =
      title + ' 請核對作品的發布狀態。 作品有更新。 可先檢查《雨後》。 相關記憶：作品有更新。';
    try {
      setLocale('en');
      expect(noticeText(title, message)).toBe(
        title +
          ' Check whether the post has been published. The post has been updated. Start by reviewing “雨後”. Related memory: 作品有更新。',
      );
      expect(term('no_registered_device')).toBe('No devices registered for notifications');
      expect(term('invalid_device')).toBe('Device unavailable. Register it again.');
      expect(term('human_correction')).toBe('Correction');
      setLocale('zh-Hans');
      expect(noticeText(title, message)).toBe(
        title + ' 请核对作品的发布状态。 作品有更新。 可先检查《雨後》。 相关记忆：作品有更新。',
      );
      expect(term('transient')).toBe('通知服务暂时无法使用');
      expect(noticeText(title, 'Original text')).toBe('Original text');
    } finally {
      setLocale('zh-Hant');
    }
    expect(noticeText(title, message)).toBe(message);
  });

  it('binds decisions to the current preview, serializes them and resists stale polls', async () => {
    const confirmation = {
      id: crypto.randomUUID(),
      kind: 'memory' as const,
      summary: 'Short titles',
      expires_at: '2099-01-01T00:00:00Z',
    };
    const waiting = { ...task(1, 'waiting'), confirmation };
    const { session, resolve } = fixture([waiting]);
    await session.refresh();
    await session.resolve(waiting.id, crypto.randomUUID(), true);
    expect(resolve).not.toHaveBeenCalled();
    const result = { ...waiting, status: 'succeeded' as const, confirmation: undefined };
    resolve.mockResolvedValueOnce(result);
    const pending = session.resolve(waiting.id, confirmation.id, true);
    expect(session.snapshot.resolving.has(waiting.id)).toBe(true);
    await session.resolve(waiting.id, confirmation.id, false);
    await pending;
    await session.refresh();
    expect(resolve.mock.calls).toEqual([
      [waiting.id, { confirmation_id: confirmation.id, approve: true }],
    ]);
    expect(session.snapshot.resolving.size).toBe(0);
    expect(session.snapshot.tasks).toEqual([result]);
  });

  it('recovers after a failed resolve and never submits an expired preview', async () => {
    const confirmation = {
      id: crypto.randomUUID(),
      kind: 'reminder' as const,
      summary: 'Weekly',
      expires_at: '2000-01-01T00:00:00Z',
    };
    const waiting = { ...task(1, 'waiting'), confirmation };
    const { session, resolve } = fixture([waiting]);
    await session.refresh();
    const html = renderTurn(waiting);
    expect(html).toContain('這個確認過期了');
    expect(html).not.toContain('>確認<');
    expect(html).not.toContain('停止');
    expect(html).not.toContain(confirmation.id);
    expect(html).not.toContain('待確認');
    await session.resolve(waiting.id, confirmation.id, true);
    expect(resolve).not.toHaveBeenCalled();
    confirmation.expires_at = '2099-01-01T00:00:00Z';
    resolve.mockRejectedValueOnce(new TypeError('offline'));
    await expect(session.resolve(waiting.id, confirmation.id, false)).rejects.toThrow('offline');
    expect(session.snapshot.resolving.size).toBe(0);
    resolve.mockResolvedValueOnce({ ...waiting, status: 'cancelled', confirmation: undefined });
    await session.resolve(waiting.id, confirmation.id, false);
    expect(session.snapshot.tasks[0]?.status).toBe('cancelled');
  });

  it('refreshes withdrawn sources on an already completed reply', async () => {
    const row = task(1);
    const items: BotTask[] = [
      {
        ...row,
        memory_used: [{ kind: 'memory', id: crypto.randomUUID(), revision: '1', title: '舊偏好' }],
      },
    ];
    const { session } = fixture(items);
    await session.refresh();
    expect(session.snapshot.tasks[0]?.memory_used).toHaveLength(1);
    items[0] = { ...row, memory_used: [] };
    await session.refresh();
    expect(session.snapshot.tasks[0]?.memory_used).toEqual([]);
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
    const memory = {
      memory_mode: 'off' as const,
      project_id: crypto.randomUUID(),
      session_id: crypto.randomUUID(),
    };
    const first = botRequest('  潤色  ', target, {
      ...memory,
      provider: 'gemini',
      model: 'test',
      language: 'zh-Hant',
      interface_language: 'en',
    });
    expect(BotSendRequestSchema.parse(first)).toMatchObject({
      ...memory,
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
