import type { Locale } from '../i18n/index.ts';

const traditional = {
  reminder: '確認提醒',
  memory: '確認記憶變更',
  confirm: '確認',
  cancel: '取消本次',
  change: '更改',
  changed: '這次確認已失效，請查看最新狀態。',
  expired: '確認已過期',
  resolving: '處理中…',
  results: '作品列表',
};

export const botToolCopy: Record<Locale, typeof traditional> = {
  'zh-Hant': traditional,
  'zh-Hans': {
    reminder: '确认提醒',
    memory: '确认记忆更改',
    confirm: '确认',
    cancel: '取消本次',
    change: '更改',
    changed: '本次确认已失效，请查看最新状态。',
    expired: '确认已过期',
    resolving: '处理中…',
    results: '作品列表',
  },
  en: {
    reminder: 'Confirm reminder',
    memory: 'Confirm memory change',
    confirm: 'Confirm',
    cancel: 'Cancel this time',
    change: 'Change',
    changed: 'This confirmation is no longer valid. Check the latest status.',
    expired: 'Confirmation expired',
    resolving: 'Processing…',
    results: 'Works',
  },
};
