import type { BotChange, BotWork } from '@qiu-creator/contracts';
import { describe, expect, it } from 'vitest';
import { editCard } from '../src/bot/agent/cards.js';

/** QC-285: what the card of a change shows of the text. */

const diff = (before: string[], after: string[]): string[] =>
  editCard({} as BotWork, {} as BotChange, {
    before: before.join('\n\n'),
    after: after.join('\n\n'),
  }).diff.map((d) => `${{ same: ' ', removed: '-', added: '+' }[d.op]}${d.text}`);

describe('the card of a change', () => {
  it('never shows a line that was replaced as one that stayed', () => {
    expect(diff(['街口', '米店', '布店', '茶店'], ['街口', '米鋪', '布鋪', '茶鋪'])).toEqual([
      ...[' 街口', '-米店', '+米鋪', '-布店', '+布鋪', '-茶店', '+茶鋪'],
    ]);
  });
  it('shows the line before each change, when it stayed', () => {
    expect(diff(['街口', '米店', '橋頭', '茶店'], ['街口', '米鋪', '橋頭', '茶鋪'])).toEqual([
      ...[' 街口', '-米店', '+米鋪', ' 橋頭', '-茶店', '+茶鋪'],
    ]);
    // The same words twice: the second one did stay.
    expect(diff(['米店', '米鋪', '茶店'], ['米鋪', '米鋪', '茶鋪']).at(-3)).toBe(' 米鋪');
  });
});
