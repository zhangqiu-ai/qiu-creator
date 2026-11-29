// @vitest-environment jsdom
import { palettes } from '@qiu-creator/design-tokens';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WECHAT_THEME,
  WECHAT_BODY_LIMIT,
  WECHAT_THEME_IDS,
  WECHAT_THEMES,
  exportFileName,
  fullWidthPunctuation,
  highlightCode,
  imageName,
  renderWechatArticle,
  type WechatLabels,
  type WechatRenderOptions,
} from '../src/wechat/index.js';

/** QC-136: the 公眾號 converter and the platform's rules (PT-20261129-001). */

const labels: WechatLabels = {
  placeholder: (n, name) => `【圖 ${String(n)}】在這裡插入 ${name}`,
  placeholderNote: (n) => `在 App 的「待上傳圖片」按「複製圖 ${String(n)}」`,
  missing: (name) => `檔案遺失：${name}`,
  formula: (n) => `公式 ${String(n)}`,
  diagram: (n) => `圖表 ${String(n)}`,
  footnotes: '註釋',
};

const ARTICLE = `# 一人寫作的週末流程

写了两年公众号,我最大的体会是:**流程比灵感可靠**。这篇把我每个周末的写作步骤整理出来(大约 6 小时),其中真正动笔的时间不到一半。

## 选题:先从收藏夹里挑

周五晚上翻一遍收藏的文章和笔记,挑出一个让我有话想说的题目。

> 先写给一个具体的人看,再写给所有人看。

- 能用一句话说清楚
- 我有亲身经历或数据
  - 巢状一项
- [x] 已完成

1. 第一
2. 第二

### 工具

| 环节 | 工具 | 用时 |
| :- | - | -: |
| 选题 | 收藏夹 | 30 分钟 |

![周六早上的书桌](assets/desk-saturday.jpg "周六早上的书桌")

## 自动化:让字数自己算

命令是 \`python count.py\`,版本 1.5,时间 3:00,网址 https://example.com/a.b 。

\`\`\`python
def count(text):
    # 中文按字
    return len(text.split())
\`\`\`

\`\`\`mermaid
graph LR
  A --> B
\`\`\`

粉水比是 $W = m/R$。

$$
W = \\frac{m}{1-\\rho}
$$

有~~删除~~、*强调*与[链接](https://mp.weixin.qq.com/s/x)和注[^1]。

---

[^1]: 一条注释。
`;

function render(extra: Partial<WechatRenderOptions> = {}) {
  return renderWechatArticle(ARTICLE, {
    theme: 'sujian',
    mode: 'clipboard',
    labels,
    title: '一人寫作的週末流程',
    ...extra,
  });
}

function dom(html: string): Document {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
}

/** Every inline style declaration in the output. */
function styles(doc: Document): string[] {
  return [...doc.querySelectorAll('[style]')].map((el) => el.getAttribute('style') ?? '');
}

