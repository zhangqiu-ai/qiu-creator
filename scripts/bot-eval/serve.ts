// The real service with the new Bot, for trying the apps by hand: a made-up
// library with works published today and yesterday, real picture files, and a
// fake model that answers word by word (talk.ts). See README.md.
//
// Nothing real is touched: the home is a folder of its own under the temp
// folder, made anew at every start; the port is never the installed app's; AI
// goes to the local fake only, and no key is read.
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { CreatorHubClient } from '../../packages/api-client/src/index.js';
import { sceneBytes } from '../../services/mac-server/test/fixtures.js';
import { FakeModel } from './fake-model.js';
import { openSession, seedLibrary, type ModelChoice, type Place } from './harness.js';
import { CUTS, FAILS, LATE, STREET_TEXT, TALK, talk, TRY } from './talk.js';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '7431' },
    'pace-ms': { type: 'string', default: '45' },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 7420 || port === 7421) {
  console.error('--port 要是 1024 到 65535，不能是 7420、7421（正式服務）');
  process.exit(2);
}

const PARAGRAPHS = [
  '巷口修伞的阿姨，摊子就一张矮凳、一只铁盒。下雨天才有生意，雨停了她就收。',
  '我那把伞断了两根骨，她低着头换，手上很快，一句多余的话也没有。',
  '旁边卖红薯的说，她在这里修了十九年，最早一把伞收五毛。',
  '换下来的旧伞骨她都留着，用橡皮筋捆成一把一把，说总有能配上的。',
  '我多给了十块，走出去老远，她追上来塞回我手里，说伞是修好的，不是讨来的。',
];

async function fill(client: CreatorHubClient, day: 'today' | 'yesterday'): Promise<void> {
  const publish = async (id: string): Promise<void> => {
    const { current_revision_id } = await client.works.get(id);
    await client.works.patch(id, { base_revision: current_revision_id, status: 'published' });
  };
  const upload = async (name: string, hue: number): Promise<string> =>
    (await client.assets.upload({ data: await sceneBytes(hue), filename: name })).asset.id;
  const article = async (title: string, text: string[], photo?: [string, number]) => {
    const { id } = await client.works.create({ title });
    const picture =
      photo === undefined
        ? []
        : [(await client.works.attachMedia(id, await upload(...photo))).src].map(
            (src) => `![${title}](${src})`,
          );
    const { current_revision_id } = await client.works.get(id);
    await client.works.patch(id, {
      base_revision: current_revision_id,
      markdown: [...picture, ...text].join('\n\n'),
    });
    return id;
  };
  const album = async (title: string, description: string, photos: [string, number][]) => {
    const { id, current_revision_id } = await client.works.create({
      title,
      type: 'image',
      description,
      tags: ['街拍'],
    });
    const images: string[] = [];
    for (const photo of photos) images.push(await upload(...photo));
    if (images.length > 0)
      await client.works.patch(id, { base_revision: current_revision_id, images });
    return id;
  };
  const ids: string[] = [];
  if (day === 'yesterday') {
    ids.push(
      await article(TRY.late, PARAGRAPHS.slice(2), ['菜市场.jpg', 60]),
      await album('傍晚的天桥', '站了十分钟，天换了三种颜色。', [['天桥.jpg', 10]]),
    );
  } else {
    const video = await client.works.create({
      title: TRY.video,
      type: 'video',
      description: '五点半开门，第一锅豆花六点出。',
    });
    ids.push(
      video.id,
      await album(TRY.album, '沿着河走了一小时，灯一盏一盏亮起来。', [
        ['河灯一.jpg', 210],
        ['河灯二.jpg', 260],
        ['河灯三.jpg', 300],
      ]),
      await article('早上七点的公交站', PARAGRAPHS, ['公交站.jpg', 120]),
    );
    // Not published: one to change, and one without a description.
    await article(TRY.edit, PARAGRAPHS);
    await article(TRY.long, STREET_TEXT);
    await album(TRY.bare, '', [['巷口的猫.jpg', 30]]);
  }
  for (const id of ids) await publish(id);
}

