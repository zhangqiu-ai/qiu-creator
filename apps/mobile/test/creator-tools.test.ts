import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { padDestination, padSections, searchTools, toolLabels } from '../src/lib/creatorTools.ts';

void describe('Creator tools', () => {
  void it('lists all eight real destinations in a stable order without submitting a blank query', () => {
    const { results, submit } = searchTools(' \t ');
    assert.deepEqual(results, [
      'assets',
      'settings',
      'new-work',
      'add-asset',
      'connection',
      'works',
      'home',
      'bot',
    ]);
    assert.equal(submit, undefined);
  });

  void it('opens every exact name from the keyboard in all three languages', () => {
    for (const labels of Object.values(toolLabels)) {
      for (const target of searchTools('').results) {
        const { results, submit } = searchTools(labels[target]);
        assert.ok(results.includes(target));
        assert.equal(submit, target);
      }
    }
  });

  void it('matches aliases, full-width characters, repeated whitespace and mixed languages', () => {
    for (const query of ['WiFi', 'Ｍａｃ　連線', 'MAC連線', '  mac    配对  ', 'network Mac']) {
      assert.deepEqual(searchTools(query), { results: ['connection'], submit: 'connection' });
    }
    assert.equal(searchTools('上傳').submit, 'add-asset');
    assert.equal(searchTools('相册').submit, 'add-asset');
    assert.equal(searchTools('照片').submit, 'assets');
    assert.equal(searchTools('语言').submit, 'settings');
    assert.equal(searchTools('文章').submit, 'works');
    assert.equal(searchTools('draft').submit, 'new-work');
  });

  void it('never guesses which tool to launch for ambiguous or missing results', () => {
    assert.deepEqual(searchTools('素材'), { results: ['assets', 'add-asset'], submit: undefined });
    assert.deepEqual(searchTools('AI'), { results: ['home', 'bot'], submit: undefined });
    assert.deepEqual(searchTools('not-a-tool'), { results: [], submit: undefined });
    assert.deepEqual(searchTools('作品').results, ['new-work', 'works']);
    assert.equal(searchTools('作品').submit, 'works');
    assert.deepEqual(searchTools('work').results, ['new-work', 'works']);
    assert.equal(searchTools('work').submit, undefined);
  });
});

void describe('iPad tool destinations', () => {
  void it('keeps four primary entries and opens each destination on the right', () => {
    assert.deepEqual(padSections, ['works', 'home', 'bot', 'tools']);
    for (const page of [...padSections, 'settings', 'assets', 'connection'] as const) {
      assert.deepEqual(padDestination(page, true), { page });
      assert.deepEqual(padDestination(page, false), { page });
    }
  });

  void it('routes creation and import to the correct screen or to pairing when unconfigured', () => {
    assert.deepEqual(padDestination('new-work', true), { page: 'works', action: 'new-work' });
    assert.deepEqual(padDestination('add-asset', true), { page: 'assets', action: 'add-asset' });
    for (const action of ['new-work', 'add-asset'] as const) {
      assert.deepEqual(padDestination(action, false), { page: 'connection' });
    }
  });
});
