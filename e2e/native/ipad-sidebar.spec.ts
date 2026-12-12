import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

interface Element {
  type: string;
  AXLabel?: string;
  frame: { x: number; y: number; width: number; height: number };
  children?: Element[];
}

function flatten(node: Element): Element[] {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

// The native runner only observes the foreground app on a dedicated test simulator.
test('iPad 直向分欄保留四個入口並讓正文佔據較寬的一側', () => {
  const udid = process.env['QC_IPAD_UDID'];
  if (!udid || !/^[0-9A-F-]{36}$/iu.test(udid))
    throw new Error('Specify the isolated test iPad with QC_IPAD_UDID');
  const raw = execFileSync(process.env['QC_AXE'] || 'axe', ['describe-ui', '--udid', udid], {
    encoding: 'utf8',
  });
  const tree = JSON.parse(raw) as Element[] | Element;
  const elements = (Array.isArray(tree) ? tree : [tree]).flatMap(flatten);
  const window = elements.find((el) => el.type === 'Application')?.frame;
  if (!window || window.width < 768 || window.width >= window.height)
    throw new Error('Open the test app on a portrait iPad');
  const labels = ['作品', '首頁', 'Bot', '工具'];
  const tabs = elements
    .filter((el) => labels.includes(el.AXLabel ?? '') && el.frame.x < 100 && el.frame.height >= 44)
    .sort((a, b) => a.frame.y - b.frame.y);
  expect(tabs.map((el) => el.AXLabel)).toEqual(labels);
  const first = tabs[0];
  if (!first) throw new Error('Missing navigation');
  const sidebar = elements.find(
    ({ frame: f, type }) =>
      type === 'Group' && f.x > 0 && f.x < first.frame.x && f.height > window.height * 0.8,
  )?.frame;
  if (!sidebar) throw new Error('Missing floating sidebar');
  expect(sidebar.width).toBeCloseTo(248, 0);
  expect(window.width - sidebar.x - sidebar.width).toBeGreaterThan(window.width * 0.6);
  for (const tab of tabs)
    expect(tab.frame.x + tab.frame.width).toBeLessThanOrEqual(sidebar.x + sidebar.width);
});
