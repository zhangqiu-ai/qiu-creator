import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeRequest } from '../src/lib/homeChat.ts';
import { assistantIntent } from '../src/lib/assistant.ts';

void test('home chat isolates model context from Bot tasks and does not request a work write', () => {
  const turns = Array.from({ length: 9 }, (_, i) => ({
    query: 'Q' + String(i),
    reply: 'A' + String(i),
    private: 'should-not-send',
  }));
  const model = { provider: 'anthropic', model: 'test' } as const;
  const request = homeRequest('再短一點', turns, model, 'zh-Hant', 'key-A');
  assert.equal(request.input.action, 'conversation');
  assert.equal(request.input.work_id, undefined);
  assert.equal(request.input.source_revision, undefined);
  assert.equal(
    request.input.input.prompt,
    JSON.stringify({
      history: turns.slice(3).map(({ query, reply }) => ({ query, reply })),
      current: '再短一點',
    }),
  );
  assert.match(request.input.input.system ?? '', /zh-Hant/u);
  assert.equal(request.key, 'key-A');
  assert.equal(assistantIntent('幫我寫一篇', false, false), 'chat');
  assert.equal(assistantIntent('幫我寫一篇', false, true), 'draft');
  assert.equal(assistantIntent('有幾篇文章', false, false), 'library');
});
