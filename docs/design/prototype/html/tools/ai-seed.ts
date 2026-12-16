import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Platform } from '../../../../../packages/contracts/src/index.js';
import { videoResult } from '../../../../../services/mac-server/test/fake-gemini-video.js';
import type { Desktop } from '../../../../../e2e/fixtures/desktop.js';

/* QC-268: the made-up works the AI prototype is compared on (a video, an article, an image post, an empty one). */

const here = path.dirname(fileURLToPath(import.meta.url));
const seed = (file: string): Buffer => readFileSync(path.join(here, 'seed-media', file));

export const VIDEO_TITLE = '阳台番茄全记录！从播种到第一批红果的过程';
const ARTICLE_TITLE = '阳台种番茄的第一个夏天，从播种到第一批红果子';
const BODY = [
  '三月中旬播种，第七天出芽，第二十天移进大盆。土用的是园艺店的营养土，混了三分之一的珍珠岩。',
  '## 一、选种与育苗',
  '选了矮生的小番茄品种，植株不高，阳台也放得下。育苗盒放在窗边，每天喷一次水。',
  '五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。',
  '## 二、浇水与日照',
  '阳台朝南，每天能晒到六个小时，浇水放在早上七点前，盛夏时傍晚再补一次。',
].join('\n\n');

export async function seedAiWorks({
  backend,
  geminiVideo,
}: Pick<Desktop, 'backend' | 'geminiVideo'>): Promise<Record<string, string>> {
  const c = backend.client;
  await c.ai.setKey('anthropic', 'fake-anthropic-key');
  await c.ai.consent('anthropic', backend.ai.providerStatus('anthropic').notice.version);
  await c.ai.setKey('gemini', 'AIzaFakeQc268CaptureKey0123456789');
  geminiVideo.generateReplies.push({
    body: videoResult({
      summary:
        '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果，最后用自家番茄做了一罐番茄酱。',
      key_moments: [
        { time_seconds: 0, label: '第一批红果', description: '阳台上成串转红的番茄。' },
        { time_seconds: 7, label: '做成番茄酱', description: '把番茄装进玻璃罐。' },
        { time_seconds: 14, label: '傍晚浇水后', description: '傍晚的远景收尾。' },
      ],
      title_suggestions: [
        '阳台也能种出满盆小番茄：从播种到收获全过程',
        '朝南阳台种番茄，第一批红果终于来了',
        '阳台番茄收获记',
      ],
      description_suggestions: [
        '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
        '从一颗种子到一罐番茄酱，记录阳台种番茄的一百天。',
      ],
      cover_suggestions: [
        { time_seconds: 0, reason: '成串红果占满画面，一眼看得出是番茄丰收。' },
        { time_seconds: 7, reason: '玻璃罐和番茄同框，适合讲成品。' },
        { time_seconds: 14, reason: '远景留白多，方便加标题字。' },
      ],
    }),
  });

  const up = async (file: string) =>
    (await c.assets.upload({ data: seed(file), filename: file })).asset;
  const [tomato, jar, lake, clip] = [
    await up('tomato.jpg'),
    await up('jar.jpg'),
    await up('lake.jpg'),
    await up('balcony.webm'),
  ];
  backend.db
    .prepare('UPDATE assets SET duration = 21, width = 720, height = 1280 WHERE id = ?')
    .run(clip.id);
  const balcony = await c.projects.create({ name: '阳台种菜', color: 2 });
  await c.projects.create({ name: '京都旅行', color: 5 });
  await c.projects.create({ name: '厨房实验', color: 7 });
  const file = async (id: string) => {
    await c.projects.batchWorks({ work_ids: [id], add: [balcony.id] });
  };

  const article = await c.works.create({
    title: ARTICLE_TITLE,
    markdown: BODY,
    source: 'mac-app',
    tags: ['阳台种菜', '番茄'],
  });
  await c.works.attachMedia(article.id, tomato.id);
  await file(article.id);
  const empty = await c.works.create({ title: '周末腌一坛泡菜', markdown: '', source: 'mac-app' });
  await file(empty.id);
  const post = await c.works.create({ title: '阳台收成', type: 'image', source: 'mac-app' });
  await c.works.patch(post.id, {
    base_revision: post.current_revision_id,
    images: [tomato.id, jar.id, lake.id],
  });
  await file(post.id);
  const video = await c.works.create({
    title: VIDEO_TITLE,
    type: 'video',
    source: 'mac-app',
    tags: ['阳台种菜', '番茄', '种植日记'],
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.id,
    cover_asset_id: tomato.id,
  });
  await file(video.id);
  const patch = async (work: string, platform: Platform, input: object) => {
    const v = await c.variants.get(work, platform);
    await c.variants.patch(work, platform, { base_revision: v.revision, ...input });
  };
  await patch(article.id, 'wechat_mp', { tags: ['阳台种菜', '番茄', '城市园艺'] });
  return { video: video.id, article: article.id, image: post.id, empty: empty.id };
}
