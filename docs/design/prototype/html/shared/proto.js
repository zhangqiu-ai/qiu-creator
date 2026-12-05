// QC-212: what every prototype page shares. The app's sidebar leads to the same places on every page: views of
// app/index.html, or the 頁間 page for the work's AI panel. Nothing here talks to a service.
(function () {
  const Q = new URLSearchParams(location.search);
  /** Where a sidebar button goes, by its accessible name; null: not drawn in the prototype. */
  function navTarget(name) {
    if (name === '搜尋') return { palette: true };
    if (name === '全部作品') return { view: 'library' };
    if (name.startsWith('京都旅行')) return { view: 'project' };
    if (name === '素材庫') return { view: 'assets' };
    if (name === 'AI 工作台') return { view: 'ai' };
    if (name === '設定') return { view: 'settings' };
    return null;
  }
  /** A page URL (relative to html/) with the theme carried over. */
  function href(page, params) {
    const u = new URLSearchParams(params);
    if (QCP.theme === 'dark') u.set('theme', 'dark');
    if (QCP.clean) u.set('clean', '1');
    const s = u.toString();
    return `${QCP.root}${page}${s ? `?${s}` : ''}`;
  }
  let toastTimer = 0;
  function toast(text) {
    let el = document.querySelector('.ptoast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ptoast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2200);
  }
  /** The snapshot's <html> attributes (shell, platform, …), less what the prototype decides itself. */
  function htmlAttrs(snap) {
    const de = document.documentElement;
    for (const [k, v] of Object.entries(snap.html))
      if (k !== 'data-theme' && k !== 'data-motion' && k !== 'class' && k !== 'style')
        de.setAttribute(k, v);
  }
  function applyTheme() {
    document.documentElement.dataset.theme = QCP.theme;
  }
  /** Accessible name of a button, as a person would read it. */
  function nameOf(el) {
    return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ');
  }
  /**
   * The app sets its cover cropper's positions in pixels for the width it had when captured; in a narrower
   * workspace (QC-214's docked panel) the picture, its frame and handle move by the same amount to stay centred.
   */
  function recentreCroppers(root) {
    root.querySelectorAll('[data-slot="image-cropper-viewport"]').forEach((view) => {
      const img = view.querySelector('[data-slot="image-cropper-image"]');
      if (!img) return;
      const shift = view.clientWidth / 2 - parseFloat(img.style.left);
      if (!Number.isFinite(shift) || Math.abs(shift) < 0.5) return;
      view.querySelectorAll('[data-slot^="image-cropper-"]').forEach((el) => {
        if (el.style.left) el.style.left = `${parseFloat(el.style.left) + shift}px`;
      });
    });
  }
  const QCP = {
    Q,
    root: document.currentScript?.src.replace(/shared\/proto\.js.*$/, '') ?? '../',
    theme: Q.get('theme') === 'dark' ? 'dark' : 'light',
    clean: Q.get('clean') === '1',
    navTarget,
    href,
    toast,
    htmlAttrs,
    applyTheme,
    nameOf,
    recentreCroppers,
  };
  if (QCP.clean)
    document.addEventListener('DOMContentLoaded', () => document.body.classList.add('clean'));
  window.QCP = QCP;
})();