describe('公眾號 converter: the platform rules (QC-136)', () => {
  for (const theme of WECHAT_THEME_IDS) {
    for (const mode of ['clipboard', 'preview'] as const) {
      it(`${theme} · ${mode}: inline styles only, no div, class, id, position, float, grid, variables, fonts or gradients`, () => {
        const out = render({
          theme,
          mode,
          image: () => ({ url: 'http://127.0.0.1:7420/m/desk.jpg?sig=1', missing: false }),
          math: () => ({ src: 'data:image/svg+xml;base64,AAAA', width: 120, height: 40 }),
          diagram: () => ({ src: 'data:image/png;base64,AAAA', width: 300, height: 80 }),
        });
        const html = out.html;
        expect(html).not.toMatch(/<style|<div|<script|<link|<iframe/i);
        expect(html).not.toMatch(/\sclass=|\sid=/i);
        expect(html).not.toMatch(/position\s*:|float\s*:|display\s*:\s*(grid|flex)|grid-/i);
        expect(html).not.toMatch(/var\(--|@font-face|@import|url\(/i);
        expect(html).not.toMatch(/gradient/i);
        // Only the platform's tags.
        const tags = new Set(
          [...html.matchAll(/<([a-z0-9]+)/gi)].map((m) => (m[1] ?? '').toLowerCase()),
        );
        for (const tag of tags)
          expect([
            'section',
            'p',
            'span',
            'strong',
            'em',
            's',
            'sup',
            'br',
            'h2',
            'h3',
            'h4',
            'blockquote',
            'ul',
            'ol',
            'li',
            'table',
            'thead',
            'tbody',
            'tr',
            'th',
            'td',
            'img',
            'hr',
          ]).toContain(tag);
        // Fonts are system stacks: no web font names from the App.
        expect(html).not.toMatch(/Inter Variable/);
      });
    }
  }

  it('style attributes stay whole (font stacks use single quotes)', () => {
    for (const theme of WECHAT_THEME_IDS) {
      const doc = dom(render({ theme }).html);
      const root = doc.body.firstElementChild;
      expect(root?.getAttribute('style')).toMatch(/word-break:break-word$/);
      for (const style of styles(doc)) expect(style).not.toMatch(/^\s|;$/);
      const code = [...doc.querySelectorAll('section')].find((x) =>
        (x.getAttribute('style') ?? '').includes('Menlo'),
      );
      expect(code?.getAttribute('style')).toContain('white-space:pre-wrap');
    }
  });

  it('every piece of text is in its own <span leaf="">, which holds only text', () => {
    for (const theme of WECHAT_THEME_IDS) {
      const doc = dom(render({ theme }).html);
      const walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */);
      let n = 0;
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue;
        n += 1;
        const parent = node.parentElement;
        expect(parent?.tagName).toBe('SPAN');
        expect(parent?.getAttribute('leaf')).toBe('');
      }
      expect(n).toBeGreaterThan(20);
      for (const leaf of doc.querySelectorAll('span[leaf]')) {
        expect(leaf.children).toHaveLength(0);
        expect(leaf.getAttribute('style')).toBeNull();
      }
    }
  });

  it('colours are the design tokens’ own values', () => {
    const allowed = new Set(
      [...Object.values(palettes.light), ...Object.values(palettes.dark)].map((c) =>
        c.toLowerCase(),
      ),
    );
    for (const theme of WECHAT_THEME_IDS) {
      for (const style of styles(dom(render({ theme }).html))) {
        for (const m of style.matchAll(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi))
          expect(allowed, `${theme}: ${m[0]}`).toContain(m[0].toLowerCase());
      }
    }
  });

  it('images are at most the column width', () => {
    const out = render({
      mode: 'preview',
      image: () => ({ url: 'http://127.0.0.1/x.jpg', missing: false }),
    });
    const imgs = [...dom(out.html).querySelectorAll('img')];
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) expect(img.getAttribute('style')).toMatch(/max-width:100%/);
  });

  it('body text gets full-width punctuation; code, numbers and URLs keep theirs', () => {
    const out = render();
    const doc = dom(out.html);
    const body = [...doc.querySelectorAll('p span[leaf]')]
      .filter((el) => el.closest('[style*="Menlo"]') === null)
      .map((el) => el.textContent)
      .join('');
    expect(body).toContain('写了两年公众号，我最大的体会是：');
    expect(body).toContain('整理出来（大约 6 小时），');
    expect(body).toContain('版本 1.5，时间 3:00，网址 https://example.com/a.b');
    // In code nothing changes.
    expect(out.html).toContain('count</span>');
    expect(out.text).toContain('def count(text):');
    expect(out.text).toContain('python count.py');
  });

  it('a fenced block keeps its lines and indent, coloured by the theme', () => {
    const doc = dom(render().html);
    const box = [...doc.querySelectorAll('section')].find((s) =>
      (s.getAttribute('style') ?? '').includes('Menlo'),
    );
    expect(box).toBeDefined();
    expect(box?.querySelectorAll('br').length).toBe(2);
    expect(box?.textContent).toContain('\u00a0\u00a0\u00a0\u00a0# 中文按字');
    const colours = new Set(
      [...(box?.querySelectorAll('span[style]') ?? [])].map((s) => s.getAttribute('style')),
    );
    expect(colours.size).toBeGreaterThan(1);
    expect(box?.getAttribute('style')).toContain('white-space:pre-wrap');
  });

  it('the title heading is not repeated in the body; sections are numbered 01, 02', () => {
    const out = render();
    expect(out.text.startsWith('写了两年')).toBe(true);
    const h2 = [...dom(out.html).querySelectorAll('h2')].map((h) => h.textContent);
    expect(h2).toEqual(['01选题：先从收藏夹里挑', '02自动化：让字数自己算']);
    expect(dom(render({ theme: 'liubai' }).html).querySelector('h2')?.textContent).toBe(
      '· 01 ·选题：先从收藏夹里挑',
    );
  });
});

