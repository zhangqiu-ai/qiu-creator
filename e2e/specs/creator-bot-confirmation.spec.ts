import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { expect } from '@playwright/test';
import type { BotTask } from '../../packages/contracts/src/index.js';
import { translate, type MessageKey } from '../../packages/i18n/src/index.js';
import { test } from '../fixtures/desktop.js';
import { LANGS, type Lang } from '../fixtures/layout-matrix.js';
import { setLanguage } from '../fixtures/layout-stress.js';

const requests = {
  'zh-Hant': {
    text: '每天早上八點提醒我檢查草稿',
    reply: '請確認以下設定。',
    preview: '每天 08:00 · Mac · 檢查草稿',
  },
  'zh-Hans': {
    text: '每天早上八点提醒我检查草稿',
    reply: '请确认以下设置。',
    preview: '每天 08:00 · Mac · 检查草稿',
  },
  en: {
    text: 'Remind me to check my drafts every morning at eight',
    reply: 'Please review the settings below.',
    preview: 'Daily at 08:00 · Mac · Check drafts',
  },
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

// Keep the real renderer, IPC, API client and work editor. Only the Bot
// endpoints are scripted so confirmation tests never depend on model output.
function fakeBot(server: Server, lang: Lang, result: { id: string; title: string }) {
  const tasks: BotTask[] = [];
  const sent: unknown[] = [];
  const decisions: unknown[] = [];
  const handlers = server.listeners('request') as Handler[];
  const base = '/api/v1/bot/tasks';
  server.removeAllListeners('request');
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const path = req.url?.split('?')[0];
    if (!path?.startsWith(base)) {
      for (const handler of handlers) handler.call(server, req, res);
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') {
      res.end(JSON.stringify({ items: tasks, has_more: false, engine: 'local' }));
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const data = JSON.parse(body) as Record<string, unknown>;
      const now = new Date().toISOString();
      if (path === base) {
        sent.push(data);
        const reminder = tasks.length === 0;
        const task: BotTask = {
          id: crypto.randomUUID(),
          seq: tasks.length + 1,
          text: String(data['text']),
          reply: requests[lang].reply,
          status: 'waiting',
          engine: 'local',
          work_id: null,
          work_title: null,
          steps: [{ status: 'succeeded', label: '處理交辦', detail: '' }],
          created_at: now,
          updated_at: now,
          next_run_at: null,
          confirmation: {
            id: crypto.randomUUID(),
            kind: reminder ? 'reminder' : 'memory',
            summary: reminder ? requests[lang].preview : 'Use short titles.\n' + 'A'.repeat(160),
            expires_at: new Date(Date.now() + 600000).toISOString(),
          },
        };
        tasks.push(task);
        res.end(JSON.stringify(task));
        return;
      }
      const task = tasks.find((row) => path === base + '/' + row.id + '/resolve');
      if (!task?.confirmation || data['confirmation_id'] !== task.confirmation.id) {
        res.writeHead(409).end('{}');
        return;
      }
      decisions.push(data);
      delete task.confirmation;
      task.updated_at = now;
      task.status = data['approve'] ? 'succeeded' : 'cancelled';
      task.reply = data['approve'] ? 'Saved.' : 'Cancelled.';
      if (data['approve'])
        task.results = [
          { id: crypto.randomUUID(), title: 'Evening notes', type: 'video' },
          { id: result.id, title: result.title, type: 'article' },
        ];
      res.end(JSON.stringify(task));
    });
  });
  return { sent, decisions, tasks };
}

