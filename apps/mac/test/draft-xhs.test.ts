// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftDriver } from '../src/main/draft-driver.js';
import type { DraftMaterial } from '../src/main/draft-material.js';
import { saveXhs } from '../src/main/draft-xhs.js';

const material: DraftMaterial = {
  title: '窗邊的花',
  body: '第一行🌸\n第二行 #春天',
  images: ['one.png', 'two.png'],
  cover: 'one.png',
  tags: ['春天', '#散步', '散步'],
  video: null,
  blocks: [],
  summary: '',
  verify: () => Promise.resolve(),
  dispose: () => Promise.resolve(),
};

function page(
  opts: {
    beforeSave?: (root: ShadowRoot) => void;
    receipt?: string;
    preload?: string;
    guide?: string;
    afterGuide?: () => void;
    afterPoll?: () => void;
  } = {},
) {
  document.body.innerHTML = '<div class="creator-tab"><span class="title">上传图文</span></div>';
  const tab = document.querySelector('.title');
  if (!(tab instanceof HTMLElement)) throw Error();
  tab.getBoundingClientRect = () => new DOMRect(10, 10, 64, 20);
  document.elementFromPoint = () => tab;
  tab.onclick = () => {
    document.body.innerHTML = '<input type="file" accept=".jpg" multiple>';
  };
  const save = vi.fn();
  const publish = vi.fn();
  const files = vi.fn((_selector: string, paths: string[]) => {
    document.body.innerHTML =
      '<div>图片编辑 2/18</div><input placeholder="填写标题会有更多赞哦"><div class="tiptap ProseMirror" contenteditable="true"></div>';
    const editor = document.querySelector('.tiptap');
    if (!editor) throw Error();
    editor.textContent = opts.preload ?? '';
    for (const path of paths) {
      const img = document.createElement('img');
      img.className = 'preview';
      img.src = 'blob:' + path;
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: 640 },
        naturalHeight: { value: 480 },
      });
      document.body.append(img);
    }
    const host = document.createElement('xhs-publish-btn');
    document.body.append(host);
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<button>暂存离开</button><button>发布</button>';
    shadow.querySelector('button:first-child')?.addEventListener('click', () => {
      save();
      document.body.innerHTML =
        opts.receipt ??
        '<section><h2>草稿箱</h2><article><h3>窗邊的花</h3>\n<span>2 张图片</span></article></section>';
    });
    shadow.querySelector('button:last-child')?.addEventListener('click', publish);
    return Promise.resolve();
  });
  const inserts: string[] = [];
  let shadow: ShadowRoot;
  // Run only callbacks supplied by the adapter. No dynamic code evaluation.
  const callbacks = new Map<string, (this: ShadowRoot, value: unknown) => unknown>();
  const d: DraftDriver = {
    progress: () => {},
    hover: () => Promise.reject(Error('unexpected')),
    files,
    run<T, A>(fn: (arg: A) => T, arg?: A) {
      callbacks.set(fn.toString(), fn as (value: unknown) => unknown);
      return Promise.resolve(fn(arg as A));
    },
    wait: async (fn) => {
      if (await fn()) return true;
      opts.afterPoll?.();
      return fn();
    },
    insert(selector, text) {
      const target = document.querySelector(selector);
      if (!target) throw Error('missing');
      if (target instanceof HTMLInputElement) {
        target.value = text;
        if (opts.guide) {
          document.body.insertAdjacentHTML('beforeend', opts.guide);
          const guide = document.querySelector('[role=dialog]');
          guide?.addEventListener('click', () => {
            guide.remove();
            opts.afterGuide?.();
          });
        }
      } else target.textContent = text;
      inserts.push(text);
      return Promise.resolve();
    },
    beforeSave() {
      opts.beforeSave?.(shadow);
      return Promise.resolve();
    },
    cdp<T>(method: string, params: Record<string, unknown>) {
      const results: Record<string, unknown> = {
        'Page.getFrameTree': { frameTree: { frame: { id: 'main' } } },
        'Page.createIsolatedWorld': { executionContextId: 2 },
        'DOM.getDocument': { root: { nodeId: 1 } },
        'DOM.querySelectorAll': { nodeIds: [2] },
        'DOM.describeNode': {
          node: { shadowRoots: [{ backendNodeId: 3, shadowRootType: 'closed' }] },
        },
        'DOM.resolveNode': { object: { objectId: 'root' } },
        'Runtime.releaseObject': {},
      };
      if (method === 'Runtime.callFunctionOn') {
        const { arguments: args, functionDeclaration: name } = params as {
          arguments: { value: unknown }[];
          functionDeclaration: string;
        };
        const callback = callbacks.get(name);
        if (!callback || params.objectId !== 'root') throw Error('unexpected callback');
        return Promise.resolve({ result: { value: callback.call(shadow, args[0]?.value) } } as T);
      }
      if (!(method in results)) throw Error('unexpected CDP command');
      return Promise.resolve(results[method] as T);
    },
  };
  return { d, inserts, files, save, publish };
}

