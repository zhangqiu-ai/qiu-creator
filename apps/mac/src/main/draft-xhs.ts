import type { DraftDriver } from './draft-driver.js';
import type { DraftMaterial } from './draft-material.js';

const selectors = {
  title: 'input[placeholder="填写标题会有更多赞哦"]',
  body: '.tiptap.ProseMirror[contenteditable=true]',
  images: 'input[type=file][accept*=".jpg" i][multiple]',
};

interface Expected {
  fields: typeof selectors;
  count: number;
  title: string;
  body: string;
  previews?: string[];
  dismissed?: boolean;
}

// The initial upload tab and the editor are distinct pages in the SPA. Never
// switch tabs if the page has restored a work, even one without any text.
function imageStep({ fields, select }: { fields: typeof selectors; select: boolean }) {
  if (
    document.querySelector(`${fields.title},${fields.body},img.preview`) ||
    Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]')).some(
      (input) => input.files?.length,
    )
  )
    return 'existing';
  if (!select) {
    const inputs = document.querySelectorAll<HTMLInputElement>(fields.images);
    return inputs.length === 1 && !inputs[0]?.disabled ? 'ready' : 'waiting';
  }
  const choices = Array.from(document.querySelectorAll<HTMLElement>('.creator-tab .title')).filter(
    (el) => {
      if (el.textContent.trim() !== '上传图文') return false;
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.width > 0 && rect.height > 0 && hit !== null && el.contains(hit);
    },
  );
  const choice = choices[0];
  if (!choice || choices.length !== 1 || choice.closest('a,form,[aria-disabled=true]'))
    return 'waiting';
  choice.click();
  return 'ready';
}

// Each callback is serialized independently. This function also runs against
// the resolved shadow root in one synchronous turn for the final check + click.
function inspect(this: unknown, expected: Expected & { save?: boolean }) {
  const { fields, title, body, count, previews, save } = expected;
  const visible = (el: HTMLElement) =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role=dialog]')).filter(
    visible,
  );
  if (dialogs.length) {
    const dialog = dialogs[0];
    if (
      !save &&
      !expected.dismissed &&
      body === '' &&
      dialogs.length === 1 &&
      dialog?.matches('.image-editor-ai-guide')
    ) {
      const dismiss = Array.from(
        dialog.querySelectorAll<HTMLElement>('button,[role=button]'),
      ).filter(
        (b) =>
          visible(b) &&
          b.textContent.trim() === '我知道了' &&
          !b.closest('a,form,[inert],[aria-disabled=true]') &&
          !(b instanceof HTMLButtonElement && (b.form || b.disabled)),
      );
      if (dismiss.length === 1 && dismiss[0]) {
        dismiss[0].click();
        return 'dismissed';
      }
    }
    return 'waiting';
  }
  const titles = document.querySelectorAll<HTMLInputElement>(fields.title);
  const editors = document.querySelectorAll<HTMLElement>(fields.body);
  const label = titles[0];
  const content = editors[0];
  if (
    !label ||
    !content ||
    titles.length !== 1 ||
    editors.length !== 1 ||
    label.disabled ||
    label.readOnly ||
    !visible(label) ||
    !visible(content)
  )
    return 'waiting';
  // Chromium inserts an extra newline between adjacent paragraphs in innerText.
  // Map each Tiptap paragraph to exactly one source line, preserving empty lines.
  const lines = Array.from(content.childNodes);
  const text =
    lines.length > 0 && lines.every((line) => line instanceof HTMLParagraphElement)
      ? lines.map((line) => (line.textContent === '' ? '' : line.innerText)).join('\n')
      : content.textContent === ''
        ? ''
        : content.innerText;
  const actual = text.replaceAll('\r\n', '\n');
  if (label.value !== title || actual !== body || content.querySelector('img,video,iframe'))
    return 'different';

  const counts = [...document.body.innerText.matchAll(/图片编辑\s*(\d+)\s*\/\s*\d+/gu)];
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('img.preview'));
  if (
    counts.length !== 1 ||
    Number(counts[0]?.[1]) !== count ||
    images.length !== count ||
    images.some((img) => !img.complete || !img.naturalWidth || !img.naturalHeight || !img.src)
  )
    return 'waiting';
  const sources = images.map((img) => img.currentSrc || img.src);
  if (!previews) return sources;
  if (sources.some((src, i) => src !== previews[i])) return 'different';
  if (!save) return 'ready';

  if (
    !(this instanceof ShadowRoot) ||
    !this.host.isConnected ||
    this.host.closest('a,form,[inert],[aria-disabled=true]') ||
    document.querySelectorAll('xhs-publish-btn').length !== 1 ||
    this.host !== document.querySelector('xhs-publish-btn')
  )
    return 'different';
  const buttons = this.querySelectorAll('button');
  const [draft, publish] = buttons;
  if (
    buttons.length !== 2 ||
    !draft ||
    !publish ||
    draft.textContent.trim() !== '暂存离开' ||
    publish.textContent.trim() !== '发布' ||
    draft.innerText.trim() !== '暂存离开' ||
    publish.innerText.trim() !== '发布' ||
    draft.form ||
    draft.hasAttribute('formaction') ||
    draft.getAttribute('type') === 'submit' ||
    draft.matches(':disabled') ||
    draft.closest('a,[inert],[aria-disabled=true],[aria-hidden=true]') ||
    (draft.hasAttribute('aria-label') && draft.getAttribute('aria-label') !== '暂存离开') ||
    !visible(draft) ||
    !visible(publish)
  )
    return 'different';
  // Do not attribute an existing success notice or open drawer to this click.
  if (
    Array.from(
      document.querySelectorAll<HTMLElement>('.draft-drawer,span,div,p,[role=status],[role=alert]'),
    ).some(
      (el) =>
        (el.matches('.draft-drawer') || el.textContent.trim() === '保存成功') &&
        visible(el) &&
        !el.closest('[contenteditable=true]'),
    )
  )
    return 'different';
  draft.click();
  return 'clicked';
}

