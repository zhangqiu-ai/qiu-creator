import type { DraftDriver } from './draft-driver.js';
import type { DraftMaterial } from './draft-material.js';

const TITLE = '#js_title_main .ProseMirror';
const BODY = '#ueditor_0 .ProseMirror';
const SUMMARY = '#js_description';
const IMAGE = '#js_editor_insertimage input[type=file]';
const COVER = '.setting-group__cover_primary .select-cover__btn.js_cover_btn_area';
const COVER_FILE = '.setting-group__cover_primary input[type=file]';

// Each function passed to run is serialized into the guest's isolated world.
// Keep file paths in the main process. Only the corresponding file input receives them.
function editorState() {
  const title = document.querySelector('#js_title_main .ProseMirror');
  const mirror = document.querySelector('textarea#title');
  const body = document.querySelector('#ueditor_0 .ProseMirror');
  const summary = document.querySelector('#js_description');
  if (
    !(title instanceof HTMLElement && title.isContentEditable) ||
    !(body instanceof HTMLElement && body.isContentEditable) ||
    !(mirror instanceof HTMLTextAreaElement) ||
    !(summary instanceof HTMLTextAreaElement || summary instanceof HTMLInputElement) ||
    summary.disabled ||
    summary.readOnly ||
    [title, body, summary].some((el) => !el.getClientRects().length) ||
    [
      '#js_title_main .ProseMirror',
      'textarea#title',
      '#ueditor_0 .ProseMirror',
      '#js_description',
    ].some((s) => document.querySelectorAll(s).length !== 1)
  )
    return 'editor';
  const copy = body.cloneNode(true) as HTMLElement;
  for (const prompt of copy.querySelectorAll('.editor_content_placeholder')) {
    if (prompt.textContent.trim() === '从这里开始写正文') prompt.remove();
  }
  for (const widget of copy.querySelectorAll('.ProseMirror-widget[contenteditable=false]')) {
    if (!widget.textContent.trim() && !widget.querySelector('img[src],video,audio'))
      widget.remove();
  }
  if (
    title.textContent.trim() ||
    mirror.value ||
    summary.value ||
    copy.textContent.trim() ||
    copy.querySelector(
      'img[src],video,audio,iframe,object,svg,canvas,hr,table,[contenteditable=false]:not(.editor_content_placeholder)',
    ) ||
    [...document.querySelectorAll('.js_cover_preview_new')].some((el) => el.getClientRects().length)
  )
    return 'existing';
  return 'empty';
}

function localUpload(selector: string) {
  const nodes = document.querySelectorAll(selector);
  const input = nodes[0];
  return (
    nodes.length === 1 &&
    input instanceof HTMLInputElement &&
    !input.disabled &&
    input.type === 'file' &&
    !input.files?.length &&
    input.parentElement?.innerText.trim() === '本地上传'
  );
}

function loadedPictures({ count, origin }: { count: number; origin: string }) {
  const pictures = document.querySelectorAll<HTMLImageElement>('#ueditor_0 .ProseMirror img[src]');
  return (
    pictures.length === count &&
    [...pictures].every((picture) => {
      if (
        !picture.complete ||
        picture.naturalWidth < 1 ||
        picture.naturalHeight < 1 ||
        !picture.src
      )
        return false;
      const url = new URL(picture.src);
      return url.origin === origin;
    })
  );
}

// ProseMirror updates its own selection on the document event, after the DOM
// range changes. Never paste in that same turn or mutate from a delayed callback.
function selectStagedPictures() {
  const body = document.querySelector<HTMLElement>('#ueditor_0 .ProseMirror');
  const selection = document.getSelection();
  if (!body?.isContentEditable || !selection) return false;
  body.focus();
  if (document.activeElement !== body) return false;
  return new Promise<boolean>((resolve) => {
    const changed = () => {
      clearTimeout(timer);
      // Let all editor listeners and their microtasks finish first.
      setTimeout(() => {
        resolve(true);
      }, 0);
    };
    const timer = setTimeout(() => {
      document.removeEventListener('selectionchange', changed);
      resolve(false);
    }, 1500);
    document.addEventListener('selectionchange', changed, { once: true });
    selection.removeAllRanges();
    selection.selectAllChildren(body);
  });
}

