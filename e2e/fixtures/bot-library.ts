import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CreatorHubClient } from '../../packages/api-client/src/index.js';
import { botWorks } from '../../packages/contracts/fixtures/bot.js';
import type { BotTask } from '../../packages/contracts/src/index.js';
import { drawnPng } from '../../services/mac-server/test/fixtures.js';

/*
 * The works and pictures of the contract's Bot replies, really in the library: drawn covers, a
 * real video file, and platform texts. `real` points a reply at them.
 */

const CLIP = fileURLToPath(new URL('./media/portrait-8s.webm', import.meta.url));

const scene = (sky: readonly [string, string], body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="960" height="720"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient></defs><path fill="url(#g)" d="M0 0h160v120H0z"/>${body}</svg>`;
const fruit = (x: number, y: number, r: number) =>
  `<circle cx="${String(x)}" cy="${String(y)}" r="${String(r)}" fill="#d9412f"/><circle cx="${String(x - r * 0.35)}" cy="${String(y - r * 0.4)}" r="${String(r * 0.2)}" fill="#f2897a"/><circle cx="${String(x)}" cy="${String(y - r * 0.85)}" r="${String(r * 0.25)}" fill="#3f7d3a"/>`;

const PICTURES = {
  '第一批红果.png': scene(
    ['#fbe6cf', '#f3c69c'],
    `<path d="M20 0q30 40 60 38t70-30" stroke="#4c8a43" stroke-width="4" fill="none"/>${fruit(52, 62, 24)}${fruit(102, 54, 20)}${fruit(84, 92, 22)}`,
  ),
  '番茄苗.png': scene(
    ['#dcebf4', '#b3cfdf'],
    '<path d="M80 66V28" stroke="#437a3d" stroke-width="5"/><path d="M80 46q-30-2-32-26 30 0 32 26zm0-8q26-4 28-26-26 2-28 26z" fill="#5a9c50"/><path d="M52 66h56l-8 42H60z" fill="#c26a3f"/><rect x="47" y="60" width="66" height="13" rx="3" fill="#d37b4e"/>',
  ),
  '泡菜坛.png': scene(
    ['#e7efe9', '#c4d6cb'],
    '<rect x="50" y="30" width="60" height="76" rx="10" fill="#f8fbf7"/><rect x="50" y="52" width="60" height="54" rx="10" fill="#b8c96a"/><path d="M60 64l10 30M78 60l-4 36M92 62l6 32" stroke="#e8763a" stroke-width="6" stroke-linecap="round"/><rect x="46" y="22" width="68" height="13" rx="5" fill="#96643c"/>',
  ),
  '鸟居.png': scene(
    ['#f8dccf', '#e8b6a7'],
    '<path d="M0 92q40-22 80-12t80-8v48H0z" fill="#7c9a74"/><path d="M28 30q52 12 104 0v12H28zM40 50h80v8H40zM48 38h10v62H48zM102 38h10v62h-10z" fill="#c43d2c"/>',
  ),
  '茶碗.png': scene(
    ['#efe5d6', '#d8c4a6'],
    '<ellipse cx="80" cy="96" rx="52" ry="8" fill="#b79c78"/><path d="M48 54h64q0 40-32 40T48 54z" fill="#37524a"/><ellipse cx="80" cy="54" rx="32" ry="7" fill="#8fae5d"/>',
  ),
  '砧板.png': scene(
    ['#f1ead9', '#dccda9'],
    `<rect x="24" y="44" width="112" height="56" rx="8" fill="#b98550"/>${fruit(60, 72, 17)}<path d="M88 84l34-34q10 10-4 22l-24 18z" fill="#dfe5e8"/>`,
  ),
} as const;
type Picture = keyof typeof PICTURES;

const COVERS: Record<keyof typeof botWorks, Picture> = {
  tomato: '第一批红果.png',
  pickles: '泡菜坛.png',
  south: '番茄苗.png',
  torii: '鸟居.png',
  eggs: '砧板.png',
  leaves: '番茄苗.png',
  photos: '第一批红果.png',
  winter: '番茄苗.png',
  knife: '砧板.png',
  teahouse: '茶碗.png',
  peeler: '砧板.png',
};

export const PHOTOS_TEXT = '第一批红果收了九个，挑了九张照片。';

export interface BotLibrary {
  real: (task: BotTask) => BotTask;
}

export async function botLibrary(client: CreatorHubClient): Promise<BotLibrary> {
  const assets = new Map<Picture, string>();
  for (const [filename, svg] of Object.entries(PICTURES)) {
    const { asset } = await client.assets.upload({ data: await drawnPng(svg), filename });
    assets.set(filename as Picture, asset.id);
  }
  const picture = (which: Picture): string => {
    const id = assets.get(which);
    if (id === undefined) throw new Error(`No picture ${which}`);
    return id;
  };
  const clip = await client.assets.upload({ data: readFileSync(CLIP), filename: '阳台.webm' });

  const ids = new Map<string, string>([
    ['00000000-0000-4000-8000-000000000701', picture('第一批红果.png')],
    ['00000000-0000-4000-8000-000000000702', picture('番茄苗.png')],
  ]);
  const covers = new Map<string, string>();
  for (const key of Object.keys(botWorks) as (keyof typeof botWorks)[]) {
    const { id, title, type } = botWorks[key];
    const work = await client.works.create({
      title,
      type,
      source: 'mac-app',
      ...(type === 'article' ? { markdown: `${title}。\n` } : {}),
    });
    const cover = picture(COVERS[key]);
    if (type === 'article') {
      // An article's picture is the first one in its text.
      const { src } = await client.works.attachMedia(work.id, cover);
      await client.works.patch(work.id, {
        base_revision: (await client.works.get(work.id)).current_revision_id,
        markdown: `${title}。\n\n![](${src})\n`,
      });
    } else {
      await client.works.patch(work.id, {
        base_revision: work.current_revision_id,
        ...(type === 'image'
          ? { images: [cover], description: PHOTOS_TEXT }
          : { cover: { asset_id: cover }, video_asset_id: clip.asset.id }),
      });
    }
    ids.set(id, work.id);
  }
  const tomato = ids.get(botWorks.tomato.id) ?? '';
  await client.variants.patch(tomato, 'douyin', {
    base_revision: 0,
    title: '阳台种番茄，一百天见红果',
    summary: '三月播种，六月底收获第一批红果。朝南的小阳台也能种成。',
    tags: ['阳台种菜', '番茄', '种植日记'],
  });
  await client.variants.patch(tomato, 'wechat_channels', {
    base_revision: 0,
    title: '阳台番茄一百天记录',
    summary: '从一粒种子到第一批红果，六平米阳台的一百天。',
    tags: ['阳台种菜', '番茄'],
  });
  for (const row of (await client.works.list()).items)
    if (row.card_image) covers.set(row.id, row.card_image.version);

  // A row of a card is the object that holds both the id and the cover.
  const point = (value: unknown): unknown => {
    if (typeof value === 'string') return ids.get(value) ?? value;
    if (Array.isArray(value)) return value.map(point);
    if (value === null || typeof value !== 'object') return value;
    const out = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, point(v)]));
    if ('cover' in out && typeof out['id'] === 'string') {
      const version = covers.get(out['id']);
      return { ...out, cover: version === undefined ? null : { version } };
    }
    return 'has_thumbnail' in out ? { ...out, has_thumbnail: true } : out;
  };
  return { real: (task) => point(task) as BotTask };
}
