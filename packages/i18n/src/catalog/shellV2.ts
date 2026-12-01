import { defineMessages } from '../define.js';

/**
 * The v2 app frame (QC-161 M2-3, PT-20261130-003 boards 03 and V-01): the
 * top bar, the sidebar's workspace, search and new-work entries, the
 * workspace menu, and the entries that replace 「更多工具」.
 */
export const shellV2 = defineMessages({
  'zh-Hant': {
    topBar: '頂列',
    workspace: '我的工作區',
    workspaceMenu: '工作區選單',
    searchWorks: '搜尋作品',
    newWork: '新建作品',
    failedImports: '{count} 失敗',
    failedImportsTip: '素材庫 · {count} 個匯入失敗',
    openImports: '匯入任務',
    openPrompts: 'Prompt 庫',
    saveStatus: '儲存狀態',
  },
  'zh-Hans': {
    topBar: '顶栏',
    workspace: '我的工作区',
    workspaceMenu: '工作区菜单',
    searchWorks: '搜索作品',
    newWork: '新建作品',
    failedImports: '{count} 失败',
    failedImportsTip: '素材库 · {count} 个导入失败',
    openImports: '导入任务',
    openPrompts: 'Prompt 库',
    saveStatus: '保存状态',
  },
  en: {
    topBar: 'Top bar',
    workspace: 'My workspace',
    workspaceMenu: 'Workspace menu',
    searchWorks: 'Search posts',
    newWork: 'New post',
    failedImports: '{count} failed',
    failedImportsTip: 'Assets · {count} imports failed',
    openImports: 'Imports',
    openPrompts: 'Prompt library',
    saveStatus: 'Save status',
  },
});