// Recheck the staging area and selection in the paste turn. Only replace the
// exact images uploaded here. No deletion, second paste, or clipboard access.
function pasteArticle({
  html,
  pictures,
  origin,
  title,
  summary,
}: Pick<Fields, 'pictures' | 'origin' | 'title' | 'summary'> & { html: string }) {
  const body = document.querySelector<HTMLElement>('#ueditor_0 .ProseMirror');
  const selection = document.getSelection();
  if (
    !body?.isContentEditable ||
    document.activeElement !== body ||
    !selection ||
    selection.rangeCount !== 1 ||
    !body.contains(selection.anchorNode) ||
    !body.contains(selection.focusNode) ||
    document.querySelector('#js_title_main .ProseMirror')?.textContent !== title ||
    document.querySelector<HTMLTextAreaElement>('textarea#title')?.value !== title ||
    document.querySelector<HTMLTextAreaElement>('#js_description')?.value !== summary
  )
    return false;
  const text = body.cloneNode(true) as HTMLElement;
  for (const el of text.querySelectorAll('.editor_content_placeholder')) {
    if (el.textContent.trim() === '从这里开始写正文') el.remove();
  }
  if (
    text.textContent.trim() ||
    body.querySelector('video,audio,iframe,object,svg,canvas,hr,table')
  )
    return false;
  const pics = body.querySelectorAll<HTMLImageElement>('img[src]');
  const fragment = document.createElement('template');
  fragment.innerHTML = html;
  const markers = fragment.content.querySelectorAll('img');
  if (markers.length !== pictures.length || pics.length !== pictures.length) return false;
  for (const [index, marker] of markers.entries()) {
    const original = pics[index];
    if (
      !original ||
      !original.complete ||
      original.naturalWidth < 1 ||
      original.naturalHeight < 1 ||
      marker.dataset.qcImage !== String(index) ||
      !selection.containsNode(original, false)
    )
      return false;
    const source = new URL(original.src);
    if (source.origin !== origin || source.pathname !== pictures[index]) return false;
    marker.replaceWith(original.cloneNode(true));
  }
  const data = new DataTransfer();
  data.setData('text/html', fragment.innerHTML);
  body.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
  );
  return true;
}

interface Fields {
  title: string;
  summary: string;
  // An image separates each pair of successive text runs.
  runs: string[];
  origin: string;
  cover: boolean;
  pictures: string[];
}

// Compare again in the same JavaScript turn as the only draft-save click.
function inspect(fields: Fields & { action?: 'save' | 'check' | 'ready' }) {
  const title = document.querySelector('#js_title_main .ProseMirror');
  const mirror = document.querySelector<HTMLTextAreaElement>('textarea#title');
  const summary = document.querySelector<HTMLTextAreaElement>('#js_description');
  const body = document.querySelector('#ueditor_0 .ProseMirror');
  if (
    !body ||
    title?.textContent !== fields.title ||
    mirror?.value !== fields.title ||
    summary?.value !== fields.summary ||
    body.querySelector('video,audio,iframe,object,.editor_content_placeholder')
  )
    return false;
  const runs = [''];
  const visit = (node: Node): boolean => {
    if (node instanceof HTMLImageElement && !node.hasAttribute('src')) return true;
    if (node instanceof HTMLImageElement) {
      if (
        !node.complete ||
        !node.naturalWidth ||
        !node.naturalHeight ||
        !node.src ||
        new URL(node.src).origin !== fields.origin ||
        new URL(node.src).pathname !== fields.pictures[runs.length - 1]
      )
        return false;
      runs.push('');
    } else if (node.nodeType === Node.TEXT_NODE)
      runs[runs.length - 1] = (runs.at(-1) ?? '') + (node.textContent ?? '');
    else {
      for (const child of node.childNodes) if (!visit(child)) return false;
      if (
        node instanceof HTMLElement &&
        /^(P|DIV|SECTION|BR|LI|H[1-6]|TR|BLOCKQUOTE)$/.test(node.tagName)
      )
        runs[runs.length - 1] = (runs.at(-1) ?? '') + '\n';
    }
    return true;
  };
  // The editor can use a paragraph or two line breaks for a paragraph boundary.
  const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n+/g, '\n').trim();
  if (
    !visit(body) ||
    runs.length !== fields.runs.length ||
    runs.some((text, i) => clean(text) !== clean(fields.runs[i] ?? '')) ||
    [...document.querySelectorAll('.js_cover_preview_new')].some(
      (el) => el.getClientRects().length,
    ) !== fields.cover
  )
    return false;
  if (!fields.action) return true;
  if (location.pathname !== '/cgi-bin/appmsg') return false;
  const ids = new URLSearchParams(location.search).getAll('appmsgid');
  if (ids.length > 1 || (ids.length && !/^[1-9]\d*$/.test(ids[0] ?? ''))) return false;
  const statuses = [
    ...document.querySelectorAll<HTMLElement>('#auto_save_container .save_wording .save_done'),
  ].filter(
    (el) =>
      !body.contains(el) &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible' &&
      el.innerText.trim() === '已保存',
  );
  const receipt = { id: ids[0] ?? null, saved: statuses.length === 1 };
  if (fields.action === 'check') return receipt;
  const buttons = document.querySelectorAll('#js_submit > button');
  const button = buttons[0];
  if (
    document.querySelectorAll('#js_submit').length !== 1 ||
    buttons.length !== 1 ||
    !(button instanceof HTMLButtonElement) ||
    !button.getClientRects().length ||
    getComputedStyle(button).visibility !== 'visible' ||
    button.matches(':disabled') ||
    button.querySelector('#js_send,.mass_send') ||
    button.closest(
      'a, form, #js_send, .mass_send, [aria-disabled=true], [aria-hidden=true], [inert]',
    ) ||
    button.type !== 'button' ||
    button.form ||
    button.hasAttribute('formaction') ||
    (button.hasAttribute('aria-label') && button.getAttribute('aria-label') !== '保存为草稿') ||
    button.textContent.trim() !== '保存为草稿' ||
    button.querySelectorAll('span.send_wording').length !== 1 ||
    button.innerText.trim() !== '保存为草稿' ||
    button.querySelector('span.send_wording')?.textContent.trim() !== '保存为草稿'
  )
    return false;
  if (fields.action === 'ready') return true;
  button.click();
  return receipt;
}

