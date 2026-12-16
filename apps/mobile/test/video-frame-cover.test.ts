import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cropPlacement,
  failureReason,
  frameKey,
  FrameQueue,
  needsTapToLoad,
} from '../src/lib/videoFrameCover.ts';

void test('a crop shows exactly its rectangle of the frame', () => {
  const p = cropPlacement(
    { x: 0.25, y: 0.1, w: 0.5, h: 0.8 },
    { width: 100, height: 160 },
    { width: 1920, height: 1080 },
  );
  assert.equal(p.width, 200);
  assert.equal(p.height, 200);
  assert.equal(p.left, -50);
  assert.equal(p.top, -20);
});

void test('without a crop the frame covers the box, centred', () => {
  const p = cropPlacement(undefined, { width: 100, height: 100 }, { width: 200, height: 100 });
  assert.equal(p.height, 100);
  assert.equal(p.width, 200);
  assert.equal(p.left, -50);
});

void test('the key changes with the video version, second and size', () => {
  const a = frameKey('v1', '3', 12.5, 720);
  assert.notEqual(a, frameKey('v1', '4', 12.5, 720));
  assert.notEqual(a, frameKey('v1', '3', 12.6, 720));
  assert.notEqual(a, frameKey('v1', '3', 12.5, 360));
  assert.equal(a, frameKey('v1', '3', 12.5, 720));
});

void test('a remote connection waits for a tap; the LAN does not', () => {
  assert.equal(needsTapToLoad('remote'), true);
  assert.equal(needsTapToLoad('lan'), false);
  assert.equal(needsTapToLoad('local'), false);
});

void test('a failure always has a reason', () => {
  assert.equal(failureReason(new Error('x'), false), 'no_video');
  assert.equal(failureReason(new Error('Network connection lost'), true), 'offline');
  assert.equal(failureReason(new Error('decode'), true), 'unreadable');
  assert.equal(failureReason('weird', true), 'unreadable');
});

void test('frames are fetched one at a time and a cancelled one is skipped', async () => {
  const q = new FrameQueue();
  let running = 0;
  let peak = 0;
  const job = (n: number) => async () => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise<void>((r) => setTimeout(r, 5));
    running -= 1;
    return n;
  };
  const results = await Promise.all([
    q.run(job(1), () => false),
    q.run(job(2), () => false),
    q.run(job(3), () => true),
  ]);
  assert.deepEqual(results, [1, 2, null]);
  assert.equal(peak, 1);
});