describe('公眾號 converter: pictures and the upload list (方案 A)', () => {
  it('in the clipboard each image, formula and diagram is a numbered placeholder, listed in reading order', () => {
    const out = render();
    expect(out.uploads.map((u) => [u.n, u.kind, u.label, u.fileName, u.inline])).toEqual([
      [1, 'image', 'desk-saturday.jpg', '01-desk-saturday.jpg', false],
      [2, 'diagram', '圖表 1', '02-diagram-1.png', false],
      [3, 'math', '公式 1', '03-formula-1.png', true],
      [4, 'math', '公式 2', '04-formula-2.png', false],
    ]);
    expect(out.html).toContain('【圖 1】在這裡插入 desk-saturday.jpg');
    expect(out.html).toContain('按「複製圖 1」');
    expect(out.html).toContain('【圖 3】在這裡插入 公式 1');
    expect(out.html).not.toContain('<img');
    expect(out.text).toContain('【圖 1】在這裡插入 desk-saturday.jpg');
    // The caption stays.
    expect(out.html).toContain('周六早上的书桌');
  });

  it('the preview shows the pictures the App gives', () => {
    const out = render({
      mode: 'preview',
      image: () => ({ url: 'http://127.0.0.1:7420/m/desk.jpg?sig=1', missing: false }),
      math: (_tex, display) => ({
        src: 'data:image/svg+xml;base64,AAAA',
        width: display ? 120 : 40,
        height: 20,
      }),
      diagram: () => ({ src: 'data:image/png;base64,BBBB', width: 300, height: 80 }),
    });
    const srcs = [...dom(out.html).querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs).toEqual([
      'http://127.0.0.1:7420/m/desk.jpg?sig=1',
      'data:image/png;base64,BBBB',
      'data:image/svg+xml;base64,AAAA',
      'data:image/svg+xml;base64,AAAA',
    ]);
    // Same list as the clipboard will have.
    expect(out.uploads).toHaveLength(4);
  });

  it('a missing file is marked in both, never resolved, and cannot be copied', () => {
    for (const mode of ['clipboard', 'preview'] as const) {
      const out = render({ mode, image: () => ({ url: null, missing: true }) });
      expect(out.uploads[0]?.missing).toBe(true);
      expect(out.html).toContain('檔案遺失：desk-saturday.jpg');
    }
  });

  it('方案 B puts the picture itself in the clipboard when the App gives one', () => {
    const out = render({
      embed: (u) => (u.kind === 'image' ? 'data:image/jpeg;base64,CCCC' : null),
    });
    expect(out.html).toContain('<img src="data:image/jpeg;base64,CCCC"');
    expect(out.html).not.toContain('【圖 1】');
    expect(out.html).toContain('【圖 2】');
  });

  it('unsafe image URLs are dropped', () => {
    const out = render({
      mode: 'preview',
      image: () => ({ url: 'javascript:alert(1)', missing: false }),
    });
    expect(out.html).not.toContain('javascript:');
  });

  it('names for 全部匯出 sort in reading order and are safe file names', () => {
    expect(exportFileName(3, 'a/b:c?.jpg')).toBe('03-a-b-c-.jpg');
    expect(exportFileName(12, '')).toBe('12-image');
    expect(imageName('../img/%E6%A1%8C.jpg?x=1')).toBe('桌.jpg');
  });
});