type CoverStep =
  { action: 'choose' | 'next' | 'crop' } | { action: 'picture'; index: number; origin: string };
function coverStep(step: CoverStep) {
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const click = (elements: Element[]) => {
    const el = elements[0];
    if (
      elements.length !== 1 ||
      !(el instanceof HTMLElement) ||
      el.closest('#js_send,.mass_send,[aria-disabled=true],:disabled,[inert]') ||
      (el instanceof HTMLButtonElement && el.type === 'submit' && el.form) ||
      (el instanceof HTMLAnchorElement &&
        !['', '#', 'javascript:;', 'javascript:void(0);', 'javascript:void(0)'].includes(
          el.getAttribute('href') ?? '',
        ))
    )
      return false;
    el.click();
    return true;
  };
  const dialogs = [...document.querySelectorAll('.weui-desktop-dialog')].filter(visible);
  if (step.action === 'choose') {
    return (
      dialogs.length === 0 &&
      click(
        [
          ...document.querySelectorAll<HTMLElement>(
            '.setting-group__cover_primary .js_selectCoverFromContent',
          ),
        ].filter((el) => visible(el) && el.innerText.trim() === '从正文选择'),
      )
    );
  }
  const dialog = dialogs[0];
  if (dialogs.length !== 1 || !dialog) return false;
  if (step.action === 'crop') {
    const crop = dialog.querySelector('.cover-edit-new');
    const ratios = crop?.textContent.replace(/\s/g, '') ?? '';
    if (!crop || !visible(crop) || !ratios.includes('2.35:1') || !ratios.includes('1:1'))
      return false;
  } else if (
    !dialog.textContent.includes('选择图片') ||
    !dialog.querySelector('.appmsg_content_img_list')
  )
    return false;
  if (step.action === 'picture') {
    const image = document.querySelectorAll<HTMLImageElement>('#ueditor_0 .ProseMirror img[src]')[
      step.index
    ];
    if (!image?.src) return false;
    const wanted = new URL(image.src);
    if (wanted.origin !== step.origin) return false;
    const candidates = [
      ...dialog.querySelectorAll('.appmsg_content_img_list .appmsg_content_img_item .cover'),
    ];
    return click(
      candidates.filter((el) => {
        const src = /^url\(["']?(https?:\/\/[^"')]+)["']?\)$/.exec(
          getComputedStyle(el).backgroundImage,
        )?.[1];
        if (!src || !visible(el)) return false;
        const url = new URL(src);
        return url.origin === wanted.origin && url.pathname === wanted.pathname;
      }),
    );
  }
  const label = step.action === 'crop' ? '确认' : '下一步';
  return click(
    [...dialog.querySelectorAll('button, a, [role=button]')].filter(
      (el) => visible(el) && el.textContent.trim() === label,
    ),
  );
}

