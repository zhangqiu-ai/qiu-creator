import { mt, type LabelKey } from '../i18n/memory.ts';
const sources = new Map<string, LabelKey>([
  ['bot', 'botChat'],
  ['home', 'homeChat'],
  ['conversation', 'workChat'],
  ['manual', 'manual'],
  ['tool_result', 'toolResult'],
  ['result', 'result'],
  ['user_statement', 'statement'],
  ['human_correction', 'correction'],
  ['quoted_material', 'quote'],
  ['generated_draft', 'draft'],
]);
const topics = new Map<string, LabelKey>([
  ['preference', 'preference'],
  ['constraint', 'constraint'],
  ['decision', 'decision'],
  ['experience', 'experience'],
  ['fact', 'fact'],
  ['goal', 'goal'],
  ['inference', 'inference'],
  ['profile', 'profile'],
]);
export function sourceName(type: string) {
  return mt(sources.get(type) ?? 'source');
}
export function topicName(topic: string) {
  return mt(topics.get(topic) ?? 'summary');
}
export function citationLabel(kind: 'work' | 'asset' | 'memory', revision: string) {
  const name = mt(kind);
  return (
    name +
    ' · ' +
    (/^\d+$/u.test(revision) ? mt('version', { version: revision }) : mt('citedVersion'))
  );
}
export function displayDetail(text: string) {
  return text.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/giu, mt('hiddenId'));
}
