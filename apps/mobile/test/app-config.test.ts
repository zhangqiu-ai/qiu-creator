import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ExpoConfig } from 'expo/config';
import { BUILD_NUMBER_ENV, resolveExpoConfig } from '../app.config.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const base: ExpoConfig = {
  name: 'x',
  slug: 'x',
  ios: { bundleIdentifier: 'a.b', buildNumber: '3' },
};

await describe('app.config build number override', async () => {
  await it('keeps app.json values when the env var is unset or empty', () => {
    assert.equal(resolveExpoConfig(base, {}).ios?.buildNumber, '3');
    assert.equal(resolveExpoConfig(base, { [BUILD_NUMBER_ENV]: '' }).ios?.buildNumber, '3');
  });
  await it('overrides ios.buildNumber and keeps other ios fields', () => {
    const out = resolveExpoConfig(base, { [BUILD_NUMBER_ENV]: '23' });
    assert.equal(out.ios?.buildNumber, '23');
    assert.equal(out.ios.bundleIdentifier, 'a.b');
    assert.equal(base.ios?.buildNumber, '3');
  });
  await it('rejects anything that is not a positive integer', () => {
    for (const bad of ['0', '-1', '1.5', 'abc', '23 ', '007', '1234567890']) {
      assert.throws(() => resolveExpoConfig(base, { [BUILD_NUMBER_ENV]: bad }), /positive integer/);
    }
  });
});

await describe('TestFlight workflow wiring', async () => {
  const wf = JSON.parse(readFileSync(resolve(ROOT, 'apps/mobile/.asc/workflow.json'), 'utf8')) as {
    workflows: { testflight_internal: { steps: { name: string; run: string }[] } };
  };
  const steps = wf.workflows.testflight_internal.steps;
  const idx = (n: string): number => steps.findIndex((s) => s.name === n);
  const run = (n: string): string => steps[idx(n)]?.run ?? '';

  await it('passes the resolved build number and UTF-8 locale to prebuild', () => {
    assert.match(
      run('prebuild'),
      /QC_IOS_BUILD_NUMBER="\$\{steps\.resolve_next_build\.NEXT_BUILD\}"/,
    );
    assert.match(run('prebuild'), /LANG=en_US\.UTF-8/);
    assert.match(run('prebuild'), /LC_ALL=en_US\.UTF-8/);
  });
  await it('checks the archive build number between archive and export', () => {
    assert.ok(idx('verify_archive') > idx('archive'));
    assert.ok(idx('verify_archive') < idx('export'));
    assert.match(run('verify_archive'), /CFBundleVersion/);
    assert.match(run('verify_archive'), /exit 1/);
  });
});
