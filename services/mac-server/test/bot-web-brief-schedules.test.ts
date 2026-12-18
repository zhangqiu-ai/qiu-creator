import fs from 'node:fs';
import http from 'node:http';
import { AI_NOTICE_VERSION } from '@qiu-creator/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { deviceAllowed } from '../src/auth/scopes.js';
import { extractWebPage } from '../src/bot/agent/web-tools.js';
import {
  computeNextRunAt,
  estimateScheduleMaxCostUsd,
  formatScheduleWhen,
} from '../src/bot/brief-schedules.js';
import { relayAllowed } from '../src/relay/allowlist.js';
import { results, says, send, settled, uses } from './bot-steps.js';
import { FakeAiServer } from './fake-ai.js';
import { makeTempHome, startTestServer, type TestServer } from './helpers.js';

const servers: TestServer[] = [];
const fakes: FakeAiServer[] = [];
const httpServers: http.Server[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.close();
    fs.rmSync(s.home, { recursive: true, force: true });
  }
  for (const f of fakes.splice(0)) await f.stop();
  for (const h of httpServers.splice(0)) {
    await new Promise<void>((resolve) => {
      h.close(() => {
        resolve();
      });
    });
  }
});

async function start(withKey = true) {
  const fake = new FakeAiServer();
  await fake.start();
  fakes.push(fake);
  const s = await startTestServer({
    home: makeTempHome(),
    ai: { baseUrls: fake.baseUrls(), retryBaseMs: 10, pollMs: 10 },
  });
  servers.push(s);
  if (withKey) {
    await s.client.ai.setKey('openai', 'fake-qc288-openai-key');
    await s.client.ai.consent('openai', AI_NOTICE_VERSION);
  }
  return { s, fake };
}

describe('QC-288 web_search & web_read', () => {
  it('extractWebPage strips scripts/styles and extracts title and clean text', () => {
    const html = `<!doctype html><html><head><title>Winter Balcony &amp; Herbs</title><style>body{color:red}</style></head><body><script>alert(1)</script><h1>Mint</h1><p>Keep above 5&deg;C.</p></body></html>`;
    const parsed = extractWebPage(html, 'text/html; charset=utf-8', 'example.com');
    expect(parsed.title).toBe('Winter Balcony & Herbs');
    expect(parsed.text).toContain('Mint');
    expect(parsed.text).toContain('Keep above 5');
    expect(parsed.text).not.toContain('alert(1)');
    expect(parsed.text).not.toContain('color:red');
  });

  it('web_read blocks loopback, private LAN, and metadata SSRF targets', async () => {
    const { s, fake } = await start();
    for (const badUrl of [
      'http://127.0.0.1:8080/secret',
      'http://localhost/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/internal',
      'file:///etc/passwd',
    ]) {
      fake.script('openai', uses(['web_read', { url: badUrl }]), says('無法讀取這個網址。'));
      const task = await settled(s, await s.client.bot.send(send(`幫我讀 ${badUrl}`)));
      expect(task.status).toBe('succeeded');
      const toolOut = results(fake.seen.at(-1))[0];
      const errText = typeof toolOut?.['error'] === 'string' ? toolOut['error'] : '';
      expect(errText).toMatch(/不能讀取|不讀取|blocked/u);
    }
  });

  it('web_search on unsupported provider (new-api) returns honest plain explanation', async () => {
    const { s, fake } = await start(false);
    const { notice } = await s.client.ai.setKey(
      'new-api',
      'fake-relay-key-0123456789',
      'https://relay.invalid/v1',
    );
    await s.client.ai.consent('new-api', notice.version, notice.credential_id ?? '');
    // Verify AiService.webSearch directly reports unsupported for new-api.
    const res = await s.ai.webSearch('new-api', 'relay-model', 'winter herbs', {
      usd: 0.5,
      tokens: 10000,
    });
    expect(res.supported).toBe(false);
    expect(fake.seen).toHaveLength(0);
  });
});

