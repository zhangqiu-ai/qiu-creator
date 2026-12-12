import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assistantIntent, nearEnd } from '../src/lib/assistant.ts';
import { versionLabel } from '../src/lib/diagnostics.ts';
import { displayBody, imageMarkdown, renameBodyHeading } from '../src/lib/markdown.ts';
import {
  loadRecentWorkId,
  resetMemoryStorageForTesting,
  saveRecentWorkId,
  saveStoredConnection,
} from '../src/lib/storage.ts';

void describe('Mobile assistant entry points', () => {
  void it('requires an explicit draft choice and keeps greetings and counts read only', () => {
    for (const bound of [true, false]) {
      for (const text of [
        '我目前有几篇文章？',
        '我有幾篇長文',
        'How many articles do I have?',
        '文章總數',
      ])
        assert.equal(assistantIntent(text, bound, false), 'library');
      for (const text of ['你好！', 'Hi', 'Hello!'])
        assert.equal(assistantIntent(text, bound, false), 'greeting');
    }
    assert.equal(assistantIntent('幫我寫一篇有關旅行的文章', false, false), 'clarify');
    assert.equal(assistantIntent('旅行', false, true), 'draft');
    assert.equal(assistantIntent('改寫這個段落', true, false), 'edit');
    assert.equal(assistantIntent('這篇有幾個字？', true, false), 'edit');
  });
  void it('keeps the last work through route changes but forgets it after re-pairing', async () => {
    resetMemoryStorageForTesting();
    await saveStoredConnection({ token: 'fixture-a', lanUrl: 'http://127.0.0.1:17921' });
    await saveRecentWorkId('first-work');
    await saveStoredConnection({ token: 'fixture-a', connectionMode: 'remote' });
    assert.equal(await loadRecentWorkId(), 'first-work');
    await saveStoredConnection({ token: 'fixture-b' });
    assert.equal(await loadRecentWorkId(), null);
    resetMemoryStorageForTesting();
  });
  void it('does not interrupt someone reading earlier messages', () => {
    assert.equal(nearEnd(900, 400, 452), true);
    assert.equal(nearEnd(900, 400, 451), false);
    assert.equal(nearEnd(360, 400, 0), true);
  });
  void it('only collapses matching leading H1 for the visual view', () => {
    assert.equal(displayBody('\r\n# A ###\r\nText', 'A'), 'Text');
    for (const input of ['# Another', '## A', 'Text\n# A', '    # A', '# **A**', 'A\n==='])
      assert.equal(displayBody(input, 'A'), input);
  });
  void it('renames only a matching heading, preserving blank lines, ATX markers and CRLF', () => {
    assert.equal(
      renameBodyHeading('\r\n  # Old ###\r\nBody', 'Old', 'New'),
      '\r\n  # New ###\r\nBody',
    );
    for (const input of ['# Other', '## Old', '# **Old**', 'Body\n# Old'])
      assert.equal(renameBodyHeading(input, 'Old', 'New'), input);
    for (const value of ['', 'New\nBody', 'New ###'])
      assert.equal(renameBodyHeading('# Old', 'Old', value), '# Old');
  });
  void it('appends one image and escapes Markdown punctuation in a file name', () => {
    assert.equal(
      imageMarkdown('Body\n', 'a[b]\nc.jpg', 'media/1.jpg'),
      'Body\n\n![a\\[b\\] c](media/1.jpg)\n',
    );
    assert.equal(imageMarkdown('', 'a.png', 'a.png'), '![a](a.png)\n');
  });
  void it('labels unavailable native build explicitly', () => {
    assert.equal(versionLabel('0.2.0', '11', '?'), 'v0.2.0 (11)');
    assert.equal(versionLabel('0.2.0', null, '?'), 'v0.2.0 (?)');
  });
});
