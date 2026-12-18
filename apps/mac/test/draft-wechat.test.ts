// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftDriver } from '../src/main/draft-driver.js';
import type { DraftMaterial } from '../src/main/draft-material.js';
import { saveWechat } from '../src/main/draft-wechat.js';

function setup() {
  history.replaceState(null, '', '/cgi-bin/appmsg');
  document.body.innerHTML = `
    <div id="js_title_main"><div class="ProseMirror" contenteditable="true"></div></div>
    <textarea id="title" hidden></textarea><textarea id="js_description"></textarea>
    <div id="ueditor_0"><div class="ProseMirror" contenteditable="true">
      <span class="editor_content_placeholder" contenteditable="false">从这里开始写正文</span>
      <img class="ProseMirror-separator"><span class="ProseMirror-widget" contenteditable="false"></span>
    </div></div>
    <div id="js_editor_insertimage"><label>本地上传<input type="file"></label></div>
    <div id="js_submit"><button type="button"><span class="send_wording">保存为草稿</span></button></div>
    <div id="js_send"><button class="mass_send">发表</button></div>
    <button>预览</button>
    <div id="auto_save_container"><span class="save_wording"><span class="save_done"></span></span></div>`;
  const get = (selector: string) => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) throw Error('Missing fixture');
    return el;
  };
  const mirror = get('textarea#title') as HTMLTextAreaElement;
  const body = get('#ueditor_0 .ProseMirror');
  const save = get('#js_submit button');
  const status = get('.save_done');
  const clicks: Element[] = [];
  for (const button of document.querySelectorAll('button')) {
    button.onclick = () => {
      clicks.push(button);
      if (button === save) {
        history.replaceState(null, '', '?appmsgid=1201');
        status.textContent = '已保存';
      }
    };
  }
  const verify = vi.fn(() => Promise.resolve());
  const material: DraftMaterial = {
    title: '海邊的早晨',
    summary: '散步 🏝️',
    body: '日出\n\n潮水',
    blocks: [{ text: '日出\n\n潮水' }],
    tags: [],
    images: [],
    cover: null,
    video: null,
    verify,
    dispose: vi.fn(() => Promise.resolve()),
  };
  const driver = {
    run: (fn, arg) => Promise.resolve(fn(arg as never)),
    insert: vi.fn((selector: string, value: string) => {
      const el = get(selector);
      if (el instanceof HTMLTextAreaElement) el.value = value;
      else {
        el.textContent = value;
        if (el !== body) mirror.value = value;
      }
      return Promise.resolve();
    }),
    wait: (fn) => fn(),
    files: vi.fn(() => Promise.resolve()),
    hover: vi.fn(() => Promise.resolve()),
    beforeSave: verify,
    cdp: () => {
      throw Error('Unexpected CDP call');
    },
    progress: vi.fn(),
  } satisfies DraftDriver;
  return { driver, material, body, mirror, save, status, clicks, get };
}