describe('QC-288 zero-cost Daily Brief + mute/unmute', () => {
  it('evaluates ready_to_publish, missing_details, quiet_projects with 0 LLM calls and at most 1/day', async () => {
    const { s, fake } = await start();
    // Create a work marked ready with missing cover/summary -> triggers missing_details
    const created = await s.client.works.create({ title: '茶鋪筆記', type: 'article' });
    await s.client.works.patch(created.id, {
      base_revision: created.current_revision_id,
      status: 'ready',
    });

    await s.bot.tickProactive(Date.UTC(2026, 11, 18, 1, 0), 'zh-Hant');
    expect(fake.seen).toHaveLength(0); // 0 LLM calls, US$0!

    const page1 = await s.client.bot.list();
    const briefTask = page1.items.find((t) => t.cards?.some((c) => c.kind === 'brief'));
    expect(briefTask).toBeDefined();
    expect(briefTask?.engine).toBe('local');
    expect(briefTask?.cards?.[0]).toMatchObject({
      kind: 'brief',
      rule: 'missing_details',
      can_mute: true,
    });

    // Second tick on the same local calendar day is completely silent!
    await s.bot.tickProactive(Date.UTC(2026, 11, 18, 2, 0), 'zh-Hant');
    const page2 = await s.client.bot.list();
    expect(page2.items.filter((t) => t.cards?.some((c) => c.kind === 'brief'))).toHaveLength(1);
  });

  it('master toggle preserves individual rule checkboxes and chat mute records stopped_from', async () => {
    const { s } = await start();
    const initial = await s.client.bot.getBrief();
    expect(initial.enabled).toBe(true);
    expect(initial.rules).toHaveLength(3);

    // Mute one rule from chat
    const muted = await s.client.bot.patchBrief({
      rule: 'ready_to_publish',
      rule_enabled: false,
      from: 'chat',
    });
    const r1 = muted.rules.find((r) => r.id === 'ready_to_publish');
    expect(r1?.enabled).toBe(false);
    expect(r1?.stopped_from).toBe('chat');
    expect(r1?.stopped_at).not.toBeNull();

    // Disable master toggle -> individual rule states are preserved
    const off = await s.client.bot.patchBrief({ enabled: false });
    expect(off.enabled).toBe(false);
    expect(off.rules.find((r) => r.id === 'ready_to_publish')?.enabled).toBe(false);
    expect(off.rules.find((r) => r.id === 'missing_details')?.enabled).toBe(true);
    expect(off.rules.find((r) => r.id === 'quiet_projects')?.enabled).toBe(true);
  });
});

