const sources = new Map([
  ['bot', 'Bot 對話'],
  ['home', '首頁討論'],
  ['conversation', '作品助手'],
  ['manual', '手動新增'],
  ['tool_result', '工具執行結果'],
  ['result', '執行結果'],
  ['user_statement', '使用者原話'],
  ['human_correction', '手動更正'],
  ['quoted_material', '引用內容'],
  ['generated_draft', '生成草稿'],
]);
const topics = new Map([
  ['preference', '偏好'],
  ['constraint', '限制'],
  ['decision', '決策'],
  ['experience', '經驗'],
  ['fact', '事實'],
  ['goal', '目標'],
  ['inference', '推斷'],
  ['profile', '個人概覽'],
]);
export function sourceName(type: string) {
  return sources.get(type) ?? '記憶來源';
}
export function topicName(topic: string) {
  return topics.get(topic) ?? '整理摘要';
}
export function citationLabel(kind: 'work' | 'asset' | 'memory', revision: string) {
  const name = { memory: '記憶', work: '作品', asset: '素材' }[kind];
  return name + (/^\d+$/u.test(revision) ? ' · 版本 ' + revision : ' · 引用版本');
}
export function displayDetail(text: string) {
  return text.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/giu, '（識別碼已隱藏）');
}