async function setCover(d: DraftDriver, index: number, cover: string, origin: string) {
  await d.hover(COVER);
  const step = async (action: CoverStep) => {
    if (!(await d.wait(() => d.run(coverStep, action)))) throw Error('cover');
  };
  if (index >= 0) {
    await step({ action: 'choose' });
    await step({ action: 'picture', index, origin });
    await step({ action: 'next' });
  } else {
    if (!(await d.wait(() => d.run(localUpload, COVER_FILE)))) throw Error('cover');
    await d.files(COVER_FILE, [cover]);
  }
  await step({ action: 'crop' });
  if (
    !(await d.wait(() =>
      d.run(() =>
        [...document.querySelectorAll('.js_cover_preview_new')].some(
          (el) => el.getClientRects().length > 0,
        ),
      ),
    ))
  )
    throw Error('cover');
}

/** Only the new-article editor is supported. Never retry an upload or a save. */
export async function saveWechat(d: DraftDriver, material: DraftMaterial): Promise<boolean> {
  const origin = d.testOrigin ?? 'https://mmbiz.qpic.cn';
  if (!(await d.wait(async () => (await d.run(editorState)) !== 'editor'))) throw Error('editor');
  const state = await d.run(editorState);
  if (state !== 'empty') throw Error(state);
  const { title, summary, images, cover, html } = material;
  const runs = [''];
  for (const block of material.blocks) {
    if ('image' in block) {
      if (block.image !== images[runs.length - 1]) throw Error('verify');
      runs.push('');
    } else runs[runs.length - 1] = (runs.at(-1) ?? '') + block.text;
  }
  if (runs.length !== images.length + 1 || !title.trim() || material.video) throw Error('verify');
  const fields: Fields = { title, summary, runs, origin, cover: false, pictures: [] };
  d.progress('filling');
  await d.insert(TITLE, title);
  if (summary) await d.insert(SUMMARY, summary);
  if (
    !(await d.run(() => {
      const editor = document.querySelector<HTMLElement>('#ueditor_0 .ProseMirror');
      editor?.focus();
      return document.activeElement === editor;
    }))
  )
    throw Error('editor');
  for (const [index, path] of images.entries()) {
    if (!html && runs[index]) await d.insert(BODY, runs[index] ?? '');
    d.progress('uploading');
    if (!(await d.run(localUpload, IMAGE))) throw Error('upload');
    await d.files(IMAGE, [path]);
    if (!(await d.wait(() => d.run(loadedPictures, { count: index + 1, origin }), 60_000)))
      throw Error('upload');
    const paths = await d.run(() =>
      [...document.querySelectorAll<HTMLImageElement>('#ueditor_0 .ProseMirror img[src]')].map(
        (img) => new URL(img.src).pathname,
      ),
    );
    if (paths.length !== index + 1 || fields.pictures.some((value, i) => paths[i] !== value))
      throw Error('upload');
    fields.pictures = paths;
  }
  d.progress('filling');
  if (html) {
    if (
      !(await d.run(selectStagedPictures)) ||
      !(await d.run(pasteArticle, { html, pictures: fields.pictures, origin, title, summary }))
    )
      throw Error('verify');
  } else if (runs.at(-1)) await d.insert(BODY, runs.at(-1) ?? '');
  await d.run(() => document.querySelector<HTMLElement>('#ueditor_0 .ProseMirror')?.blur());
  if (!(await d.wait(async () => (await d.run(inspect, fields)) === true))) throw Error('verify');
  if (cover) {
    d.progress('uploading');
    await setCover(d, images.indexOf(cover), cover, origin);
    fields.cover = true;
  }
  d.progress('saving');
  if (!(await d.run(inspect, { ...fields, action: 'ready' }))) throw Error('editor');
  await d.beforeSave();
  const before = await d.run(inspect, { ...fields, action: 'save' });
  if (typeof before !== 'object') throw Error('verify');
  d.progress('checking');
  // Autosave can assign an ID and leave the acknowledgement visible before
  // the click. In that case require a new transition on the same article.
  let pending = !before.saved;
  let id = before.id;
  return d.wait(async () => {
    const current = await d.run(inspect, { ...fields, action: 'check' });
    if (typeof current !== 'object') return false;
    if (id && current.id !== id) return false;
    id ??= current.id;
    if (!current.saved) pending = true;
    return pending && !!id && current.saved;
  });
}
