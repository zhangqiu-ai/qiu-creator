/*
 * A stand-in for the Mac's new Bot endpoints (QC-285), for looking at the phone's Bot page and
 * recording it. Not part of the app. It sits in front of a real mac-server started on a
 * temporary CREATORHUB_HOME and answers only the Bot routes and the event stream itself, from
 * `packages/contracts/fixtures/bot`; everything else goes through to the real server.
 *
 *   node --experimental-strip-types apps/mobile/scripts/fake-bot-service.mjs \
 *     --port 7431 --upstream 7432 --token <token>
 *
 * (English words work too: today, unsent, week, oldest, missing, tomato, month, photos, remind me,
 * reminders, memory, sources, shorten, done, latest, fail, slow, long.)
 * Say a keyword to get a reply: 今天/发 (works), 还没发 (many works), 这周 (groups), 最久 (dates),
 * 缺什么 (platforms), 番茄那篇 (choices), 这个月 (stats), 照片 (assets), 提醒我 (reminders),
 * 记得 (memories), 来源 (sources), 改短 (edit), 做了 (done), 确认 (reminder to confirm),
 * 失败 (fails once), 慢 (waits 24 s first), 长 (a long answer).
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { botReplies, botWorks } from '../../../packages/contracts/fixtures/bot.ts';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const PORT = Number(args.get('--port') ?? 7431);
const UPSTREAM = Number(args.get('--upstream') ?? 7432);
const TOKEN = args.get('--token') ?? '';

const clone = (value) => JSON.parse(JSON.stringify(value));
const now = () => new Date().toISOString();

/** Real works made on the upstream server stand in for the fixture works. */
const realIds = new Map();
async function upstream(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${UPSTREAM}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.ok ? res.json() : null;
}
async function seed() {
  for (const work of Object.values(botWorks)) {
    const made = await upstream('POST', '/api/v1/works', {
      title: work.title,
      type: work.type,
      status: work.status,
      markdown: work.type === 'article' ? '正文第一段。\n\n第二段。' : '',
      description: work.type === 'article' ? undefined : '三月播种，六月底收获第一批红果。',
      tags: ['阳台种菜'],
    });
    if (made) realIds.set(work.id, made.id);
  }
  await seedPictures();
}

