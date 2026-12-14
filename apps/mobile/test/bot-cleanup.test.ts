import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  burnParticleCircles,
  burnReach,
  CLEANUP_TIME_SCALE,
  cleanupTimeline,
  jumpArc,
  landingSpot,
  makeBurnParticles,
  makeScraps,
  scrapPose,
  SCRAP_LIFE,
  seeded,
} from '../src/lib/botCleanupMotion.ts';
import { cleanupKey, createCleanupQueue, createCleanupStore } from '../src/lib/botCleanupStore.ts';

const close = (actual: number, expected: number, epsilon = 1e-6) => {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≉ ${expected}`);
};

void describe('cleanup timelines', () => {
  void it('runs at full speed and keeps each show between 1.2 and 2 seconds', () => {
    assert.equal(CLEANUP_TIME_SCALE, 1);
    for (const kind of ['blow', 'burn'] as const) {
      const line = cleanupTimeline(kind);
      assert.ok(line.total >= 1200 && line.total <= 2000, `${kind} ${line.total}`);
      const order = [
        line.jumpOut[0],
        line.jumpOut[1],
        line.land[1],
        line.windUp[1],
        line.act[1],
        line.flourish[1],
        line.jumpBack[1],
      ];
      assert.deepEqual(
        order,
        [...order].sort((a, b) => a - b),
      );
      assert.ok(line.reflowAt > line.act[0] && line.reflowAt < line.flourish[0]);
      assert.ok(line.jumpBack[1] <= line.total);
    }
  });
});

void describe('jumpArc', () => {
  const from = { x: 180, y: 60 };
  const to = { x: 40, y: 520 };

  void it('starts and ends where asked', () => {
    const start = jumpArc(from, to, 0, 70);
    const end = jumpArc(from, to, 1, 70);
    close(start.x, from.x);
    close(start.y, from.y);
    close(end.x, to.x);
    close(end.y, to.y);
  });

  void it('peaks exactly `apex` above the higher end', () => {
    let top = Infinity;
    for (let i = 0; i <= 1000; i++) top = Math.min(top, jumpArc(from, to, i / 1000, 70).y);
    close(top, from.y - 70, 0.05);
    let upTop = Infinity;
    for (let i = 0; i <= 1000; i++) upTop = Math.min(upTop, jumpArc(to, from, i / 1000, 70).y);
    close(upTop, from.y - 70, 0.05);
  });
});

void describe('landingSpot', () => {
  const bounds = { x: 0, y: 100, w: 390, h: 600 };

  void it('lands beside an author message on its open left side', () => {
    const target = { x: 200, y: 400, w: 170, h: 44 };
    const spot = landingSpot(target, 'left', 56, bounds, []);
    assert.equal(spot.x, 200 - 10 - 56);
    assert.equal(spot.y, 400 + 22 - 28);
  });

  void it('perches on the near top corner when the side has no room', () => {
    const target = { x: 30, y: 400, w: 330, h: 44 };
    const spot = landingSpot(target, 'left', 56, bounds, []);
    assert.equal(spot.x, 34);
    close(spot.y, 400 - 56 * 0.82);
  });

  void it('steps clear of other messages and stays in the visible list', () => {
    const target = { x: 16, y: 400, w: 200, h: 44 };
    const other = { x: 220, y: 380, w: 150, h: 60 };
    const spot = landingSpot(target, 'right', 56, bounds, [other]);
    const overlaps =
      spot.x < other.x + other.w &&
      spot.x + 56 > other.x &&
      spot.y < other.y + other.h &&
      spot.y + 56 > other.y;
    assert.equal(overlaps, false);
    assert.ok(Math.abs(spot.y - (400 + 22 - 28)) <= 64);
    const low = landingSpot({ x: 200, y: 690, w: 170, h: 44 }, 'left', 56, bounds, []);
    assert.ok(low.y + 56 <= bounds.y + bounds.h - 4);
  });
});

void describe('paper scraps', () => {
  void it('is deterministic for a seed', () => {
    assert.deepEqual(makeScraps(200, 44, 'left', 7), makeScraps(200, 44, 'left', 7));
    const a = seeded(1);
    const b = seeded(1);
    assert.equal(a(), b());
  });

  void it('tiles the whole message with shared torn edges', () => {
    const width = 200;
    const height = 44;
    const scraps = makeScraps(width, height, 'left', 3);
    const cols = Math.round(width / 18);
    const rows = Math.max(2, Math.round(height / 15));
    assert.equal(scraps.length, cols * rows);
    let area = 0;
    for (const scrap of scraps) {
      const q = scrap.quad;
      area +=
        Math.abs(
          q[0] * q[3] -
            q[2] * q[1] +
            (q[2] * q[5] - q[4] * q[3]) +
            (q[4] * q[7] - q[6] * q[5]) +
            (q[6] * q[1] - q[0] * q[7]),
        ) / 2;
    }
    close(area, width * height, 1e-6);
    const first = scraps[0];
    const right = scraps[1];
    assert.ok(first !== undefined && right !== undefined);
    assert.deepEqual(
      [first.quad[2], first.quad[3], first.quad[4], first.quad[5]],
      [right.quad[0], right.quad[1], right.quad[6], right.quad[7]],
    );
  });

  void it('blows away from the Bot, nearest scraps first, and fades out', () => {
    const scraps = makeScraps(200, 44, 'left', 3);
    for (const scrap of scraps) assert.ok(scrap.vx > 0);
    const leftmost = scraps[0];
    const rightmost = scraps[Math.round(200 / 18) - 1];
    assert.ok(leftmost !== undefined && rightmost !== undefined);
    // The Bot stands left of an author message, so the gust reaches the left scraps first.
    assert.ok(leftmost.delay < rightmost.delay);
    for (const scrap of makeScraps(200, 44, 'right', 3)) assert.ok(scrap.vx < 0);

    const scrap = scraps[0];
    assert.ok(scrap !== undefined);
    assert.equal(scrapPose(scrap, -100, 1, 1).alpha, 0);
    const held = scrapPose(scrap, scrap.delay - 1, 1, 1);
    assert.equal(held.alpha, 1);
    assert.equal(held.angle, 0);
    const flying = scrapPose(scrap, scrap.delay + 200, 0, 1);
    assert.ok(flying.dx > 20);
    assert.equal(scrapPose(scrap, scrap.delay + SCRAP_LIFE, 0, 1).alpha, 0);
  });
});

void describe('burn particles', () => {
  const origin = { x: 240, y: 22 };

  void it('measures reach from where the flame hits', () => {
    assert.equal(burnReach(origin.x, origin.y, origin, 240, 44), 0);
    close(burnReach(0, 44, origin, 240, 44), 1, 1e-9);
  });

  void it('only shows particles once the burn front reaches them, and lets them die out', () => {
    const embers = makeBurnParticles(240, 44, origin, 40, 11, 'ember');
    assert.equal(embers.length, 40);
    const count = (t: number) => burnParticleCircles(embers, t, 720, 1320, 0, 1).length;
    assert.equal(count(700), 0);
    assert.ok(count(1000) > 0);
    assert.ok(count(1300) >= count(900));
    assert.equal(count(1320 + 2000), 0);
    const sorted = [...embers].sort((a, b) => a.at - b.at);
    const nearest = sorted[0];
    const farthest = sorted[sorted.length - 1];
    assert.ok(nearest !== undefined && farthest !== undefined);
    assert.ok(Math.abs(nearest.x - origin.x) <= Math.abs(farthest.x - origin.x) + 1e-9);
  });

  void it('splits particles by life so the overlay can fade them in bands', () => {
    const smoke = makeBurnParticles(240, 44, origin, 30, 5, 'smoke');
    const t = 1200;
    const all = burnParticleCircles(smoke, t, 720, 1320, 0, 1).length;
    const young = burnParticleCircles(smoke, t, 720, 1320, 0, 0.5).length;
    const old = burnParticleCircles(smoke, t, 720, 1320, 0.5, 1).length;
    assert.equal(young + old, all);
  });
});

void describe('cleanup store', () => {
  void it('keys by task and part and notifies only on change', () => {
    const store = createCleanupStore();
    const key = cleanupKey('task-1', 'reply');
    assert.equal(key, 'task-1:reply');
    let calls = 0;
    const stop = store.subscribe(() => {
      calls += 1;
    });
    store.set(key, 'hidden');
    store.set(key, 'hidden');
    store.set(key, 'collapsing');
    assert.equal(store.get(key), 'collapsing');
    assert.equal(store.get(cleanupKey('task-1', 'text')), undefined);
    stop();
    store.set(key, 'removed');
    assert.equal(calls, 2);
  });
});

void describe('cleanup queue', () => {
  void it('plays one job at a time, in order, and lets the player merge waiting jobs', async () => {
    const played: string[] = [];
    const releases: (() => void)[] = [];
    const queue = createCleanupQueue<string>(
      (job) =>
        new Promise<void>((resolve) => {
          played.push(job);
          releases.push(resolve);
        }),
    );
    queue.push('a');
    queue.push('b');
    queue.push('c');
    queue.push('d');
    assert.deepEqual(played, ['a']);
    assert.equal(queue.size, 4);
    assert.equal(queue.hasNext(), true);
    assert.equal(queue.take(), 'b');
    assert.equal(queue.size, 3);

    releases.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(played, ['a', 'c']);
    releases.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(played, ['a', 'c', 'd']);
    assert.equal(queue.hasNext(), false);
    releases.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(queue.size, 0);
    queue.push('e');
    assert.deepEqual(played, ['a', 'c', 'd', 'e']);
  });
});
