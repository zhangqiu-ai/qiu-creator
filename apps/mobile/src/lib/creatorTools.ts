import type { Locale } from '@qiu-creator/i18n';

export const toolCards = ['assets', 'new-work', 'add-asset'] as const;
export type ToolCardTarget = (typeof toolCards)[number];

const searchableTargets = [...toolCards, 'connection', 'settings'] as const;
type SearchableToolTarget = (typeof searchableTargets)[number];

export type ToolTarget = SearchableToolTarget | 'works' | 'home' | 'bot';
type ToolLabels = Record<ToolTarget | 'tools' | 'search' | 'empty', string>;

export const toolLabels: Record<Locale, ToolLabels> = {
  'zh-Hant': {
    assets: '素材庫',
    settings: '設定',
    'new-work': '新建作品',
    'add-asset': '匯入素材',
    connection: 'Mac 連線',
    works: '作品',
    home: '首頁',
    bot: 'Bot',
    tools: '工具',
    search: '搜尋工具',
    empty: '找不到工具',
  },
  'zh-Hans': {
    assets: '素材库',
    settings: '设置',
    'new-work': '新建作品',
    'add-asset': '导入素材',
    connection: 'Mac 连接',
    works: '作品',
    home: '首页',
    bot: 'Bot',
    tools: '工具',
    search: '搜索工具',
    empty: '未找到工具',
  },
  en: {
    assets: 'Asset library',
    settings: 'Settings',
    'new-work': 'New work',
    'add-asset': 'Import assets',
    connection: 'Mac connection',
    works: 'Works',
    home: 'Home',
    bot: 'Bot',
    tools: 'Tools',
    search: 'Search tools',
    empty: 'No tools found',
  },
};

const keywords: Record<SearchableToolTarget, string> = {
  assets: 'assets photos videos media 圖片 图片 照片 影片 視頻 视频',
  settings: 'preferences language theme appearance 語言 语言 外觀 外观 主題 主题 設置',
  'new-work': 'create draft work works 新增作品 建立作品 寫作 写作 草稿 作品',
  'add-asset': 'upload camera photo url 上傳 上传 拍照 相簿 相册 網址 链接',
  connection: 'connect pairing network wifi 配對 配对 網路 网络 連接',
};

function normalize(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Search all display names so changing the interface language never hides a familiar tool.
const index = searchableTargets.map((target) => {
  const names = Object.values(toolLabels).map((labels) => normalize(labels[target]));
  const tokens = [...names, keywords[target].toLowerCase()].join(' ').split(' ');
  return { target, names, tokens };
});

export function searchTools(query: string): { results: ToolTarget[]; submit?: ToolTarget } {
  const input = normalize(query);
  const words = input.match(/[a-z]+|[^a-z\s]+/g) ?? [];
  // Match English prefixes so “AI” does not hit “pairing”, while “素材” finds “匯入素材”.
  const matches = index.filter(({ tokens }) =>
    words.every((word) =>
      tokens.some((token) => (/^[a-z]/.test(word) ? token.startsWith(word) : token.includes(word))),
    ),
  );
  const results = matches.map(({ target }) => target);
  const exact = matches.find(({ names }) => names.includes(input));
  const submit = exact?.target ?? (input && results.length === 1 ? results[0] : undefined);
  return { results, submit };
}

export const padSections = ['home', 'bot', 'works', 'tools'] as const;
export type PadSection = (typeof padSections)[number];
export type PadPage = PadSection | 'assets' | 'settings' | 'connection';

export function padDestination(
  target: ToolTarget | 'tools',
  paired: boolean,
): {
  page: PadPage;
  action?: 'new-work' | 'add-asset';
} {
  if (target === 'new-work' || target === 'add-asset') {
    if (!paired) return { page: 'connection' };
    return { page: target === 'new-work' ? 'works' : 'assets', action: target };
  }
  return { page: target };
}