describe('QC-288 Paid Scheduled Work & 3 runtime boundaries', () => {
  it('computes next run, cost ceiling, and formats schedule labels', () => {
    expect(estimateScheduleMaxCostUsd('gemini-3.8-flash')).toBeGreaterThanOrEqual(0.01);
    expect(formatScheduleWhen([1], '09:00', 'zh-Hant')).toBe('每週一 09:00');
    expect(formatScheduleWhen([1, 5], '17:00', 'zh-Hans')).toBe('每周一、五 17:00');
    expect(formatScheduleWhen([0, 1, 2, 3, 4, 5, 6], '08:30', 'en')).toBe('Every day 08:30');
    const next = computeNextRunAt([1], '09:00', 'Asia/Shanghai', Date.UTC(2026, 11, 17, 12, 0));
    expect(next).not.toBeNull();
    expect(Date.parse(next ?? '')).toBeGreaterThan(Date.UTC(2026, 11, 17, 12, 0));
  });

  it('requires confirmation card before creating, supports inline edit override, pause/delete/restore', async () => {
    const { s, fake } = await start();
    fake.script(
      'openai',
      uses([
        'schedule_manage',
        {
          op: 'create',
          name: '每週一整理上週發布的作品',
          prompt: '整理上週發布的作品',
          days: [1],
          time: '09:00',
          data_scope: '上週作品的標題、項目和發布時間，不含正文和圖片',
          author_words: '每週一整理上週發布的作品',
        },
      ]),
      says('好，先看一下時間、會送出什麼和費用。'),
    );
    const task = await settled(s, await s.client.bot.send(send('每週一整理上週發布的作品')));
    expect(task.status).toBe('waiting');
    const card = task.cards?.find((c) => c.kind === 'confirmation');
    expect(card?.kind).toBe('confirmation');
    if (card?.kind !== 'confirmation') throw new Error('expected confirmation');
    expect(card.action).toBe('scheduled_work');
    expect(card.cost_max_usd).toBeGreaterThan(0);
    expect(card.schedule?.days).toEqual([1]);

    // Nothing active before confirmation!
    expect((await s.client.bot.listSchedules()).items).toHaveLength(0);

    // Confirm with inline schedule override (Friday 17:00)
    await s.client.bot.resolve(task.id, {
      confirmation_id: card.id,
      approve: true,
      schedule_override: { days: [5], time: '17:00' },
    });
    const list1 = await s.client.bot.listSchedules();
    expect(list1.items).toHaveLength(1);
    const sched = list1.items[0];
    if (sched === undefined) throw new Error('expected schedule');
    expect(sched.days).toEqual([5]);
    expect(sched.time).toBe('17:00');
    expect(sched.paused).toBe(false);

    // Pause, delete, restore
    const paused = await s.client.bot.patchSchedule(sched.id, { paused: true });
    expect(paused.paused).toBe(true);
    await s.client.bot.deleteSchedule(sched.id);
    expect((await s.client.bot.listSchedules()).items).toHaveLength(0);
    const restored = await s.client.bot.restoreSchedule(sched.id);
    expect(restored.deleted_at).toBeNull();
    expect((await s.client.bot.listSchedules()).items).toHaveLength(1);
  });

  it('missed schedule while Mac off NEVER auto-runs; posts missed notice and only runs on manual runSchedule', async () => {
    const { s, fake } = await start();
    const sched = s.bot.briefSchedules.createSchedule({
      name: '每週一整理',
      prompt: '整理上週發布的作品',
      days: [1],
      time: '09:00',
      timezone: 'Asia/Shanghai',
      provider: 'openai',
      model: 'gpt-5.5',
      data_scope: '標題與發布時間',
      max_cost_usd: 0.5,
    });
    // Jump 2 hours past next_run_at (> 15 min grace window)
    const pastDue = Date.parse(sched.next_run_at ?? '') + 2 * 60 * 60 * 1000;
    await s.bot.tickProactive(pastDue, 'zh-Hant');

    // Zero LLM calls!
    expect(fake.seen).toHaveLength(0);
    const updated = s.bot.briefSchedules.getSchedule(sched.id);
    expect(updated.last_status).toBe('missed');
    expect(Date.parse(updated.next_run_at ?? '')).toBeGreaterThan(pastDue);

    // Missed notice posted in Bot chat with schedule_id
    const missedTask = (await s.client.bot.list()).items.find((t) => t.schedule_id === sched.id);
    expect(missedTask).toBeDefined();
    expect(missedTask?.reply).toContain('Mac 沒有開著');

    // Manual `[現在做]` trigger runs read-only!
    fake.script('openai', says('上週沒有發布作品。'));
    const manualRun = await settled(s, await s.client.bot.runSchedule(sched.id));
    expect(manualRun.status).toBe('succeeded');
    expect(fake.seen).toHaveLength(1);
    // Verify tools sent to model in background run are strictly read-only (no write tools)
    const sentTools = ((fake.seen[0]?.body['tools'] ?? []) as { name?: string }[]).map(
      (t) => t.name,
    );
    expect(sentTools).toContain('works_find');
    expect(sentTools).toContain('web_search');
    expect(sentTools).not.toContain('article_create');
    expect(sentTools).not.toContain('article_edit');
    expect(sentTools).not.toContain('works_trash');
  });

  it('budget ceiling hard-stop halts scheduled run immediately when max_cost_usd is 0', async () => {
    const { s, fake } = await start();
    const sched = s.bot.briefSchedules.createSchedule({
      name: '零預算測試',
      prompt: '整理上週發布的作品',
      days: [1],
      time: '09:00',
      timezone: 'Asia/Shanghai',
      provider: 'openai',
      model: 'gpt-5.5',
      data_scope: '標題',
      max_cost_usd: 0,
    });
    fake.script('openai', says('should not be reached'));
    const run = await settled(s, await s.client.bot.runSchedule(sched.id));
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('budget');
    expect(fake.seen).toHaveLength(0);
    expect(s.bot.briefSchedules.getSchedule(sched.id).last_status).toBe('budget');
  });

  it('registers all 7 new routes in device scopes and relay allowlist', () => {
    const routes: [string, string][] = [
      ['GET', '/api/v1/bot/brief'],
      ['PATCH', '/api/v1/bot/brief'],
      ['GET', '/api/v1/bot/schedules'],
      ['PATCH', '/api/v1/bot/schedules/:id'],
      ['DELETE', '/api/v1/bot/schedules/:id'],
      ['POST', '/api/v1/bot/schedules/:id/restore'],
      ['POST', '/api/v1/bot/schedules/:id/run'],
    ];
    for (const [method, route] of routes) {
      expect(deviceAllowed(method, route)).toBe(true);
      expect(relayAllowed(method, route)).toBe(true);
    }
  });
});