for (const lang of LANGS) {
  test(`Bot 確認卡保留草稿、取消本次、確認並開啟作品 · ${lang}`, async ({ desktop }, testInfo) => {
    const { backend } = desktop;
    const work = await backend.client.works.create({
      title: 'Morning notes',
      markdown: 'New day.',
    });
    const page = await setLanguage(desktop, lang);
    const bot = fakeBot(backend.app.server, lang, work);
    const exact = (key: MessageKey) => ({ name: translate(lang, key), exact: true });
    const nav = page.getByRole('navigation', exact('shell.mainNav'));
    await nav.getByRole('button', exact('shell.navSettings')).click();
    await page
      .getByRole('navigation', exact('settings.categories'))
      .getByRole('button', exact('memory.title'))
      .click();
    await expect(page.getByRole('button', exact('memory.add'))).toBeEnabled();
    await page.getByRole('tab', exact('memory.reminders')).click();
    await page.getByRole('button', exact('memory.addGoal')).click();
    await expect(page.getByRole('textbox', exact('memory.goalTitle'))).toBeVisible();
    await nav.getByRole('button', exact('shell.navAi')).click();
    await page.getByRole('main', exact('ai.page')).getByRole('button', exact('bot.title')).click();
    await page.setViewportSize({ width: 760, height: 640 });
    const dialog = page.getByRole('dialog', exact('bot.title'));
    const input = dialog.getByRole('textbox', exact('bot.message'));
    await expect(dialog.getByRole('combobox', exact('memory.mode'))).toHaveText(
      translate(lang, 'memory.normal'),
    );
    await input.fill(requests[lang].text);
    await input.press('Meta+Enter');
    const reminder = dialog.getByRole('region', exact('bot.reminder'));
    await expect(reminder).toContainText(requests[lang].preview);
    // What it ran is there for who asks for it.
    await expect(dialog.getByRole('log')).not.toContainText(translate(lang, 'bot.process'));
    await dialog.getByRole('button', exact('botReply.more')).click();
    await page.getByRole('menuitem', exact('botReply.techShow')).click();
    await expect(dialog.getByRole('region', exact('botReply.tech'))).toContainText(
      translate(lang, 'bot.process'),
    );
    await expect(dialog.getByRole('button', exact('ai.stop'))).toHaveCount(0);
    expect(bot.sent[0]).toMatchObject({
      interface_language: lang,
      timezone: await page.evaluate<string>('Intl.DateTimeFormat().resolvedOptions().timeZone'),
    });
    await testInfo.attach('confirmation-' + lang, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await reminder.getByRole('button', exact('bot.edit')).press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(requests[lang].text);
    await input.fill('Remember my style');
    await reminder.getByRole('button', exact('bot.edit')).click();
    await expect(input).toHaveValue('Remember my style');
    expect(bot.decisions).toHaveLength(0);
    const firstId = bot.tasks[0]?.confirmation?.id;
    await reminder.getByRole('button', exact('botReply.notNow')).press('Space');
    await expect(reminder).toHaveCount(0);
    await expect(dialog.getByRole('status')).toHaveText(translate(lang, 'bot.cancelled'));
    expect(bot.decisions).toEqual([{ confirmation_id: firstId, approve: false }]);
    await input.press('Meta+Enter');
    const memory = dialog.getByRole('region', exact('bot.memory'));
    await expect(memory).toContainText('Use short titles.');
    const confirm = memory.getByRole('button', exact('bot.approve'));
    await expect(confirm).toBeInViewport({ ratio: 0.99 });
    expect(
      await memory.evaluate(
        (el: { scrollWidth: number; clientWidth: number }) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ).toBe(true);
    const secondId = bot.tasks[1]?.confirmation?.id;
    await confirm.press('Enter');
    await expect(memory).toHaveCount(0);
    expect(bot.decisions[1]).toEqual({ confirmation_id: secondId, approve: true });
    expect(bot.decisions).toHaveLength(2);
    const results = dialog.getByRole('list', exact('bot.results'));
    await expect(results.getByRole('button')).toHaveCount(2);
    await expect(results.getByRole('button', { name: /Evening notes/ })).toContainText(
      translate(lang, 'format.typeVideo'),
    );
    await results.getByRole('button', { name: /Morning notes/ }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page
        .getByRole('main', exact('editor.pageLabel'))
        .getByRole('textbox', exact('editor.titleLabel')),
    ).toHaveValue(work.title);
  });
}