// Resolve just the closed component on this page. Do not read the rest of the
// document tree or issue Input events that might land on another button.
async function draftRoot(d: DraftDriver): Promise<string> {
  const frame = await d.cdp<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree', {});
  const context = await d.cdp<{ executionContextId: number }>('Page.createIsolatedWorld', {
    frameId: frame.frameTree.frame.id,
    worldName: 'qc-xhs-draft',
  });
  const { root } = await d.cdp<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await d.cdp<{ nodeIds: number[] }>('DOM.querySelectorAll', {
    nodeId: root.nodeId,
    selector: 'xhs-publish-btn',
  });
  if (nodeIds.length !== 1) throw Error('editor');
  const { node } = await d.cdp<{
    node: { shadowRoots?: { backendNodeId: number; shadowRootType: string }[] };
  }>('DOM.describeNode', { nodeId: nodeIds[0], depth: 1, pierce: true });
  const shadow = node.shadowRoots?.[0];
  if (node.shadowRoots?.length !== 1 || shadow?.shadowRootType !== 'closed') throw Error('editor');
  const { object } = await d.cdp<{ object: { objectId?: string } }>('DOM.resolveNode', {
    backendNodeId: shadow.backendNodeId,
    executionContextId: context.executionContextId,
  });
  if (!object.objectId) throw Error('editor');
  return object.objectId;
}

