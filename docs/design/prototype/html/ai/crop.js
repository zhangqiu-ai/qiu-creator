// QC-268: the cover's crop box, as the app has it (drag to move, the corner to resize, arrow keys, ⇧ for bigger
// steps; 公眾號 has a second 1:1 box). The app uses UI SDK's ImageCropper; this only stands in for it. A crop is kept
// as fractions of the picture, and the picture is never cut.
window.AXCROP = (() => {
  /** width / height of the made-up pictures */
  const PICTURE = 3 / 4;
  const fit = (ratio) =>
    ratio >= PICTURE
      ? { x: 0, y: (1 - PICTURE / ratio) / 2, w: 1, h: PICTURE / ratio }
      : { x: (1 - ratio / PICTURE) / 2, y: 0, w: ratio / PICTURE, h: 1 };
  const box = (src, key, ratio, name, hint) =>
    `<figure class="pd-crops__${key === 'square' ? 'square' : 'main'}"><div class="pd-crop" role="group" aria-label="${name} 裁切框">
      <div class="pd-crop__view ax-cropview" data-crop="${key}" data-ratio="${ratio}"><img src="${src}" alt="" draggable="false" />
      <div class="pd-crop__sel" role="slider" tabindex="0" aria-label="裁切範圍（方向鍵移動，⇧ 加速）" aria-valuenow="0"></div>
      <div class="pd-crop__handle" role="slider" tabindex="0" aria-label="右下角（方向鍵縮放）" aria-valuenow="0"></div></div></div>
      <figcaption class="pd-hint">${hint}</figcaption></figure>`;
  const html = (src, platform, ratio) =>
    platform === 'wechat_mp'
      ? `<div class="pd-crops pd-crops--two">${box(src, 'crop', 2.35, '2.35:1', '2.35:1 · 文章列表與分享大圖')}${box(src, 'square', 1, '1:1', '1:1 · 轉發卡片')}</div>`
      : `<div class="pd-crops">${box(src, 'crop', ratio[0] / ratio[1], ratio.join(':'), `${ratio.join(':')} · 拖曳框移動、拖角縮放`)}</div>`;

  /** Where the picture sits in its view, in pixels. */
  function frame(view) {
    const h = Math.min(view.clientHeight, view.clientWidth / PICTURE);
    const w = h * PICTURE;
    return { x: (view.clientWidth - w) / 2, y: (view.clientHeight - h) / 2, w, h };
  }
  const cropOf = (cover, view) => cover[view.dataset.crop] ?? fit(Number(view.dataset.ratio));
  function place(root, cover) {
    root.querySelectorAll('.ax-cropview').forEach((view) => {
      const f = frame(view);
      const c = cropOf(cover, view);
      const set = (el, s) => Object.assign(el.style, s);
      const px = (n) => `${n}px`;
      set(view.querySelector('img'), {
        left: px(f.x),
        top: px(f.y),
        width: px(f.w),
        height: px(f.h),
      });
      const [left, top, width, height] = [f.x + c.x * f.w, f.y + c.y * f.h, c.w * f.w, c.h * f.h];
      set(view.querySelector('.pd-crop__sel'), {
        left: px(left),
        top: px(top),
        width: px(width),
        height: px(height),
      });
      set(view.querySelector('.pd-crop__handle'), {
        left: px(left + width),
        top: px(top + height),
      });
    });
  }
  const clamp = (n, min, max) => Math.min(Math.max(n, min), max);
  function move(cover, view, dx, dy, sizing) {
    const c = cropOf(cover, view);
    const ratio = Number(view.dataset.ratio);
    if (sizing) {
      const w = clamp(c.w + dx, 0.2, Math.min(1 - c.x, ((1 - c.y) * ratio) / PICTURE));
      cover[view.dataset.crop] = { ...c, w, h: (w * PICTURE) / ratio };
    } else
      cover[view.dataset.crop] = {
        ...c,
        x: clamp(c.x + dx, 0, 1 - c.w),
        y: clamp(c.y + dy, 0, 1 - c.h),
      };
  }
  /** `coverNow()` is the cover the boxes on screen belong to; `changed()` marks it as the person's. */
  function listen(coverNow, changed) {
    let drag = null;
    const target = (e) => {
      const el = e.target.closest?.('.pd-crop__sel, .pd-crop__handle');
      return el && { view: el.closest('.ax-cropview'), sizing: el.matches('.pd-crop__handle') };
    };
    document.addEventListener('pointerdown', (e) => {
      const t = target(e);
      if (t) drag = { ...t, x: e.clientX, y: e.clientY };
    });
    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const f = frame(drag.view);
      move(
        coverNow(),
        drag.view,
        (e.clientX - drag.x) / f.w,
        (e.clientY - drag.y) / f.h,
        drag.sizing,
      );
      drag = { ...drag, x: e.clientX, y: e.clientY, moved: true };
      place(drag.view.closest('.pd-crops'), coverNow());
    });
    document.addEventListener('pointerup', () => {
      const { moved } = drag ?? {};
      drag = null;
      if (moved) changed();
    });
    document.addEventListener('keydown', (e) => {
      const t = target(e);
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
        e.key
      ];
      if (!t || !d) return;
      e.preventDefault();
      const n = e.shiftKey ? 0.05 : 0.01;
      move(coverNow(), t.view, (t.sizing ? d[0] + d[1] : d[0]) * n, d[1] * n, t.sizing);
      place(t.view.closest('.pd-crops'), coverNow());
    });
  }
  return { html, place, listen };
})();
