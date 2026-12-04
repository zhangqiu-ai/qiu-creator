import { defineMessages } from '../define.js';

/**
 * The v2 app frame (QC-161 M2-3, PT-20261130-003 boards 03 and V-01): the
 * top bar, the sidebar's search and new-work entries, the one search
 * (QC-180), and the entries that replace 「更多工具」.
 */
export const shellV2 = defineMessages({
  'zh-Hant': {
    topBar: '頂列',
    paletteTitle: '搜尋',
    palettePlaceholder: '搜尋作品、項目、素材、Prompt、設定…',
    palettePrompts: 'Prompt',
    paletteAssets: '素材',
    paletteCommands: '指令',
    paletteNothing: '沒有找到「{query}」',
    newWork: '新建作品',
    openWorks: '已開 {count} 個作品',
    openWorksTitle: '已開的作品',
    closeAllWorks: '關閉全部作品分頁',
    failedImports: '{count} 失敗',
    failedImportsTip: '素材庫 · {count} 個匯入失敗',
    openImports: '匯入任務',
    openPrompts: 'Prompt 庫',
  },
  'zh-Hans': {
    topBar: '顶栏',
    paletteTitle: '搜索',
    palettePlaceholder: '搜索作品、项目、素材、Prompt、设置…',
    palettePrompts: 'Prompt',
    paletteAssets: '素材',
    paletteCommands: '指令',
    paletteNothing: '没有找到“{query}”',
    newWork: '新建作品',
    openWorks: '已开 {count} 个作品',
    openWorksTitle: '已开的作品',
    closeAllWorks: '关闭全部作品标签页',
    failedImports: '{count} 失败',
    failedImportsTip: '素材库 · {count} 个导入失败',
    openImports: '导入任务',
    openPrompts: 'Prompt 库',
  },
  en: {
    topBar: 'Top bar',
    paletteTitle: 'Search',
    palettePlaceholder: 'Search works, projects, assets, prompts, settings…',
    palettePrompts: 'Prompts',
    paletteAssets: 'Assets',
    paletteCommands: 'Commands',
    paletteNothing: 'Nothing found for “{query}”',
    newWork: 'New post',
    openWorks: 'Open posts: {count}',
    openWorksTitle: 'Open posts',
    closeAllWorks: 'Close all post tabs',
    failedImports: '{count} failed',
    failedImportsTip: 'Assets · {count} imports failed',
    openImports: 'Imports',
    openPrompts: 'Prompt library',
  },
});
