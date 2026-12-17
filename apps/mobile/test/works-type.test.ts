import type { ListWorksQuery, ListWorksResponse } from '@qiu-creator/contracts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestArticles, subscribeArticles } from '../src/lib/articleFilter.ts';
import { createWorksFeed } from '../src/lib/worksFeed.ts';
import {
  FILTER_TYPES,
  rememberType,
  rememberedType,
  resetRememberedType,
  toggleType,
  typeSegmentTap,
} from '../src/lib/worksType.ts';

const empty: ListWorksResponse = { items: [], next_cursor: null, limit: 60, offset: 0, total: 0 };

void test('the type segment selects from All and opens the menu once chosen', () => {
  assert.equal(typeSegmentTap(null), 'select');
  for (const type of FILTER_TYPES) assert.equal(typeSegmentTap(type), 'menu');
});

void test('the menu offers article, image and video; mixed stays under All', () => {
  assert.deepEqual([...FILTER_TYPES], ['article', 'image', 'video']);
});

void test('All returns to the article type until another one is picked', () => {
  resetRememberedType();
  assert.equal(rememberedType(), 'article');
  rememberType('video');
  assert.equal(rememberedType(), 'video');
  resetRememberedType();
});

void test('the search menu clears the type that is already on', () => {
  assert.equal(toggleType(null, 'image'), 'image');
  assert.equal(toggleType('image', 'image'), null);
  assert.equal(toggleType('article', 'video'), 'video');
});

void test('the chosen type goes to the server with project, status, query and order', async () => {
  const calls: ListWorksQuery[] = [];
  for (const type of FILTER_TYPES) {
    const feed = createWorksFeed(
      (query) => {
        calls.push(query);
        return Promise.resolve(empty);
      },
      () => Promise.resolve({ items: [] }),
      { type, project_id: 'p1', status: 'ready', q: 'mint' },
      'created_at',
    );
    await feed.refresh();
  }
  assert.deepEqual(
    calls.map((c) => [c.type, c.project_id, c.status, c.q]),
    FILTER_TYPES.map((type) => [type, 'p1', 'ready', 'mint']),
  );
});

void test('no type filter leaves the type out of the request', async () => {
  const calls: ListWorksQuery[] = [];
  const feed = createWorksFeed(
    (query) => {
      calls.push(query);
      return Promise.resolve(empty);
    },
    () => Promise.resolve({ items: [] }),
    { type: undefined },
    'updated_at',
  );
  await feed.refresh();
  assert.equal(calls[0]?.type, undefined);
});

void test('a jump into articles still arrives while a type is remembered', () => {
  rememberType('image');
  const received: (string | null)[] = [];
  const stop = subscribeArticles((request) => received.push(request.projectId));
  requestArticles('p9');
  stop();
  assert.deepEqual(received, ['p9']);
  resetRememberedType();
});