/** Made-up pictures (flat colours and boxes, made by ffmpeg) for covers and the assets card. */
const IMAGE_DIR = args.get('--images') ?? '';
const realAssets = [];
const covered = new Map();
const NAMES = [
  '第一批红果.jpg',
  '切开的番茄.jpg',
  '番茄苗.jpg',
  '番茄泡菜.jpg',
  '挂在架上的番茄.jpg',
];
async function seedPictures() {
  if (IMAGE_DIR === '') return;
  for (let i = 1; i <= 7; i += 1) {
    const res = await fetch(
      `http://127.0.0.1:${UPSTREAM}/api/v1/assets/uploads?filename=${encodeURIComponent(`pic${i}.png`)}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/octet-stream' },
        body: readFileSync(`${IMAGE_DIR}/s${i}.png`),
      },
    );
    if (!res.ok) continue;
    const body = await res.json();
    realAssets.push(body.asset.id);
  }
  // Covers for some works: the first, second, third and fifth made.
  const wanted = [...realIds.values()];
  for (const [at, index] of [
    [0, 5],
    [1, 6],
    [2, 4],
    [4, 3],
    [5, 0],
    [6, 1],
    [7, 2],
  ]) {
    const workId = wanted[at];
    const assetId = realAssets[index];
    if (workId === undefined || assetId === undefined) continue;
    const linked = await upstream('POST', `/api/v1/works/${workId}/assets`, {
      asset_id: assetId,
      role: 'cover',
    });
    process.stderr.write(`cover ${at} ${linked === null ? 'refused' : 'linked'}\n`);
  }
  // The version of each card image is what the Mac says it is (the route checks its shape).
  await new Promise((resolve) => setTimeout(resolve, 7000));
  const list = await upstream('GET', '/api/v1/works?limit=100');
  for (const item of list?.items ?? [])
    if (item.card_image?.version) covered.set(item.id, item.card_image.version);
}
function applyCovers(value) {
  if (Array.isArray(value)) return value.forEach(applyCovers);
  if (value === null || typeof value !== 'object') return;
  if (value.kind === 'assets' && Array.isArray(value.items) && realAssets.length >= 5) {
    value.total = 5;
    value.items = NAMES.map((name, i) => ({
      id: realAssets[i],
      name,
      kind: 'image',
      has_thumbnail: i !== 3,
    }));
  }
  if ('cover' in value && 'type' in value && 'title' in value)
    value.cover = covered.has(value.id) ? { version: covered.get(value.id) } : null;
  for (const inner of Object.values(value)) applyCovers(inner);
}
/** Edits the real work once so a change's two revisions exist for 看改动 to compare. */
async function fillRevisions(reply) {
  for (const card of reply.cards ?? []) {
    const changes = [...(card.steps ?? []), ...(card.change ? [card.change] : [])];
    const work = card.work;
    if (!work) continue;
    for (const change of changes) {
      if (change.from_revision === null || change.to_revision === null) continue;
      const before = await upstream('GET', `/api/v1/works/${work.id}`);
      if (!before) continue;
      const patch =
        before.type === 'article'
          ? { markdown: `${before.markdown}\n\n后补的一段。` }
          : { description: `${before.description ?? ''}后补的一句。` };
      const after = await upstream('PATCH', `/api/v1/works/${work.id}`, {
        base_revision: before.current_revision_id,
        ...patch,
      });
      if (!after) continue;
      change.from_revision = before.current_revision_id;
      change.to_revision = after.current_revision_id;
    }
  }
}
const mapIds = (value) => {
  let text = JSON.stringify(value);
  for (const [fixture, real] of realIds) text = text.split(fixture).join(real);
  // Fixtures carry a fixed clock; keep a confirmation open and a reminder in the future.
  text = text.replace(
    /"expires_at":"[^"]*"/g,
    `"expires_at":"${new Date(Date.now() + 20 * 60000).toISOString()}"`,
  );
  text = text.replace(
    /"next_run_at":"[^"]*"/g,
    `"next_run_at":"${new Date(Date.now() + 20 * 3600000).toISOString()}"`,
  );
  const out = JSON.parse(text);
  applyCovers(out);
  return out;
};

const tasks = [];
let seq = 0;
const streams = new Set();
const send = (event) => {
  const line = `event: bot.stream\ndata: ${JSON.stringify(event)}\n\n`;
  for (const res of streams) res.write(line);
};

const PICK = [
  [/还没发|unsent/i, 'manyWorks'],
  [/这周|week/i, 'groups'],
  [/最久|oldest/i, 'dates'],
  [/缺什么|missing/i, 'platforms'],
  [/番茄那篇|tomato/i, 'choices'],
  [/这个月|month/i, 'stats'],
  [/照片|photos/i, 'assets'],
  [/提醒我|每天|remind\s*me/i, 'confirmReminder'],
  [/有哪些提醒|reminders/i, 'reminders'],
  [/记得|memory/i, 'memories'],
  [/来源|sources/i, 'sources'],
  [/后来又改|later/i, 'editLater'],
  [/改短|shorten/i, 'edit'],
  [/做了|done/i, 'done'],
  [/最近发|latest/i, 'oneWork'],
  [/失败|fail/i, 'failed'],
  [/简报|brief/i, 'brief'],
  [/没见过|unknown/i, 'unknownCard'],
];
const pick = (text) => PICK.find(([re]) => re.test(text))?.[1] ?? 'works';

function chars(text) {
  return Array.from(text);
}

/** Plays one attempt of a turn: waits, then words, then cards, then the end. */
function play(task, key, { fail, slow, long }) {
  const reply = botReplies[key];
  const final = mapIds(clone(reply));
  void fillRevisions(final);
  const base = { task_id: task.id, attempt: task.attempt };
  const text = long
    ? '今天发布了两件，都是视频。第一件是下午两点发的泡菜开坛，第二件是早上发的番茄记录。' +
      '这两件都已经标成已发布，封面和标签也都齐了。如果你想接着看这周发了什么，或者哪些还没发，我可以继续往下查。'.repeat(
        4,
      )
    : final.reply;
  const wait = slow ? 24000 : 1800;
  setTimeout(() => {
    if (task.attempt !== base.attempt || task.status !== 'running') return;
    if (fail) {
      task.status = 'failed';
      task.reply = '';
      task.error = { code: 'unavailable' };
      task.retry = { can_retry: true, target_changed: false };
      task.steps = [{ label: '查作品', status: 'failed', detail: 'provider unavailable' }];
      task.updated_at = now();
      send({ type: 'task', ...base, task: clone(task) });
      return;
    }
    const pieces = chars(text);
    let offset = 0;
    const step = () => {
      if (task.attempt !== base.attempt || task.status !== 'running') return;
      const chunk = pieces.slice(offset, offset + 6).join('');
      if (chunk !== '') {
        send({ type: 'delta', ...base, offset, text: chunk });
        task.reply += chunk;
        offset += chunk.length;
        setTimeout(step, 90);
        return;
      }
      (final.cards ?? []).forEach((card, index) => send({ type: 'card', ...base, index, card }));
      Object.assign(task, final, {
        id: task.id,
        seq: task.seq,
        text: task.text,
        created_at: task.created_at,
        attempt: task.attempt,
        started_at: task.started_at,
        reply: text,
        status: 'succeeded',
        updated_at: now(),
      });
      send({ type: 'task', ...base, task: clone(task) });
    };
    step();
  }, wait);
}

function create(text) {
  seq += 1;
  const key = pick(text);
  const at = now();
  const task = {
    ...mapIds(clone(botReplies[key])),
    id: `00000000-0000-4000-8000-${String(7000 + seq).padStart(12, '0')}`,
    seq,
    text,
    reply: '',
    status: 'running',
    cards: [],
    next: undefined,
    results: undefined,
    confirmation: undefined,
    created_at: at,
    started_at: at,
    updated_at: at,
    attempt: 1,
    cut_at: undefined,
    error: null,
    joined: [],
    steps: [],
    retry: { can_retry: false, target_changed: false },
  };
  for (const card of task.cards ?? []) {
    if (card.kind === 'assets' && realAssets.length >= 5) {
      card.total = 5;
      card.items = NAMES.map((name, i) => ({
        id: realAssets[i],
        name,
        kind: 'image',
        has_thumbnail: i !== 3,
      }));
    }
  }
  task.__key = key;
  task.__opts = {
    fail: key === 'failed',
    slow: /慢|slow/i.test(text),
    long: /长|long/i.test(text),
  };
  tasks.push(task);
  send({ type: 'task', task_id: task.id, attempt: 1, task: clone(task) });
  play(task, key, task.__opts);
  return task;
}

const view = (task) => {
  const { __key, __opts, ...rest } = task;
  void __key;
  void __opts;
  return rest;
};
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data === '' ? {} : JSON.parse(data)));
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  if (path === '/api/v1/events' && url.searchParams.has('bot_stream')) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': hello\n\n');
    streams.add(res);
    const beat = setInterval(() => res.write(': beat\n\n'), 10000);
    req.on('close', () => {
      clearInterval(beat);
      streams.delete(res);
    });
    return;
  }
  if (path === '/api/v1/bot/tasks' && req.method === 'GET') {
    return json(res, 200, {
      items: tasks.map(view),
      has_more: false,
      engine: 'local',
      suggestions: [],
    });
  }
  if (path === '/api/v1/bot/tasks' && req.method === 'POST') {
    const body = await readBody(req);
    return json(res, 200, view(create(String(body.text ?? ''))));
  }
  const m = /^\/api\/v1\/bot\/tasks\/([^/]+)(?:\/(\w+))?$/.exec(path);
  if (m) {
    const task = tasks.find((t) => t.id === m[1]);
    if (!task) return json(res, 404, { error: { code: 'not_found', message: 'no such turn' } });
    if (req.method === 'GET' && !m[2]) return json(res, 200, view(task));
    const body = await readBody(req);
    if (m[2] === 'cancel') {
      task.status = 'cancelled';
      task.cut_at = task.reply.length > 0 ? task.reply.length : null;
      task.updated_at = now();
      task.retry = { can_retry: true, target_changed: false };
      send({ type: 'task', task_id: task.id, attempt: task.attempt, task: clone(view(task)) });
      return json(res, 200, view(task));
    }
    if (m[2] === 'retry') {
      task.attempt += 1;
      task.status = 'running';
      task.error = null;
      task.steps = [];
      task.updated_at = now();
      if (body.mode !== 'continue') task.reply = '';
      task.cut_at = undefined;
      task.__opts = { fail: false, slow: false, long: task.__opts.long };
      send({ type: 'task', task_id: task.id, attempt: task.attempt, task: clone(view(task)) });
      play(task, task.__key === 'failed' ? 'works' : task.__key, task.__opts);
      return json(res, 200, view(task));
    }
    if (m[2] === 'messages') {
      if (task.status !== 'running' || task.reply !== '')
        return json(res, 409, {
          error: { code: 'revision_conflict', message: 'already answering' },
        });
      task.joined = [...(task.joined ?? []), { text: body.text, at: now() }];
      task.updated_at = now();
      send({ type: 'task', task_id: task.id, attempt: task.attempt, task: clone(view(task)) });
      return json(res, 200, view(task));
    }
    if (m[2] === 'undo') {
      for (const card of task.cards ?? []) {
        const changes = [...(card.steps ?? []), ...(card.change ? [card.change] : [])];
        for (const step of changes)
          if (step.id === body.change_id) step.state = body.redo ? 'done' : 'undone';
      }
      task.updated_at = now();
      return json(res, 200, view(task));
    }
    if (m[2] === 'resolve') {
      for (const card of task.cards ?? [])
        if (card.kind === 'confirmation' && card.id === body.confirmation_id) {
          card.state = body.approve ? 'confirmed' : 'cancelled';
          card.outcome = body.approve ? '提醒已设定' : '好，这次不做。';
        }
      task.status = 'succeeded';
      task.confirmation = undefined;
      task.updated_at = now();
      return json(res, 200, view(task));
    }
    return json(res, 404, { error: { code: 'not_found', message: 'unknown action' } });
  }
  // Everything else is the real server's.
  const forward = http.request(
    { host: '127.0.0.1', port: UPSTREAM, method: req.method, path: req.url, headers: req.headers },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  forward.on('error', () =>
    json(res, 502, { error: { code: 'bad_gateway', message: 'upstream' } }),
  );
  req.pipe(forward);
});

await seed();
server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(
    `fake bot service on ${PORT}, upstream ${UPSTREAM}, ${realIds.size} works\n`,
  );
});
