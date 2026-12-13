import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  padDestination,
  padSections,
  searchTools,
  toolCards,
  toolLabels,
  type ToolTarget,
} from '../src/lib/creatorTools.ts';

void describe('Creator tools', () => {
  void it('renders only genuine creative tool cards without duplicating bottom tabs or header buttons', () => {
    assert.deepEqual(toolCards, ['assets', 'new-work', 'add-asset']);
    const redundantTargets: readonly ToolTarget[] = [
      'settings',
      'connection',
      'works',
      'home',
      'bot',
    ];
    for (const redundant of redundantTargets) {
      assert.equal(
        (toolCards as readonly string[]).includes(redundant),
        false,
        `toolCards must not repeat ${redundant}`,
      );
    }

    const screenPath = path.resolve(import.meta.dirname, '..', 'src', 'screens', 'ToolsScreen.tsx');
    const source = fs.readFileSync(screenPath, 'utf8');
    assert.equal(source.includes('toolCards'), true);
    assert.equal(source.includes('TextInput'), false, 'ToolsScreen must not render a search bar');
    assert.equal(source.includes('searchTools'), false);
    assert.equal(
      /\p{Script=Han}/u.test(source),
      false,
      'ToolsScreen must not contain hardcoded Chinese strings',
    );
    assert.equal(source.includes('v2.bgSurface'), true);
    assert.equal(source.includes('v2.borderSubtle'), true);
    assert.equal(source.includes("borderCurve: 'continuous'"), true);
    assert.equal(source.includes("open('connection')"), true);
    assert.equal(source.includes("open('settings')"), true);
  });

  void it('lists Tools-page actions in a stable order without bottom-tab duplicates or blank submission', () => {
    const { results, submit } = searchTools(' \t ');
    assert.deepEqual(results, ['assets', 'new-work', 'add-asset', 'connection', 'settings']);
    assert.equal(submit, undefined);
  });

  void it('opens every exact searchable name in all three languages', () => {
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
    assert.equal(searchTools('draft').submit, 'new-work');
    assert.equal(searchTools('作品').submit, 'new-work');
  });

  void it('never guesses which tool to launch for ambiguous or missing results', () => {
    assert.deepEqual(searchTools('素材'), { results: ['assets', 'add-asset'], submit: undefined });
    assert.deepEqual(searchTools('not-a-tool'), { results: [], submit: undefined });
  });
});

void describe('iPad tool destinations', () => {
  void it('keeps four primary entries and opens each destination on the right', () => {
    assert.deepEqual(padSections, ['home', 'bot', 'works', 'tools']);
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