describe('WeChat article draft', () => {
  beforeEach(() => {
    // jsdom has no layout, innerText or editing host detection.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    Object.defineProperties(HTMLElement.prototype, {
      innerText: {
        configurable: true,
        get(this: HTMLElement) {
          return this.textContent;
        },
      },
      isContentEditable: {
        configurable: true,
        get(this: HTMLElement) {
          return this.hasAttribute('contenteditable');
        },
      },
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('ignores only editor decorations, verifies fields and saves once', async () => {
    const { driver, material, save, clicks, body, mirror, get } = setup();
    await expect(saveWechat(driver, material)).resolves.toBe(true);
    expect(mirror.value).toBe(material.title);
    expect(body.textContent).toBe(material.body);
    expect((get('#js_description') as HTMLTextAreaElement).value).toBe(material.summary);
    expect(driver.beforeSave).toHaveBeenCalledOnce();
    expect(clicks).toEqual([save]);
  });

  it.each(['title', 'mirror', 'body', 'image', 'cover', 'summary'])(
    'leaves existing %s untouched',
    async (field) => {
      const { driver, material, clicks, body, mirror, get } = setup();
      if (field === 'title') get('#js_title_main .ProseMirror').textContent = '有標題';
      if (field === 'mirror') mirror.value = '有標題';
      if (field === 'body') body.append('有內容');
      if (field === 'image') body.insertAdjacentHTML('beforeend', '<img src="/old">');
      if (field === 'cover')
        document.body.insertAdjacentHTML('beforeend', '<div class="js_cover_preview_new"></div>');
      if (field === 'summary') (get('#js_description') as HTMLTextAreaElement).value = '有摘要';
      await expect(saveWechat(driver, material)).rejects.toThrow('existing');
      expect(driver.insert).not.toHaveBeenCalled();
      expect(driver.files).not.toHaveBeenCalled();
      expect(clicks).toHaveLength(0);
    },
  );

  it.each(['mass', 'wording', 'duplicate', 'disabled', 'form', 'submit', 'label'])(
    'refuses an unsafe save button (%s)',
    async (reason) => {
      const { driver, material, clicks, save, get } = setup();
      if (reason === 'mass') save.className = 'mass_send';
      if (reason === 'wording') get('.send_wording').textContent = '发表';
      if (reason === 'duplicate') save.after(save.cloneNode(true));
      if (reason === 'disabled') save.setAttribute('disabled', '');
      if (reason === 'label') save.setAttribute('aria-label', '发表');
      if (reason === 'submit') save.setAttribute('type', 'submit');
      if (reason === 'form') {
        const form = document.createElement('form');
        document.body.append(form);
        form.append(get('#js_submit'));
      }
      await expect(saveWechat(driver, material)).rejects.toThrow('editor');
      expect(clicks).toHaveLength(0);
    },
  );

  it('rechecks title immediately after the revision barrier', async () => {
    const { driver, material, clicks, mirror } = setup();
    driver.beforeSave.mockImplementation(() => {
      mirror.value = '別人正在編輯';
      return Promise.resolve();
    });
    await expect(saveWechat(driver, material)).rejects.toThrow('verify');
    expect(clicks).toHaveLength(0);
  });

  it.each([
    'missing id',
    'zero id',
    'duplicate id',
    'wrong page',
    'hidden',
    'generic toast',
    'stale autosave',
    'changed id',
  ])('requires a fresh acknowledgement for this draft (%s)', async (reason) => {
    const { driver, material, clicks, save, status } = setup();
    if (reason === 'stale autosave') status.textContent = '已保存';
    driver.beforeSave.mockImplementation(() => {
      if (reason === 'stale autosave' || reason === 'changed id')
        history.replaceState(null, '', '?appmsgid=1201');
      return Promise.resolve();
    });
    save.onclick = () => {
      clicks.push(save);
      if (reason === 'missing id') status.textContent = '已保存';
      else if (reason === 'generic toast') {
        history.replaceState(null, '', '?appmsgid=1201');
        document.body.insertAdjacentHTML('beforeend', '<div role="status">保存成功</div>');
      } else if (reason !== 'stale autosave') {
        history.replaceState(
          null,
          '',
          reason === 'wrong page'
            ? '/other?appmsgid=1201'
            : reason === 'zero id'
              ? '?appmsgid=0'
              : reason === 'duplicate id'
                ? '?appmsgid=1201&appmsgid=1202'
                : '?appmsgid=1202',
        );
        status.textContent = '已保存';
        if (reason === 'hidden') status.style.visibility = 'hidden';
      }
    };
    await expect(saveWechat(driver, material)).resolves.toBe(false);
    expect(clicks).toEqual([save]);
  });

  it('accepts a new saving cycle on the same autosaved draft', async () => {
    const { driver, material, clicks, save, status } = setup();
    driver.beforeSave.mockImplementation(() => {
      history.replaceState(null, '', '?appmsgid=1201');
      status.textContent = '已保存';
      return Promise.resolve();
    });
    save.onclick = () => {
      clicks.push(save);
      status.textContent = '保存中';
    };
    driver.wait = async (fn) => {
      const done = await fn();
      if (done || !clicks.length) return done;
      status.textContent = '已保存';
      return fn();
    };
    await expect(saveWechat(driver, material)).resolves.toBe(true);
    expect(clicks).toEqual([save]);
  });

  it('does not accept a success message if the editor has changed', async () => {
    const { driver, material, clicks, save, status, body } = setup();
    save.onclick = () => {
      clicks.push(save);
      body.textContent = '別的文章';
      history.replaceState(null, '', '?appmsgid=1201');
      status.textContent = '已保存';
    };
    await expect(saveWechat(driver, material)).resolves.toBe(false);
    expect(clicks).toEqual([save]);
  });

  it('never retries an unconfirmed save', async () => {
    const { driver, material, clicks, save, status } = setup();
    save.onclick = () => {
      clicks.push(save);
      status.textContent = '保存失败';
    };
    await expect(saveWechat(driver, material)).resolves.toBe(false);
    expect(clicks).toEqual([save]);
  });

  it.each(['normal', 'selection lost', 'new text', 'image swapped'])(
    'waits for the editor selection and never pastes over changed staging content (%s)',
    async (reason) => {
      const { driver, material, clicks, body, save } = setup();
      material.images = ['/staged/01.png'];
      material.blocks = [{ image: '/staged/01.png' }, ...material.blocks];
      material.html = '<section><img data-qc-image="0"><p>日出</p><p>潮水</p></section>';
      const img = document.createElement('img');
      img.src = 'https://mmbiz.qpic.cn/one';
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: 100 },
        naturalHeight: { value: 100 },
      });
      driver.files = vi.fn(() => {
        body.replaceChildren(img);
        return Promise.resolve();
      });
      vi.stubGlobal(
        'DataTransfer',
        class {
          setData() {}
        },
      );
      vi.stubGlobal('ClipboardEvent', Event);
      let synchronized = false;
      const sync = () => {
        const selection = document.getSelection();
        if (!selection?.containsNode(img, false)) return;
        document.removeEventListener('selectionchange', sync);
        synchronized = true;
        if (reason === 'selection lost') selection.collapseToEnd();
        if (reason === 'new text') body.append('本人剛輸入');
        if (reason === 'image swapped') img.src = 'https://mmbiz.qpic.cn/other';
      };
      document.addEventListener('selectionchange', sync);
      const paste = vi.fn(() => {
        if (synchronized) body.replaceChildren(img, material.body);
        else body.append(img.cloneNode(true), material.body);
      });
      body.addEventListener('paste', paste);
      try {
        if (reason === 'normal') {
          await expect(saveWechat(driver, material)).resolves.toBe(true);
          expect(paste).toHaveBeenCalledOnce();
          expect(body.querySelectorAll('img')).toHaveLength(1);
          expect(clicks).toEqual([save]);
        } else {
          await expect(saveWechat(driver, material)).rejects.toThrow('verify');
          expect(paste).not.toHaveBeenCalled();
          expect(clicks).toHaveLength(0);
          if (reason === 'new text') expect(body.textContent).toContain('本人剛輸入');
        }
        expect(driver.files).toHaveBeenCalledOnce();
      } finally {
        document.removeEventListener('selectionchange', sync);
      }
    },
  );

  it('never retries an upload without a loaded WeChat image', async () => {
    const { driver, material, clicks, body } = setup();
    material.images = ['/staged/01.png'];
    material.blocks = [{ image: '/staged/01.png' }, ...material.blocks];
    driver.files = vi.fn(() => {
      const img = document.createElement('img');
      img.src = 'https://mmbiz.qpic.cn.invalid/uploaded';
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: 100 },
        naturalHeight: { value: 100 },
      });
      body.append(img);
      return Promise.resolve();
    });
    await expect(saveWechat(driver, material)).rejects.toThrow('upload');
    expect(driver.files).toHaveBeenCalledOnce();
    expect(clicks).toHaveLength(0);
  });
});