function withTopics(material: DraftMaterial) {
  const body = material.body.replaceAll('\r\n', '\n');
  const seen = new Set(body.match(/#[^#\s，。！？、；：,.!?;:]+/gu));
  const additions = [];
  for (const tag of material.tags) {
    const name = tag.trim().replace(/^#+/u, '');
    if (!name || seen.has('#' + name)) continue;
    seen.add('#' + name);
    additions.push('#' + name);
  }
  return additions.length ? [body, additions.join(' ')].filter(Boolean).join('\n') : body;
}

// Partial transitions, generic success toasts and titles outside the draft list
// cannot establish that the platform kept the note.
function draftSeen({
  title,
  count,
  notified,
}: {
  title: string;
  count: number;
  notified: boolean;
}) {
  const visible = (el: HTMLElement) =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  // The success toast can disappear before the drawer cover finishes loading.
  // Never accept text contributed by a note or by an existing draft card.
  const receipt =
    notified ||
    Array.from(
      document.querySelectorAll<HTMLElement>('span,div,p,[role=status],[role=alert]'),
    ).some(
      (el) =>
        el.textContent.trim() === '保存成功' &&
        !el.closest('[contenteditable=true],.draft-drawer,.draft-item') &&
        visible(el),
    );
  const pending = receipt ? 'receipt' : false;
  const drawers = Array.from(document.querySelectorAll<HTMLElement>('.draft-drawer')).filter(
    visible,
  );
  if (drawers.length) {
    const drawer = drawers[0];
    if (!receipt || drawers.length !== 1 || !drawer) return pending;
    const active = Array.from(
      drawer.querySelectorAll<HTMLElement>('.tab-item.active .tab-item-text'),
    ).filter(visible);
    if (
      active.length !== 1 ||
      !active[0] ||
      !/^图文笔记\s*\([1-9]\d*\)$/u.test(active[0].innerText.trim())
    )
      return pending;
    const titles = Array.from(
      drawer.querySelectorAll<HTMLElement>('.draft-item .draft-title-text'),
    ).filter((el) => visible(el) && el.innerText.trim() === title);
    const item = titles[0]?.closest('.draft-item');
    if (titles.length !== 1 || !item) return pending;
    const times = item.querySelectorAll<HTMLElement>('.draft-time');
    const covers = item.querySelectorAll<HTMLImageElement>('.draft-cover img');
    const time = times[0],
      cover = covers[0];
    if (
      times.length !== 1 ||
      !time ||
      !visible(time) ||
      !/^保存于\s*\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\s+(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(
        time.innerText.trim(),
      ) ||
      covers.length !== 1 ||
      !cover ||
      !visible(cover) ||
      !cover.src ||
      !cover.complete ||
      !cover.naturalWidth ||
      !cover.naturalHeight
    )
      return pending;
    return true;
  }
  if (document.querySelector('xhs-publish-btn, .tiptap.ProseMirror[contenteditable=true]'))
    return pending;
  const headings = Array.from(
    document.querySelectorAll<HTMLElement>('h1,h2,h3,[role=heading]'),
  ).filter((h) => visible(h) && /^草稿箱(?:\s*[（(]\d+[)）])?$/u.test(h.innerText.trim()));
  if (headings.length !== 1) return pending;
  const list = headings[0]?.closest('section,[role=dialog],[role=region],main');
  if (!list) return false;
  const entries = Array.from(
    list.querySelectorAll<HTMLElement>('article,li,[role=listitem]'),
  ).filter(
    (row) =>
      visible(row) &&
      Array.from(row.querySelectorAll<HTMLElement>('h2,h3,h4,.title,[role=heading]')).some(
        (h) => visible(h) && h.innerText.trim() === title,
      ),
  );
  const row = entries[0];
  if (entries.length !== 1 || !row) return false;
  return Array.from(row.querySelectorAll<HTMLElement>('span,small')).some((el) => {
    const matched = /^(\d+)\s*张(?:图片)?$/u.exec(el.innerText.trim());
    return visible(el) && matched && Number(matched[1]) === count;
  });
}

export async function saveXhs(d: DraftDriver, material: DraftMaterial): Promise<boolean> {
  const { images, title, cover } = material;
  if (!images.length || material.video) throw Error('upload');
  if (cover && cover !== images[0]) throw Error('cover');
  const body = withTopics(material);
  for (const select of [true, false]) {
    const ready = await d.wait(async () => {
      const state = await d.run(imageStep, { fields: selectors, select });
      if (state === 'existing') throw Error('existing');
      return state === 'ready';
    });
    if (!ready) throw Error('editor');
  }
  d.progress('uploading');
  await d.files(selectors.images, images);
  const expected: Expected = { fields: selectors, count: images.length, title: '', body: '' };
  const uploaded = await d.wait(async () => {
    const result = await d.run(inspect, expected);
    if (result === 'different') throw Error('existing');
    if (result === 'dismissed') expected.dismissed = true;
    if (!Array.isArray(result)) return false;
    expected.previews = result;
    return true;
  });
  if (!uploaded) throw Error('upload');
  d.progress('filling');
  if (title) await d.insert(selectors.title, title);
  expected.title = title;
  // On first use the image guide can mount only after the title input event.
  // Dismiss it once, then repeat the full empty-body and ordered-image check.
  if (
    !(await d.wait(async () => {
      const result = await d.run(inspect, expected);
      if (result === 'different') throw Error('verify');
      if (result === 'dismissed') expected.dismissed = true;
      return result === 'ready';
    }))
  )
    throw Error('verify');
  if (body) await d.insert(selectors.body, body);
  expected.body = body;
  if ((await d.run(inspect, expected)) !== 'ready') throw Error('verify');
  const objectId = await draftRoot(d);
  try {
    await d.beforeSave();
    d.progress('saving');
    const clicked = await d
      .cdp<{ result?: { value?: string } }>('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: inspect.toString(),
        arguments: [{ value: { ...expected, save: true } }],
        returnByValue: true,
      })
      .catch(() => {
        throw Error('save-unknown');
      });
    if (clicked.result?.value !== 'clicked') throw Error('verify');
  } finally {
    await d.cdp('Runtime.releaseObject', { objectId }).catch(() => undefined);
  }
  d.progress('checking');
  let notified = false;
  return d.wait(async () => {
    const state = await d.run(draftSeen, { title, count: images.length, notified });
    if (state === 'receipt') notified = true;
    return state === true;
  });
}