// jsdom has no layout. The Electron Playwright fixture exercises real visibility,
// hit testing, isolated contexts and a closed shadow root.
Object.defineProperties(HTMLElement.prototype, {
  checkVisibility: { value: () => true, configurable: true },
  innerText: {
    get(this: HTMLElement) {
      return this.textContent;
    },
    configurable: true,
  },
});
afterEach(() => {
  document.body.replaceChildren();
});

const guide = '<div role="dialog" class="image-editor-ai-guide"><button>我知道了</button></div>';
const notice = '<div role="status">保存成功</div>';
const item =
  '<div class="draft-item"><div class="draft-title-text">窗邊的花</div><div class="draft-time">保存于2026-12-18 15:35:56</div><div class="draft-cover"><img src="blob:cover"></div></div>';
const drawer =
  '<div class="draft-drawer"><div class="tab-item active"><span class="tab-item-text">图文笔记(1)</span></div>' +
  item +
  '</div>';

describe('XHS image draft', () => {
  it('dismisses the late guide once and matches the drawer even after the toast disappears', async () => {
    const afterGuide = vi.fn();
    const p = page({
      guide,
      afterGuide,
      receipt: notice,
      afterPoll() {
        if (!document.querySelector('[role=status]')) return;
        document.body.innerHTML = drawer;
        const image = document.querySelector('.draft-cover img');
        if (!image) throw Error('cover');
        Object.defineProperties(image, {
          complete: { value: true },
          naturalWidth: { value: 48 },
          naturalHeight: { value: 64 },
        });
      },
    });
    expect(await saveXhs(p.d, material)).toBe(true);
    expect(afterGuide).toHaveBeenCalledOnce();
    expect(p.inserts).toEqual([material.title, material.body + '\n#散步']);
    expect(p.save).toHaveBeenCalledOnce();
    expect(p.publish).not.toHaveBeenCalled();
  });
  it.each(['title', 'body', 'images'])(
    'rechecks %s after guide dismissal before inserting the body',
    async (field) => {
      const p = page({
        guide,
        afterGuide() {
          const input = document.querySelector('input'),
            body = document.querySelector('.tiptap'),
            image = document.querySelector('img');
          if (!input || !body || !image) throw Error('fixture');
          if (field === 'title') input.value = '改過';
          if (field === 'body') body.textContent = '保留';
          if (field === 'images') image.src = 'blob:other';
        },
      });
      await expect(saveXhs(p.d, material)).rejects.toThrow('verify');
      expect(p.inserts).toEqual([material.title]);
      expect(p.save).not.toHaveBeenCalled();
    },
  );
  it.each([
    guide.replace('image-editor-ai-guide', 'other'),
    guide.replace('</button>', '</button><button>我知道了</button>'),
  ])('refuses ambiguous guide %s', async (dialog) => {
    const afterGuide = vi.fn();
    const p = page({ guide: dialog, afterGuide });
    await expect(saveXhs(p.d, material)).rejects.toThrow('verify');
    expect(afterGuide).not.toHaveBeenCalled();
    expect(p.inserts).toEqual([material.title]);
  });
  it.each([
    drawer,
    notice + drawer.replace('图文笔记', '视频笔记'),
    notice + drawer.replace('窗邊的花', '別篇'),
    notice + drawer.replace(item, item + item),
    notice + drawer.replace('保存于2026-12-18 15:35:56', ''),
    notice + drawer.replace('保存于2026-12-18 15:35:56', '刚刚'),
    notice + drawer.replace('15:35:56', '25:61:65'),
    notice + drawer.replace('tab-item active', 'tab-item'),
    notice + drawer.replace('图文笔记(1)', '图文笔记(0)'),
    notice + drawer.replace('draft-cover', 'missing'),
    notice + drawer,
  ])('refuses incomplete or ambiguous drawer evidence %#', async (receipt) => {
    const p = page({
      receipt,
      afterPoll() {
        if (receipt === notice + drawer) return;
        for (const image of document.querySelectorAll('.draft-cover img'))
          Object.defineProperties(image, {
            complete: { value: true },
            naturalWidth: { value: 48 },
            naturalHeight: { value: 64 },
          });
      },
    });
    expect(await saveXhs(p.d, material)).toBe(false);
    expect(p.save).toHaveBeenCalledOnce();
    expect(p.publish).not.toHaveBeenCalled();
  });
  it('keeps image order and line breaks, deduplicates topics and only saves', async () => {
    const p = page();
    expect(await saveXhs(p.d, material)).toBe(true);
    expect(p.files).toHaveBeenCalledExactlyOnceWith(expect.any(String), ['one.png', 'two.png']);
    expect(p.inserts).toEqual([material.title, material.body + '\n#散步']);
    expect(p.save).toHaveBeenCalledOnce();
    expect(p.publish).not.toHaveBeenCalled();
  });
  it('does not change an existing editor', async () => {
    const p = page();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<input placeholder="填写标题会有更多赞哦" value="existing">',
    );
    await expect(saveXhs(p.d, material)).rejects.toThrow('existing');
    expect(p.files).not.toHaveBeenCalled();
  });
  it('stops if site content was restored during upload', async () => {
    const p = page({ preload: '先前的內容' });
    await expect(saveXhs(p.d, material)).rejects.toThrow('existing');
    expect(p.inserts).toEqual([]);
  });
  it.each([
    '<button>发布</button><button>暂存离开</button>',
    '<button>暂存离开</button><button>暂存离开</button><button>发布</button>',
    '<button aria-label="发布">暂存离开</button><button>发布</button>',
    '<button disabled>暂存离开</button><button>发布</button>',
    '<button type="submit">暂存离开</button><button>发布</button>',
    '<form><button>暂存离开</button><button>发布</button></form>',
    '<button>暂存离开并发布</button><button>发布</button>',
  ])('rejects unsafe controls %s', async (html) => {
    const onClick = vi.fn();
    const p = page({
      beforeSave(root) {
        root.innerHTML = html;
        root.addEventListener('click', onClick);
      },
    });
    await expect(saveXhs(p.d, material)).rejects.toThrow('verify');
    expect(onClick).not.toHaveBeenCalled();
  });
  it('does not lose an intentional blank line when reading back Tiptap paragraphs', async () => {
    const p = page({
      beforeSave() {
        const body = document.querySelector('.tiptap');
        if (!body) throw Error('body');
        body.innerHTML = '<p>第一行🌸</p><p><br></p><p>第二行 #春天</p><p>#散步</p>';
      },
    });
    await expect(saveXhs(p.d, material)).rejects.toThrow('verify');
    expect(p.save).not.toHaveBeenCalled();
    expect(p.publish).not.toHaveBeenCalled();
  });
  it('rechecks gallery order after the asynchronous version check', async () => {
    const p = page({
      beforeSave() {
        const image = document.querySelector('img');
        if (image) document.body.append(image);
      },
    });
    await expect(saveXhs(p.d, material)).rejects.toThrow('verify');
    expect(p.save).not.toHaveBeenCalled();
    expect(p.publish).not.toHaveBeenCalled();
  });
  it.each([
    '<p>暂存成功</p>',
    '<section><h2>草稿箱</h2><article><h3>窗邊的花</h3>\n<span>1 张图片</span></article></section>',
    '<section><h2>草稿箱</h2><article><h3>其他作品</h3>\n<span>2 张图片</span></article></section>',
  ])('requires a matching draft entry for %s', async (receipt) => {
    const p = page({ receipt });
    expect(await saveXhs(p.d, material)).toBe(false);
    expect(p.save).toHaveBeenCalledOnce();
    expect(p.publish).not.toHaveBeenCalled();
  });
});
