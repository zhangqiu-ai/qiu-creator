import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { pngBytes } from '../../services/mac-server/test/fixtures.js';
import type { Desktop } from './desktop.js';
import type { Lang, Shell } from './layout-matrix.js';

/*
 * QC-159: content that pushes the layout, shared by the shell v1 and v2
 * layout matrices: a very long title, 12 tags, a very long project and group
 * name, long file names, a long description and a long prompt name.
 */

export interface StressTitles {
  project: string;
  article: string;
  imagePost: string;
  video: string;
}

const CLIP = fileURLToPath(new URL('./media/portrait-8s.webm', import.meta.url));

export const LONG_TITLE =
  '我把十坪書房改成剪輯室之後的第一百八十天：光線、聲音、線材、椅子與那些沒人告訴你的取捨，一篇寫給想在家做影片的人的超長完整紀錄（含清單）';
export const LONG_PROJECT =
  '2026 秋冬穿搭與通勤系列企劃：從東京、首爾到台北的街頭觀察與十二週實作紀錄';
export const LONG_GROUP = '第一季：十二週的街頭觀察、拍攝清單與每週回顧（含幕後花絮與讀者問答）';
export const TAGS = [
  '剪輯室',
  '居家工作室',
  '聲學處理',
  '燈光',
  '色溫',
  '桌面配置',
  '線材整理',
  '人體工學椅',
  '影片製作',
  '創作者日常',
  '半年心得',
  '器材清單',
];

/** Seed the content that pushes the layout. Returns the works' titles by kind. */
export async function seedStress(desktop: Desktop): Promise<StressTitles> {
  const c = desktop.backend.client;
  const project = await c.projects.create({ name: LONG_PROJECT, color: 3 });
  await c.projects.create({ name: '京都旅行', color: 2 });
  await c.projects.create({ name: 'One-person meals: a very long English project name', color: 5 });
  const group = await c.projects.createGroup(project.id, { name: LONG_GROUP, ordered: true });

  const images: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await c.assets.upload({
      data: await pngBytes(
        800,
        1000,
        ['#9E4428', '#3E4A57', '#7A6A58', '#A86522', '#5E4130', '#93332A'][i] ?? '#888',
      ),
      filename: `京都紅葉季-嵐山竹林小徑與天龍寺庭園-清晨六點的光線-${String(i + 1).padStart(2, '0')}-final-export-v3.png`,
    });
    images.push(res.asset.id);
  }
  const clip = (
    await c.assets.upload({
      data: readFileSync(CLIP),
      filename: 'a-very-long-video-file-name-for-the-kitchen-session-take-07-final.webm',
    })
  ).asset;
  desktop.backend.db
    .prepare('UPDATE assets SET duration = 8, width = 360, height = 640 WHERE id = ?')
    .run(clip.id);

  const body = [
    `# ${LONG_TITLE}`,
    '',
    '今年三月，我把十坪的書房改成剪輯室。原本以為只是換張桌子、多買兩個螢幕，結果半年下來，改動最多的反而是光。',
    '',
    `![封面](asset:${images[0] ?? ''})`,
    '',
    '參考連結：https://example.com/a/very/long/url/without/any/spaces/that/should/never/push/the/page/sideways/at/all/2026/11/30',
    '',
    ...Array.from(
      { length: 12 },
      (_, i) => `## 第 ${String(i + 1)} 段\n\n白天的採光太強，螢幕上的顏色每個小時都在變。`,
    ),
  ].join('\n');
  const article = await c.works.create({
    title: LONG_TITLE,
    markdown: body,
    tags: TAGS,
    status: 'in_review',
    project_ids: [project.id],
    source: 'mac-app',
  });
  const imagePost = await c.works.create({
    title: `【貼圖】${LONG_TITLE}`,
    type: 'image',
    tags: TAGS,
    project_ids: [project.id],
    source: 'mac-app',
  });
  await c.works.patch(imagePost.id, {
    base_revision: imagePost.current_revision_id,
    images,
    cover: { asset_id: images[0] ?? '' },
    description: '這是一段很長的描述。'.repeat(20),
  });
  const video = await c.works.create({
    title: `【視頻】${LONG_TITLE}`,
    type: 'video',
    tags: TAGS,
    project_ids: [project.id],
    source: 'mac-app',
  });
  await c.works.patch(video.id, {
    base_revision: video.current_revision_id,
    video_asset_id: clip.id,
  });
  await c.projects.assignGroup(project.id, {
    group_id: group.id,
    work_ids: [article.id, imagePost.id],
  });
  for (let i = 0; i < 9; i += 1) {
    await c.works.create({
      title: `${String(i + 1)}. ${LONG_TITLE.slice(0, 20 + i * 8)}`,
      tags: TAGS.slice(0, 3 + i),
      project_ids: i % 2 === 0 ? [project.id] : [],
      source: 'mac-app',
    });
  }
  const trashed = await c.works.create({ title: `回收站裡的 ${LONG_TITLE}`, source: 'mac-app' });
  await c.works.trash(trashed.id, { base_revision: trashed.current_revision_id });
  await c.ai.prompts.create({
    name: '把整篇文章改寫成適合小紅書的口吻並保留所有段落標題與清單格式（超長名稱）',
    content: '請把下面的文字改寫：{選取}',
    scene: 'selection',
  });
  return {
    project: LONG_PROJECT,
    article: article.title,
    imagePost: imagePost.title,
    video: video.title,
  };
}

/**
 * The app in `lang` (繁體中文 is the default), relaunched when that changes a
 * preference. With `shell` it also starts that shell from cold, as the saved
 * switch in 設定 › 關於 does (QC_SHELL, when set, still wins).
 */
export async function setLanguage(desktop: Desktop, lang: Lang, shell?: Shell): Promise<Page> {
  if (lang === 'zh-Hant' && shell === undefined) return desktop.page;
  const file = path.join(desktop.profile, 'preferences.json');
  const prefs = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  const next = {
    ...prefs,
    ...(lang === 'zh-Hant' ? {} : { language: lang }),
    ...(shell === undefined ? {} : { shell }),
  };
  await writeFile(file, `${JSON.stringify(next)}\n`);
  return (await desktop.relaunch()).page;
}