describe('公眾號 converter: states', () => {
  it('an empty body has nothing to paste', () => {
    for (const md of ['', '   \n\n', '# 只有標題\n']) {
      const out = renderWechatArticle(md, {
        theme: 'sujian',
        mode: 'clipboard',
        labels,
        title: '只有標題',
      });
      expect(out.empty).toBe(true);
      expect(out.html).toBe('');
    }
  });

  it('only pictures: onlyImages, so the App suggests 全部匯出', () => {
    const out = renderWechatArticle('![](a.jpg)\n\n![](b.png)\n', {
      theme: 'sujian',
      mode: 'clipboard',
      labels,
    });
    expect(out.onlyImages).toBe(true);
    expect(out.empty).toBe(false);
    expect(out.uploads.map((u) => u.fileName)).toEqual(['01-a.jpg', '02-b.png']);
  });

  it('counts body characters for the 20,000 limit, without placeholders; long bodies are not cut', () => {
    const long = `${'字'.repeat(WECHAT_BODY_LIMIT + 10)}\n`;
    const out = renderWechatArticle(long, { theme: 'sujian', mode: 'clipboard', labels });
    expect(out.chars).toBe(WECHAT_BODY_LIMIT + 10);
    expect(out.text).toHaveLength(WECHAT_BODY_LIMIT + 10);
    expect(render().chars).toBeLessThan(400);
  });

  it('the same input always gives the same output', () => {
    expect(render().html).toBe(render().html);
    expect(render({ theme: 'moxian' }).html).not.toBe(render().html);
  });

  it('text is escaped', () => {
    const out = renderWechatArticle('a \\<b\\> & "c"\n\n<script>x</script>\n', {
      theme: 'sujian',
      mode: 'clipboard',
      labels,
    });
    expect(out.html).toContain('a &lt;b&gt; &amp; "c"');
    expect(out.html).not.toContain('<script');
  });
});

describe('themes, punctuation and highlighting', () => {
  it('four themes, 素箋 the default, each a whole set with its own look', () => {
    expect(WECHAT_THEME_IDS).toEqual(['sujian', 'qingdan', 'liubai', 'moxian']);
    expect(DEFAULT_WECHAT_THEME).toBe('sujian');
    const h2 = new Set(WECHAT_THEME_IDS.map((id) => WECHAT_THEMES[id].style.h2));
    expect(h2.size).toBe(4);
    expect(WECHAT_THEMES.moxian.style.h2).toContain('Songti SC');
  });

  it('full-width marks only next to CJK', () => {
    expect(fullWidthPunctuation('你好,world')).toBe('你好，world');
    expect(fullWidthPunctuation('你好. 再见')).toBe('你好。再见');
    expect(fullWidthPunctuation('a, b. 1.5 3:00 e.g. (x)')).toBe('a, b. 1.5 3:00 e.g. (x)');
    expect(fullWidthPunctuation('真的?好!')).toBe('真的？好！');
    expect(fullWidthPunctuation(',后面', '前')).toBe('，后面');
  });

  it('highlighting: known languages in colours, unknown ones plain', () => {
    const c = WECHAT_THEMES.sujian.code;
    const runs = highlightCode('def f(x):\n  return 1', 'python', c);
    expect(runs.map((r) => r.text).join('')).toBe('def f(x):\n  return 1');
    expect(runs.some((r) => r.color === c.keyword)).toBe(true);
    expect(highlightCode('x y', 'no-such-lang', c)).toEqual([{ text: 'x y', color: c.text }]);
  });
});
