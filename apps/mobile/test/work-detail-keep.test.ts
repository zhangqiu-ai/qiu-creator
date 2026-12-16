import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * QC-274 「照舊保留」: the AI interface was added around these existing
 * features, so each must still be wired into the work screen. These are source
 * contracts (what can be checked without a device); anything visual is in the
 * delivery's manual list.
 */
const screen = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/screens/WorkDetailScreen.tsx'),
  'utf8',
);

const KEPT: readonly (readonly [string, string])[] = [
  ['AI assistant', '<AiCompanion'],
  ['version history', '<RevisionHistorySheet'],
  ['visual / source switch', "type EditorMode = 'visual' | 'source'"],
  ['word count and save state', 'saveStateKey'],
  ['work assets and insert asset', '<InsertAssetModal'],
  ['save the platform setup', "t('mobile.adaptSaveBtn'"],
  ['change or crop the cover', '<CoverPickerSheet'],
  ['cover change button', "t('mobile.adaptCoverChangeBtn')"],
  ['simulated preview', 'buildPreviewModel('],
  ['WeChat draft upload', '<WechatUploadStepper'],
  ['publish checklist with go-fix', '<PublishChecklistCard'],
  ['offline draft flush', 'flushOfflineDrafts'],
  ['markdown format toolbar', '<MarkdownToolbar'],
  ['platform switcher', '<AdaptPlatformRow'],
  ['publish check fixed in place', 'renderFixFor(item.id, item.level, item.placeholders)'],
  ['publish check go-fix kept', 'onJumpToAdapt={handleJumpToAdapt}'],
  ['create page AI note with undo', '<AiNoteLine'],
  ['create page doc sheet', '<AiDocSheet'],
  ['create page waits for the user before replacing typed text', '<AiPendingLine'],
  ['reload keeps what was typed', 'reloadPlan(localTextRef.current'],
  ['publish fix-all bar', 'renderAiBottom(true)'],
];

for (const [name, needle] of KEPT) {
  void test(`the work screen still has: ${name}`, () => {
    assert.ok(screen.includes(needle), `${needle} is gone from WorkDetailScreen.tsx`);
  });
}

void test('the AI logic lives outside the screen', () => {
  assert.ok(screen.includes('useAdaptAi('));
  assert.ok(!screen.includes('buildFieldRequest'), 'requests belong in lib/aiFill');
});