const fake = new FakeModel();
fake.brain = talk();
fake.paceMs = Math.max(0, Number(values['pace-ms']) || 0);
fake.piece = 2;
await fake.start();
const home = path.join(fs.realpathSync(os.tmpdir()), `bot-eval-serve-${String(port)}`);
const token = randomBytes(24).toString('hex');
const choice: ModelChoice = {
  provider: 'openai',
  model: 'gpt-5-mini',
  fakeUrl: fake.url,
  meter: null,
};

console.log('建立合成作品庫…');
const seeded = await seedLibrary(Intl.DateTimeFormat().resolvedOptions().timeZone);
fs.rmSync(home, { recursive: true, force: true });
fs.cpSync(seeded.home, home, { recursive: true });
seeded.remove();
// The desktop app reads the token here, as it does in a real library.
fs.mkdirSync(path.join(home, 'data'), { recursive: true });
fs.writeFileSync(path.join(home, 'data', 'api-token'), `${token}\n`, { mode: 0o600 });

const open = (place: Pick<Place, 'now' | 'port'>) =>
  openSession(seeded, choice, { home, token, ...place });
// Lived through yesterday first, so its publishing time is the service's own.
const past = await open({ now: new Date(Date.now() - 86_400_000).toISOString() });
await fill(past.client, 'yesterday');
await past.close();
// Asked 18 minutes ago: the card has two of its 20 minutes left.
const before = await open({ now: new Date(Date.now() - 18 * 60_000).toISOString() });
const { id: late } = await before.client.bot.send({
  text: LATE,
  idempotency_key: randomUUID(),
  provider: choice.provider,
});
for (let n = 0; (await before.client.bot.get(late)).status !== 'waiting'; n++) {
  if (n === 100) throw new Error('the card that runs out was not made');
  await new Promise((resolve) => setTimeout(resolve, 100));
}
await before.close();
const session = await open({ now: null, port });
await fill(session.client, 'today');

const width = Math.max(...TALK.map((t) => t.say.length)) + 2;
const line = (say: string, shows: string): string => `  ${say.padEnd(width, '　')}${shows}`;
console.log(
  [
    '',
    `服務在 http://127.0.0.1:${String(port)}，資料在 ${home}`,
    `權杖在 ${path.join(home, 'data', 'api-token')}（只對這個服務有效，每次啟動都換）`,
    '',
    'Mac App（另開一個終端，在 App 所在的 worktree）：',
    `  CREATORHUB_HOME=${home} CREATORHUB_PORT=${String(port)} pnpm --filter @qiu-creator/mac dev`,
    '',
    '可以說：',
    ...TALK.map((t) => line(t.say, t.shows)),
    line(FAILS, '沒有回應；6 秒後按重試就會成功'),
    line(CUTS, '沒說完就中斷'),
    '',
    '確認時作品已經變過（卡片會變成失敗並說明原因）：',
    `  1. 說「把《${TRY.edit}》改短一点，我先看看」，等卡片出現，先不要按。`,
    `  2. 打開《${TRY.edit}》，隨便加幾個字，等它存好。`,
    '  3. 回到卡片按「就這樣改」。原稿會保留你剛加的字。',
    '',
    `過期的卡：啟動時已經有一張，說的是「${LATE}」。`,
    '  啟動後約兩分鐘過期：之前看到的是待確認，之後變成過期。要再看一次就重新啟動。',
    '',
    '按 Ctrl+C 結束，資料會刪掉。',
  ].join('\n'),
);

let closing = false;
const stop = (): void => {
  if (closing) return;
  closing = true;
  void session
    .close()
    .then(() => fake.stop())
    .finally(() => {
      fs.rmSync(home, { recursive: true, force: true });
      process.exit(0);
    });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
