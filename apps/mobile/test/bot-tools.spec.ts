import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@qiu-creator/api-client';
import { BotResolveSchema, type BotTask } from '@qiu-creator/contracts';
import { randomUUID } from 'node:crypto';
import { getLocale } from '../src/i18n';
import { delivery, SharedBotSession } from '../src/lib/sharedBot';

// Route the real mobile client through Chromium. Never contact a paired Mac.
async function fixture(page: Page) {
  const baseUrl = 'https://mobile.invalid';
  await page.route('**/*', (route) => route.abort());
  await page.route(baseUrl + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto(baseUrl);
  const client = createClient({
    baseUrl,
    token: 'fixture',
    fetch: async (url, init) => {
      const result = await page.evaluate(
        async ({ url, init }) => {
          const response = await fetch(url, init);
          return { text: await response.text(), status: response.status };
        },
        { url, init },
      );
      return new Response(result.text, { status: result.status });
    },
  });
  return new SharedBotSession(client.bot);
}

function task(text: string): BotTask {
  const timestamp = new Date().toISOString();
  return {
    id: randomUUID(),
    seq: 1,
    status: 'queued',
    text,
    reply: '',
    engine: 'loopx',
    work_id: null,
    work_title: null,
    steps: [],
    created_at: timestamp,
    updated_at: timestamp,
    next_run_at: null,
  };
}

for (const kind of ['reminder', 'memory'] as const) {
  const approve = kind === 'reminder';
  test('Bot resolves the current ' + kind + ' preview exactly once', async ({ page }) => {
    const bot = await fixture(page);
    const request = task(approve ? '每天早上八點提醒我寫稿' : '請記住我喜歡短句');
    const confirmation = {
      id: randomUUID(),
      kind,
      summary: approve ? '寫稿 · 每天 08:00 · Mac' : '偏好短句',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    };
    const calls: string[] = [];
    await page.route('**/api/v1/bot/tasks**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      calls.push(req.method() + ' ' + path);
      if (req.method() === 'GET') {
        await route.fulfill({
          json: {
            items: [{ ...request, status: 'waiting', reply: '請確認', confirmation }],
            engine: request.engine,
            has_more: false,
          },
        });
      } else if (path.endsWith('/resolve')) {
        expect(BotResolveSchema.parse(req.postDataJSON())).toEqual({
          confirmation_id: confirmation.id,
          approve,
        });
        await route.fulfill({
          json: {
            ...request,
            status: approve ? 'succeeded' : 'cancelled',
            reply: approve ? '已建立' : '已取消',
          },
        });
      } else {
        expect(req.postDataJSON()).toEqual({
          text: request.text,
          idempotency_key: expect.any(String),
          provider: 'anthropic',
          model: 'fixture',
          language: 'follow',
          interface_language: getLocale(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        await route.fulfill({ json: request });
      }
    });
    await bot.send(
      delivery(request.text, null, { provider: 'anthropic', model: 'fixture' }, 'follow', true),
    );
    await bot.refresh();
    const [preview] = bot.snapshot().tasks;
    expect(preview?.confirmation).toEqual(confirmation);
    if (!preview) throw new Error('Missing task');
    await bot.resolve(preview, approve);
    expect(bot.snapshot().actionError).toBeNull();
    expect(bot.snapshot().tasks).toEqual([
      {
        ...request,
        status: approve ? 'succeeded' : 'cancelled',
        reply: approve ? '已建立' : '已取消',
      },
    ]);
    expect(calls).toEqual([
      'POST /api/v1/bot/tasks',
      'GET /api/v1/bot/tasks',
      'POST /api/v1/bot/tasks/' + request.id + '/resolve',
    ]);
  });
}

test('Bot keeps the work IDs, order and types supplied by the Mac', async ({ page }) => {
  const bot = await fixture(page);
  const request = task('找出旅行作品');
  const results = ['article', 'image', 'video', 'mixed'].map((type) => ({
    id: randomUUID(),
    title: '旅行',
    type,
  }));
  await page.route('**/api/v1/bot/tasks?limit=40', (route) =>
    route.fulfill({
      json: {
        items: [{ ...request, status: 'succeeded', results }],
        engine: request.engine,
        has_more: false,
      },
    }),
  );
  await bot.refresh();
  expect(bot.snapshot().syncError).toBeNull();
  expect(bot.snapshot().tasks[0]?.results).toEqual(results);
});

test('Bot can still stop the same job as it moves from queued to running', async ({ page }) => {
  const bot = await fixture(page);
  const request = task('整理我的原稿');
  await page.route('**/api/v1/bot/tasks', (route) => route.fulfill({ json: request }));
  await page.route('**/api/v1/bot/tasks?limit=40', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...request,
            status: 'running',
            steps: [{ label: '整理原稿', status: 'running', detail: '' }],
          },
        ],
        engine: request.engine,
        has_more: false,
      },
    }),
  );
  await page.route('**/api/v1/bot/tasks/' + request.id + '/cancel', (route) =>
    route.fulfill({ json: { ...request, status: 'cancelled' } }),
  );
  await bot.send(delivery(request.text, null, null, 'follow', true));
  const [queued] = bot.snapshot().tasks;
  if (!queued) throw new Error('Missing queued task');
  expect(queued.status).toBe('queued');
  await bot.refresh();
  expect(bot.snapshot().tasks[0]?.status).toBe('running');
  await bot.cancel(queued);
  expect(bot.snapshot().tasks).toEqual([{ ...request, status: 'cancelled' }]);
});
